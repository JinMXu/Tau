//! MCP server config management for Pi's built-in MCP extension (with read-only
//! compatibility for legacy shared `mcp.json` layers).

use std::{
	fs,
	path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use crate::pi;

/// One MCP server as the GUI sees it: the effective config merged across all
/// config layers, plus where the top definition lives.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct McpServerEntry {
	pub(super) name: String,
	/// Effective per-field merged config (highest-precedence layer wins).
	pub(super) config: serde_json::Value,
	pub(super) disabled: bool,
	/// Layer id of the highest-precedence file defining this server.
	pub(super) source: String,
	/// Absolute path of that source file (display / reveal).
	pub(super) source_path: String,
	/// True when the top layer is one the GUI writes to in place
	/// (pi-global ~/.pi/agent/mcp.json or pi-project <project>/.pi/mcp.json).
	pub(super) editable: bool,
	/// True when the server is present in a file Pi's built-in MCP extension
	/// actually loads (`pi-global` or `pi-project`); false when it only exists
	/// in external shared layers (`.mcp.json`, `~/.agents/mcp.json`, etc.).
	pub(super) active_in_pi: bool,
	/// Inferred transport: "stdio" | "http" | "socket".
	pub(super) transport: String,
}

/// One config layer, in precedence order (low → high).
struct McpLayer {
	id: &'static str,
	path: PathBuf,
	/// Layers the GUI may edit/delete entries in directly.
	editable: bool,
}

fn mcp_layers(project: Option<&str>) -> Vec<McpLayer> {
	let home = dirs_home();
	let agent = pi::agent_dir().join("mcp.json");
	let mut layers: Vec<McpLayer> = Vec::new();
	let mut push = |id: &'static str, path: PathBuf, editable: bool| {
		// Upgrade if a higher-precedence editable layer shares the exact same
		// file (e.g. PI_AGENT_DIR == ~/.agents), so pi-global is never lost.
		if let Some(existing) = layers.iter_mut().find(|l: &&mut McpLayer| l.path == path) {
			if editable {
				existing.id = id;
				existing.editable = true;
			}
			return;
		}
		layers.push(McpLayer { id, path, editable });
	};
	if let Some(home) = home.as_ref() {
		push(
			"shared-global",
			home.join(".config").join("mcp").join("mcp.json"),
			false,
		);
		push(
			"agents-global",
			home.join(".agents").join("mcp.json"),
			false,
		);
		push(
			"agents-nested-global",
			home.join(".agents").join("mcp").join("mcp.json"),
			false,
		);
	}
	push("pi-global", agent, true);
	if let Some(project) = project.filter(|p| !p.trim().is_empty()) {
		let root = PathBuf::from(project);
		push("shared-project", root.join(".mcp.json"), false);
		push("pi-project", root.join(".pi").join("mcp.json"), true);
	}
	layers
}

fn dirs_home() -> Option<PathBuf> {
	std::env::var_os("USERPROFILE")
		.map(PathBuf::from)
		.or_else(|| std::env::var_os("HOME").map(PathBuf::from))
}

/// Serializes mcp.json read-modify-write updates (same rationale as
/// MODELS_MUTEX).
static MCP_MUTEX: std::sync::Mutex<()> = std::sync::Mutex::new(());

/// Reads one layer file's `mcpServers` map. Missing file → empty; malformed
/// file → error (never clobber a hand-edited file on write).
fn read_mcp_servers(path: &Path) -> Result<serde_json::Map<String, serde_json::Value>, String> {
	let Ok(raw) = fs::read_to_string(path) else {
		return Ok(serde_json::Map::new());
	};
	let value: serde_json::Value = serde_json::from_str(&raw)
		.map_err(|e| format!("{} is not valid JSON: {e}", path.display()))?;
	let obj = value
		.as_object()
		.ok_or_else(|| format!("{} root must be an object", path.display()))?;
	// The adapter accepts both `mcpServers` and `mcp-servers`.
	let servers = obj.get("mcpServers").or_else(|| obj.get("mcp-servers"));
	match servers {
		Some(serde_json::Value::Object(map)) => Ok(map.clone()),
		Some(_) => Err(format!("{} 'mcpServers' must be an object", path.display())),
		None => Ok(serde_json::Map::new()),
	}
}

