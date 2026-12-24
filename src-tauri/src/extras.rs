//! Extra Tau backend commands, split by domain out of a former ~2.3k-line file:
//!
//! - [`auth`]      — provider catalog discovery, `auth.json` credentials, llama router key
//! - [`providers`] — `models.json` custom providers and per-model overrides
//! - [`mcp`]       — `pi-mcp-adapter` multi-layer server config management
//! - [`git`]       — git branch inspection, checkout, and creation
//! - [`packages`]  — pi packages (via SDK sidecar), skills discovery, and `pi_move_session`

mod auth;
mod git;
mod mcp;
mod packages;
mod providers;

pub use auth::*;
pub use git::*;
pub use mcp::*;
pub use packages::*;
pub use providers::*;

#[cfg(test)]
mod tests {
	use std::path::PathBuf;

	use super::auth::{merge_provider_infos, parse_sdk_providers, set_test_builtin_providers};
	use super::mcp::merged_mcp_servers;
	use super::packages::{configured_package_entry, package_name_from_source, scan_skill_dir};
	use super::providers::{apply_models_json, read_models_doc, sdk_model_entries};
	use super::*;

	#[test]
	fn sdk_providers_parse_and_merge_oauth() {
		let payload = serde_json::json!({
			"providers": [
				{ "id": "meta", "name": "Meta", "oauth": true },
				{ "id": "anthropic", "name": "Anthropic", "oauth": true },
				{ "id": "deepseek", "name": "DeepSeek", "oauth": false },
				{ "id": "anthropic", "name": "Duplicate", "oauth": false },
				{ "id": "", "oauth": true }
			]
		});
		let parsed = parse_sdk_providers(&payload);
		assert_eq!(
			parsed,
			vec![
				("anthropic".to_string(), true),
				("deepseek".to_string(), false),
				("meta".to_string(), true),
			]
		);
		let merged = merge_provider_infos(
			&parsed,
			vec!["ollama".to_string()],
			vec!["anthropic".to_string(), "ext-only".to_string()],
		);
		let by_id: std::collections::HashMap<&str, (bool, bool)> = merged
			.iter()
			.map(|p| (p.id.as_str(), (p.known, p.oauth)))
			.collect();
		assert_eq!(by_id.get("anthropic"), Some(&(true, true)));
		assert_eq!(by_id.get("meta"), Some(&(true, true)));
		assert_eq!(by_id.get("deepseek"), Some(&(true, false)));
		assert_eq!(by_id.get("ollama"), Some(&(false, false)));
		assert_eq!(by_id.get("ext-only"), Some(&(false, false)));
	}

	#[test]
	fn providers_merge_catalog_custom_and_auth() {
		let _guard = crate::pi::ENV_GUARD.lock().unwrap();
		let old_coding_dir = std::env::var_os("PI_CODING_AGENT_DIR");
		let old_agent_dir = std::env::var_os("PI_AGENT_DIR");
		let dir =
			std::env::temp_dir().join(format!("pi-gui-providers-test-{}", std::process::id()));
		std::fs::create_dir_all(&dir).unwrap();
		std::env::remove_var("PI_CODING_AGENT_DIR");
		std::env::set_var("PI_AGENT_DIR", &dir);
		set_test_builtin_providers(Some(vec![
			("anthropic".to_string(), true),
			("deepseek".to_string(), false),
			("meta".to_string(), true),
		]));
		std::fs::write(
			dir.join("models.json"),
			r#"{"providers":{"ollama":{"baseUrl":"http://localhost:11434/v1","models":[{"id":"llama3.1:8b"}]}}}"#,
		)
		.unwrap();
		let _ = tauri::async_runtime::block_on(pi_auth_set_key(
			"anthropic".into(),
			"sk-ant-test".into(),
		));

		let providers = tauri::async_runtime::block_on(pi_providers()).unwrap();
		let by_id: std::collections::HashMap<&str, (bool, bool)> = providers
			.iter()
			.map(|p| (p.id.as_str(), (p.known, p.oauth)))
			.collect();
		assert_eq!(by_id.get("ollama"), Some(&(false, false)));
		assert_eq!(by_id.get("anthropic"), Some(&(true, true)));
		assert_eq!(by_id.get("meta"), Some(&(true, true)));
		assert_eq!(by_id.get("deepseek"), Some(&(true, false)));

		set_test_builtin_providers(None);
		std::fs::remove_dir_all(&dir).ok();
		match old_coding_dir {
			Some(v) => std::env::set_var("PI_CODING_AGENT_DIR", v),
			None => std::env::remove_var("PI_CODING_AGENT_DIR"),
		}
		match old_agent_dir {
			Some(v) => std::env::set_var("PI_AGENT_DIR", v),
			None => std::env::remove_var("PI_AGENT_DIR"),
		}
	}

