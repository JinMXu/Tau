//! Scheduler thread + unattended session execution.
//!
//! The scheduler owns no durable state: `automations.json` (see `mod.rs`) is
//! the source of truth, the thread only reads it, starts runs when slots are
//! due, and writes run records back. Runs execute on their own threads; the
//! daemon's event route feeds them through a channel so the scheduler loop
//! never blocks on a session.

use std::{
	collections::{HashMap, HashSet},
	path::PathBuf,
	sync::{
		atomic::{AtomicBool, AtomicU64, Ordering},
		mpsc, Arc, LazyLock, Mutex,
	},
	time::{Duration, Instant},
};

use serde_json::json;
use tauri::{AppHandle, Manager};

use super::{Automation, AutomationRun};
use crate::pi::{channel_key, default_session_dir, lock_state, no_project_dir, PiProcess, PiState};

/// Daemon cold start (antivirus scanning the vendored runtime) can exceed the
/// sidecar's 60s `session.start` timeout on the first run after boot — wait
/// this long, then retry exactly once before declaring the run failed.
const START_RETRY_DELAY: Duration = Duration::from_secs(120);
/// Poll granularity for the scheduler and the per-run watchdogs.
const TICK: Duration = Duration::from_secs(1);
/// When every slot is busy, re-check for free slots after this long.
const BUSY_RETRY: Duration = Duration::from_secs(30);

// ---------------------------------------------------------------------------
// In-flight registry
// ---------------------------------------------------------------------------

struct InFlight {
	automation_id: String,
	/// The run channel carries both daemon pushes (`RunMsg::Push`) and the
	/// user-stop signal (`RunMsg::Stop`) — `stop_run` sends on this sender.
	stop_tx: mpsc::Sender<RunMsg>,
}

static IN_FLIGHT: LazyLock<Mutex<HashMap<String, InFlight>>> =
	LazyLock::new(|| Mutex::new(HashMap::new()));

static RUN_SEQ: AtomicU64 = AtomicU64::new(0);

fn with_in_flight<T>(f: impl FnOnce(&mut HashMap<String, InFlight>) -> T) -> T {
	let mut guard = IN_FLIGHT.lock().unwrap_or_else(|e| e.into_inner());
	f(&mut guard)
}

pub(crate) fn in_flight_count() -> usize {
	with_in_flight(|m| m.len())
}

fn in_flight_automation_ids() -> HashSet<String> {
	with_in_flight(|m| m.values().map(|h| h.automation_id.clone()).collect())
}

struct InFlightGuard(String);

impl Drop for InFlightGuard {
	fn drop(&mut self) {
		with_in_flight(|m| {
			m.remove(&self.0);
		});
	}
}

/// Ask a running automation session to stop (records finalize as interrupted).
pub(crate) fn stop_run(run_id: &str) {
	with_in_flight(|m| {
		if let Some(handle) = m.get(run_id) {
			let _ = handle.stop_tx.send(RunMsg::Stop);
		}
	});
}

pub(crate) fn stop_runs_of(automation_id: &str) {
	with_in_flight(|m| {
		for handle in m.values().filter(|h| h.automation_id == automation_id) {
			let _ = handle.stop_tx.send(RunMsg::Stop);
		}
	});
}

// ---------------------------------------------------------------------------
// Scheduler thread
// ---------------------------------------------------------------------------

/// Start the scheduler: fixes up interrupted run records, applies the missed
/// policy for slots that passed while Tau was closed, then loops.
pub fn start_scheduler(app: AppHandle) {
	let (tx, rx) = mpsc::channel::<super::RunnerMsg>();
	if let Ok(mut guard) = super::RUNNER_TX.lock() {
		*guard = Some(tx);
	}
	std::thread::spawn(move || scheduler_loop(app, rx));
}

fn scheduler_loop(app: AppHandle, rx: mpsc::Receiver<super::RunnerMsg>) {
	let Ok(store_path) = super::automations_path(&app) else {
		return;
	};
	init_store(&app, &store_path);

	loop {
		sweep(&app, &store_path);
		let wake = compute_wake(&store_path);
		match rx.recv_timeout(wake) {
			Ok(super::RunnerMsg::Reload) => {}
			Err(mpsc::RecvTimeoutError::Timeout) => {}
			// Scheduler channel only dies when the process is going down.
			Err(mpsc::RecvTimeoutError::Disconnected) => return,
		}
	}
}

