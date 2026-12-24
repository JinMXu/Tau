use super::session_store::{canonical_or, home_dir};
use super::util::{
	kill_process_tree, lock_recover, no_console_window, no_project_dir, run_blocking,
	strip_verbatim_prefix, system_command, unix_ms, write_atomic, write_private,
};

use std::{
	collections::HashSet,
	path::{Path, PathBuf},
	process::{Child, Command},
	sync::{LazyLock, Mutex},
	thread,
	time::Duration,
};

use serde::Serialize;
use tauri::AppHandle;
use tauri_plugin_opener::OpenerExt;

static AUTHORIZED_WORKSPACES: LazyLock<Mutex<HashSet<PathBuf>>> =
	LazyLock::new(|| Mutex::new(HashSet::new()));

/// Register `dir` as a user-authorized workspace root (folder picker, session
/// header cwd, no-project scratch dir, or automation project).
pub(crate) fn authorize_workspace(dir: &Path) {
	let Ok(canon) = std::fs::canonicalize(dir) else {
		return;
	};
	if canon.is_dir() {
		lock_recover(&AUTHORIZED_WORKSPACES).insert(canon);
	}
}

fn is_authorized_workspace(canon_root: &Path) -> bool {
	if cfg!(test) {
		return true;
	}
	if let Ok(np) = no_project_dir() {
		if let Ok(c) = std::fs::canonicalize(&np) {
			if canon_root.starts_with(&c) {
				return true;
			}
		}
	}
	let mut set = lock_recover(&AUTHORIZED_WORKSPACES);
	if set.iter().any(|r| canon_root.starts_with(r)) {
		return true;
	}
	let trust_map = read_json_map(&trust_file_path());
	for k in trust_map.keys() {
		if let Ok(c) = std::fs::canonicalize(k) {
			if c.is_dir() {
				set.insert(c);
			}
		}
	}
	set.iter().any(|r| canon_root.starts_with(r))
}

/// Open a DIRECTORY in the system file manager (project folders, the sessions
/// directory). The frontend's `opener` capability is URL-only (https/mailto),
/// so folder reveals go through here instead of `open_path` — one less
/// arbitrary-file-open primitive exposed to the webview.
#[tauri::command]
pub async fn pi_reveal_dir(path: String) -> Result<(), String> {
	// Webview-driven and deliberately not contained to a root: the whole point
	// is to reveal a directory the USER picked (a workspace can live anywhere),
	// and the capability granted to a compromised renderer is "open Explorer
	// on a folder" — no file contents are read. Same trust boundary as
	// pi_project_files below; the CSP is the primary control.
	run_blocking(move || {
		let p = PathBuf::from(&path);
		if !p.is_dir() {
			return Err(format!("not a directory: {path}"));
		}
		#[cfg(target_os = "windows")]
		{
			let mut cmd = system_command("explorer");
			cmd.arg(&p);
			no_console_window(&mut cmd);
			let _ = cmd.spawn();
			Ok(())
		}
		#[cfg(target_os = "macos")]
		{
			let _ = system_command("open").arg(&p).spawn();
			Ok(())
		}
		#[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
		{
			let _ = system_command("xdg-open").arg(&p).spawn();
			Ok(())
		}
	})
	.await
}

/// List files under a project for `@` file-reference completion. Skips heavy
/// generated directories (node_modules, .git, target, dist, …) and caps the
/// walk so the picker stays fast even in huge repos. Returns relative paths
/// with forward slashes; directories end with "/".
pub const SKIP_DIRS: &[&str] = &[
	"node_modules",
	".git",
	".hg",
	".svn",
	"target",
	"dist",
	"build",
	"out",
	".next",
	".nuxt",
	".cache",
	".venv",
	"venv",
	"__pycache__",
	".idea",
	".DS_Store",
	".turbo",
	".esbuild",
	"coverage",
	".parcel-cache",
	".yarn",
	".pnpm-store",
	".mypy_cache",
	".pytest_cache",
	".ruff_cache",
	".terraform",
	".gradle",
	"vendor",
];
pub const MAX_PROJECT_FILES: usize = 8000;

