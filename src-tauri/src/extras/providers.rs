//! `models.json` custom provider CRUD and per-provider model listing / overrides.
//! Built-in catalog models are fetched from the Node Agent Daemon's pi SDK
//! (`providers.models`) rather than sniffing `node_modules` JSON internals.

use std::{collections::HashMap, fs, path::PathBuf, sync::Mutex};

use serde::{Deserialize, Serialize};

use super::auth::is_builtin_provider;
use crate::pi;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomProviderEntry {
	/// Provider id (the `providers` map key in models.json).
	pub(super) id: String,
	/// Raw provider config JSON (baseUrl/api/models/compat/...). The GUI edits
	/// the fields it knows and passes unknown ones through untouched.
	pub(super) config: serde_json::Value,
}

fn models_file_path() -> PathBuf {
	pi::agent_dir().join("models.json")
}

/// Serializes models.json read-modify-write updates across threads AND
/// across external pi / sidecar processes via `<models.json>.lock`.
static MODELS_MUTEX: Mutex<()> = Mutex::new(());

fn with_models_lock<T>(f: impl FnOnce() -> Result<T, String>) -> Result<T, String> {
	let _guard = MODELS_MUTEX
		.lock()
		.map_err(|e| format!("models lock poisoned: {e}"))?;
	let path = models_file_path();
	pi::with_pi_file_lock(&path, f)
}

/// Per-provider cache of built-in catalog models returned by the SDK daemon.
static BUILTIN_MODELS_CACHE: Mutex<Option<HashMap<String, Vec<ProviderModelEntry>>>> =
	Mutex::new(None);

/// Reads models.json as a JSON object. A missing file yields an empty object;
/// a malformed file is an error so a bad edit never gets clobbered.
pub(super) fn read_models_doc() -> Result<serde_json::Map<String, serde_json::Value>, String> {
	let path = models_file_path();
	let Ok(raw) = fs::read_to_string(&path) else {
		return Ok(serde_json::Map::new());
	};
	let value: serde_json::Value =
		serde_json::from_str(&raw).map_err(|e| format!("models.json is not valid JSON: {e}"))?;
	value
		.as_object()
		.cloned()
		.ok_or_else(|| "models.json root must be an object".to_string())
}

fn write_models_doc(doc: &serde_json::Map<String, serde_json::Value>) -> Result<(), String> {
	let path = models_file_path();
	let raw = serde_json::to_string_pretty(doc).map_err(|e| e.to_string())?;
	pi::write_atomic(&path, raw.as_bytes(), false)
}

#[tauri::command]
pub async fn pi_custom_providers() -> Result<Vec<CustomProviderEntry>, String> {
	pi::run_blocking(|| {
		let doc = read_models_doc()?;
		let mut out: Vec<CustomProviderEntry> = doc
			.get("providers")
			.and_then(|p| p.as_object())
			.map(|map| {
				map.iter()
					.map(|(id, config)| CustomProviderEntry {
						id: id.clone(),
						config: config.clone(),
					})
					.collect()
			})
			.unwrap_or_default();
		out.sort_by(|a, b| a.id.cmp(&b.id));
		Ok(out)
	})
	.await
}

/// Provider id rules shared by every models.json write path.
fn validate_provider_id(id: &str) -> Result<(), String> {
	if id.is_empty() {
		return Err("provider id must not be empty".into());
	}
	let valid = id.chars().enumerate().all(|(i, c)| {
		c.is_ascii_lowercase() || c.is_ascii_digit() || (i > 0 && (c == '-' || c == '_'))
	});
	if !valid {
		return Err(
			"provider id may only contain lowercase letters, digits, '-' and '_' (not leading)"
				.into(),
		);
	}
	Ok(())
}

/// Every model entry in a `models` array needs a non-empty id.
fn validate_model_ids(models: &serde_json::Value) -> Result<(), String> {
	let arr = models
		.as_array()
		.ok_or("provider 'models' must be an array")?;
	for model in arr {
		let mid = model.get("id").and_then(|v| v.as_str()).unwrap_or("");
		if mid.trim().is_empty() {
			return Err("every model requires a non-empty id".into());
		}
	}
	Ok(())
}

