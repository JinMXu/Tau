//! Tau Agent Daemon & SDK sidecar: a single long-lived Node process running
//! the vendored pi runtime (`resources/agent-sidecar/sidecar.mjs`).
//!
//! It serves BOTH:
//!   - request/response SDK RPCs (ping, session.parse, export_html, packages,
//!     OAuth login flows, built-in provider/model catalog truth source)
//!   - multiplexed live pi AgentSession channels (`session.start`,
//!     `session.send`, `session.stop`) that push unsolicited `pi_event`,
//!     `pi_stderr`, and `pi_exit` frames over the same JSONL stdio pipe.
//!
//! Keeping all sessions inside one warm V8 + pi SDK daemon avoids spawning an
//! additional Node.js process (~120–180 MB RAM + cold SDK import) per open
//! session tab or window.
//!
//! Wire protocol (see resources/agent-sidecar/sidecar.mjs):
//!   request   {"id":1,"method":"ping","params":{}}
//!   response  {"id":1,"ok":true,"result":{...}} | {"id":1,"ok":false,"error":"..."}
//!   push      {"push":"pi_event"|"pi_stderr"|"pi_exit","key":"...","ev"|"line"|"reason":...}

use std::collections::{HashMap, VecDeque};
use std::io::{BufReader, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc;
use std::sync::{Arc, LazyLock, Mutex, MutexGuard};
use std::time::Duration;

use serde_json::Value;
use tauri::{Emitter, Manager};

use crate::pi::{
	kill_process_tree, no_console_window, slim_event_payload, vendored_layout,
	vendored_runtime_dirs, MAX_EVENT_LINE,
};
use crate::pi_session::LimitedLines;

/// Hard deadline for one sidecar round-trip. 30s covers the worst case: the
/// very first spawn of the vendored node.exe while antivirus scans it and the
/// full SDK bundle (observed >15s cold on Windows Defender).
const CALL_TIMEOUT: Duration = Duration::from_secs(30);

/// Session startup may load project extensions / MCP adapters and can coincide
/// with cold daemon boot.
const SESSION_START_TIMEOUT: Duration = Duration::from_secs(60);

/// Package install/remove can download npm or git dependencies — far past the
/// 30s round-trip budget that covers local-only calls.
const PACKAGE_CALL_TIMEOUT: Duration = Duration::from_secs(600);

type PendingMap = HashMap<u64, mpsc::SyncSender<Result<Value, String>>>;
type DaemonExitHook = Arc<dyn Fn(Vec<String>) + Send + Sync>;

/// Where pushes for one daemon channel go: the window that started the
/// session (existing behaviour), or a headless sink (automation runs) that
/// receives the same frames as typed values instead of webview events.
#[derive(Clone)]
pub(crate) enum DaemonRoute {
	Window {
		window: Box<tauri::WebviewWindow>,
		chan_id: String,
	},
	Headless {
		sink: Arc<dyn Fn(DaemonPush) + Send + Sync>,
	},
}

/// Typed push frames for headless routes.
pub(crate) enum DaemonPush {
	Event {
		payload: Value,
	},
	Stderr,
	Exit,
	/// The whole daemon process died; every channel on it is gone.
	DaemonDied {
		reason: String,
	},
}

struct Conn {
	child: Child,
	stdin: Arc<Mutex<ChildStdin>>,
	pending: Arc<Mutex<PendingMap>>,
	next_id: AtomicU64,
	/// Set by the reader thread once stdout closes (daemon exited).
	dead: Arc<Mutex<Option<String>>>,
}

static CONN: Mutex<Option<Conn>> = Mutex::new(None);
static ROUTES: Mutex<Option<HashMap<String, DaemonRoute>>> = Mutex::new(None);
static EXIT_HOOK: Mutex<Option<DaemonExitHook>> = Mutex::new(None);
static PUSH_TX: LazyLock<mpsc::SyncSender<(Value, usize)>> = LazyLock::new(|| {
	let (tx, rx) = mpsc::sync_channel::<(Value, usize)>(512);
	std::thread::spawn(move || {
		while let Ok((msg, line_len)) = rx.recv() {
			handle_push_frame(&msg, line_len);
		}
	});
	tx
});

/// Lock that survives a poisoned mutex (a panicking reader thread must not
/// take the whole sidecar module down with it).
fn lock<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
	m.lock().unwrap_or_else(|e| e.into_inner())
}