#[tauri::command]
pub async fn pi_project_files(project: String) -> Result<Vec<String>, String> {
	// Webview-driven and deliberately not contained to a root: it lists the
	// names of a directory the USER picked as a workspace (the file tree
	// panel). The worst a compromised renderer gains is an existence oracle
	// over an arbitrary directory — no file contents are read, and the same
	// information is one folder-picker away for the user anyway. Trust
	// boundary documented rather than fenced: there is no root to fence to.
	run_blocking(move || {
		let root = PathBuf::from(&project);
		if !root.is_dir() {
			return Err(format!("not a directory: {project}"));
		}
		if let Ok(canon) = std::fs::canonicalize(&root) {
			if !is_authorized_workspace(&canon) {
				return Err("workspace is not authorized".into());
			}
		}
		let mut out = Vec::new();
		let mut queue = std::collections::VecDeque::from([(root.clone(), String::new())]);
		'walk: while let Some((dir, prefix)) = queue.pop_front() {
			let Ok(entries) = std::fs::read_dir(&dir) else {
				continue;
			};
			for entry in entries.flatten() {
				if out.len() >= MAX_PROJECT_FILES {
					break 'walk;
				}
				let name = entry.file_name().to_string_lossy().into_owned();
				if SKIP_DIRS.contains(&name.as_str()) {
					continue;
				}
				let rel = if prefix.is_empty() {
					name.clone()
				} else {
					format!("{prefix}/{name}")
				};
				let Ok(ft) = entry.file_type() else { continue };
				if ft.is_dir() {
					out.push(format!("{rel}/"));
					queue.push_back((entry.path(), rel));
				} else if ft.is_file() {
					out.push(rel);
				}
			}
		}
		// Files before directories, then lexicographic.
		out.sort_by(|a, b| {
			let ad = a.ends_with('/');
			let bd = b.ends_with('/');
			if ad != bd {
				ad.cmp(&bd) // dirs last
			} else {
				a.cmp(b)
			}
		});
		Ok(out)
	})
	.await
}

/// Preview payload for a single file inside the active workspace.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceFilePreview {
	pub path: String,
	pub size: u64,
	/// "text" | "image" | "binary"
	pub kind: String,
	pub mime: Option<String>,
	/// UTF-8 text (for "text") or standard base64 payload (for "image").
	pub content: Option<String>,
	pub truncated: bool,
	pub total_lines: Option<usize>,
}

pub const MAX_TEXT_PREVIEW_BYTES: usize = 512 * 1024;
pub const MAX_IMAGE_PREVIEW_BYTES: usize = 8 * 1024 * 1024;

/// Resolve a file path strictly inside `project`. Accepts either a workspace-
/// relative path (no `..` traversal) or an absolute path whose canonical target
/// still sits inside the canonicalized workspace root.
pub fn resolve_workspace_file(
	project: &str,
	rel_or_abs: &str,
) -> Result<(PathBuf, String), String> {
	let canon_root =
		std::fs::canonicalize(project).map_err(|e| format!("invalid workspace directory: {e}"))?;
	if !canon_root.is_dir() {
		return Err(format!("not a directory: {project}"));
	}
	if !is_authorized_workspace(&canon_root) {
		return Err("workspace is not authorized".into());
	}
	let raw = Path::new(rel_or_abs);
	let candidate = if raw.is_absolute() {
		raw.to_path_buf()
	} else {
		for comp in raw.components() {
			if matches!(
				comp,
				std::path::Component::ParentDir
					| std::path::Component::RootDir
					| std::path::Component::Prefix(_)
			) {
				return Err("path escapes workspace".into());
			}
		}
		canon_root.join(raw)
	};
	let canon_file =
		std::fs::canonicalize(&candidate).map_err(|e| format!("cannot access file: {e}"))?;
	if !canon_file.starts_with(&canon_root) {
		return Err("path escapes workspace".into());
	}
	if !canon_file.is_file() {
		return Err(format!("not a file: {rel_or_abs}"));
	}
	let display_rel = canon_file
		.strip_prefix(&canon_root)
		.unwrap_or(&canon_file)
		.to_string_lossy()
		.replace('\\', "/");
	Ok((canon_file, display_rel))
}

fn image_mime_for_ext(path: &Path) -> Option<&'static str> {
	let ext = path.extension()?.to_str()?.to_ascii_lowercase();
	match ext.as_str() {
		"png" => Some("image/png"),
		"jpg" | "jpeg" => Some("image/jpeg"),
		"gif" => Some("image/gif"),
		"webp" => Some("image/webp"),
		"svg" => Some("image/svg+xml"),
		"bmp" => Some("image/bmp"),
		"ico" => Some("image/x-icon"),
		"avif" => Some("image/avif"),
		_ => None,
	}
}