/// Fix interrupted records from a previous session and apply missed policies.
fn init_store(app: &AppHandle, store_path: &PathBuf) {
	let now = super::now_ms();
	{
		let _guard = super::STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
		let mut file = super::load_file(store_path);
		let mut touched = false;
		for run in file.runs.iter_mut().filter(|r| r.status == "running") {
			run.status = "interrupted".into();
			run.ended_at = Some(now);
			run.error = Some("应用退出导致运行中断".into());
			touched = true;
		}
		if touched {
			super::trim_runs(&mut file);
			if super::save_file(store_path, &file).is_ok() {
				super::broadcast_changed(app);
			}
		}
	}
	// Missed slots: RunOnce fires once here; Skip (and anything recomputed)
	// moves to the next occurrence — both handled by the store update below.
	let missed_run_once = {
		let _guard = super::STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
		let mut file = super::load_file(store_path);
		let mut changed = false;
		let mut has_missed_run_once = false;
		for automation in file.automations.iter_mut().filter(|a| a.enabled) {
			if automation.next_run_at.is_none() {
				automation.next_run_at = super::compute_next_run(
					&automation.schedule,
					automation.last_run_at.unwrap_or(automation.created_at),
					now,
				);
				if automation.next_run_at.is_none() {
					automation.enabled = false;
				}
				changed = true;
				continue;
			}
			if automation.next_run_at.is_some_and(|t| t <= now) {
				if automation.missed == super::MissedPolicy::RunOnce {
					// Keep it due; `sweep` starts it and computes the
					// next slot from that run.
					automation.next_run_at = Some(now);
					has_missed_run_once = true;
				} else {
					automation.next_run_at =
						super::compute_next_run(&automation.schedule, now, now);
					if automation.next_run_at.is_none() {
						automation.enabled = false;
					}
				}
				changed = true;
			}
		}
		if changed {
			super::save_file(store_path, &file).ok();
		}
		changed || has_missed_run_once
	};
	if missed_run_once {
		super::broadcast_changed(app);
	}
}

/// Start automations whose slot has come due, bounded by the concurrency cap.
fn sweep(app: &AppHandle, store_path: &PathBuf) {
	let now = super::now_ms();
	let running_ids = in_flight_automation_ids();
	if running_ids.len() >= super::max_concurrent() {
		return;
	}
	let (due, skipped) = {
		let _guard = super::STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
		let Ok(mut file) = super::load_file_strict(store_path) else {
			return;
		};
		let mut skipped_any = false;
		// Respect MissedPolicy::Skip across OS sleep/wake when overdue by >60s.
		for a in file.automations.iter_mut() {
			if a.enabled
				&& a.missed == super::MissedPolicy::Skip
				&& a.max_runs.is_none_or(|max| a.run_count < max)
				&& !running_ids.contains(&a.id)
				&& a.next_run_at
					.is_some_and(|t| now.saturating_sub(t) > 60_000)
			{
				a.next_run_at = super::compute_next_run(&a.schedule, now, now);
				if a.next_run_at.is_none() {
					a.enabled = false;
				}
				skipped_any = true;
			}
		}
		if skipped_any {
			super::save_file(store_path, &file).ok();
		}
		let due: Vec<Automation> = file
			.automations
			.into_iter()
			.filter(|a| {
				a.enabled
					&& a.max_runs.is_none_or(|max| a.run_count < max)
					&& !running_ids.contains(&a.id)
					&& a.next_run_at.is_some_and(|t| t <= now)
			})
			.take(super::max_concurrent().saturating_sub(in_flight_count()))
			.collect();
		(due, skipped_any)
	};
	if skipped {
		super::broadcast_changed(app);
	}
	for automation in due {
		let _ = start_run(app.clone(), automation, false);
	}
}

/// Earliest future wakeup across enabled automations, so the loop can sleep.
fn compute_wake(store_path: &PathBuf) -> Duration {
	let now = super::now_ms();
	let running_ids = in_flight_automation_ids();
	let earliest = {
		let _guard = super::STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
		super::load_file(store_path)
			.automations
			.into_iter()
			.filter(|a| {
				a.enabled
					&& a.max_runs.is_none_or(|max| a.run_count < max)
					&& !running_ids.contains(&a.id)
			})
			.filter_map(|a| a.next_run_at)
			.min()
	};
	match earliest {
		Some(at) if at > now => Duration::from_millis((at - now).min(60 * 1_000)),
		// A due slot (or nothing scheduled): sweep again shortly.
		_ => BUSY_RETRY,
	}
}

// ---------------------------------------------------------------------------
// Run lifecycle
// ---------------------------------------------------------------------------