fn route_for(key: &str) -> Option<DaemonRoute> {
	lock(&ROUTES).as_ref()?.get(key).cloned()
}

fn insert_route(key: String, route: DaemonRoute) {
	lock(&ROUTES)
		.get_or_insert_with(HashMap::new)
		.insert(key, route);
}

fn remove_route(key: &str) -> Option<DaemonRoute> {
	lock(&ROUTES).as_mut()?.remove(key)
}

fn drain_routes() -> Vec<(String, DaemonRoute)> {
	match lock(&ROUTES).as_mut() {
		Some(map) => map.drain().collect(),
		None => Vec::new(),
	}
}

/// Register a callback invoked whenever daemon-backed session channels exit
/// unexpectedly (either an individual `pi_exit` push or a full daemon crash)
/// so `PiState` can clear their session-file occupancy immediately.
pub(crate) fn set_daemon_exit_hook(hook: impl Fn(Vec<String>) + Send + Sync + 'static) {
	*lock(&EXIT_HOOK) = Some(Arc::new(hook));
}

fn notify_exit_hook(keys: Vec<String>) {
	if keys.is_empty() {
		return;
	}
	let hook = lock(&EXIT_HOOK).clone();
	if let Some(hook) = hook {
		hook(keys);
	}
}

/// Directories that may hold the bundled `agent-sidecar` scripts (committed
/// source, mapped into the bundle via tauri.conf.json resources).
fn sidecar_dirs() -> Vec<PathBuf> {
	let mut dirs: Vec<PathBuf> = Vec::new();
	if let Ok(exe) = std::env::current_exe() {
		if let Some(parent) = exe.parent() {
			// Windows/Linux installs place resources next to the executable;
			// the second form covers builds that keep the `resources/` prefix.
			dirs.push(parent.join("agent-sidecar"));
			dirs.push(parent.join("resources").join("agent-sidecar"));
			// macOS .app: exe is Contents/MacOS/tau, resources are Contents/Resources.
			if let Some(contents) = parent.parent() {
				dirs.push(contents.join("Resources").join("agent-sidecar"));
			}
		}
	}
	dirs.push(
		PathBuf::from(env!("CARGO_MANIFEST_DIR"))
			.join("resources")
			.join("agent-sidecar"),
	);
	dirs
}

pub(crate) fn locate_sidecar_script(name: &str) -> Option<PathBuf> {
	sidecar_dirs().into_iter().find_map(|dir| {
		let candidate = dir.join(name);
		candidate.is_file().then_some(candidate)
	})
}

/// (node.exe, sidecar.mjs, pi package dist/index.js) from the vendored
/// runtime. Errors when the runtime is missing or incomplete — dev
/// environments without `npm run vendor:pi` get "sidecar unavailable", never
/// a system node (the sidecar's SDK import must match the vendored pi
/// exactly).
fn runtime_triple() -> Result<(PathBuf, PathBuf, PathBuf), String> {
	let dirs = vendored_runtime_dirs();
	let (node, cli) = dirs
		.iter()
		.find_map(|dir| vendored_layout(dir))
		.ok_or_else(|| "vendored pi runtime not found — run `npm run vendor:pi`".to_string())?;
	let dist = cli
		.parent()
		.and_then(|p| p.parent())
		.ok_or_else(|| "unexpected vendored pi layout".to_string())?;
	let pkg_index = dist.join("index.js");
	if !pkg_index.is_file() {
		return Err(format!("pi SDK entry not found: {}", pkg_index.display()));
	}
	let script = locate_sidecar_script("sidecar.mjs")
		.ok_or_else(|| "sidecar.mjs not found in bundled agent-sidecar resources".to_string())?;
	Ok((node, script, pkg_index))
}