/// Minimal standard base64 encoder (avoids adding a Cargo dependency for image preview).
pub fn encode_base64(input: &[u8]) -> String {
	const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
	let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
	for chunk in input.chunks(3) {
		let b0 = chunk[0] as u32;
		let b1 = if chunk.len() > 1 { chunk[1] as u32 } else { 0 };
		let b2 = if chunk.len() > 2 { chunk[2] as u32 } else { 0 };
		let n = (b0 << 16) | (b1 << 8) | b2;
		out.push(TABLE[((n >> 18) & 0x3f) as usize] as char);
		out.push(TABLE[((n >> 12) & 0x3f) as usize] as char);
		if chunk.len() > 1 {
			out.push(TABLE[((n >> 6) & 0x3f) as usize] as char);
		} else {
			out.push('=');
		}
		if chunk.len() > 2 {
			out.push(TABLE[(n & 0x3f) as usize] as char);
		} else {
			out.push('=');
		}
	}
	out
}

/// Read a workspace file for in-app preview (text/code/markdown/image/binary).
#[tauri::command]
pub async fn pi_read_workspace_file(
	project: String,
	path: String,
) -> Result<WorkspaceFilePreview, String> {
	run_blocking(move || {
		use std::io::Read;
		let (canon_file, display_rel) = resolve_workspace_file(&project, &path)?;
		let meta =
			std::fs::metadata(&canon_file).map_err(|e| format!("failed to stat file: {e}"))?;
		let size = meta.len();

		if let Some(mime) = image_mime_for_ext(&canon_file) {
			if size > MAX_IMAGE_PREVIEW_BYTES as u64 {
				return Ok(WorkspaceFilePreview {
					path: display_rel,
					size,
					kind: "binary".into(),
					mime: Some(mime.into()),
					content: None,
					truncated: true,
					total_lines: None,
				});
			}
			let file = std::fs::File::open(&canon_file)
				.map_err(|e| format!("failed to open image: {e}"))?;
			let mut bytes = Vec::with_capacity((size as usize).min(MAX_IMAGE_PREVIEW_BYTES));
			file.take(MAX_IMAGE_PREVIEW_BYTES as u64 + 1)
				.read_to_end(&mut bytes)
				.map_err(|e| format!("failed to read image: {e}"))?;
			if bytes.len() > MAX_IMAGE_PREVIEW_BYTES {
				return Ok(WorkspaceFilePreview {
					path: display_rel,
					size,
					kind: "binary".into(),
					mime: Some(mime.into()),
					content: None,
					truncated: true,
					total_lines: None,
				});
			}
			return Ok(WorkspaceFilePreview {
				path: display_rel,
				size,
				kind: "image".into(),
				mime: Some(mime.into()),
				content: Some(encode_base64(&bytes)),
				truncated: false,
				total_lines: None,
			});
		}

		let file =
			std::fs::File::open(&canon_file).map_err(|e| format!("failed to open file: {e}"))?;
		let mut buf = Vec::with_capacity((size as usize).min(MAX_TEXT_PREVIEW_BYTES));
		file.take((MAX_TEXT_PREVIEW_BYTES + 1) as u64)
			.read_to_end(&mut buf)
			.map_err(|e| format!("failed to read file: {e}"))?;
		let truncated = buf.len() > MAX_TEXT_PREVIEW_BYTES;
		if truncated {
			buf.truncate(MAX_TEXT_PREVIEW_BYTES);
		}

		// Fast binary sniff: NUL byte in the first 8 KiB.
		let probe_len = buf.len().min(8192);
		if buf[..probe_len].contains(&0) {
			return Ok(WorkspaceFilePreview {
				path: display_rel,
				size,
				kind: "binary".into(),
				mime: None,
				content: None,
				truncated: false,
				total_lines: None,
			});
		}

		// Trim at most 3 trailing bytes if truncation landed mid UTF-8 sequence.
		let text_slice = match std::str::from_utf8(&buf) {
			Ok(s) => s,
			Err(err) if truncated && buf.len().saturating_sub(err.valid_up_to()) <= 3 => {
				std::str::from_utf8(&buf[..err.valid_up_to()]).unwrap_or("")
			}
			Err(_) => {
				return Ok(WorkspaceFilePreview {
					path: display_rel,
					size,
					kind: "binary".into(),
					mime: None,
					content: None,
					truncated: false,
					total_lines: None,
				});
			}
		};

		let total_lines = if text_slice.is_empty() {
			0
		} else {
			text_slice.bytes().filter(|&b| b == b'\n').count() + 1
		};
		Ok(WorkspaceFilePreview {
			path: display_rel,
			size,
			kind: "text".into(),
			mime: Some("text/plain".into()),
			content: Some(text_slice.to_string()),
			truncated,
			total_lines: Some(total_lines),
		})
	})
	.await
}

