//! Scheduled unattended agent sessions ("自动化").
//!
//! Layout: `schedule.rs` (pure schedule math), this file (types, JSONL-free
//! JSON store, the Tauri command surface), `runner.rs` (the scheduler thread
//! and session execution). The webview only ever sees the commands below and
//! the `automation://changed` / `automation://run` events.

mod runner;
pub(crate) mod schedule;

pub use runner::start_scheduler;
pub use schedule::{MissedPolicy, Schedule};

use std::{
	fs,
	path::PathBuf,
	sync::mpsc,
	sync::Mutex,
	time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};

const MAX_RUNS_PER_AUTOMATION: usize = 30;
const MAX_RUNS_TOTAL: usize = 300;
const MAX_CONCURRENT: usize = 2;

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Automation {
	pub id: String,
	pub title: String,
	pub prompt: String,
	/// Project directory; `None` = the no-project scratch directory.
	pub project: Option<String>,
	pub schedule: Schedule,
	pub enabled: bool,
	/// `"readOnly"` | `"fullAccess"` — confirmChanges can never work unattended.
	pub permission_mode: String,
	/// `"provider/model"`; `None` = whatever the session picks by default.
	pub model: Option<String>,
	/// Kill the run after this many minutes.
	pub timeout_min: u32,
	/// Stop enabling after this many finished runs.
	pub max_runs: Option<u32>,
	pub missed: MissedPolicy,
	pub created_at: u64,
	pub run_count: u32,
	pub last_run_at: Option<u64>,
	pub next_run_at: Option<u64>,
	pub last_status: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AutomationRun {
	pub id: String,
	pub automation_id: String,
	pub automation_title: String,
	pub started_at: u64,
	pub ended_at: Option<u64>,
	/// `running` | `ok` | `failed` | `interrupted`
	pub status: String,
	pub session_file: Option<String>,
	pub error: Option<String>,
	/// Tail of the final assistant reply.
	pub summary: Option<String>,
	/// Confirm-style prompts that were auto-denied during the run.
	pub denied_prompts: u32,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AutomationInput {
	pub id: Option<String>,
	pub title: String,
	pub prompt: String,
	pub project: Option<String>,
	pub schedule: Schedule,
	pub permission_mode: String,
	pub model: Option<String>,
	pub timeout_min: Option<u32>,
	pub max_runs: Option<u32>,
	pub missed: Option<MissedPolicy>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AutomationsSnapshot {
	pub automations: Vec<Automation>,
	pub runs: Vec<AutomationRun>,
}

#[derive(Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AutomationsFile {
	version: u32,
	#[serde(default)]
	automations: Vec<Automation>,
	#[serde(default)]
	runs: Vec<AutomationRun>,
}

// ---------------------------------------------------------------------------
// Store IO (app_config_dir/automations.json; atomic write, owner-only)
// ---------------------------------------------------------------------------

static STORE_LOCK: Mutex<()> = Mutex::new(());

pub(crate) fn automations_path(app: &AppHandle) -> Result<PathBuf, String> {
	Ok(app
		.path()
		.app_config_dir()
		.map_err(|e| e.to_string())?
		.join("automations.json"))
}

pub(crate) fn load_file_strict(path: &PathBuf) -> Result<AutomationsFile, String> {
	match fs::read_to_string(path) {
		Ok(raw) => {
			let file: AutomationsFile = serde_json::from_str(&raw).map_err(|e| {
				format!("failed to parse automations store {}: {e}", path.display())
			})?;
			for a in &file.automations {
				if let Some(ref proj) = a.project {
					crate::pi::authorize_workspace(std::path::Path::new(proj));
				}
			}
			Ok(file)
		}
		Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(AutomationsFile::default()),
		Err(e) => Err(format!(
			"failed to read automations store {}: {e}",
			path.display()
		)),
	}
}

pub(crate) fn load_file(path: &PathBuf) -> AutomationsFile {
	load_file_strict(path).unwrap_or_default()
}

pub(crate) fn save_file(path: &PathBuf, file: &AutomationsFile) -> Result<(), String> {
	let data = serde_json::to_string_pretty(file).map_err(|e| e.to_string())?;
	if let Some(parent) = path.parent() {
		fs::create_dir_all(parent)
			.map_err(|e| format!("failed to create {}: {e}", parent.display()))?;
	}
	let tmp = path.with_extension(format!("json.{}.tmp", crate::pi::unique_suffix()));
	fs::write(&tmp, &data).map_err(|e| format!("failed to write {}: {e}", tmp.display()))?;
	#[cfg(unix)]
	{
		use std::os::unix::fs::PermissionsExt;
		if let Ok(metadata) = fs::metadata(&tmp) {
			let mut perms = metadata.permissions();
			perms.set_mode(0o600);
			let _ = fs::set_permissions(&tmp, perms);
		}
	}
	fs::rename(&tmp, path).map_err(|e| {
		let _ = fs::remove_file(&tmp);
		format!("failed to persist automations: {e}")
	})
}

pub(crate) fn now_ms() -> u64 {
	SystemTime::now()
		.duration_since(UNIX_EPOCH)
		.map(|d| d.as_millis() as u64)
		.unwrap_or(0)
}

pub(crate) fn gen_id(prefix: &str) -> String {
	static SEQ: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);
	let seq = SEQ.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
	let now = now_ms();
	format!("{prefix}_{now}_{seq}")
}

/// Next scheduled unix-ms for an automation given its anchor (last run, else
/// creation). Pure glue over `schedule::next_run_ms` with real local time.
pub(crate) fn compute_next_run(schedule: &Schedule, anchor_ms: u64, now_ms: u64) -> Option<u64> {
	schedule::next_run_ms(
		schedule,
		anchor_ms,
		now_ms,
		schedule::unix_ms_to_naive,
		schedule::naive_to_unix_ms,
	)
}

// ---------------------------------------------------------------------------
// Runner registry (commands talk to the scheduler thread through here)
// ---------------------------------------------------------------------------

pub(crate) enum RunnerMsg {
	/// Re-read the store and reschedule.
	Reload,
}

static RUNNER_TX: Mutex<Option<mpsc::Sender<RunnerMsg>>> = Mutex::new(None);

fn send_runner(msg: RunnerMsg) {
	if let Ok(guard) = RUNNER_TX.lock() {
		if let Some(tx) = guard.as_ref() {
			let _ = tx.send(msg);
		}
	}
}

pub(crate) fn broadcast_changed(app: &AppHandle) {
	let _ = app.emit(
		"automation://changed",
		serde_json::json!({ "at": now_ms() }),
	);
}

pub(crate) fn broadcast_run(app: &AppHandle, run: &AutomationRun) {
	let _ = app.emit(
		"automation://run",
		serde_json::json!({
			"runId": run.id,
			"automationId": run.automation_id,
			"title": run.automation_title,
			"status": run.status,
			"sessionFile": run.session_file,
		}),
	);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
pub async fn automations_list(app: AppHandle) -> Result<AutomationsSnapshot, String> {
	let path = automations_path(&app)?;
	tauri::async_runtime::spawn_blocking(move || {
		let file = load_file(&path);
		Ok(AutomationsSnapshot {
			automations: file.automations,
			runs: file.runs,
		})
	})
	.await
	.map_err(|e| format!("background task failed: {e}"))?
}

#[tauri::command]
pub async fn automation_upsert(
	app: AppHandle,
	input: AutomationInput,
) -> Result<Automation, String> {
	tauri::async_runtime::spawn_blocking(move || upsert_blocking(&app, input))
		.await
		.map_err(|e| format!("background task failed: {e}"))?
}

fn upsert_blocking(app: &AppHandle, input: AutomationInput) -> Result<Automation, String> {
	let title = input.title.trim().to_string();
	if title.is_empty() || title.chars().count() > 80 {
		return Err("invalidTitle".to_string());
	}
	let prompt = input.prompt.clone();
	if prompt.trim().is_empty() || prompt.len() > 30_000 {
		return Err("invalidPrompt".to_string());
	}
	schedule::validate_schedule(&input.schedule).map_err(|e| e.to_string())?;
	if !matches!(input.permission_mode.as_str(), "readOnly" | "fullAccess") {
		return Err("invalidPermission".to_string());
	}
	let timeout_min = input.timeout_min.unwrap_or(30).clamp(1, 240);
	let missed = input.missed.unwrap_or(MissedPolicy::Skip);
	let model = input
		.model
		.as_ref()
		.map(|m| m.trim().to_string())
		.filter(|m| !m.is_empty());
	let project = input
		.project
		.as_ref()
		.map(|p| p.trim().to_string())
		.filter(|p| !p.is_empty());

	let _guard = STORE_LOCK.lock().map_err(|e| e.to_string())?;
	let path = automations_path(app)?;
	let mut file = load_file_strict(&path)?;
	let now = now_ms();

	let automation = match input.id {
		Some(id) => {
			let automation = file
				.automations
				.iter_mut()
				.find(|a| a.id == id)
				.ok_or_else(|| "automation not found".to_string())?;
			if automation.enabled
				&& matches!(input.schedule, Schedule::Once { at_ms } if at_ms <= now)
			{
				return Err("onceInPast".to_string());
			}
			automation.title = title;
			automation.prompt = prompt;
			automation.project = project;
			automation.schedule = input.schedule.clone();
			automation.permission_mode = input.permission_mode;
			automation.model = model;
			automation.timeout_min = timeout_min;
			automation.max_runs = input.max_runs.filter(|n| *n > 0);
			automation.missed = missed;
			let snapshot = automation.clone();
			if snapshot.enabled {
				automation.next_run_at = compute_next_run(&snapshot.schedule, now, now);
			}
			automation.clone()
		}
		None => {
			if matches!(input.schedule, Schedule::Once { at_ms } if at_ms <= now) {
				return Err("onceInPast".to_string());
			}
			let automation = Automation {
				id: gen_id("auto"),
				title,
				prompt,
				project,
				schedule: input.schedule.clone(),
				enabled: true,
				permission_mode: input.permission_mode,
				model,
				timeout_min,
				max_runs: input.max_runs.filter(|n| *n > 0),
				missed,
				created_at: now,
				run_count: 0,
				last_run_at: None,
				next_run_at: compute_next_run(&input.schedule, now, now),
				last_status: None,
			};
			file.automations.push(automation.clone());
			automation
		}
	};

	trim_runs(&mut file);
	save_file(&path, &file)?;
	drop(_guard);
	broadcast_changed(app);
	send_runner(RunnerMsg::Reload);
	Ok(automation)
}

#[tauri::command]
pub async fn automation_delete(app: AppHandle, id: String) -> Result<(), String> {
	tauri::async_runtime::spawn_blocking(move || delete_blocking(&app, &id))
		.await
		.map_err(|e| format!("background task failed: {e}"))?
}

fn delete_blocking(app: &AppHandle, id: &str) -> Result<(), String> {
	let _guard = STORE_LOCK.lock().map_err(|e| e.to_string())?;
	let path = automations_path(app)?;
	let mut file = load_file_strict(&path)?;
	if !file.automations.iter().any(|a| a.id == id) {
		return Err("automation not found".to_string());
	}
	// A running session of this automation is stopped by the runner; its run
	// record is finalized as interrupted instead of vanishing mid-flight.
	runner::stop_runs_of(id);
	file.automations.retain(|a| a.id != id);
	file.runs.retain(|r| r.automation_id != id);
	save_file(&path, &file)?;
	drop(_guard);
	broadcast_changed(app);
	send_runner(RunnerMsg::Reload);
	Ok(())
}

#[tauri::command]
pub async fn automation_set_enabled(
	app: AppHandle,
	id: String,
	enabled: bool,
) -> Result<Automation, String> {
	tauri::async_runtime::spawn_blocking(move || set_enabled_blocking(&app, &id, enabled))
		.await
		.map_err(|e| format!("background task failed: {e}"))?
}

fn set_enabled_blocking(app: &AppHandle, id: &str, enabled: bool) -> Result<Automation, String> {
	let _guard = STORE_LOCK.lock().map_err(|e| e.to_string())?;
	let path = automations_path(app)?;
	let mut file = load_file_strict(&path)?;
	let automation = file
		.automations
		.iter_mut()
		.find(|a| a.id == id)
		.ok_or_else(|| "automation not found".to_string())?;
	let now = now_ms();
	if enabled {
		if automation
			.max_runs
			.is_some_and(|max| automation.run_count >= max)
		{
			return Err("maxRunsReached".to_string());
		}
		if matches!(automation.schedule, Schedule::Once { at_ms } if at_ms <= now) {
			return Err("onceInPast".to_string());
		}
	}
	automation.enabled = enabled;
	// Re-enable starts a fresh schedule from now, so a long-paused automation
	// does not fire immediately (or N times) for missed slots.
	automation.next_run_at = if enabled {
		compute_next_run(&automation.schedule, now, now)
	} else {
		None
	};
	let snapshot = automation.clone();
	save_file(&path, &file)?;
	drop(_guard);
	broadcast_changed(app);
	send_runner(RunnerMsg::Reload);
	Ok(snapshot)
}

#[tauri::command]
pub async fn automation_run_now(app: AppHandle, id: String) -> Result<String, String> {
	tauri::async_runtime::spawn_blocking(move || {
		let path = automations_path(&app)?;
		let automation = load_file(&path)
			.automations
			.into_iter()
			.find(|a| a.id == id)
			.ok_or_else(|| "automation not found".to_string())?;
		runner::start_run(app, automation, true)
	})
	.await
	.map_err(|e| format!("background task failed: {e}"))?
}

#[tauri::command]
pub async fn automation_stop(run_id: String) -> Result<(), String> {
	runner::stop_run(&run_id);
	Ok(())
}

// ---------------------------------------------------------------------------
// Shared helpers
// ---------------------------------------------------------------------------

/// Keep run history bounded: newest first, capped per automation and overall.
pub(crate) fn trim_runs(file: &mut AutomationsFile) {
	if file.runs.len() > MAX_RUNS_TOTAL {
		file.runs.sort_by_key(|r| std::cmp::Reverse(r.started_at));
		file.runs.truncate(MAX_RUNS_TOTAL);
	}
	let mut per_automation: std::collections::HashMap<String, usize> =
		std::collections::HashMap::new();
	file.runs.sort_by_key(|r| std::cmp::Reverse(r.started_at));
	file.runs.retain(|r| {
		let count = per_automation.entry(r.automation_id.clone()).or_default();
		*count += 1;
		*count <= MAX_RUNS_PER_AUTOMATION
	});
}

pub(crate) fn max_concurrent() -> usize {
	MAX_CONCURRENT
}