	#[test]
	fn custom_providers_upsert_merge_remove() {
		let _guard = crate::pi::ENV_GUARD.lock().unwrap();
		let old_coding_dir = std::env::var_os("PI_CODING_AGENT_DIR");
		let old_agent_dir = std::env::var_os("PI_AGENT_DIR");
		let dir = std::env::temp_dir().join(format!("pi-gui-models-test-{}", std::process::id()));
		std::fs::create_dir_all(&dir).unwrap();
		std::env::remove_var("PI_CODING_AGENT_DIR");
		std::env::set_var("PI_AGENT_DIR", &dir);

		// Pre-existing content that must survive untouched (here: a provider
		// entry without a models array, e.g. a proxy override).
		std::fs::write(
			dir.join("models.json"),
			r#"{"providers":{"proxy-note":{"baseUrl":"https://proxy.example.com"}}}"#,
		)
		.unwrap();

		// Upsert a new provider.
		tauri::async_runtime::block_on(pi_upsert_custom_provider(
			"volcengine".into(),
			serde_json::json!({
				"baseUrl": "https://ark.cn-beijing.volces.com/api/v3",
				"api": "openai-completions",
				"models": [{"id": "doubao-seed-1-6-250615", "contextWindow": 256000}]
			}),
		))
		.unwrap();
		let list = tauri::async_runtime::block_on(pi_custom_providers()).unwrap();
		assert_eq!(list.len(), 2);
		assert!(list.iter().any(|p| p.id == "volcengine"));

		// Update replaces the entry; the other entry survives.
		tauri::async_runtime::block_on(pi_upsert_custom_provider(
			"volcengine".into(),
			serde_json::json!({
				"baseUrl": "https://ark.cn-beijing.volces.com/api/v3",
				"api": "openai-completions",
				"models": [{"id": "deepseek-v3-1-250821"}]
			}),
		))
		.unwrap();
		let list = tauri::async_runtime::block_on(pi_custom_providers()).unwrap();
		assert_eq!(list.len(), 2);
		let v = list.iter().find(|p| p.id == "volcengine").unwrap();
		assert_eq!(v.config["models"][0]["id"], "deepseek-v3-1-250821");
		let other = list.iter().find(|p| p.id == "proxy-note").unwrap();
		assert_eq!(other.config["baseUrl"], "https://proxy.example.com");

		// Remove only the target entry.
		tauri::async_runtime::block_on(pi_remove_custom_provider("volcengine".into())).unwrap();
		let list = tauri::async_runtime::block_on(pi_custom_providers()).unwrap();
		assert_eq!(list.len(), 1);
		assert_eq!(list[0].id, "proxy-note");

		std::fs::remove_dir_all(&dir).ok();
		match old_coding_dir {
			Some(v) => std::env::set_var("PI_CODING_AGENT_DIR", v),
			None => std::env::remove_var("PI_CODING_AGENT_DIR"),
		}
		match old_agent_dir {
			Some(v) => std::env::set_var("PI_AGENT_DIR", v),
			None => std::env::remove_var("PI_AGENT_DIR"),
		}
	}