/// Reveal a workspace file in the OS file manager (Explorer / Finder / xdg-open).
#[tauri::command]
pub async fn pi_reveal_workspace_file(project: String, path: String) -> Result<(), String> {
	run_blocking(move || {
		let (canon_file, _) = resolve_workspace_file(&project, &path)?;
		#[cfg(target_os = "windows")]
		{
			let clean = strip_verbatim_prefix(&canon_file);
			let mut cmd = system_command("explorer");
			cmd.arg(format!("/select,{}", clean.display()));
			no_console_window(&mut cmd);
			let _ = cmd.spawn();
			Ok(())
		}
		#[cfg(target_os = "macos")]
		{
			let _ = system_command("open").arg("-R").arg(&canon_file).spawn();
			Ok(())
		}
		#[cfg(all(not(target_os = "windows"), not(target_os = "macos")))]
		{
			let dir = canon_file.parent().unwrap_or(&canon_file);
			let _ = system_command("xdg-open").arg(dir).spawn();
			Ok(())
		}
	})
	.await
}

const BLOCKED_OPEN_EXTS: &[&str] = &[
	"exe", "bat", "cmd", "com", "msi", "ps1", "vbs", "vbe", "js", "jse", "wsf", "wsh", "scr",
	"hta", "lnk", "reg", "pif", "msc", "cpl",
];

/// Open a workspace file with the OS default application (via `opener` /
/// `ShellExecuteW` instead of `cmd /C start`, preventing shell metacharacter
/// injection, and refusing executable file types).
#[tauri::command]
pub async fn pi_open_workspace_file(
	app: AppHandle,
	project: String,
	path: String,
) -> Result<(), String> {
	run_blocking(move || {
		let (canon_file, _) = resolve_workspace_file(&project, &path)?;
		if canon_file
			.extension()
			.and_then(|e| e.to_str())
			.is_some_and(|ext| BLOCKED_OPEN_EXTS.contains(&ext.to_ascii_lowercase().as_str()))
		{
			return Err("refusing to open executable file type".into());
		}
		let clean = strip_verbatim_prefix(&canon_file);
		app.opener()
			.open_path(clean.to_string_lossy().as_ref(), None::<&str>)
			.map_err(|e| format!("failed to open file: {e}"))
	})
	.await
}

/// One step of a subagent run, as shown in the chat's live panel.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct SubagentStepInfo {
	pub label: String,
	pub agent: String,
	pub status: String,
	pub model: Option<String>,
	pub turn_count: u64,
	pub tool_count: u64,
	/// Most recent finished tool call — the "what is it doing" line.
	pub last_tool: Option<String>,
	pub last_tool_args: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SubagentRunInfo {
	pub run_id: String,
	pub mode: String,
	pub state: String,
	pub started_at: Option<u64>,
	pub steps: Vec<SubagentStepInfo>,
}

/// The pi-subagents extension keeps live run state under
/// `%TEMP%/pi-subagents*/async-subagent-runs/<run-id>/status.json`. The
/// extension dir suffix carries the OS user when several share a machine,
/// so match the prefix instead of an exact name.
pub fn subagent_run_dirs() -> Vec<PathBuf> {
	let mut out = Vec::new();
	let Ok(temp_entries) = std::fs::read_dir(std::env::temp_dir()) else {
		return out;
	};
	for entry in temp_entries.flatten() {
		if !entry
			.file_name()
			.to_string_lossy()
			.starts_with("pi-subagents")
		{
			continue;
		}
		let Ok(run_entries) = std::fs::read_dir(entry.path().join("async-subagent-runs")) else {
			continue;
		};
		for run in run_entries.flatten() {
			if run.path().join("status.json").is_file() {
				out.push(run.path());
			}
		}
	}
	out
}