/// Read-modify-write one layer file, preserving unknown top-level keys
/// (settings, imports, ...).
fn update_mcp_file(
	path: &Path,
	f: impl FnOnce(&mut serde_json::Map<String, serde_json::Value>) -> Result<(), String>,
) -> Result<(), String> {
	pi::with_pi_file_lock(path, || {
		let mut doc: serde_json::Map<String, serde_json::Value> = match fs::read_to_string(path) {
			Ok(raw) => {
				let value: serde_json::Value = serde_json::from_str(&raw)
					.map_err(|e| format!("{} is not valid JSON: {e}", path.display()))?;
				value
					.as_object()
					.cloned()
					.ok_or_else(|| format!("{} root must be an object", path.display()))?
			}
			Err(_) => serde_json::Map::new(),
		};
		// Keep the key style the file already uses.
		let key = if doc.contains_key("mcp-servers") && !doc.contains_key("mcpServers") {
			"mcp-servers"
		} else {
			"mcpServers"
		};
		let servers = doc
			.entry(key.to_string())
			.or_insert_with(|| serde_json::json!({}));
		let map = servers
			.as_object_mut()
			.ok_or_else(|| format!("{} '{key}' must be an object", path.display()))?;
		f(map)?;
		if map.is_empty() {
			doc.remove(key);
		}
		let raw = serde_json::to_string_pretty(&doc).map_err(|e| e.to_string())?;
		pi::write_atomic(path, raw.as_bytes(), false)
	})
}

fn mcp_transport(config: &serde_json::Value) -> &'static str {
	let obj = config.as_object();
	if obj.is_some_and(|o| o.get("socket").and_then(|v| v.as_str()).is_some()) {
		"socket"
	} else if obj.is_some_and(|o| o.get("url").and_then(|v| v.as_str()).is_some()) {
		"http"
	} else {
		"stdio"
	}
}

/// Returns true when an entry is disabled under either Pi's native `enabled: false`
/// schema or the legacy `pi-mcp-adapter` `disabled: true` flag.
fn is_entry_disabled(config: &serde_json::Map<String, serde_json::Value>) -> bool {
	if let Some(enabled) = config.get("enabled").and_then(|v| v.as_bool()) {
		return !enabled;
	}
	config
		.get("disabled")
		.and_then(|v| v.as_bool())
		.unwrap_or(false)
}

fn merge_server_fields(
	target: &mut serde_json::Map<String, serde_json::Value>,
	overlay: &serde_json::Map<String, serde_json::Value>,
) {
	// If an upper layer switches between native `enabled` and legacy `disabled`,
	// clear the inherited opposing key so the higher layer wins cleanly.
	if overlay.contains_key("enabled") {
		target.remove("disabled");
	}
	if overlay.contains_key("disabled") {
		target.remove("enabled");
	}
	for (k, v) in overlay {
		target.insert(k.clone(), v.clone());
	}
}

fn has_transport_field(obj: &serde_json::Map<String, serde_json::Value>) -> bool {
	["command", "url", "socket"].into_iter().any(|k| {
		obj.get(k)
			.and_then(|v| v.as_str())
			.is_some_and(|s| !s.trim().is_empty())
	})
}