/// Validates a custom provider entry before it lands in models.json. Built-in
/// catalog ids are allowed: the entry then acts as a partial overlay (extra
/// models, metadata overrides, credentials) merged onto the built-in
/// provider, so any single meaningful key is enough. Custom ids describe a
/// whole provider and still need a baseUrl plus at least one model.
fn validate_custom_provider(id: &str, config: &serde_json::Value) -> Result<(), String> {
	validate_provider_id(id)?;
	let obj = config
		.as_object()
		.ok_or("provider config must be an object")?;
	if is_builtin_provider(id) {
		const OVERLAY_KEYS: &[&str] = &[
			"models",
			"baseUrl",
			"headers",
			"compat",
			"modelOverrides",
			"classifierModelOverrides",
			"imageModelOverrides",
			"apiKey",
			"oauth",
			"authHeader",
		];
		if !OVERLAY_KEYS.iter().any(|k| obj.contains_key(*k)) {
			return Err(
				"provider config requires at least one of: models, baseUrl, headers, compat, \
				 modelOverrides, classifierModelOverrides, imageModelOverrides, apiKey, oauth, authHeader"
					.into(),
			);
		}
		if let Some(models) = obj.get("models") {
			validate_model_ids(models)?;
		}
		return Ok(());
	}
	let base_url_ok = obj
		.get("baseUrl")
		.and_then(|v| v.as_str())
		.is_some_and(|s| !s.trim().is_empty());
	if !base_url_ok {
		return Err("provider config requires a non-empty baseUrl".into());
	}
	let models = obj
		.get("models")
		.filter(|m| m.as_array().is_some_and(|a| !a.is_empty()))
		.ok_or("provider config requires at least one model")?;
	validate_model_ids(models)
}

fn pi_upsert_custom_provider_inner(id: String, config: serde_json::Value) -> Result<(), String> {
	let id = id.trim().to_string();
	validate_custom_provider(&id, &config)?;
	with_models_lock(|| {
		let mut doc = read_models_doc()?;
		let providers = doc
			.entry("providers".to_string())
			.or_insert_with(|| serde_json::json!({}));
		let map = providers
			.as_object_mut()
			.ok_or("models.json 'providers' must be an object")?;
		map.insert(id, config);
		write_models_doc(&doc)
	})
}