/// (tau-extension.mjs, pi package dist/index.js) for wiring the desktop-tool
/// extension into the RPC session. None when the vendored runtime or the
/// extension script is missing — pi then runs without Tau tools, exactly
/// like before this module existed.
pub(crate) fn tau_extension_paths() -> Option<(PathBuf, PathBuf)> {
	let ext = locate_sidecar_script("tau-extension.mjs")?;
	let dirs = vendored_runtime_dirs();
	let (_, cli) = dirs.iter().find_map(|dir| vendored_layout(dir))?;
	let pkg_index = cli.parent()?.parent()?.join("index.js");
	pkg_index.is_file().then_some((ext, pkg_index))
}

fn handle_push_frame(msg: &Value, line_len: usize) {
	let Some(kind) = msg.get("push").and_then(|v| v.as_str()) else {
		return;
	};
	let Some(key) = msg.get("key").and_then(|v| v.as_str()) else {
		return;
	};
	let Some(route) = route_for(key) else {
		return;
	};
	match kind {
		"pi_event" => {
			let raw_ev = msg.get("ev").cloned().unwrap_or(Value::Null);
			let payload = slim_event_payload(raw_ev, line_len);
			match route {
				DaemonRoute::Window { window, chan_id } => {
					let envelope = serde_json::json!({ "chan": chan_id, "ev": payload });
					let _ = window.emit_to(window.label(), "pi://event", &envelope);
				}
				DaemonRoute::Headless { sink } => sink(DaemonPush::Event { payload }),
			}
		}
		"pi_stderr" => {
			let line = msg.get("line").and_then(|v| v.as_str()).unwrap_or("");
			match route {
				DaemonRoute::Window { window, chan_id } => {
					let _ = window.emit_to(
						window.label(),
						"pi://stderr",
						serde_json::json!({ "chan": chan_id, "line": line }),
					);
				}
				DaemonRoute::Headless { sink } => sink(DaemonPush::Stderr),
			}
		}
		"pi_exit" => {
			let route = remove_route(key);
			notify_exit_hook(vec![key.to_string()]);
			if let Some(route) = route {
				match route {
					DaemonRoute::Window { window, chan_id } => {
						let _ = window.emit_to(
							window.label(),
							"pi://exit",
							serde_json::json!({ "chan": chan_id }),
						);
					}
					DaemonRoute::Headless { sink } => sink(DaemonPush::Exit),
				}
			}
		}
		_ => {}
	}
}