/// Terminal states of a run; anything else counts as active.
pub fn subagent_run_terminal(state: &str) -> bool {
	matches!(
		state,
		"complete"
			| "completed"
			| "failed"
			| "error"
			| "cancelled"
			| "canceled"
			| "timeout"
			| "aborted"
	)
}

/// Parse a status.json into a run summary. Returns None for runs belonging
/// to another session, terminal runs, and stale "active" runs: a crashed
/// extension leaves status.json behind mid-state, and without the freshness
/// check the panel would show a dead run forever.
pub fn parse_subagent_status(
	v: &serde_json::Value,
	session_lower: &str,
	now_ms: u64,
) -> Option<SubagentRunInfo> {
	let sid = v.get("sessionId").and_then(|x| x.as_str())?;
	if canonical_or(Path::new(sid))
		.to_string_lossy()
		.to_lowercase()
		!= session_lower
	{
		return None;
	}
	let state = v
		.get("state")
		.and_then(|x| x.as_str())
		.unwrap_or("")
		.to_string();
	if subagent_run_terminal(&state) {
		return None;
	}
	let last_update = v.get("lastUpdate").and_then(|x| x.as_u64());
	if now_ms.saturating_sub(last_update.unwrap_or(0)) > 15 * 60 * 1000 {
		return None;
	}
	let steps = v
		.get("steps")
		.and_then(|x| x.as_array())
		.map(|arr| {
			arr.iter()
				.map(|s| {
					let last = s
						.get("recentTools")
						.and_then(|x| x.as_array())
						.and_then(|tools| tools.last());
					SubagentStepInfo {
						label: s
							.get("label")
							.and_then(|x| x.as_str())
							.unwrap_or("")
							.to_string(),
						agent: s
							.get("agent")
							.and_then(|x| x.as_str())
							.unwrap_or("")
							.to_string(),
						status: s
							.get("status")
							.and_then(|x| x.as_str())
							.unwrap_or("")
							.to_string(),
						model: s
							.get("model")
							.and_then(|x| x.as_str())
							.map(|m| m.to_string()),
						turn_count: s.get("turnCount").and_then(|x| x.as_u64()).unwrap_or(0),
						tool_count: s.get("toolCount").and_then(|x| x.as_u64()).unwrap_or(0),
						last_tool: last
							.and_then(|t| t.get("tool"))
							.and_then(|x| x.as_str())
							.map(|n| n.to_string()),
						last_tool_args: last
							.and_then(|t| t.get("args"))
							.and_then(|x| x.as_str())
							.map(|a| a.chars().take(120).collect()),
					}
				})
				.collect()
		})
		.unwrap_or_default();
	Some(SubagentRunInfo {
		run_id: v
			.get("runId")
			.and_then(|x| x.as_str())
			.unwrap_or("")
			.to_string(),
		mode: v
			.get("mode")
			.and_then(|x| x.as_str())
			.unwrap_or("")
			.to_string(),
		state,
		started_at: v.get("startedAt").and_then(|x| x.as_u64()),
		steps,
	})
}

/// Live status of the subagent runs belonging to a session, for the chat's
/// subagent panel. The frontend polls this while a task is working.
#[tauri::command]
pub async fn pi_subagent_runs(session: String) -> Result<Vec<SubagentRunInfo>, String> {
	run_blocking(move || {
		let session_lower = canonical_or(Path::new(&session))
			.to_string_lossy()
			.to_lowercase();
		let now_ms = unix_ms(std::time::SystemTime::now());
		let mut runs: Vec<SubagentRunInfo> = subagent_run_dirs()
			.iter()
			.filter_map(|dir| {
				let raw = std::fs::read_to_string(dir.join("status.json")).ok()?;
				let v = serde_json::from_str::<serde_json::Value>(&raw).ok()?;
				parse_subagent_status(&v, &session_lower, now_ms)
			})
			.collect();
		runs.sort_by_key(|r| std::cmp::Reverse(r.started_at));
		Ok(runs)
	})
	.await
}

