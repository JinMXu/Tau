//! Provider catalog discovery (via the Node Agent Daemon's pi SDK
//! `ModelRuntime` as the single source of truth), `auth.json` credentials, and
//! Tau's own `llama-auth.json` router key storage.

use std::{collections::BTreeMap, fs, path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};
use tauri::Manager;

use crate::pi;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AuthProviderStatus {
	pub(super) provider: String,
	pub(super) has_key: bool,
	pub(super) kind: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PiProviderInfo {
	/// Provider id as pi knows it (built-in SDK catalog, models.json key, or
	/// auth.json key).
	pub(super) id: String,
	/// True when the provider ships with pi's built-in model catalog; false
	/// for custom providers (models.json) or extension-registered ones.
	pub(super) known: bool,
	/// True when pi-ai ships an OAuth login flow for this provider (derived
	/// directly from the pi SDK's `ModelRuntime` metadata).
	pub(super) oauth: bool,
}

/// Process-lifetime cache of built-in `(provider_id, supports_oauth)` pairs
/// queried from the Agent Daemon's `providers.list` RPC. The built-in catalog
/// never changes during an app run, so caching makes Settings → Providers
/// instant after the first query.
static BUILTIN_PROVIDERS_CACHE: Mutex<Option<Vec<(String, bool)>>> = Mutex::new(None);

fn auth_file_path() -> PathBuf {
	pi::agent_dir().join("auth.json")
}

/// Parse `{ providers: [{ id, oauth }] }` returned by `sidecar.mjs`'s
/// `providers.list` method.
pub(super) fn parse_sdk_providers(v: &serde_json::Value) -> Vec<(String, bool)> {
	let Some(arr) = v.get("providers").and_then(|p| p.as_array()) else {
		return Vec::new();
	};
	let mut out: Vec<(String, bool)> = arr
		.iter()
		.filter_map(|item| {
			let id = item
				.get("id")
				.and_then(|x| x.as_str())
				.map(str::trim)
				.filter(|s| !s.is_empty())?;
			let oauth = item.get("oauth").and_then(|x| x.as_bool()).unwrap_or(false);
			Some((id.to_string(), oauth))
		})
		.collect();
	out.sort_by(|a, b| a.0.cmp(&b.0));
	out.dedup_by(|a, b| a.0 == b.0);
	out
}

/// Built-in `(provider_id, oauth)` list from the pi SDK daemon.
/// Errors (e.g. missing vendored runtime or daemon still warming) are not
/// cached so a later call retries once the daemon is ready.
pub(super) fn builtin_providers_catalog() -> Vec<(String, bool)> {
	{
		let guard = BUILTIN_PROVIDERS_CACHE
			.lock()
			.unwrap_or_else(|e| e.into_inner());
		if let Some(cached) = guard.as_ref() {
			return cached.clone();
		}
	}
	#[cfg(test)]
	{
		Vec::new()
	}
	#[cfg(not(test))]
	{
		let Ok(value) = crate::sidecar::providers_list() else {
			return Vec::new();
		};
		let parsed = parse_sdk_providers(&value);
		if !parsed.is_empty() {
			let mut guard = BUILTIN_PROVIDERS_CACHE
				.lock()
				.unwrap_or_else(|e| e.into_inner());
			*guard = Some(parsed.clone());
		}
		parsed
	}
}

pub(super) fn is_builtin_provider(id: &str) -> bool {
	builtin_providers_catalog()
		.iter()
		.any(|(builtin_id, _)| builtin_id == id)
}

#[cfg(test)]
pub(super) fn set_test_builtin_providers(entries: Option<Vec<(String, bool)>>) {
	let mut guard = BUILTIN_PROVIDERS_CACHE
		.lock()
		.unwrap_or_else(|e| e.into_inner());
	*guard = entries;
}

/// Merge built-in SDK providers with custom `models.json` keys and `auth.json`
/// credential keys.
pub(super) fn merge_provider_infos(
	builtin: &[(String, bool)],
	custom_ids: Vec<String>,
	auth_ids: Vec<String>,
) -> Vec<PiProviderInfo> {
	// Value is `(known, oauth)`.
	let mut merged: BTreeMap<String, (bool, bool)> = BTreeMap::new();
	for (id, oauth) in builtin {
		merged.insert(id.clone(), (true, *oauth));
	}
	for id in custom_ids.into_iter().chain(auth_ids) {
		merged.entry(id).or_insert((false, false));
	}
	merged
		.into_iter()
		.map(|(id, (known, oauth))| PiProviderInfo { id, known, oauth })
		.collect()
}

fn pi_providers_inner() -> Result<Vec<PiProviderInfo>, String> {
	let builtin = builtin_providers_catalog();

	let mut custom: Vec<String> = Vec::new();
	if let Ok(raw) = fs::read_to_string(pi::agent_dir().join("models.json")) {
		if let Ok(v) = serde_json::from_str::<serde_json::Value>(&raw) {
			if let Some(map) = v.get("providers").and_then(|p| p.as_object()) {
				custom.extend(map.keys().cloned());
			}
		}
	}

	let auth_ids: Vec<String> = read_auth_map().keys().cloned().collect();
	Ok(merge_provider_infos(&builtin, custom, auth_ids))
}

/// All provider ids pi can configure, in one list: the built-in catalog
/// reported by the pi SDK daemon (with live OAuth capability flags), plus
/// custom providers from models.json, plus any provider that already has a
/// stored credential in auth.json.
#[tauri::command]
pub async fn pi_providers() -> Result<Vec<PiProviderInfo>, String> {
	tauri::async_runtime::spawn_blocking(pi_providers_inner)
		.await
		.map_err(|e| e.to_string())?
}

/// Serializes read-modify-write updates so concurrent key edits can't clobber
/// each other (write_auth_map is an atomic tmp+rename, but the read+write pair
/// still needs mutual exclusion).
static AUTH_MUTEX: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn read_auth_map_strict() -> Result<serde_json::Map<String, serde_json::Value>, String> {
	let path = auth_file_path();
	match fs::read_to_string(&path) {
		Ok(raw) => {
			let v: serde_json::Value = serde_json::from_str(&raw)
				.map_err(|e| format!("auth.json is corrupted ({e}); refusing to overwrite"))?;
			v.as_object()
				.cloned()
				.ok_or_else(|| "auth.json root must be an object; refusing to overwrite".into())
		}
		Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(serde_json::Map::new()),
		Err(e) => Err(format!("failed to read auth.json: {e}")),
	}
}

fn read_auth_map() -> serde_json::Map<String, serde_json::Value> {
	read_auth_map_strict().unwrap_or_default()
}

fn write_auth_map(map: &serde_json::Map<String, serde_json::Value>) -> Result<(), String> {
	let path = auth_file_path();
	let raw = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
	pi::write_atomic(&path, raw.as_bytes(), true)
}

#[tauri::command]
pub async fn pi_auth_status() -> Result<Vec<AuthProviderStatus>, String> {
	pi::run_blocking(|| {
		let map = read_auth_map();
		Ok(map
			.iter()
			.map(|(provider, value)| {
				let kind = value
					.get("type")
					.and_then(|v| v.as_str())
					.unwrap_or("api_key")
					.to_string();
				// API-key entries store the secret under `key`; OAuth entries store
				// tokens under `access`/`refresh`. Either counts as configured.
				let has_key = value
					.get("key")
					.map(|v| v.as_str().is_some_and(|s| !s.is_empty()))
					.unwrap_or(false)
					|| value
						.get("access")
						.map(|v| v.as_str().is_some_and(|s| !s.is_empty()))
						.unwrap_or(false);
				AuthProviderStatus {
					provider: provider.clone(),
					has_key,
					kind,
				}
			})
			.collect())
	})
	.await
}

#[tauri::command]
pub async fn pi_auth_set_key(provider: String, key: String) -> Result<(), String> {
	let provider = provider.trim().to_string();
	let key = key.trim().to_string();
	if provider.is_empty() || key.is_empty() {
		return Err("provider and key must not be empty".into());
	}
	pi::run_blocking(move || {
		let _guard = AUTH_MUTEX
			.lock()
			.map_err(|e| format!("auth lock poisoned: {e}"))?;
		let path = auth_file_path();
		pi::with_pi_file_lock(&path, || {
			let mut map = read_auth_map_strict()?;
			map.insert(
				provider,
				serde_json::json!({ "type": "api_key", "key": key }),
			);
			write_auth_map(&map)
		})
	})
	.await
}

#[tauri::command]
pub async fn pi_auth_remove(provider: String) -> Result<(), String> {
	let provider = provider.trim().to_string();
	pi::run_blocking(move || {
		let _guard = AUTH_MUTEX
			.lock()
			.map_err(|e| format!("auth lock poisoned: {e}"))?;
		let path = auth_file_path();
		pi::with_pi_file_lock(&path, || {
			let mut map = read_auth_map_strict()?;
			map.remove(&provider);
			write_auth_map(&map)
		})
	})
	.await
}

// ---------------------------------------------------------------------------
// llama.cpp router key (settings → /llama)
// ---------------------------------------------------------------------------

static LLAMA_KEY_MUTEX: std::sync::Mutex<()> = std::sync::Mutex::new(());

fn llama_key_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
	let dir = app
		.path()
		.app_config_dir()
		.map_err(|e| format!("app config dir unavailable: {e}"))?;
	Ok(dir.join("llama-auth.json"))
}