enum RunMsg {
	Push(crate::sidecar::DaemonPush),
	Stop,
}

enum RunOutcome {
	Settled,
	Failed(String),
	Interrupted(String),
}

/// Start one unattended run: records it, spawns the session thread, returns
/// the run id. Respects per-automation exclusivity and the concurrency cap.
pub(crate) fn start_run(
	app: AppHandle,
	automation: Automation,
	is_manual: bool,
) -> Result<String, String> {
	let now = super::now_ms();
	let seq = RUN_SEQ.fetch_add(1, Ordering::Relaxed);
	let run_id = format!("run_{now}_{seq}");
	let (msg_tx, msg_rx) = mpsc::channel::<RunMsg>();
	with_in_flight(|m| {
		if m.values().any(|h| h.automation_id == automation.id) {
			return Err("automationAlreadyRunning".to_string());
		}
		if m.len() >= super::max_concurrent() {
			return Err("automationBusy".to_string());
		}
		m.insert(
			run_id.clone(),
			InFlight {
				automation_id: automation.id.clone(),
				stop_tx: msg_tx.clone(),
			},
		);
		Ok(())
	})?;

	let run = AutomationRun {
		id: run_id.clone(),
		automation_id: automation.id.clone(),
		automation_title: automation.title.clone(),
		started_at: now,
		ended_at: None,
		status: "running".into(),
		session_file: None,
		error: None,
		summary: None,
		denied_prompts: 0,
	};
	{
		let _guard = super::STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
		let store_path = super::automations_path(&app)?;
		let mut file = match super::load_file_strict(&store_path) {
			Ok(f) => f,
			Err(e) => {
				with_in_flight(|m| {
					m.remove(&run_id);
				});
				return Err(e);
			}
		};
		file.runs.push(run.clone());
		super::trim_runs(&mut file);
		if let Err(e) = super::save_file(&store_path, &file) {
			with_in_flight(|m| {
				m.remove(&run_id);
			});
			return Err(e);
		}
	}
	super::broadcast_run(&app, &run);
	super::broadcast_changed(&app);

	let pi_state = app.state::<PiState>().handle();
	let store_path = super::automations_path(&app)?;
	let session_run_id = run_id.clone();
	std::thread::spawn(move || {
		run_session(
			app,
			pi_state,
			store_path,
			automation,
			session_run_id,
			is_manual,
			msg_tx,
			msg_rx,
		)
	});
	Ok(run_id)
}