fn spawn_conn() -> Result<Conn, String> {
	let (node, script, pkg_index) = runtime_triple()?;
	let mut cmd = Command::new(&node);
	cmd.arg(&script)
		.env("TAU_PI_PKG", &pkg_index)
		.stdin(Stdio::piped())
		.stdout(Stdio::piped())
		.stderr(Stdio::piped());
	for (canonical, legacy) in [
		("PI_CODING_AGENT_DIR", "PI_AGENT_DIR"),
		("PI_CODING_AGENT_SESSION_DIR", "PI_SESSION_DIR"),
	] {
		let canonical_set =
			std::env::var_os(canonical).is_some_and(|v| !v.to_string_lossy().trim().is_empty());
		if !canonical_set {
			if let Some(val) =
				std::env::var_os(legacy).filter(|v| !v.to_string_lossy().trim().is_empty())
			{
				cmd.env(canonical, val);
			}
		}
	}
	#[cfg(unix)]
	{
		use std::os::unix::process::CommandExt;
		cmd.process_group(0);
	}
	let mut child = no_console_window(&mut cmd)
		.spawn()
		.map_err(|e| format!("failed to spawn sidecar: {e}"))?;
	let stdin = child.stdin.take().ok_or("sidecar stdin unavailable")?;
	let stdout = child.stdout.take().ok_or("sidecar stdout unavailable")?;
	let stderr = child.stderr.take();
	let conn = Conn {
		child,
		stdin: Arc::new(Mutex::new(stdin)),
		pending: Arc::new(Mutex::new(HashMap::new())),
		next_id: AtomicU64::new(1),
		dead: Arc::new(Mutex::new(None)),
	};

	// Keep the last 12 non-empty stderr lines so a Node crash prints the real
	// error/stack frame instead of only the trailing "Node.js v22.x.x" banner.
	let stderr_tail = Arc::new(Mutex::new(VecDeque::<String>::with_capacity(12)));
	if let Some(stderr) = stderr {
		let stderr_tail_reader = Arc::clone(&stderr_tail);
		std::thread::spawn(move || {
			let reader = BufReader::new(stderr);
			for line in LimitedLines::new(reader, MAX_EVENT_LINE) {
				let Ok(line) = line else { break };
				if !line.trim().is_empty() {
					let mut buf = lock(&stderr_tail_reader);
					if buf.len() >= 12 {
						buf.pop_front();
					}
					buf.push_back(line);
				}
			}
		});
	}

	let pending = conn.pending.clone();
	let dead = conn.dead.clone();
	let stderr_tail_stdout = Arc::clone(&stderr_tail);
	let push_tx = PUSH_TX.clone();
	std::thread::spawn(move || {
		let reader = BufReader::new(stdout);
		for line in LimitedLines::new(reader, MAX_EVENT_LINE) {
			let Ok(line) = line else { break };
			if line.trim().is_empty() {
				continue;
			}
			let line_len = line.len();
			let Ok(msg) = serde_json::from_str::<Value>(&line) else {
				continue;
			};
			if msg.get("push").is_some() {
				// Dispatch on a dedicated worker thread so slow webview emit_to
				// or headless sinks never stall RPC replies on the reader thread.
				if push_tx.try_send((msg.clone(), line_len)).is_err() {
					let _ = push_tx.send((msg, line_len));
				}
				continue;
			}
			let Some(id) = msg.get("id").and_then(|v| v.as_u64()) else {
				continue;
			};
			let reply = if msg.get("ok").and_then(|v| v.as_bool()) == Some(true) {
				Ok(msg.get("result").cloned().unwrap_or(Value::Null))
			} else {
				Err(msg
					.get("error")
					.and_then(|v| v.as_str())
					.unwrap_or("sidecar error")
					.to_string())
			};
			if let Some(tx) = lock(&pending).remove(&id) {
				let _ = tx.send(reply);
			}
		}
		// stdout closed: the daemon is gone. Give the stderr reader a brief
		// moment to drain the trailing stack trace, then fail pending RPCs and
		// notify every active multiplexed session channel.
		std::thread::sleep(Duration::from_millis(25));
		let tail_summary = {
			let buf = lock(&stderr_tail_stdout);
			buf.iter().cloned().collect::<Vec<_>>().join(" | ")
		};
		let exit_reason = if tail_summary.is_empty() {
			"sidecar process exited".to_string()
		} else {
			format!("sidecar process exited: {tail_summary}")
		};
		*lock(&dead) = Some(exit_reason.clone());
		for (_, tx) in lock(&pending).drain() {
			let _ = tx.send(Err(exit_reason.clone()));
		}
		let orphaned = drain_routes();
		if !orphaned.is_empty() {
			let keys: Vec<String> = orphaned.iter().map(|(k, _)| k.clone()).collect();
			notify_exit_hook(keys);
			for (_, route) in orphaned {
				match route {
					DaemonRoute::Window { window, chan_id } => {
						crate::runtime_log::log_error(
							window.app_handle(),
							&format!(
								"agent daemon exited unexpectedly (chan={}) stderr-tail: {tail_summary}",
								chan_id
							),
						);
						let _ = window.emit_to(
							window.label(),
							"pi://exit",
							serde_json::json!({ "chan": chan_id }),
						);
					}
					DaemonRoute::Headless { sink } => {
						sink(DaemonPush::DaemonDied {
							reason: tail_summary.clone(),
						});
					}
				}
			}
		}
	});
	Ok(conn)
}