	#[test]
	fn custom_provider_validation_errors() {
		let _guard = crate::pi::ENV_GUARD.lock().unwrap();
		let old_coding_dir = std::env::var_os("PI_CODING_AGENT_DIR");
		let old_agent_dir = std::env::var_os("PI_AGENT_DIR");
		let dir =
			std::env::temp_dir().join(format!("pi-gui-models-validation-{}", std::process::id()));
		std::fs::create_dir_all(&dir).unwrap();
		std::env::remove_var("PI_CODING_AGENT_DIR");
		std::env::set_var("PI_AGENT_DIR", &dir);

		let good = || {
			serde_json::json!({
				"baseUrl": "http://localhost:8000/v1",
				"api": "openai-completions",
				"models": [{"id": "m1"}]
			})
		};

		let upsert = |id: &str, cfg: serde_json::Value| {
			tauri::async_runtime::block_on(pi_upsert_custom_provider(id.into(), cfg))
		};

		// Bad ids.
		assert!(upsert("", good()).is_err());
		assert!(upsert("Volcengine", good()).is_err());
		assert!(upsert("-lead", good()).is_err());
		assert!(upsert("has space", good()).is_err());

		// Missing baseUrl / models / model id.
		assert!(upsert(
			"ok-id",
			serde_json::json!({"api": "openai-completions", "models": [{"id": "m"}]})
		)
		.is_err());
		assert!(upsert(
			"ok-id",
			serde_json::json!({"baseUrl": "http://x", "models": []})
		)
		.is_err());
		assert!(upsert(
			"ok-id",
			serde_json::json!({"baseUrl": "http://x", "models": [{"name": "no id"}]})
		)
		.is_err());

		// A valid upsert works.
		upsert("ok-id", good()).unwrap();
		let list = tauri::async_runtime::block_on(pi_custom_providers()).unwrap();
		assert_eq!(list.len(), 1);
		assert_eq!(list[0].id, "ok-id");

		// Malformed models.json: read and write both refuse, nothing clobbered.
		std::fs::write(dir.join("models.json"), "{not json").unwrap();
		assert!(tauri::async_runtime::block_on(pi_custom_providers()).is_err());
		assert!(upsert("ok-id", good()).is_err());
		assert_eq!(
			std::fs::read_to_string(dir.join("models.json")).unwrap(),
			"{not json"
		);

		std::fs::remove_dir_all(&dir).ok();
		match old_coding_dir {
			Some(v) => std::env::set_var("PI_CODING_AGENT_DIR", v),
			None => std::env::remove_var("PI_CODING_AGENT_DIR"),
		}
		match old_agent_dir {
			Some(v) => std::env::set_var("PI_AGENT_DIR", v),
			None => std::env::remove_var("PI_AGENT_DIR"),
		}
	}

	#[test]
	fn maps_configured_packages_to_entries() {
		let entries: Vec<PiPackageEntry> = [
			serde_json::json!({
				"source": "npm:@foo/bar",
				"scope": "user",
				"filtered": true,
				"installedPath": "/home/user/.pi/agent/npm/@foo/bar",
			}),
			serde_json::json!({
				"source": "npm:plain",
				"scope": "user",
				"filtered": false,
			}),
			serde_json::json!({
				"source": "npm:proj-pkg",
				"scope": "project",
				"filtered": false,
			}),
		]
		.iter()
		.map(configured_package_entry)
		.collect();
		assert_eq!(entries.len(), 3);
		assert_eq!(entries[0].source, "npm:@foo/bar (filtered)");
		assert_eq!(entries[0].package_name.as_deref(), Some("@foo/bar"));
		assert!(entries[0].installed_path.is_some());
		assert_eq!(entries[1].package_name.as_deref(), Some("plain"));
		assert_eq!(entries[2].scope, "project");
	}

	#[test]
	fn extracts_package_names() {
		assert_eq!(
			package_name_from_source("npm:@scope/pkg@1.2.3").as_deref(),
			Some("@scope/pkg")
		);
		assert_eq!(
			package_name_from_source("npm:plain@1.0.0").as_deref(),
			Some("plain")
		);
		assert_eq!(package_name_from_source("git:github.com/u/r"), None);
		assert_eq!(
			package_name_from_source("npm:@scope/pkg").as_deref(),
			Some("@scope/pkg")
		);
	}

	#[test]
	fn auth_roundtrip_uses_agent_dir() {
		// Env is process-global and cargo runs tests in parallel — hold the
		// shared guard for the whole env-mutating section.
		let _guard = crate::pi::ENV_GUARD.lock().unwrap();
		let old_coding_dir = std::env::var_os("PI_CODING_AGENT_DIR");
		let old_agent_dir = std::env::var_os("PI_AGENT_DIR");
		// Point the agent dir at a temp folder so the real auth.json is untouched.
		let dir = std::env::temp_dir().join(format!("pi-gui-auth-test-{}", std::process::id()));
		std::fs::create_dir_all(&dir).unwrap();
		std::env::remove_var("PI_CODING_AGENT_DIR");
		std::env::set_var("PI_AGENT_DIR", &dir);

		let _ = tauri::async_runtime::block_on(pi_auth_set_key(
			"anthropic".into(),
			"sk-ant-test".into(),
		));
		let _ = tauri::async_runtime::block_on(pi_auth_set_key(
			"openai".into(),
			"sk-openai-test".into(),
		));
		let statuses = tauri::async_runtime::block_on(pi_auth_status()).unwrap();
		assert_eq!(statuses.len(), 2);
		assert!(statuses
			.iter()
			.any(|s| s.provider == "anthropic" && s.has_key));
		assert!(statuses.iter().any(|s| s.provider == "openai" && s.has_key));

		let _ = tauri::async_runtime::block_on(pi_auth_remove("anthropic".into()));
		let statuses = tauri::async_runtime::block_on(pi_auth_status()).unwrap();
		assert_eq!(statuses.len(), 1);
		assert_eq!(statuses[0].provider, "openai");

		std::fs::remove_dir_all(&dir).ok();
		// Restore the caller's environment (best effort).
		match old_coding_dir {
			Some(v) => std::env::set_var("PI_CODING_AGENT_DIR", v),
			None => std::env::remove_var("PI_CODING_AGENT_DIR"),
		}
		match old_agent_dir {
			Some(v) => std::env::set_var("PI_AGENT_DIR", v),
			None => std::env::remove_var("PI_AGENT_DIR"),
		}
	}