/// The stored router key, or None. Used by the `pi_llama_*` curl calls; the
/// key never travels back to the webview.
pub(crate) fn stored_llama_key(app: &tauri::AppHandle) -> Option<String> {
	let path = llama_key_path(app).ok()?;
	let raw = fs::read_to_string(path).ok()?;
	let v: serde_json::Value = serde_json::from_str(&raw).ok()?;
	let key = v.get("key")?.as_str()?.trim().to_string();
	(!key.is_empty()).then_some(key)
}

/// Save (Some) or clear (None/empty) the llama.cpp router key.
#[tauri::command]
pub async fn pi_llama_set_key(app: tauri::AppHandle, key: Option<String>) -> Result<(), String> {
	pi::run_blocking(move || {
		let path = llama_key_path(&app)?;
		let _guard = LLAMA_KEY_MUTEX
			.lock()
			.map_err(|e| format!("llama key lock poisoned: {e}"))?;
		let key = key.map(|k| k.trim().to_string()).unwrap_or_default();
		if key.is_empty() {
			let _ = fs::remove_file(&path);
			return Ok(());
		}
		let raw = serde_json::json!({ "key": key }).to_string();
		pi::write_atomic(&path, raw.as_bytes(), true)
	})
	.await
}

/// Whether a router key is stored (the value itself never leaves the backend).
#[tauri::command]
pub async fn pi_llama_has_key(app: tauri::AppHandle) -> Result<bool, String> {
	pi::run_blocking(move || Ok(stored_llama_key(&app).is_some())).await
}