fn call_with_timeout(method: &str, params: Value, timeout: Duration) -> Result<Value, String> {
	let mut dead_child: Option<Child> = None;
	let (id, stdin, pending, dead_flag, rx) = {
		let mut guard = lock(&CONN);
		let needs_spawn = match guard.as_ref() {
			Some(conn) => lock(&conn.dead).is_some(),
			None => true,
		};
		if needs_spawn {
			if let Some(old) = guard.take() {
				dead_child = Some(old.child);
			}
		}
		if guard.is_none() {
			// Kill dead process outside CONN lock if any, before spawning fresh.
			if let Some(mut child) = dead_child.take() {
				drop(guard);
				kill_process_tree(&mut child);
				guard = lock(&CONN);
			}
			if guard.is_none() {
				*guard = Some(spawn_conn()?);
			}
		}
		let conn = guard.as_ref().expect("conn present");
		let id = conn.next_id.fetch_add(1, Ordering::SeqCst);
		let (tx, rx) = mpsc::sync_channel(1);
		lock(&conn.pending).insert(id, tx);
		(
			id,
			Arc::clone(&conn.stdin),
			Arc::clone(&conn.pending),
			Arc::clone(&conn.dead),
			rx,
		)
	};
	if let Some(mut child) = dead_child {
		kill_process_tree(&mut child);
	}
	let line = serde_json::json!({ "id": id, "method": method, "params": params }).to_string();
	let write_result = {
		let mut stdin_guard = lock(&stdin);
		(|| -> std::io::Result<()> {
			writeln!(stdin_guard, "{line}")?;
			stdin_guard.flush()
		})()
	}
	.map_err(|e| {
		lock(&pending).remove(&id);
		format!("sidecar write failed: {e}")
	});
	if let Err(e) = write_result {
		*lock(&dead_flag) = Some(e.clone());
		return Err(e);
	}
	match rx.recv_timeout(timeout) {
		Ok(reply) => reply,
		Err(_) => {
			// Clean up from THIS connection's pending map only — never re-lock
			// CONN and accidentally delete an id on a respawned daemon.
			lock(&pending).remove(&id);
			Err("sidecar call timed out".to_string())
		}
	}
}

fn call(method: &str, params: Value) -> Result<Value, String> {
	call_with_timeout(method, params, CALL_TIMEOUT)
}

/// Start a multiplexed pi AgentSession channel inside the warm Agent Daemon.
/// `route` decides where the channel's pushes go (a window, or a headless
/// sink for automation runs).
pub(crate) fn daemon_session_start(
	key: &str,
	route: DaemonRoute,
	params: Value,
) -> Result<Value, String> {
	insert_route(key.to_string(), route);
	match call_with_timeout("session.start", params, SESSION_START_TIMEOUT) {
		Ok(result) => Ok(result),
		Err(err) => {
			remove_route(key);
			Err(err)
		}
	}
}

/// Dispatch one pi RPC command JSON object to a multiplexed daemon channel.
pub(crate) fn daemon_session_send(key: &str, command: Value) -> Result<(), String> {
	call(
		"session.send",
		serde_json::json!({ "key": key, "command": command }),
	)?;
	Ok(())
}

/// Stop one or more multiplexed daemon channels cleanly. Removes their event
/// routes first so intentional teardown never emits spurious `pi://exit`
/// notifications, and skips spawning the daemon if it isn't running.
pub(crate) fn daemon_session_stop(keys: &[String]) {
	if keys.is_empty() {
		return;
	}
	for key in keys {
		remove_route(key);
	}
	let is_alive = {
		let guard = lock(&CONN);
		guard
			.as_ref()
			.is_some_and(|conn| lock(&conn.dead).is_none())
	};
	if !is_alive {
		return;
	}
	let _ = call_with_timeout(
		"session.stop",
		serde_json::json!({ "keys": keys }),
		Duration::from_secs(10),
	);
}

/// Built-in provider catalog (`{ providers: [{ id, name, oauth }] }`) directly
/// from the vendored pi SDK's `ModelRuntime`.
#[cfg_attr(test, allow(dead_code))]
pub(crate) fn providers_list() -> Result<Value, String> {
	call("providers.list", serde_json::json!({}))
}