	#[test]
	fn scans_skill_directories() {
		let dir = std::env::temp_dir().join(format!("pi-gui-skill-test-{}", std::process::id()));
		std::fs::create_dir_all(dir.join("skills/my-skill")).unwrap();
		std::fs::write(
			dir.join("skills/my-skill/SKILL.md"),
			"---\ndescription: \"A test skill\"\n---\n\nDo things.",
		)
		.unwrap();
		std::fs::create_dir_all(dir.join("skills/plain")).unwrap();
		std::fs::write(dir.join("skills/plain/notes.md"), "# Notes").unwrap();

		let mut out = Vec::new();
		scan_skill_dir(&dir.join("skills"), "user", &mut out);
		assert!(out
			.iter()
			.any(|s| s.name == "my-skill" && s.description.as_deref() == Some("A test skill")));
		assert!(out.iter().any(|s| s.name == "notes.md"));

		std::fs::remove_dir_all(&dir).ok();
	}

	#[test]
	fn git_state_in_non_repository() {
		let dir = std::env::temp_dir().join(format!("pi-gui-git-test-{}", std::process::id()));
		std::fs::create_dir_all(&dir).unwrap();
		let state =
			tauri::async_runtime::block_on(git_branch_state(dir.to_string_lossy().into_owned()))
				.unwrap();
		assert!(!state.is_repository);
		assert!(state.branches.is_empty());
		std::fs::remove_dir_all(&dir).ok();
	}

	/// Points PI_AGENT_DIR at a fresh temp dir; restores the old value on drop.
	/// Guards with ENV_GUARD because the agent dir is process-global env.
	struct AgentDirGuard {
		old_coding: Option<std::ffi::OsString>,
		old: Option<std::ffi::OsString>,
		dir: PathBuf,
		_guard: std::sync::MutexGuard<'static, ()>,
	}

	impl AgentDirGuard {
		fn new(tag: &str) -> Self {
			let guard = crate::pi::ENV_GUARD.lock().unwrap();
			let old_coding = std::env::var_os("PI_CODING_AGENT_DIR");
			let old = std::env::var_os("PI_AGENT_DIR");
			let dir = std::env::temp_dir().join(format!("pi-gui-mcp-{tag}-{}", std::process::id()));
			std::fs::create_dir_all(&dir).unwrap();
			std::env::remove_var("PI_CODING_AGENT_DIR");
			std::env::set_var("PI_AGENT_DIR", &dir);
			AgentDirGuard {
				old_coding,
				old,
				dir,
				_guard: guard,
			}
		}
	}

	impl Drop for AgentDirGuard {
		fn drop(&mut self) {
			match &self.old_coding {
				Some(v) => std::env::set_var("PI_CODING_AGENT_DIR", v),
				None => std::env::remove_var("PI_CODING_AGENT_DIR"),
			}
			match &self.old {
				Some(v) => std::env::set_var("PI_AGENT_DIR", v),
				None => std::env::remove_var("PI_AGENT_DIR"),
			}
			std::fs::remove_dir_all(&self.dir).ok();
		}
	}

