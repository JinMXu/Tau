use std::{
	fs,
	io::{BufWriter, Write},
	path::PathBuf,
	sync::Mutex,
	time::{SystemTime, UNIX_EPOCH},
};

use tauri::{AppHandle, Manager};

struct LogWriterState {
	path: PathBuf,
	writer: BufWriter<fs::File>,
	bytes_written: u64,
}

#[tauri::command]
pub fn diag_heartbeat_enabled() -> bool {
	matches!(
		std::env::var("TAU_DIAG_HEARTBEAT")
			.ok()
			.as_deref()
			.map(str::trim),
		Some("1" | "true" | "TRUE")
	)
}

/// Minimal structured runtime log under the app config dir (`logs/tau.log`).
/// Kept intentionally small: startup milestones and command errors only.
static LOG_STATE: Mutex<Option<LogWriterState>> = Mutex::new(None);

fn log_path(app: &AppHandle) -> PathBuf {
	app.path()
		.app_config_dir()
		.unwrap_or_else(|_| PathBuf::from("."))
		.join("logs")
		.join("tau.log")
}

/// Rotate the log once it exceeds this size, so a long-running app can't grow
/// it without bound (the 15s heartbeat alone would add ~4 MB/month).
const MAX_LOG_BYTES: u64 = 5 * 1024 * 1024;

/// Best-effort secret masking for log lines. tau.log goes verbatim into the
/// diagnostics export, so a chatty provider error (they occasionally echo the
/// Authorization header) must not carry credentials into a file the user
/// shares. Deliberately pattern-based, not a secret store scan.
fn redact(message: &str) -> String {
	let mut out = message.to_string();
	// Bearer tokens: "Bearer <token>" up to the next delimiter that cannot
	// appear in a token. Advance `search_from` past each replacement so a
	// short or already-redacted token never halts redaction for later ones.
	let mut bearer_from = 0;
	while let Some(rel) = out[bearer_from..].find("Bearer ") {
		let start = bearer_from + rel + "Bearer ".len();
		let end = out[start..]
			.find(|c: char| {
				!(c.is_ascii_alphanumeric() || matches!(c, '.' | '_' | '-' | '+' | '/' | '=' | '~'))
			})
			.map(|i| start + i)
			.unwrap_or(out.len());
		if end > start + 4 {
			out.replace_range(start..end, "***");
			bearer_from = start + 3;
		} else {
			bearer_from = end.max(start);
		}
		if bearer_from >= out.len() {
			break;
		}
	}
	// OpenAI-style key prefixes (sk-, sk-ant-, sk-proj-, …).
	for prefix in ["sk-ant-", "sk-proj-", "sk-"] {
		let mut search_from = 0;
		while let Some(rel) = out[search_from..].find(prefix) {
			let start = search_from + rel;
			let key_start = start + prefix.len();
			let end = out[key_start..]
				.find(|c: char| !(c.is_ascii_alphanumeric() || matches!(c, '_' | '-')))
				.map(|i| key_start + i)
				.unwrap_or(out.len());
			if end > key_start + 4 {
				let replacement = format!("{}***", prefix.trim_end_matches('-'));
				out.replace_range(start..end, &replacement);
				// Advance by the exact replacement length (`prefix.len() + 2`),
				// never `prefix.len() + 3` which would land inside a trailing
				// multi-byte UTF-8 char and panic on the next slice.
				search_from = start + replacement.len();
			} else {
				search_from = end.max(key_start);
			}
			if search_from >= out.len() {
				break;
			}
		}
	}
	out
}

pub fn log(app: &AppHandle, level: &str, message: &str) {
	let mut guard = match LOG_STATE.lock() {
		Ok(g) => g,
		Err(poisoned) => poisoned.into_inner(),
	};
	let path = log_path(app);
	let now = SystemTime::now()
		.duration_since(UNIX_EPOCH)
		.map(|d| d.as_millis())
		.unwrap_or(0);
	let line = format!("[{now}] [{level}] {}\n", redact(message));
	let line_bytes = line.as_bytes();

	let needs_reopen = guard
		.as_ref()
		.is_none_or(|s| s.path != path || s.bytes_written > MAX_LOG_BYTES);
	if needs_reopen {
		*guard = None;
		if let Some(dir) = path.parent() {
			let _ = fs::create_dir_all(dir);
		}
		if fs::metadata(&path).map(|m| m.len()).unwrap_or(0) > MAX_LOG_BYTES {
			let backup = path.with_extension("log.1");
			let _ = fs::remove_file(&backup);
			let _ = fs::rename(&path, &backup);
		}
		if let Ok(file) = fs::OpenOptions::new().create(true).append(true).open(&path) {
			let initial_len = file.metadata().map(|m| m.len()).unwrap_or(0);
			*guard = Some(LogWriterState {
				path,
				writer: BufWriter::new(file),
				bytes_written: initial_len,
			});
		}
	}

	if let Some(state) = guard.as_mut() {
		if state.writer.write_all(line_bytes).is_ok() {
			let _ = state.writer.flush();
			state.bytes_written += line_bytes.len() as u64;
		} else {
			*guard = None;
		}
	}
}