/// Built-in model catalog for one provider (`{ models: [...] }`) directly from
/// the vendored pi SDK's `ModelRuntime`.
#[cfg_attr(test, allow(dead_code))]
pub(crate) fn providers_models(provider: &str) -> Result<Value, String> {
	call(
		"providers.models",
		serde_json::json!({ "provider": provider }),
	)
}

/// Export a session JSONL to a styled HTML file via the SDK's
/// `exportFromFile` — the same code path as `pi --export`, without spawning
/// a one-shot CLI. Returns the sidecar's `{ outPath }` result.
pub(crate) fn export_html(path: &Path, out_path: &Path) -> Result<Value, String> {
	call(
		"session.export_html",
		serde_json::json!({
			"path": path.to_string_lossy(),
			"outPath": out_path.to_string_lossy(),
		}),
	)
}

/// Skills discovered by the SDK's `DefaultPackageManager` + `loadSkills`
/// (`{ skills: [{ name, description, location, path }] }`).
pub(crate) fn skills_list(cwd: Option<&Path>) -> Result<Value, String> {
	call(
		"skills.list",
		serde_json::json!({
			"cwd": cwd.map(|p| p.to_string_lossy().into_owned()),
		}),
	)
}

/// Configured packages (`DefaultPackageManager.listConfiguredPackages`) as a
/// JSON array of `{ source, scope, filtered, installedPath? }`.
pub(crate) fn package_list(cwd: Option<&Path>) -> Result<Value, String> {
	call(
		"package.list",
		serde_json::json!({
			"cwd": cwd.map(|p| p.to_string_lossy().into_owned()),
		}),
	)
}

/// `installAndPersist(source, { local })` — `local: false` writes user
/// (global) settings, matching `pi install` without `--local`.
pub(crate) fn package_install(
	cwd: Option<&Path>,
	source: &str,
	local: bool,
) -> Result<Value, String> {
	call_with_timeout(
		"package.install",
		serde_json::json!({
			"cwd": cwd.map(|p| p.to_string_lossy().into_owned()),
			"source": source,
			"local": local,
		}),
		PACKAGE_CALL_TIMEOUT,
	)
}

/// `removeAndPersist(source, { local })` — returns whether a matching
/// package was actually removed (the CLI exits non-zero when it wasn't).
pub(crate) fn package_remove(
	cwd: Option<&Path>,
	source: &str,
	local: bool,
) -> Result<bool, String> {
	let result = call_with_timeout(
		"package.remove",
		serde_json::json!({
			"cwd": cwd.map(|p| p.to_string_lossy().into_owned()),
			"source": source,
			"local": local,
		}),
		PACKAGE_CALL_TIMEOUT,
	)?;
	Ok(result
		.get("removed")
		.and_then(|v| v.as_bool())
		.unwrap_or(false))
}

/// Snapshot of a sidecar OAuth login flow. `event` is the latest
/// `AuthEvent` (device_code/auth_url/progress/info), `prompt` the pending
/// `AuthPrompt` projection (`{ message, kind, options, placeholder }`) while
/// `phase == "awaiting_prompt"`. Both stay `None` until the flow emits them.
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct OAuthFlowStatus {
	pub phase: String,
	pub event: Option<Value>,
	pub prompt: Option<Value>,
	pub error: Option<String>,
}

/// Start `modelRuntime.login(provider_id, "oauth", …)` in the sidecar and
/// return its flowId. The flow itself runs in the background — the real wait
/// is driven by the frontend polling `oauth_status`.
pub(crate) fn oauth_begin_call(provider_id: &str) -> Result<String, String> {
	let result = call(
		"oauth.begin",
		serde_json::json!({ "providerId": provider_id }),
	)?;
	result
		.get("flowId")
		.and_then(|v| v.as_str())
		.map(str::to_string)
		.ok_or_else(|| "sidecar oauth.begin returned no flowId".to_string())
}