	#[test]
	fn mcp_servers_merge_layers_by_precedence() {
		let agent = AgentDirGuard::new("merge");
		// Global (pi-global) definition.
		std::fs::write(
			agent.dir.join("mcp.json"),
			r#"{"mcpServers":{"gui-test-srv":{"command":"npx","args":["-y","srv"],"env":{"A":"1"}}}}"#,
		)
		.unwrap();
		// Project layers override per-field and add the disabled flag.
		let project = agent.dir.join("proj");
		std::fs::create_dir_all(project.join(".pi")).unwrap();
		std::fs::write(
			project.join(".mcp.json"),
			r#"{"mcpServers":{"gui-test-srv":{"args":["-y","srv2"]}}}"#,
		)
		.unwrap();
		std::fs::write(
			project.join(".pi").join("mcp.json"),
			r#"{"mcpServers":{"gui-test-srv":{"disabled":true}}}"#,
		)
		.unwrap();

		let servers = merged_mcp_servers(Some(project.to_str().unwrap())).unwrap();
		let entry = servers
			.iter()
			.find(|s| s.name == "gui-test-srv")
			.expect("server from temp layers");
		// Per-field merge: args from the project layer, command/env from global.
		assert_eq!(entry.config["args"], serde_json::json!(["-y", "srv2"]));
		assert_eq!(entry.config["command"], serde_json::json!("npx"));
		assert_eq!(entry.config["env"], serde_json::json!({"A": "1"}));
		assert!(entry.disabled);
		assert_eq!(entry.source, "pi-project");
		assert!(entry.editable);
		assert_eq!(entry.transport, "stdio");

		// Without a project only the global layer applies.
		let servers = merged_mcp_servers(None).unwrap();
		let entry = servers.iter().find(|s| s.name == "gui-test-srv").unwrap();
		assert_eq!(entry.config["args"], serde_json::json!(["-y", "srv"]));
		assert!(!entry.disabled);
		assert_eq!(entry.source, "pi-global");
		assert!(entry.editable);
	}

	#[test]
	fn mcp_set_disabled_toggles_flag_in_place() {
		let agent = AgentDirGuard::new("toggle");
		std::fs::write(
			agent.dir.join("mcp.json"),
			r#"{"mcpServers":{"gui-test-toggle":{"command":"npx"}}}"#,
		)
		.unwrap();

		tauri::async_runtime::block_on(pi_mcp_set_disabled("gui-test-toggle".into(), true, None))
			.unwrap();
		let raw: serde_json::Value =
			serde_json::from_str(&std::fs::read_to_string(agent.dir.join("mcp.json")).unwrap())
				.unwrap();
		assert_eq!(
			raw["mcpServers"]["gui-test-toggle"]["enabled"],
			serde_json::json!(false)
		);
		assert!(raw["mcpServers"]["gui-test-toggle"]
			.get("disabled")
			.is_none());
		// The command key survived the flag write.
		assert_eq!(
			raw["mcpServers"]["gui-test-toggle"]["command"],
			serde_json::json!("npx")
		);

		tauri::async_runtime::block_on(pi_mcp_set_disabled("gui-test-toggle".into(), false, None))
			.unwrap();
		let raw: serde_json::Value =
			serde_json::from_str(&std::fs::read_to_string(agent.dir.join("mcp.json")).unwrap())
				.unwrap();
		assert!(raw["mcpServers"]["gui-test-toggle"]
			.get("enabled")
			.is_none());
		assert!(raw["mcpServers"]["gui-test-toggle"]
			.get("disabled")
			.is_none());
		assert_eq!(
			raw["mcpServers"]["gui-test-toggle"]["command"],
			serde_json::json!("npx")
		);

		// Unknown server is an error, not a silently created file.
		assert!(tauri::async_runtime::block_on(pi_mcp_set_disabled(
			"gui-test-missing".into(),
			true,
			None,
		))
		.is_err());
	}