#[allow(clippy::too_many_arguments)]
fn run_session(
	app: AppHandle,
	pi_state: Arc<Mutex<HashMap<String, PiProcess>>>,
	store_path: PathBuf,
	automation: Automation,
	run_id: String,
	is_manual: bool,
	msg_tx: mpsc::Sender<RunMsg>,
	msg_rx: mpsc::Receiver<RunMsg>,
) {
	let _in_flight_guard = InFlightGuard(run_id.clone());
	let finish = |status: &str, error: Option<String>, summary: Option<String>, denied: u32| {
		finalize_run(
			&app,
			&pi_state,
			&store_path,
			&automation,
			&run_id,
			is_manual,
			status,
			error,
			summary,
			denied,
		);
	};

	// Resolve the workspace up front: a deleted project directory fails the
	// run immediately instead of surfacing as a cryptic daemon error.
	let workspace = match automation.project.as_deref() {
		Some(project) => {
			if !std::path::Path::new(project).is_dir() {
				finish(
					"failed",
					Some(format!("项目目录不存在: {project}")),
					None,
					0,
				);
				return;
			}
			project.to_string()
		}
		None => match no_project_dir() {
			Ok(dir) => dir.to_string_lossy().into_owned(),
			Err(e) => {
				finish("failed", Some(e), None, 0);
				return;
			}
		},
	};

	let key = channel_key("automation", &run_id);
	let sink_tx = msg_tx.clone();
	let sink: Arc<dyn Fn(crate::sidecar::DaemonPush) + Send + Sync> = Arc::new(move |push| {
		let _ = sink_tx.send(RunMsg::Push(push));
	});

	let append_system_prompt = format!(
		"\n\n[无人值守 / UNATTENDED] 本会话由自动化「{}」在 {} 自动触发。需要用户确认的操作会被自动拒绝：请选择无需确认的做法；无法完成时，在最终回复中说明原因。",
		automation.title,
		chrono::Local::now().format("%Y-%m-%d %H:%M")
	);
	let session_name: String = automation.title.chars().take(60).collect();
	let extension_paths: Vec<String> = crate::sidecar::tau_extension_paths()
		.map(|(ext, _)| vec![ext.to_string_lossy().into_owned()])
		.unwrap_or_default();
	let params = json!({
		"key": key,
		"workspace": workspace,
		"sessionDir": default_session_dir().to_string_lossy(),
		"sessionFile": null,
		"forkOf": null,
		"sessionName": session_name,
		"systemPrompt": null,
		"appendSystemPrompt": append_system_prompt,
		"tools": null,
		"excludedTools": [],
		"models": automation.model,
		"extensionPaths": extension_paths,
	});

	let route = crate::sidecar::DaemonRoute::Headless { sink: sink.clone() };
	let mut started = crate::sidecar::daemon_session_start(&key, route.clone(), params.clone());
	if started.is_err() {
		// Cold daemon (first launch after install): give it the grace period,
		// then retry exactly once.
		match msg_rx.recv_timeout(START_RETRY_DELAY) {
			Ok(RunMsg::Push(_)) => {}
			Ok(RunMsg::Stop) | Err(mpsc::RecvTimeoutError::Disconnected) => {
				finish("interrupted", Some("用户停止".into()), None, 0);
				return;
			}
			Err(mpsc::RecvTimeoutError::Timeout) => {}
		}
		started = crate::sidecar::daemon_session_start(&key, route, params);
	}
	let started_payload = match started {
		Ok(payload) => payload,
		Err(e) => {
			finish("failed", Some(format!("会话启动失败: {e}")), None, 0);
			return;
		}
	};
	let session_file = started_payload
		.get("sessionFile")
		.and_then(|v| v.as_str())
		.map(str::to_string);

	// Register occupancy so archive/move guards and app-exit cleanup see this
	// session exactly like a window-backed one.
	{
		let mut map = lock_state(&pi_state);
		map.insert(
			key.clone(),
			PiProcess {
				daemon_key: Some(key.clone()),
				session_file: session_file.as_ref().map(PathBuf::from),
				chan_id: run_id.clone(),
				workspace: Some(workspace.clone().into()),
				explicit_stop: Arc::new(AtomicBool::new(false)),
				..Default::default()
			},
		);
	}
	if let Some(snapshot) = update_run(&store_path, &run_id, |r| {
		r.session_file = session_file.clone();
	}) {
		super::broadcast_run(&app, &snapshot);
	}

	// Configure the session, then deliver the prompt — checking for early stop
	// first so deleting/stopping during cold startup never fires an LLM turn.
	while let Ok(msg) = msg_rx.try_recv() {
		if matches!(msg, RunMsg::Stop) {
			finish("interrupted", Some("用户停止".into()), None, 0);
			return;
		}
	}
	let configure: Vec<serde_json::Value> = {
		let mut cmds = vec![
			json!({ "type": "set_permission_mode", "mode": automation.permission_mode }),
			json!({ "type": "set_auto_retry", "enabled": false }),
		];
		if let Some(model) = &automation.model {
			if let Some((provider, model_id)) = model.split_once('/') {
				cmds.push(
					json!({ "type": "set_model", "provider": provider, "modelId": model_id }),
				);
			}
		}
		cmds
	};
	let mut failure: Option<String> = None;
	for command in configure {
		if let Err(e) = crate::sidecar::daemon_session_send(&key, command) {
			failure = Some(format!("会话配置失败: {e}"));
			break;
		}
	}
	if failure.is_none() {
		if let Err(e) = crate::sidecar::daemon_session_send(
			&key,
			json!({ "type": "prompt", "message": automation.prompt }),
		) {
			failure = Some(format!("提示词投递失败: {e}"));
		}
	}
	if let Some(error) = failure {
		finish("failed", Some(error), None, 0);
		return;
	}

	// Watchdog + event loop.
	let deadline = Instant::now() + Duration::from_secs(automation.timeout_min.max(1) as u64 * 60);
	let mut stop_reason: Option<String> = None;
	let mut error_message: Option<String> = None;
	let mut last_text: Option<String> = None;
	let mut denied: u32 = 0;

	let outcome = loop {
		let now_inst = Instant::now();
		if now_inst >= deadline {
			break RunOutcome::Failed("运行超时".into());
		}
		let wait = deadline.saturating_duration_since(now_inst).min(TICK);
		match msg_rx.recv_timeout(wait) {
			Ok(RunMsg::Stop) => break RunOutcome::Interrupted("用户停止".into()),
			Err(mpsc::RecvTimeoutError::Disconnected) => {
				break RunOutcome::Interrupted("运行通道关闭".into());
			}
			Err(mpsc::RecvTimeoutError::Timeout) => {}
			Ok(RunMsg::Push(crate::sidecar::DaemonPush::Stderr)) => {}
			Ok(RunMsg::Push(crate::sidecar::DaemonPush::Exit)) => {
				break RunOutcome::Failed("会话运行时退出".into());
			}
			Ok(RunMsg::Push(crate::sidecar::DaemonPush::DaemonDied { reason })) => {
				break RunOutcome::Failed(format!("Agent 守护进程退出: {reason}"));
			}
			Ok(RunMsg::Push(crate::sidecar::DaemonPush::Event { payload })) => {
				match payload.get("type").and_then(|v| v.as_str()) {
					Some("extension_ui_request") => {
						let method = payload.get("method").and_then(|v| v.as_str()).unwrap_or("");
						if matches!(
							method,
							"notify" | "setStatus" | "setWidget" | "setTitle" | "set_editor_text"
						) {
							continue;
						}
						let request_id = payload
							.get("id")
							.cloned()
							.unwrap_or(serde_json::Value::Null);
						// Unattended runs cannot answer dialogs: deny every
						// confirm/select/input/editor and keep going.
						let response = if method == "confirm" {
							json!({ "type": "extension_ui_response", "id": request_id, "confirmed": false })
						} else {
							json!({ "type": "extension_ui_response", "id": request_id, "cancelled": true })
						};
						let _ = crate::sidecar::daemon_session_send(&key, response);
						denied += 1;
					}
					Some("message_end") => {
						let Some(message) = payload.get("message") else {
							continue;
						};
						if message.get("role").and_then(|v| v.as_str()) == Some("assistant") {
							stop_reason = message
								.get("stopReason")
								.and_then(|v| v.as_str())
								.map(str::to_string);
							error_message = message
								.get("errorMessage")
								.and_then(|v| v.as_str())
								.map(str::to_string);
							if let Some(text) = assistant_text(message) {
								last_text = Some(text);
							}
						}
					}
					Some("response") => {
						if payload.get("success").and_then(|v| v.as_bool()) == Some(false) {
							let command = payload
								.get("command")
								.and_then(|v| v.as_str())
								.unwrap_or("");
							if matches!(command, "prompt" | "set_model" | "set_permission_mode") {
								let err = payload
									.get("error")
									.and_then(|v| v.as_str())
									.unwrap_or("请求失败");
								break RunOutcome::Failed(format!("{command}: {err}"));
							}
						}
					}
					Some("agent_settled") => break RunOutcome::Settled,
					_ => {}
				}
			}
		}
	};

	let (status, error) = match &outcome {
		RunOutcome::Settled => {
			if stop_reason.as_deref() == Some("error") {
				(
					"failed",
					Some(
						error_message
							.clone()
							.unwrap_or_else(|| "模型返回错误".into()),
					),
				)
			} else {
				("ok", None)
			}
		}
		RunOutcome::Failed(message) => ("failed", Some(message.clone())),
		RunOutcome::Interrupted(message) => ("interrupted", Some(message.clone())),
	};
	let summary = last_text.map(|text| {
		let trimmed = text.trim();
		let chars: Vec<char> = trimmed.chars().collect();
		if chars.len() > 500 {
			format!("{}…", chars[..500].iter().collect::<String>())
		} else {
			trimmed.to_string()
		}
	});
	finish(status, error, summary, denied);
}