pub(crate) fn oauth_status_call(flow_id: &str) -> Result<OAuthFlowStatus, String> {
	let result = call("oauth.status", serde_json::json!({ "flowId": flow_id }))?;
	serde_json::from_value(result).map_err(|e| format!("invalid oauth.status result: {e}"))
}

pub(crate) fn oauth_prompt_response_call(flow_id: &str, value: &str) -> Result<(), String> {
	call(
		"oauth.prompt_response",
		serde_json::json!({ "flowId": flow_id, "value": value }),
	)?;
	Ok(())
}

pub(crate) fn oauth_cancel_call(flow_id: &str) -> Result<(), String> {
	call("oauth.cancel", serde_json::json!({ "flowId": flow_id }))?;
	Ok(())
}

/// Last-resort shutdown: clear all routes and terminate the daemon process tree
/// (called from the app's Exit hook).
pub(crate) fn shutdown() {
	let _ = drain_routes();
	if let Some(mut conn) = lock(&CONN).take() {
		drop(conn.stdin);
		kill_process_tree(&mut conn.child);
	}
}

/// Background warmup: spawn the Agent Daemon and keep pinging until it answers.
/// On first launch after an install, antivirus scans the whole vendored
/// node_modules tree when node first reads it, which can hold the SDK
/// import for minutes — far past the 30s per-call timeout. Warming at app
/// startup absorbs that cost before any feature or session needs the daemon;
/// later session starts and SDK calls ride the already-imported process.
pub(crate) fn start_warmup(app: tauri::AppHandle) {
	std::thread::spawn(move || {
		let deadline = std::time::Instant::now() + Duration::from_secs(180);
		let mut attempt = 0u32;
		loop {
			attempt += 1;
			let t0 = std::time::Instant::now();
			match call("ping", serde_json::json!({})) {
				Ok(_) => {
					crate::runtime_log::log_info(
						&app,
						&format!(
							"agent daemon warm after {attempt} attempt(s) (last call {}ms)",
							t0.elapsed().as_millis()
						),
					);
					return;
				}
				Err(e) => {
					if std::time::Instant::now() >= deadline {
						crate::runtime_log::log_error(
							&app,
							&format!("agent daemon warmup gave up: {e}"),
						);
						return;
					}
					std::thread::sleep(Duration::from_secs(5));
				}
			}
		}
	});
}

/// SDK daemon liveness/version probe: `pi` (SDK version), `node` runtime,
/// `agentDir` (~/.pi/agent) — proves the vendored-SDK channel end to end.
#[tauri::command]
pub async fn sidecar_ping() -> Result<Value, String> {
	tauri::async_runtime::spawn_blocking(|| call("ping", serde_json::json!({})))
		.await
		.map_err(|e| e.to_string())?
}

/// Structured parse of a session JSONL via the SDK's own
/// `parseSessionEntries` — the canonical interpretation of the file format,
/// replacing hand-rolled parsing where it matters.
#[tauri::command]
pub async fn sidecar_session_info(path: String) -> Result<Value, String> {
	tauri::async_runtime::spawn_blocking(move || {
		let full = crate::pi::require_session_path(std::path::Path::new(&path))?;
		call(
			"session.parse",
			serde_json::json!({ "path": full.to_string_lossy() }),
		)
	})
	.await
	.map_err(|e| e.to_string())?
}

/// Begin an OAuth login flow for a provider (`kimi-coding`, `openai-codex`,
/// …). Returns the flowId used by the other `oauth_*` commands.
#[tauri::command]
pub async fn oauth_begin(provider_id: String) -> Result<String, String> {
	tauri::async_runtime::spawn_blocking(move || oauth_begin_call(&provider_id))
		.await
		.map_err(|e| e.to_string())?
}

/// Poll one flow. Terminal phases (`done`/`error`/`cancelled`) are consumed:
/// the sidecar forgets the flow after this read.
#[tauri::command]
pub async fn oauth_status(flow_id: String) -> Result<OAuthFlowStatus, String> {
	tauri::async_runtime::spawn_blocking(move || oauth_status_call(&flow_id))
		.await
		.map_err(|e| e.to_string())?
}