	#[test]
	fn mcp_upsert_and_remove_project_scope() {
		let agent = AgentDirGuard::new("project");
		let project = agent.dir.join("proj");
		std::fs::create_dir_all(&project).unwrap();
		let project = project.to_string_lossy().into_owned();

		tauri::async_runtime::block_on(pi_mcp_upsert_server(
			"project".into(),
			Some(project.clone()),
			"gui-test-http".into(),
			serde_json::json!({"url": "https://example.com/mcp", "headers": {"X": "y"}}),
		))
		.unwrap();
		let servers = merged_mcp_servers(Some(&project)).unwrap();
		let entry = servers.iter().find(|s| s.name == "gui-test-http").unwrap();
		assert_eq!(entry.transport, "http");
		assert_eq!(entry.source, "pi-project");
		assert!(entry.editable);

		tauri::async_runtime::block_on(pi_mcp_remove_server(
			"project".into(),
			Some(project.clone()),
			"gui-test-http".into(),
		))
		.unwrap();
		assert!(!merged_mcp_servers(Some(&project))
			.unwrap()
			.iter()
			.any(|s| s.name == "gui-test-http"));

		// A config without command/url/socket is rejected.
		assert!(tauri::async_runtime::block_on(pi_mcp_upsert_server(
			"global".into(),
			None,
			"gui-test-bad".into(),
			serde_json::json!({"args": []}),
		))
		.is_err());

		// Shared-project (.mcp.json) without a pi-global base starts with
		// active_in_pi == false; disabling it materializes the full server
		// definition into .pi/mcp.json (never an invalid bare `{"enabled":false}`).
		let proj_path = std::path::PathBuf::from(&project);
		std::fs::write(
			proj_path.join(".mcp.json"),
			r#"{"mcpServers":{"ext-only":{"command":"uvx","args":["mcp-ext"]}}}"#,
		)
		.unwrap();
		let before = merged_mcp_servers(Some(&project)).unwrap();
		let ext_before = before.iter().find(|s| s.name == "ext-only").unwrap();
		assert!(!ext_before.active_in_pi);
		assert!(!ext_before.editable);

		tauri::async_runtime::block_on(pi_mcp_set_disabled(
			"ext-only".into(),
			true,
			Some(project.clone()),
		))
		.unwrap();
		let pi_proj_raw: serde_json::Value = serde_json::from_str(
			&std::fs::read_to_string(proj_path.join(".pi").join("mcp.json")).unwrap(),
		)
		.unwrap();
		assert_eq!(
			pi_proj_raw["mcpServers"]["ext-only"]["command"],
			serde_json::json!("uvx")
		);
		assert_eq!(
			pi_proj_raw["mcpServers"]["ext-only"]["enabled"],
			serde_json::json!(false)
		);
		let after = merged_mcp_servers(Some(&project)).unwrap();
		let ext_after = after.iter().find(|s| s.name == "ext-only").unwrap();
		assert!(ext_after.active_in_pi);
		assert!(ext_after.disabled);
	}

	#[test]
	fn sdk_model_entries_parse_and_skip_invalid() {
		let sample = serde_json::json!({
			"models": [
				{
					"id": "m-text", "name": "Text Model", "reasoning": false,
					"image": false, "contextWindow": 128000, "maxTokens": 4096
				},
				{
					"id": "m-vision", "name": "Vision Model", "reasoning": true,
					"image": true, "contextWindow": 200000, "maxTokens": 8192
				},
				{ "name": "missing-id" }
			]
		});
		let entries = sdk_model_entries(&sample);
		assert_eq!(entries.len(), 2);
		let text = entries.iter().find(|e| e.id == "m-text").unwrap();
		assert_eq!(text.name, "Text Model");
		assert!(!text.reasoning && !text.image);
		assert_eq!(text.context_window, 128000);
		assert_eq!(text.max_tokens, 4096);
		assert!(!text.custom && !text.overridden);
		let vision = entries.iter().find(|e| e.id == "m-vision").unwrap();
		assert!(vision.reasoning && vision.image);
		assert_eq!(vision.context_window, 200000);
		assert_eq!(vision.max_tokens, 8192);
		assert!(sdk_model_entries(&serde_json::json!({"junk": 42})).is_empty());
	}

	#[test]
	fn provider_models_merge_custom_and_overrides() {
		let catalog = serde_json::json!({
			"models": [
				{
					"id": "catalog-m", "name": "Catalog Model", "reasoning": false,
					"image": false, "contextWindow": 128000, "maxTokens": 4096
				}
			]
		});
		let mut entries = sdk_model_entries(&catalog);
		let overlay = serde_json::json!({
			"apiKey": "sk-ignored-by-merge",
			"models": [
				{"id": "catalog-m", "name": "Renamed", "contextWindow": 64000, "maxTokens": 2048},
				{"id": "user-m", "input": ["text", "image"], "contextWindow": 32000, "maxTokens": 1000}
			],
			"modelOverrides": {
				"catalog-m": {"reasoning": true, "input": ["text", "image"], "contextWindow": 999},
				"ghost": {"name": "no such model"}
			}
		});
		apply_models_json(&mut entries, Some(&overlay));
		assert_eq!(entries.len(), 2);
		// Same-id custom model replaces the display values and is marked
		// custom; the override then patches on top of that.
		let cm = entries.iter().find(|e| e.id == "catalog-m").unwrap();
		assert!(cm.custom && cm.overridden);
		assert_eq!(cm.name, "Renamed");
		assert!(cm.reasoning);
		assert!(cm.image);
		assert_eq!(cm.context_window, 999);
		assert_eq!(cm.max_tokens, 2048);
		// New id appended from models.json.
		let um = entries.iter().find(|e| e.id == "user-m").unwrap();
		assert!(um.custom && !um.overridden);
		assert!(um.image);
		assert_eq!(um.name, "user-m");
		// Override for an unknown id is ignored.
		assert!(!entries.iter().any(|e| e.id == "ghost"));
	}