fn assistant_text(message: &serde_json::Value) -> Option<String> {
	let content = message.get("content")?.as_array()?;
	let mut text = String::new();
	for block in content {
		if block.get("type").and_then(|v| v.as_str()) == Some("text") {
			if let Some(part) = block.get("text").and_then(|v| v.as_str()) {
				if !text.is_empty() {
					text.push('\n');
				}
				text.push_str(part);
			}
		}
	}
	(!text.trim().is_empty()).then_some(text)
}

/// Pure state update when a run completes (used by `finalize_run` and unit-tested).
fn apply_run_completion(automation: &mut Automation, status: &str, now: u64, is_manual: bool) {
	automation.run_count += 1;
	automation.last_run_at = Some(now);
	automation.last_status = Some(status.to_string());
	let exhausted = automation
		.max_runs
		.is_some_and(|max| automation.run_count >= max);
	if exhausted {
		automation.enabled = false;
		automation.next_run_at = None;
	} else if !automation.enabled {
		automation.next_run_at = None;
	} else if is_manual {
		if automation.next_run_at.is_none_or(|t| t <= now) {
			automation.next_run_at = super::compute_next_run(&automation.schedule, now, now);
			if automation.next_run_at.is_none() {
				automation.enabled = false;
			}
		}
	} else {
		automation.next_run_at = super::compute_next_run(&automation.schedule, now, now);
		if automation.next_run_at.is_none() {
			automation.enabled = false;
		}
	}
}