// ===================================================================
// Project trust (/trust): read/write ~/.pi/agent/trust.json with the same
// shape pi uses — a map of canonical absolute directory → true|false — and
// the global `defaultProjectTrust` fallback in ~/.pi/agent/settings.json.
// ===================================================================
pub(crate) fn agent_dir() -> PathBuf {
	// Prefer the SDK's canonical PI_CODING_AGENT_DIR; fall back to legacy
	// PI_AGENT_DIR so existing setups and tests keep working.
	for var in ["PI_CODING_AGENT_DIR", "PI_AGENT_DIR"] {
		if let Some(dir) = std::env::var_os(var).filter(|v| !v.to_string_lossy().trim().is_empty())
		{
			return PathBuf::from(dir);
		}
	}
	home_dir()
		.map(|h| h.join(".pi").join("agent"))
		.unwrap_or_else(|| PathBuf::from(".pi/agent"))
}

pub fn trust_file_path() -> PathBuf {
	agent_dir().join("trust.json")
}

pub fn settings_file_path() -> PathBuf {
	agent_dir().join("settings.json")
}

pub fn read_json_map(path: &Path) -> serde_json::Map<String, serde_json::Value> {
	read_json_map_strict(path).unwrap_or_default()
}

pub fn read_json_map_strict(
	path: &Path,
) -> Result<serde_json::Map<String, serde_json::Value>, String> {
	match std::fs::read_to_string(path) {
		Ok(content) => {
			let value: serde_json::Value = serde_json::from_str(&content).map_err(|e| {
				format!(
					"{} is corrupted ({e}); refusing to overwrite",
					path.display()
				)
			})?;
			value.as_object().cloned().ok_or_else(|| {
				format!(
					"{} root must be an object; refusing to overwrite",
					path.display()
				)
			})
		}
		Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(serde_json::Map::new()),
		Err(e) => Err(format!("failed to read {}: {e}", path.display())),
	}
}

/// Normalize a directory path for trust.json lookups/writes (matches pi's
/// canonicalize + Windows verbatim strip).
pub fn normalize_trust_path(dir: &Path) -> PathBuf {
	std::fs::canonicalize(dir)
		.map(|p| super::util::strip_verbatim_prefix(&p))
		.unwrap_or_else(|_| super::util::strip_verbatim_prefix(dir))
}

/// Serializes trust/settings read-modify-write so concurrent calls can't
/// clobber each other (mirrors AUTH_MUTEX for auth.json in extras.rs).
pub static TRUST_MUTEX: std::sync::Mutex<()> = std::sync::Mutex::new(());

pub fn write_json_map(
	path: &Path,
	map: &serde_json::Map<String, serde_json::Value>,
) -> Result<(), String> {
	let raw = serde_json::to_string_pretty(map).map_err(|e| e.to_string())?;
	write_atomic(path, raw.as_bytes(), false)
}

/// Nearest saved decision for a directory, walking up its parents (mirrors
/// pi's findNearestTrustEntry, including case/separator-insensitive matching
/// on Windows).
pub fn find_nearest_trust(
	map: &serde_json::Map<String, serde_json::Value>,
	dir: &Path,
) -> Option<bool> {
	let normalized = normalize_trust_path(dir);
	let mut current = normalized.as_path();
	loop {
		for (k, v) in map {
			if super::util::paths_equal_ci(Path::new(k), current, cfg!(windows)) {
				if let Some(b) = v.as_bool() {
					return Some(b);
				}
			}
		}
		match current.parent() {
			Some(p) if p != current => current = p,
			_ => return None,
		}
	}
}

#[tauri::command]
pub async fn pi_trust_get(project: String) -> Result<Option<bool>, String> {
	run_blocking(move || {
		let map = read_json_map(&trust_file_path());
		Ok(find_nearest_trust(&map, Path::new(&project)))
	})
	.await
}

/// decision: Some(true) = trust, Some(false) = deny, None = clear the entry.
#[tauri::command]
pub async fn pi_trust_set(project: String, decision: Option<bool>) -> Result<(), String> {
	run_blocking(move || {
		let path = trust_file_path();
		let _guard = TRUST_MUTEX
			.lock()
			.map_err(|e| format!("trust lock poisoned: {e}"))?;
		super::util::with_pi_file_lock(&path, || {
			let mut map = read_json_map_strict(&path)?;
			let key_path = normalize_trust_path(Path::new(&project));
			map.retain(|k, _| !super::util::paths_equal_ci(Path::new(k), &key_path, cfg!(windows)));
			if let Some(d) = decision {
				map.insert(
					key_path.to_string_lossy().into_owned(),
					serde_json::json!(d),
				);
			}
			write_json_map(&path, &map)
		})
	})
	.await
}