	#[test]
	fn provider_model_edit_roundtrip() {
		let agent = AgentDirGuard::new("model-edit");
		// Unknown entry fields that must survive every edit untouched.
		std::fs::write(
			agent.dir.join("models.json"),
			r#"{"providers":{"anthropic":{"apiKey":"sk-x","baseUrl":"https://proxy","compat":{"a":1}}}}"#,
		)
		.unwrap();

		// Validation: bad provider id, missing model id, non-positive limits.
		assert!(tauri::async_runtime::block_on(pi_provider_model_upsert(
			"Bad Id".into(),
			serde_json::json!({"id": "m"}),
		))
		.is_err());
		assert!(tauri::async_runtime::block_on(pi_provider_model_upsert(
			"anthropic".into(),
			serde_json::json!({"name": "no id"}),
		))
		.is_err());
		assert!(tauri::async_runtime::block_on(pi_provider_model_upsert(
			"anthropic".into(),
			serde_json::json!({"id": "m", "contextWindow": 0}),
		))
		.is_err());

		// Upsert creates the models array; the other entry keys survive.
		tauri::async_runtime::block_on(pi_provider_model_upsert(
			"anthropic".into(),
			serde_json::json!({
				"id": "my-model",
				"contextWindow": 100000,
				"maxTokens": 4000,
				"api": "openai-completions",
				"cost": {"input": 1, "output": 2},
				"compat": {"supportsStore": false}
			}),
		))
		.unwrap();
		let doc = read_models_doc().unwrap();
		let entry = &doc["providers"]["anthropic"];
		assert_eq!(entry["apiKey"], "sk-x");
		assert_eq!(entry["baseUrl"], "https://proxy");
		assert_eq!(entry["compat"], serde_json::json!({"a": 1}));
		assert_eq!(entry["models"][0]["id"], "my-model");

		// Same id merges in place: updated fields change, unknown fields survive.
		tauri::async_runtime::block_on(pi_provider_model_upsert(
			"anthropic".into(),
			serde_json::json!({"id": "my-model", "contextWindow": 200000, "maxTokens": 8000}),
		))
		.unwrap();
		let doc = read_models_doc().unwrap();
		let models = doc["providers"]["anthropic"]["models"].as_array().unwrap();
		assert_eq!(models.len(), 1);
		assert_eq!(models[0]["contextWindow"], 200000);
		assert_eq!(models[0]["api"], "openai-completions");
		assert_eq!(
			models[0]["cost"],
			serde_json::json!({"input": 1, "output": 2})
		);
		assert_eq!(
			models[0]["compat"],
			serde_json::json!({"supportsStore": false})
		);

		// Passing null clears an optional field without dropping unknown fields.
		tauri::async_runtime::block_on(pi_provider_model_upsert(
			"anthropic".into(),
			serde_json::json!({"id": "my-model", "maxTokens": null}),
		))
		.unwrap();
		let doc = read_models_doc().unwrap();
		let models = doc["providers"]["anthropic"]["models"].as_array().unwrap();
		assert!(models[0].get("maxTokens").is_none());
		assert_eq!(models[0]["contextWindow"], 200000);
		assert_eq!(models[0]["api"], "openai-completions");

		// Override upsert adds modelOverrides without touching models, and
		// subsequent patches merge instead of dropping unknown fields.
		tauri::async_runtime::block_on(pi_provider_model_override_upsert(
			"anthropic".into(),
			"my-model".into(),
			serde_json::json!({"reasoning": true, "cost": {"input": 3}}),
		))
		.unwrap();
		tauri::async_runtime::block_on(pi_provider_model_override_upsert(
			"anthropic".into(),
			"my-model".into(),
			serde_json::json!({"input": ["text", "image"]}),
		))
		.unwrap();
		let doc = read_models_doc().unwrap();
		let entry = &doc["providers"]["anthropic"];
		assert_eq!(entry["modelOverrides"]["my-model"]["reasoning"], true);
		assert_eq!(
			entry["modelOverrides"]["my-model"]["cost"],
			serde_json::json!({"input": 3})
		);
		assert_eq!(
			entry["modelOverrides"]["my-model"]["input"],
			serde_json::json!(["text", "image"])
		);
		assert_eq!(entry["models"].as_array().unwrap().len(), 1);

		// Empty patch object is a remove; the emptied modelOverrides key goes too.
		tauri::async_runtime::block_on(pi_provider_model_override_upsert(
			"anthropic".into(),
			"my-model".into(),
			serde_json::json!({}),
		))
		.unwrap();
		let doc = read_models_doc().unwrap();
		assert!(doc["providers"]["anthropic"]
			.get("modelOverrides")
			.is_none());
		assert_eq!(doc["providers"]["anthropic"]["apiKey"], "sk-x");

		// Removing the last model drops the models key; the entry stays
		// because apiKey/baseUrl/compat remain.
		tauri::async_runtime::block_on(pi_provider_model_remove(
			"anthropic".into(),
			"my-model".into(),
		))
		.unwrap();
		let doc = read_models_doc().unwrap();
		let entry = &doc["providers"]["anthropic"];
		assert!(entry.get("models").is_none());
		assert_eq!(entry["apiKey"], "sk-x");

		// An entry holding only that model is removed entirely.
		tauri::async_runtime::block_on(pi_provider_model_upsert(
			"fresh".into(),
			serde_json::json!({"id": "m1"}),
		))
		.unwrap();
		tauri::async_runtime::block_on(pi_provider_model_remove("fresh".into(), "m1".into()))
			.unwrap();
		let doc = read_models_doc().unwrap();
		assert!(doc["providers"].get("fresh").is_none());

		// Same cleanup for an override-only entry.
		tauri::async_runtime::block_on(pi_provider_model_override_upsert(
			"solo".into(),
			"m".into(),
			serde_json::json!({"name": "X"}),
		))
		.unwrap();
		tauri::async_runtime::block_on(pi_provider_model_override_remove(
			"solo".into(),
			"m".into(),
		))
		.unwrap();
		let doc = read_models_doc().unwrap();
		assert!(doc["providers"].get("solo").is_none());
		// The untouched provider from the start is still intact.
		assert_eq!(doc["providers"]["anthropic"]["apiKey"], "sk-x");
	}