/// Merges all layers (low → high precedence, per-field shallow merge) and
/// returns the effective server list.
pub(super) fn merged_mcp_servers(project: Option<&str>) -> Result<Vec<McpServerEntry>, String> {
	let mut merged: serde_json::Map<String, serde_json::Value> = serde_json::Map::new();
	// Track which layer last defined each server.
	let mut top: std::collections::HashMap<String, (&'static str, PathBuf, bool)> =
		std::collections::HashMap::new();
	let mut in_pi_layers: std::collections::HashSet<String> = std::collections::HashSet::new();
	for layer in mcp_layers(project) {
		let servers = read_mcp_servers(&layer.path)?;
		for (name, def) in servers {
			let Some(overlay) = def.as_object() else {
				continue;
			};
			if layer.editable {
				in_pi_layers.insert(name.clone());
			}
			let mut next = merged
				.get(&name)
				.and_then(|v| v.as_object())
				.cloned()
				.unwrap_or_default();
			merge_server_fields(&mut next, overlay);
			merged.insert(name.clone(), serde_json::Value::Object(next));
			top.insert(name, (layer.id, layer.path.clone(), layer.editable));
		}
	}
	let mut out: Vec<McpServerEntry> = merged
		.into_iter()
		.filter_map(|(name, config)| {
			let (source, path, editable) = top.get(&name)?;
			let disabled = config.as_object().is_some_and(is_entry_disabled);
			let active_in_pi = in_pi_layers.contains(&name);
			Some(McpServerEntry {
				transport: mcp_transport(&config).to_string(),
				disabled,
				source: source.to_string(),
				source_path: path.display().to_string(),
				editable: *editable,
				active_in_pi,
				name,
				config,
			})
		})
		.collect();
	out.sort_by(|a, b| a.name.cmp(&b.name));
	Ok(out)
}

#[tauri::command]
pub async fn pi_mcp_servers(project: Option<String>) -> Result<Vec<McpServerEntry>, String> {
	crate::pi::run_blocking(move || merged_mcp_servers(project.as_deref())).await
}

fn validate_mcp_server(name: &str, config: &serde_json::Value) -> Result<(), String> {
	if name.trim().is_empty() {
		return Err("server name must not be empty".into());
	}
	let obj = config
		.as_object()
		.ok_or("server config must be an object")?;
	let has_command = obj
		.get("command")
		.and_then(|v| v.as_str())
		.is_some_and(|s| !s.trim().is_empty());
	let has_url = obj
		.get("url")
		.and_then(|v| v.as_str())
		.is_some_and(|s| !s.trim().is_empty());
	let has_socket = obj
		.get("socket")
		.and_then(|v| v.as_str())
		.is_some_and(|s| !s.trim().is_empty());
	if !has_command && !has_url && !has_socket {
		return Err("server config requires a command, url or socket".into());
	}
	Ok(())
}

fn mcp_write_path(scope: &str, project: Option<&str>) -> Result<PathBuf, String> {
	match scope {
		"global" => Ok(pi::agent_dir().join("mcp.json")),
		"project" => {
			let raw = project
				.filter(|p| !p.trim().is_empty())
				.ok_or_else(|| "no project open; cannot write project scope".to_string())?;
			let dir = PathBuf::from(raw);
			// Containment guard: only ever write `.pi/mcp.json` inside a real,
			// existing project directory (Pi's built-in MCP project config).
			if !dir.is_dir() {
				return Err(format!("not a directory: {raw}"));
			}
			let dir = std::fs::canonicalize(&dir)
				.map_err(|e| format!("cannot resolve project directory: {e}"))?;
			Ok(dir.join(".pi").join("mcp.json"))
		}
		_ => Err(format!("unknown scope '{scope}'")),
	}
}

#[tauri::command]
pub async fn pi_mcp_upsert_server(
	scope: String,
	project: Option<String>,
	name: String,
	config: serde_json::Value,
) -> Result<(), String> {
	crate::pi::run_blocking(move || {
		let name = name.trim().to_string();
		validate_mcp_server(&name, &config)?;
		let path = mcp_write_path(&scope, project.as_deref())?;
		let _guard = MCP_MUTEX
			.lock()
			.map_err(|e| format!("mcp lock poisoned: {e}"))?;
		update_mcp_file(&path, |map| {
			map.insert(name, config);
			Ok(())
		})
	})
	.await
}

#[tauri::command]
pub async fn pi_mcp_remove_server(
	scope: String,
	project: Option<String>,
	name: String,
) -> Result<(), String> {
	crate::pi::run_blocking(move || {
		let name = name.trim().to_string();
		let path = mcp_write_path(&scope, project.as_deref())?;
		let _guard = MCP_MUTEX
			.lock()
			.map_err(|e| format!("mcp lock poisoned: {e}"))?;
		update_mcp_file(&path, |map| {
			map.remove(&name);
			Ok(())
		})
	})
	.await
}

/// Enables/disables a server using Pi's native `enabled` flag (cleaning up any
/// legacy `disabled` key). Writes in place when the GUI owns the top layer
/// (`pi-global` or `pi-project`); for read-only shared layers it writes into
/// `pi-global` (for global shared layers) or `<project>/.pi/mcp.json` (for
/// project shared layers, validated via `mcp_write_path`).
#[tauri::command]
pub async fn pi_mcp_set_disabled(
	name: String,
	disabled: bool,
	project: Option<String>,
) -> Result<(), String> {
	crate::pi::run_blocking(move || pi_mcp_set_disabled_inner(name, disabled, project)).await
}

fn pi_mcp_set_disabled_inner(
	name: String,
	disabled: bool,
	project: Option<String>,
) -> Result<(), String> {
	// Validate any project directory up front before walking or creating dirs.
	let valid_project = match project.as_deref().filter(|p| !p.trim().is_empty()) {
		Some(raw) => {
			let _ = mcp_write_path("project", Some(raw))?;
			Some(raw)
		}
		None => None,
	};
	let _guard = MCP_MUTEX
		.lock()
		.map_err(|e| format!("mcp lock poisoned: {e}"))?;
	let layers = mcp_layers(valid_project);
	let mut merged: serde_json::Map<String, serde_json::Value> = serde_json::Map::new();
	let mut top_index: Option<usize> = None;
	let mut disabled_below: Vec<bool> = Vec::new();
	let mut has_pi_global_transport = false;
	for (i, layer) in layers.iter().enumerate() {
		let servers = read_mcp_servers(&layer.path)?;
		if let Some(overlay) = servers.get(&name).and_then(|d| d.as_object()) {
			if layer.id == "pi-global" && has_transport_field(overlay) {
				has_pi_global_transport = true;
			}
			merge_server_fields(&mut merged, overlay);
			top_index = Some(i);
		}
		disabled_below.push(is_entry_disabled(&merged));
	}
	let Some(top_index) = top_index else {
		return Err(format!("MCP server '{name}' not found"));
	};
	let top_layer = &layers[top_index];
	let disabled_below_index = |i: usize| -> bool {
		if i == 0 {
			false
		} else {
			disabled_below[i - 1]
		}
	};
	let (target_path, target_is_global, lower_disabled) = if top_layer.editable {
		(
			top_layer.path.clone(),
			top_layer.id == "pi-global",
			disabled_below_index(top_index),
		)
	} else if top_layer.id == "shared-project" {
		if let Some(pos) = layers.iter().position(|l| l.id == "pi-project") {
			(layers[pos].path.clone(), false, disabled_below_index(pos))
		} else {
			(mcp_write_path("global", None)?, true, false)
		}
	} else if let Some(pos) = layers.iter().position(|l| l.id == "pi-global") {
		(layers[pos].path.clone(), true, disabled_below_index(pos))
	} else {
		(mcp_write_path("global", None)?, true, false)
	};
	// Pi SDK rejects bare `{ "enabled": false }` in `pi-global` outright, and
	// in `pi-project` whenever `pi-global` does not define a base server with
	// the same name. When toggling a server that only lived in an external
	// shared layer, materialize its full merged definition so Pi validates it.
	let requires_full_definition = target_is_global || !has_pi_global_transport;
	update_mcp_file(&target_path, |map| {
		let existing_has_transport = map
			.get(&name)
			.and_then(|e| e.as_object())
			.is_some_and(has_transport_field);
		if disabled {
			let seed = if !existing_has_transport && requires_full_definition {
				serde_json::Value::Object(merged.clone())
			} else {
				serde_json::json!({})
			};
			let entry = map.entry(name.clone()).or_insert(seed);
			let obj = entry
				.as_object_mut()
				.ok_or("server entry must be an object")?;
			if !has_transport_field(obj) && requires_full_definition {
				for (k, v) in &merged {
					obj.entry(k.clone()).or_insert_with(|| v.clone());
				}
			}
			obj.remove("disabled");
			obj.insert("enabled".to_string(), serde_json::Value::Bool(false));
		} else {
			let remove_entry = match map.get_mut(&name).and_then(|e| e.as_object_mut()) {
				Some(obj) => {
					obj.remove("disabled");
					if lower_disabled {
						obj.insert("enabled".to_string(), serde_json::Value::Bool(true));
						false
					} else {
						obj.remove("enabled");
						obj.is_empty()
					}
				}
				None => {
					if requires_full_definition {
						// Materialize external shared-layer server into Pi's
						// native mcp.json so enabling it actually activates it.
						let mut full = merged.clone();
						full.remove("disabled");
						if lower_disabled {
							full.insert("enabled".to_string(), serde_json::Value::Bool(true));
						} else {
							full.remove("enabled");
						}
						map.insert(name.clone(), serde_json::Value::Object(full));
					} else if lower_disabled {
						map.insert(name.clone(), serde_json::json!({ "enabled": true }));
					}
					false
				}
			};
			if remove_entry {
				map.remove(&name);
			}
		}
		Ok(())
	})
}