/// Answer the flow's pending prompt (text input or selected option id).
#[tauri::command]
pub async fn oauth_prompt_response(flow_id: String, value: String) -> Result<(), String> {
	tauri::async_runtime::spawn_blocking(move || oauth_prompt_response_call(&flow_id, &value))
		.await
		.map_err(|e| e.to_string())?
}

/// Abort the flow: rejects any pending prompt and signals the login's
/// AbortController. No credential is written.
#[tauri::command]
pub async fn oauth_cancel(flow_id: String) -> Result<(), String> {
	tauri::async_runtime::spawn_blocking(move || oauth_cancel_call(&flow_id))
		.await
		.map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn sidecar_script_resolves_from_manifest_layout() {
		// Dev builds resolve the committed scripts through the source tree.
		let found =
			locate_sidecar_script("sidecar.mjs").expect("sidecar.mjs must ship with the repo");
		assert!(found.is_file());
		assert!(locate_sidecar_script("session-controller.mjs").is_some());
		assert!(locate_sidecar_script("session-host.mjs").is_some());
		assert!(locate_sidecar_script("tau-extension.mjs").is_some());
	}

	#[test]
	fn sidecar_ping_roundtrip() {
		if runtime_triple().is_err() {
			eprintln!("vendored runtime missing — skipping sidecar e2e");
			return;
		}
		let value = call("ping", serde_json::json!({})).expect("ping must succeed");
		assert!(value["pi"].is_string(), "pi version missing: {value}");
		assert!(value["node"].is_string(), "node version missing: {value}");
		assert!(value["agentDir"].is_string());
	}

	#[test]
	fn oauth_flow_status_deserializes_sidecar_shape() {
		let status: OAuthFlowStatus = serde_json::from_value(serde_json::json!({
			"phase": "awaiting_prompt",
			"event": {
				"type": "device_code",
				"userCode": "ABCD-1234",
				"verificationUri": "https://example.com/device",
			},
			"prompt": {
				"message": "Sign in how?",
				"kind": "select",
				"options": [{ "id": "browser", "label": "Browser" }],
				"placeholder": null,
			},
			"error": null,
		}))
		.expect("oauth.status result must deserialize");
		assert_eq!(status.phase, "awaiting_prompt");
		assert_eq!(status.event.unwrap()["type"], "device_code");
		assert_eq!(status.prompt.unwrap()["kind"], "select");
		assert!(status.error.is_none());
	}

	#[test]
	fn oauth_unknown_flow_errors() {
		if runtime_triple().is_err() {
			eprintln!("vendored runtime missing — skipping sidecar e2e");
			return;
		}
		let err = oauth_status_call("no-such-flow").expect_err("unknown flow must error");
		assert!(
			err.contains("unknown oauth flow"),
			"unexpected error: {err}"
		);
		let err = oauth_cancel_call("no-such-flow").expect_err("unknown flow must error");
		assert!(
			err.contains("unknown oauth flow"),
			"unexpected error: {err}"
		);
	}

	#[test]
	fn oauth_begin_unknown_provider_fails_fast() {
		if runtime_triple().is_err() {
			eprintln!("vendored runtime missing — skipping sidecar e2e");
			return;
		}
		let flow_id = oauth_begin_call("no-such-provider").expect("begin must return a flowId");
		let mut phase = String::new();
		let mut error = None;
		for _ in 0..50 {
			match oauth_status_call(&flow_id) {
				Ok(status) => {
					phase = status.phase.clone();
					error = status.error;
					if phase != "running" && phase != "awaiting_prompt" {
						break;
					}
				}
				Err(e) => panic!("status polling failed: {e}"),
			}
			std::thread::sleep(Duration::from_millis(200));
		}
		assert_eq!(phase, "error");
		assert!(error.is_some(), "error phase must carry a message");
		let err = oauth_status_call(&flow_id).expect_err("consumed flow must be gone");
		assert!(
			err.contains("unknown oauth flow"),
			"unexpected error: {err}"
		);
	}
}