	#[test]
	fn provider_models_from_models_json_only() {
		let agent = AgentDirGuard::new("models-list");
		std::fs::write(
			agent.dir.join("models.json"),
			r#"{"providers":{"zzz-no-catalog":{"baseUrl":"http://x","models":[{"id":"only-m","input":["text","image"],"contextWindow":64000,"maxTokens":2048}]}}}"#,
		)
		.unwrap();
		// Custom provider: only its models.json entries come back, all custom.
		let models =
			tauri::async_runtime::block_on(pi_provider_models("zzz-no-catalog".into())).unwrap();
		assert_eq!(models.len(), 1);
		assert_eq!(models[0].id, "only-m");
		assert!(models[0].custom && models[0].image);
		assert_eq!(models[0].context_window, 64000);
		// Unknown provider yields an empty list, not an error.
		assert!(
			tauri::async_runtime::block_on(pi_provider_models("no-such-provider".into()))
				.unwrap()
				.is_empty()
		);
		assert!(tauri::async_runtime::block_on(pi_provider_models("Bad Id".into())).is_err());
	}

	#[test]
	fn custom_provider_validation_builtin_overlay() {
		let agent = AgentDirGuard::new("validate-overlay");
		let _ = &agent;
		set_test_builtin_providers(Some(vec![("anthropic".to_string(), true)]));

		let upsert = |id: &str, cfg: serde_json::Value| {
			tauri::async_runtime::block_on(pi_upsert_custom_provider(id.into(), cfg))
		};

		// Empty entry and custom id without baseUrl are rejected either way.
		assert!(upsert("whatever", serde_json::json!({})).is_err());
		assert!(upsert("my-custom", serde_json::json!({"models": [{"id": "m"}]})).is_err());

		// Built-in ids pass as partial overlays.
		upsert(
			"anthropic",
			serde_json::json!({"models": [{"id": "claude-x"}]}),
		)
		.unwrap();
		upsert(
			"anthropic",
			serde_json::json!({"modelOverrides": {"claude-x": {"reasoning": true}}}),
		)
		.unwrap();
		// Still rejected: empty entry, models with missing ids.
		assert!(upsert("anthropic", serde_json::json!({})).is_err());
		assert!(upsert(
			"anthropic",
			serde_json::json!({"models": [{"name": "no id"}]})
		)
		.is_err());

		set_test_builtin_providers(None);
	}
}