/// Tear the session down and persist the final run record + automation state.
#[allow(clippy::too_many_arguments)]
fn finalize_run(
	app: &AppHandle,
	pi_state: &Arc<Mutex<HashMap<String, PiProcess>>>,
	store_path: &PathBuf,
	automation: &Automation,
	run_id: &str,
	is_manual: bool,
	status: &str,
	error: Option<String>,
	summary: Option<String>,
	denied: u32,
) {
	let key = channel_key("automation", run_id);
	crate::sidecar::daemon_session_stop(std::slice::from_ref(&key));
	{
		let mut map = lock_state(pi_state);
		map.remove(&key);
	}
	with_in_flight(|m| {
		m.remove(run_id);
	});

	let now = super::now_ms();
	let final_run = {
		let _guard = super::STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
		let mut file = super::load_file_strict(store_path).unwrap_or_default();
		let final_run = file.runs.iter_mut().find(|r| r.id == run_id).map(|r| {
			r.ended_at = Some(now);
			r.status = status.to_string();
			r.error = error.clone();
			r.summary = summary.clone();
			r.denied_prompts = denied;
			r.clone()
		});
		if let Some(automation) = file.automations.iter_mut().find(|a| a.id == automation.id) {
			apply_run_completion(automation, status, now, is_manual);
		}
		super::trim_runs(&mut file);
		super::save_file(store_path, &file).ok();
		final_run
	};
	// Wake the scheduler: the finished run may have produced a nearer slot.
	super::send_runner(super::RunnerMsg::Reload);
	if let Some(run) = final_run {
		super::broadcast_run(app, &run);
	}
	super::broadcast_changed(app);
}

fn update_run<F: FnOnce(&mut AutomationRun)>(
	store_path: &PathBuf,
	run_id: &str,
	f: F,
) -> Option<AutomationRun> {
	let _guard = super::STORE_LOCK.lock().unwrap_or_else(|e| e.into_inner());
	let mut file = super::load_file(store_path);
	let run = file.runs.iter_mut().find(|r| r.id == run_id)?;
	f(run);
	let snapshot = run.clone();
	super::save_file(store_path, &file).ok()?;
	Some(snapshot)
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::automations::{MissedPolicy, Schedule};

	fn sample_automation(schedule: Schedule) -> Automation {
		Automation {
			id: "auto_1".into(),
			title: "Test".into(),
			prompt: "Do thing".into(),
			project: None,
			schedule,
			enabled: true,
			permission_mode: "readOnly".into(),
			model: None,
			timeout_min: 30,
			max_runs: None,
			missed: MissedPolicy::Skip,
			created_at: 1_000,
			run_count: 0,
			last_run_at: None,
			next_run_at: Some(10_000),
			last_status: None,
		}
	}

	#[test]
	fn max_runs_disables_automation_when_reached() {
		let mut a = sample_automation(Schedule::Interval { every_minutes: 30 });
		a.max_runs = Some(2);
		a.run_count = 1;
		apply_run_completion(&mut a, "ok", 10_000, false);
		assert_eq!(a.run_count, 2);
		assert!(!a.enabled);
		assert_eq!(a.next_run_at, None);
		assert_eq!(a.last_status.as_deref(), Some("ok"));
	}

	#[test]
	fn manual_run_preserves_future_next_run_at() {
		let mut a = sample_automation(Schedule::Daily { at: "09:00".into() });
		a.next_run_at = Some(50_000);
		apply_run_completion(&mut a, "ok", 10_000, true);
		assert_eq!(a.run_count, 1);
		assert!(a.enabled);
		assert_eq!(a.next_run_at, Some(50_000));
	}

	#[test]
	fn once_schedule_disables_after_scheduled_run() {
		let mut a = sample_automation(Schedule::Once { at_ms: 10_000 });
		apply_run_completion(&mut a, "ok", 10_000, false);
		assert_eq!(a.run_count, 1);
		assert!(!a.enabled);
		assert_eq!(a.next_run_at, None);
	}
}