#[tauri::command]
pub async fn pi_trust_default_get() -> Result<String, String> {
	run_blocking(|| {
		let map = read_json_map(&settings_file_path());
		Ok(map
			.get("defaultProjectTrust")
			.and_then(|x| x.as_str())
			.unwrap_or("ask")
			.to_string())
	})
	.await
}

#[tauri::command]
pub async fn pi_trust_default_set(value: String) -> Result<(), String> {
	if !["ask", "always", "never"].contains(&value.as_str()) {
		return Err("invalid trust mode: expected ask/always/never".into());
	}
	run_blocking(move || {
		let path = settings_file_path();
		let _guard = TRUST_MUTEX
			.lock()
			.map_err(|e| format!("trust lock poisoned: {e}"))?;
		super::util::with_pi_file_lock(&path, || {
			let mut map = read_json_map_strict(&path)?;
			map.insert("defaultProjectTrust".into(), serde_json::json!(value));
			write_json_map(&path, &map)
		})
	})
	.await
}

// ===================================================================
// External editor (TUI Ctrl+G): write the draft to a temp file, open the
// system editor, wait for it to close, and read the result back.
// ===================================================================
/// Wait for a spawned editor child to exit, giving up after `EDITOR_WAIT`.
/// `open -W -a TextEdit` on macOS waits for the APP to quit (or returns
/// immediately when TextEdit is already running — reading back an unedited
/// draft); a plain `child.wait()` can therefore hang the command forever.
/// On timeout the child is killed by pid so the blocking thread is not leaked.
pub fn wait_editor_with_timeout(
	mut child: Child,
	timeout: Duration,
) -> Result<std::process::ExitStatus, String> {
	let (tx, rx) = std::sync::mpsc::channel();
	let (kill_tx, kill_rx) = std::sync::mpsc::channel::<()>();
	thread::spawn(move || {
		// Keep `child` owned inside this thread so timeout kills never race
		// against `wait()` reaping the child and allowing OS PID reuse.
		loop {
			if kill_rx.try_recv().is_ok() {
				kill_process_tree(&mut child);
				return;
			}
			match child.try_wait() {
				Ok(Some(status)) => {
					let _ = tx.send(Ok(status));
					return;
				}
				Ok(None) => thread::sleep(Duration::from_millis(100)),
				Err(e) => {
					let _ = tx.send(Err(e));
					return;
				}
			}
		}
	});
	match rx.recv_timeout(timeout) {
		Ok(Ok(status)) => Ok(status),
		Ok(Err(e)) => Err(format!("failed to wait for editor: {e}")),
		Err(_) => {
			let _ = kill_tx.send(());
			Err(format!(
				"editor did not close within {}s — aborted (save the draft in the editor and paste it manually)",
				timeout.as_secs()
			))
		}
	}
}

pub const EDITOR_WAIT: Duration = Duration::from_secs(30 * 60);