#[tauri::command]
pub async fn pi_upsert_custom_provider(
	id: String,
	config: serde_json::Value,
) -> Result<(), String> {
	tauri::async_runtime::spawn_blocking(move || pi_upsert_custom_provider_inner(id, config))
		.await
		.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn pi_remove_custom_provider(id: String) -> Result<(), String> {
	pi::run_blocking(move || {
		with_models_lock(|| {
			let mut doc = read_models_doc()?;
			if let Some(map) = doc.get_mut("providers").and_then(|p| p.as_object_mut()) {
				map.remove(&id);
			}
			write_models_doc(&doc)
		})
	})
	.await
}

// ---------------------------------------------------------------------------
// Provider model listing / per-model editing (SDK catalog + models.json overlay)
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProviderModelEntry {
	pub(super) id: String,
	pub(super) name: String,
	pub(super) reasoning: bool,
	/// True when the model's `input` list contains "image".
	pub(super) image: bool,
	pub(super) context_window: u64,
	pub(super) max_tokens: u64,
	/// From the models.json `models` array (user-defined), not the catalog.
	pub(super) custom: bool,
	/// A `modelOverrides` patch exists for this model id.
	pub(super) overridden: bool,
}

/// Display fields extracted from an SDK or models.json model object.
/// Returns None when the entry has no usable id.
fn model_entry(v: &serde_json::Value, custom: bool) -> Option<ProviderModelEntry> {
	let id = v
		.get("id")
		.and_then(|x| x.as_str())
		.filter(|s| !s.is_empty())?;
	let image = v.get("image").and_then(|x| x.as_bool()).unwrap_or_else(|| {
		v.get("input")
			.and_then(|x| x.as_array())
			.is_some_and(|a| a.iter().any(|i| i.as_str() == Some("image")))
	});
	Some(ProviderModelEntry {
		id: id.to_string(),
		name: v
			.get("name")
			.and_then(|x| x.as_str())
			.unwrap_or(id)
			.to_string(),
		reasoning: v
			.get("reasoning")
			.and_then(|x| x.as_bool())
			.unwrap_or(false),
		image,
		context_window: v.get("contextWindow").and_then(|x| x.as_u64()).unwrap_or(0),
		max_tokens: v.get("maxTokens").and_then(|x| x.as_u64()).unwrap_or(0),
		custom,
		overridden: false,
	})
}

/// Parse `{ models: [...] }` returned by `sidecar.mjs`'s `providers.models` RPC.
pub(super) fn sdk_model_entries(value: &serde_json::Value) -> Vec<ProviderModelEntry> {
	let Some(arr) = value.get("models").and_then(|m| m.as_array()) else {
		return Vec::new();
	};
	arr.iter().filter_map(|m| model_entry(m, false)).collect()
}

fn builtin_models_for_provider(provider: &str) -> Vec<ProviderModelEntry> {
	{
		let guard = BUILTIN_MODELS_CACHE
			.lock()
			.unwrap_or_else(|e| e.into_inner());
		if let Some(cached) = guard.as_ref().and_then(|m| m.get(provider)) {
			return cached.clone();
		}
	}
	#[cfg(test)]
	{
		Vec::new()
	}
	#[cfg(not(test))]
	{
		if !is_builtin_provider(provider) {
			return Vec::new();
		}
		let Ok(value) = crate::sidecar::providers_models(provider) else {
			return Vec::new();
		};
		let entries = sdk_model_entries(&value);
		if !entries.is_empty() {
			let mut guard = BUILTIN_MODELS_CACHE
				.lock()
				.unwrap_or_else(|e| e.into_inner());
			guard
				.get_or_insert_with(HashMap::new)
				.insert(provider.to_string(), entries.clone());
		}
		entries
	}
}

/// Overlays one models.json provider entry onto the catalog-derived list:
/// `models` upserts by id (replacing the display values and flipping the
/// custom flag), then `modelOverrides` patches name/reasoning/context limits
/// in place. Overrides referencing unknown model ids are ignored — there is
/// nothing to display them on.
pub(super) fn apply_models_json(
	entries: &mut Vec<ProviderModelEntry>,
	entry: Option<&serde_json::Value>,
) {
	let Some(obj) = entry.and_then(|e| e.as_object()) else {
		return;
	};
	if let Some(models) = obj.get("models").and_then(|m| m.as_array()) {
		for model in models {
			let Some(custom) = model_entry(model, true) else {
				continue;
			};
			match entries.iter_mut().find(|e| e.id == custom.id) {
				Some(slot) => *slot = custom,
				None => entries.push(custom),
			}
		}
	}
	if let Some(overrides) = obj.get("modelOverrides").and_then(|o| o.as_object()) {
		for (id, patch) in overrides {
			let Some(slot) = entries.iter_mut().find(|e| &e.id == id) else {
				continue;
			};
			slot.overridden = true;
			let Some(p) = patch.as_object() else {
				continue;
			};
			if let Some(name) = p.get("name").and_then(|v| v.as_str()) {
				slot.name = name.to_string();
			}
			if let Some(r) = p.get("reasoning").and_then(|v| v.as_bool()) {
				slot.reasoning = r;
			}
			if let Some(arr) = p.get("input").and_then(|v| v.as_array()) {
				slot.image = arr.iter().any(|i| i.as_str() == Some("image"));
			}
			if let Some(cw) = p.get("contextWindow").and_then(|v| v.as_u64()) {
				slot.context_window = cw;
			}
			if let Some(mt) = p.get("maxTokens").and_then(|v| v.as_u64()) {
				slot.max_tokens = mt;
			}
		}
	}
}

fn pi_provider_models_inner(provider: String) -> Result<Vec<ProviderModelEntry>, String> {
	let provider = provider.trim().to_string();
	validate_provider_id(&provider)?;
	let mut entries = builtin_models_for_provider(&provider);
	let doc = read_models_doc()?;
	let entry = doc
		.get("providers")
		.and_then(|p| p.as_object())
		.and_then(|m| m.get(&provider));
	apply_models_json(&mut entries, entry);
	Ok(entries)
}

/// Effective model list for one provider: built-in SDK catalog entries
/// overlaid with the provider's models.json `models` / `modelOverrides`.
#[tauri::command]
pub async fn pi_provider_models(provider: String) -> Result<Vec<ProviderModelEntry>, String> {
	tauri::async_runtime::spawn_blocking(move || pi_provider_models_inner(provider))
		.await
		.map_err(|e| e.to_string())?
}

fn merge_or_strip_nulls(
	target: &mut serde_json::Map<String, serde_json::Value>,
	incoming: &serde_json::Map<String, serde_json::Value>,
) {
	for (k, v) in incoming {
		if v.is_null() {
			target.remove(k);
		} else {
			target.insert(k.clone(), v.clone());
		}
	}
}

fn strip_null_fields(obj: &mut serde_json::Map<String, serde_json::Value>) {
	obj.retain(|_, v| !v.is_null());
}

/// Upserts one model into `providers[provider].models` by id. Only the
/// `models` array is touched; every other key of the provider entry
/// (apiKey/baseUrl/compat/headers/...) passes through untouched.
#[tauri::command]
pub async fn pi_provider_model_upsert(
	provider: String,
	model: serde_json::Value,
) -> Result<(), String> {
	pi::run_blocking(move || {
		let provider = provider.trim().to_string();
		validate_provider_id(&provider)?;
		{
			let obj = model.as_object().ok_or("model must be an object")?;
			let id = obj.get("id").and_then(|v| v.as_str()).unwrap_or("");
			if id.trim().is_empty() {
				return Err("model id must not be empty".into());
			}
			for key in ["contextWindow", "maxTokens"] {
				if let Some(v) = obj.get(key).filter(|v| !v.is_null()) {
					if v.as_u64().is_none_or(|n| n == 0) {
						return Err(format!("model {key} must be a positive integer"));
					}
				}
			}
		}
		with_models_lock(|| {
			let mut doc = read_models_doc()?;
			let providers = doc
				.entry("providers".to_string())
				.or_insert_with(|| serde_json::json!({}));
			let map = providers
				.as_object_mut()
				.ok_or("models.json 'providers' must be an object")?;
			let model_id = model
				.get("id")
				.and_then(|v| v.as_str())
				.map(str::trim)
				.unwrap_or("")
				.to_string();
			let mut model = model;
			if let Some(obj) = model.as_object_mut() {
				obj.insert(
					"id".to_string(),
					serde_json::Value::String(model_id.clone()),
				);
			}
			let entry = map.entry(provider).or_insert_with(|| serde_json::json!({}));
			let entry_obj = entry
				.as_object_mut()
				.ok_or("provider entry must be an object")?;
			let models = entry_obj
				.entry("models".to_string())
				.or_insert_with(|| serde_json::json!([]));
			let arr = models
				.as_array_mut()
				.ok_or("provider 'models' must be an array")?;
			match arr
				.iter_mut()
				.find(|m| m.get("id").and_then(|v| v.as_str()) == Some(model_id.as_str()))
			{
				Some(slot) => {
					// Merge into the existing object so hand-written fields
					// (api, baseUrl, headers, cost, compat, ...) survive edits,
					// while null values clear form-managed optional fields.
					if let (Some(existing), Some(incoming)) =
						(slot.as_object_mut(), model.as_object())
					{
						merge_or_strip_nulls(existing, incoming);
					} else {
						if let Some(obj) = model.as_object_mut() {
							strip_null_fields(obj);
						}
						*slot = model;
					}
				}
				None => {
					if let Some(obj) = model.as_object_mut() {
						strip_null_fields(obj);
					}
					arr.push(model);
				}
			}
			write_models_doc(&doc)
		})
	})
	.await
}

/// Removes one model from `providers[provider].models`. A provider entry left
/// as an empty object is dropped from `providers` entirely.
#[tauri::command]
pub async fn pi_provider_model_remove(provider: String, model_id: String) -> Result<(), String> {
	pi::run_blocking(move || {
		let provider = provider.trim().to_string();
		let model_id = model_id.trim().to_string();
		with_models_lock(|| {
			let mut doc = read_models_doc()?;
			if let Some(map) = doc.get_mut("providers").and_then(|p| p.as_object_mut()) {
				let mut drop_entry = false;
				if let Some(entry) = map.get_mut(&provider).and_then(|e| e.as_object_mut()) {
					if let Some(models) = entry.get_mut("models").and_then(|m| m.as_array_mut()) {
						models.retain(|m| {
							m.get("id").and_then(|v| v.as_str()) != Some(model_id.as_str())
						});
						if models.is_empty() {
							entry.remove("models");
						}
					}
					drop_entry = entry.is_empty();
				}
				if drop_entry {
					map.remove(&provider);
				}
			}
			write_models_doc(&doc)
		})
	})
	.await
}

/// Writes `providers[provider].modelOverrides[modelId] = patch`. An empty
/// patch object is the same as removing the override.
#[tauri::command]
pub async fn pi_provider_model_override_upsert(
	provider: String,
	model_id: String,
	patch: serde_json::Value,
) -> Result<(), String> {
	pi::run_blocking(move || {
		let provider = provider.trim().to_string();
		validate_provider_id(&provider)?;
		let model_id = model_id.trim().to_string();
		if model_id.is_empty() {
			return Err("model id must not be empty".into());
		}
		let patch_obj = patch
			.as_object()
			.ok_or("override patch must be an object")?;
		if patch_obj.is_empty() {
			return pi_provider_model_override_remove_inner(provider, model_id);
		}
		for key in ["contextWindow", "maxTokens"] {
			if let Some(v) = patch_obj.get(key).filter(|v| !v.is_null()) {
				if v.as_u64().is_none_or(|n| n == 0) {
					return Err(format!("override {key} must be a positive integer"));
				}
			}
		}
		with_models_lock(|| {
			let mut doc = read_models_doc()?;
			let providers = doc
				.entry("providers".to_string())
				.or_insert_with(|| serde_json::json!({}));
			let map = providers
				.as_object_mut()
				.ok_or("models.json 'providers' must be an object")?;
			let entry = map
				.entry(provider.clone())
				.or_insert_with(|| serde_json::json!({}));
			let entry_obj = entry
				.as_object_mut()
				.ok_or("provider entry must be an object")?;
			let overrides = entry_obj
				.entry("modelOverrides".to_string())
				.or_insert_with(|| serde_json::json!({}));
			let obj = overrides
				.as_object_mut()
				.ok_or("provider 'modelOverrides' must be an object")?;
			let mut emptied_override = false;
			if let (Some(existing), Some(incoming)) = (
				obj.get_mut(&model_id).and_then(|v| v.as_object_mut()),
				patch.as_object(),
			) {
				merge_or_strip_nulls(existing, incoming);
				emptied_override = existing.is_empty();
			} else {
				let mut clean_patch = patch;
				if let Some(p_obj) = clean_patch.as_object_mut() {
					strip_null_fields(p_obj);
					emptied_override = p_obj.is_empty();
				}
				if !emptied_override {
					obj.insert(model_id.clone(), clean_patch);
				}
			}
			if emptied_override {
				obj.remove(&model_id);
				if obj.is_empty() {
					entry_obj.remove("modelOverrides");
				}
				if entry_obj.is_empty() {
					map.remove(&provider);
				}
			}
			write_models_doc(&doc)
		})
	})
	.await
}

/// Deletes `providers[provider].modelOverrides[modelId]`; an emptied
/// `modelOverrides` map and an emptied provider entry are cleaned up too.
#[tauri::command]
pub async fn pi_provider_model_override_remove(
	provider: String,
	model_id: String,
) -> Result<(), String> {
	pi::run_blocking(move || pi_provider_model_override_remove_inner(provider, model_id)).await
}

fn pi_provider_model_override_remove_inner(
	provider: String,
	model_id: String,
) -> Result<(), String> {
	let provider = provider.trim().to_string();
	let model_id = model_id.trim().to_string();
	with_models_lock(|| {
		let mut doc = read_models_doc()?;
		if let Some(map) = doc.get_mut("providers").and_then(|p| p.as_object_mut()) {
			let mut drop_entry = false;
			if let Some(entry) = map.get_mut(&provider).and_then(|e| e.as_object_mut()) {
				let mut drop_key = false;
				if let Some(overrides) = entry
					.get_mut("modelOverrides")
					.and_then(|o| o.as_object_mut())
				{
					overrides.remove(&model_id);
					drop_key = overrides.is_empty();
				}
				if drop_key {
					entry.remove("modelOverrides");
				}
				drop_entry = entry.is_empty();
			}
			if drop_entry {
				map.remove(&provider);
			}
		}
		write_models_doc(&doc)
	})
}