pub fn log_info(app: &AppHandle, message: &str) {
	log(app, "info", message);
}

pub fn log_warn(app: &AppHandle, message: &str) {
	log(app, "warn", message);
}

pub fn log_error(app: &AppHandle, message: &str) {
	log(app, "error", message);
}

/// Build a plain-text diagnostics bundle for the "导出诊断日志" settings
/// action: a small environment header followed by the current log and the
/// rotated previous log (when present), so a crash/freeze report is a single
/// file the user can hand to developers.
pub fn collect_bundle(app: &AppHandle) -> String {
	let info = app.package_info();
	let path = log_path(app);
	let mut out = String::new();
	out.push_str(&format!("app: {} {}\n", info.name, info.version));
	out.push_str(&format!(
		"os: {} {}\n",
		std::env::consts::OS,
		std::env::consts::ARCH
	));
	out.push_str(&format!("log path: {}\n", path.display()));
	out.push_str("\n==== tau.log ====\n");
	match fs::read_to_string(&path) {
		Ok(s) => out.push_str(&s),
		Err(e) => out.push_str(&format!("<unreadable: {e}>\n")),
	}
	let backup = path.with_extension("log.1");
	if backup.exists() {
		out.push_str("\n==== tau.log.1 (rotated) ====\n");
		match fs::read_to_string(&backup) {
			Ok(s) => out.push_str(&s),
			Err(e) => out.push_str(&format!("<unreadable: {e}>\n")),
		}
	}
	out
}

#[cfg(test)]
mod tests {
	use super::redact;

	#[test]
	fn masks_key_at_end_of_message() {
		// The regression: a secret ending the message overshot the search
		// offset past the (shorter) replacement and panicked on the next slice.
		assert_eq!(
			redact("Incorrect API key provided: sk-1234567890"),
			"Incorrect API key provided: sk***"
		);
	}

	#[test]
	fn masks_key_at_end_for_every_prefix() {
		assert_eq!(redact("key sk-ant-abcdef1234"), "key sk-ant***");
		assert_eq!(redact("key sk-proj-abcdef1234"), "key sk-proj***");
		assert_eq!(redact("key sk-abcdef1234"), "key sk***");
	}

	#[test]
	fn masks_key_in_the_middle() {
		assert_eq!(
			redact("auth failed for key sk-1234567890 while calling api"),
			"auth failed for key sk*** while calling api",
		);
	}

	#[test]
	fn masks_multiple_keys() {
		assert_eq!(
			redact("first sk-aaaaaaaaaa then sk-bbbbbbbbbb"),
			"first sk*** then sk***",
		);
	}

	#[test]
	fn masks_bearer_token() {
		assert_eq!(
			redact("Authorization: Bearer abcdef1234567890 failed"),
			"Authorization: Bearer *** failed",
		);
		assert_eq!(redact("Bearer deadbeefdeadbeef"), "Bearer ***");
	}

	#[test]
	fn leaves_short_or_absent_keys_alone() {
		// Below the length floor the loop must not mask (and must not spin).
		assert_eq!(redact("key sk-abc is too short"), "key sk-abc is too short");
		assert_eq!(redact("nothing to see here"), "nothing to see here");
		assert_eq!(redact(""), "");
	}

	#[test]
	fn key_immediately_at_end_after_other_content() {
		// Non-ASCII before and immediately after the key: byte offsets must stay on char boundaries.
		assert_eq!(redact("错误：密钥 sk-1234567890"), "错误：密钥 sk***");
		assert_eq!(redact("密钥 sk-1234567890无效"), "密钥 sk***无效");
	}

	#[test]
	fn masks_multiple_bearer_tokens_and_short_first() {
		assert_eq!(
			redact("first Bearer aaaaaaaa1111 then Bearer bbbbbbbb2222"),
			"first Bearer *** then Bearer ***"
		);
		assert_eq!(
			redact("short Bearer ok then Bearer longsecret1234"),
			"short Bearer ok then Bearer ***"
		);
	}
}