#[tauri::command]
pub async fn pi_external_edit(text: Option<String>) -> Result<String, String> {
	run_blocking(move || {
		// Unique name (pid + nanos): avoids concurrent-edit collisions and the
		// predictable-path symlink race a fixed `tau-editor-{pid}.md` invites.
		let unique = std::time::SystemTime::now()
			.duration_since(std::time::UNIX_EPOCH)
			.map(|d| d.as_nanos())
			.unwrap_or(0);
		let tmp =
			std::env::temp_dir().join(format!("tau-editor-{}-{unique}.md", std::process::id()));
		// The draft can hold anything the user typed — keep it owner-only on
		// Unix instead of the default world-readable umask.
		write_private(&tmp, text.unwrap_or_default().as_bytes())
			.map_err(|e| format!("failed to write draft: {e}"))?;
		let editor = std::env::var("VISUAL")
			.or_else(|_| std::env::var("EDITOR"))
			.ok();
		let status = if let Some(ed) = editor {
			// Split into program + args (e.g. "code --wait"): treating the
			// whole string as one executable path fails for that common form.
			let mut parts = ed.split_whitespace();
			let program = parts.next().unwrap_or(ed.as_str());
			let mut cmd = Command::new(program);
			cmd.args(parts).arg(&tmp);
			no_console_window(&mut cmd)
				.spawn()
				.map_err(|e| format!("failed to launch editor: {e}"))
		} else {
			#[cfg(target_os = "macos")]
			{
				let mut cmd = system_command("open");
				cmd.args(["-W", "-a", "TextEdit"]).arg(&tmp);
				cmd.spawn()
					.map_err(|e| format!("failed to launch editor: {e}"))
			}
			#[cfg(not(target_os = "macos"))]
			{
				let mut cmd = system_command(if cfg!(windows) { "notepad" } else { "nano" });
				cmd.arg(&tmp);
				#[cfg(windows)]
				no_console_window(&mut cmd);
				cmd.spawn()
					.map_err(|e| format!("failed to launch editor: {e}"))
			}
		};
		// Wait on the blocking thread (this whole closure already runs on one)
		// with a watchdog so a wedged editor can't hang the command forever.
		let status = match status {
			Ok(child) => wait_editor_with_timeout(child, EDITOR_WAIT),
			Err(e) => Err(e),
		};
		let result = std::fs::read_to_string(&tmp);
		let _ = std::fs::remove_file(&tmp);
		match (status, result) {
			(Ok(s), Ok(content)) if s.success() => Ok(content),
			(Ok(s), Ok(_)) => Err(format!("editor exited with status {s}")),
			(Ok(_), Err(e)) => Err(format!("failed to read draft back: {e}")),
			(Err(e), _) => Err(e),
		}
	})
	.await
}

/// Pick a workspace folder. The dialog is `blocking` from the plugin's point
/// of view, so run it on a blocking thread: invoked as a sync command it
/// would call `rx.recv()` on the main thread and freeze the window while
/// the dialog is open (the modal run loop stalls behind the blocked main
/// thread).
#[tauri::command]
pub async fn pi_open_workspace(app: AppHandle) -> Result<Option<String>, String> {
	use tauri_plugin_dialog::DialogExt;
	let picked =
		tauri::async_runtime::spawn_blocking(move || app.dialog().file().blocking_pick_folder())
			.await
			.map_err(|e| e.to_string())?;
	if let Some(ref fp) = picked {
		if let Ok(p) = fp.clone().into_path() {
			authorize_workspace(&p);
		}
	}
	Ok(picked.map(|p| p.to_string()))
}

/// Create (if needed) and return Tau's no-project working directory.
///
/// The frontend caches the value so its very first render can already tell
/// whether the active workspace is this scratch directory; the actual path is
/// owned here so it can never drift between the two sides.
#[tauri::command]
pub async fn pi_no_project_dir() -> Result<String, String> {
	run_blocking(|| no_project_dir().map(|p| p.to_string_lossy().into_owned())).await
}

#[cfg(test)]
mod workspace_file_tests {
	use super::super::util::unique_suffix;
	use super::*;

	#[test]
	fn base64_encodes_rfc4648_vectors() {
		assert_eq!(encode_base64(b""), "");
		assert_eq!(encode_base64(b"f"), "Zg==");
		assert_eq!(encode_base64(b"fo"), "Zm8=");
		assert_eq!(encode_base64(b"foo"), "Zm9v");
		assert_eq!(encode_base64(b"foobar"), "Zm9vYmFy");
	}

	#[test]
	fn resolve_workspace_file_blocks_traversal_and_allows_in_root() {
		let base = std::env::temp_dir().join(format!("tau-ws-test-{}", unique_suffix()));
		let sub = base.join("src");
		std::fs::create_dir_all(&sub).unwrap();
		let inside = sub.join("hello.txt");
		std::fs::write(&inside, "hello").unwrap();

		let root_str = base.to_string_lossy().into_owned();
		let (resolved, rel) = resolve_workspace_file(&root_str, "src/hello.txt").unwrap();
		assert!(resolved.is_file());
		assert_eq!(rel, "src/hello.txt");

		// Absolute path inside workspace is allowed too (e.g. from tool call args).
		let abs_str = inside.to_string_lossy().into_owned();
		let (_, rel2) = resolve_workspace_file(&root_str, &abs_str).unwrap();
		assert_eq!(rel2, "src/hello.txt");

		// Parent directory traversal must be rejected.
		assert!(resolve_workspace_file(&root_str, "../outside.txt").is_err());

		let _ = std::fs::remove_dir_all(&base);
	}
}
