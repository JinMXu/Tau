use std::{
	fs::OpenOptions,
	io::Write,
	path::{Path, PathBuf},
	process::Command,
	sync::{Mutex, MutexGuard},
};

/// Suppress the console window for a child process on Windows. Without this,
/// every console-subsystem child (node, git, …) spawned from the borderless
/// GUI (windows_subsystem = "windows", no console of its own) would pop a
/// black cmd window that flashes open and closed.
#[cfg(windows)]
pub(crate) fn no_console_window(cmd: &mut Command) -> &mut Command {
	use std::os::windows::process::CommandExt;
	const CREATE_NO_WINDOW: u32 = 0x08000000;
	cmd.creation_flags(CREATE_NO_WINDOW)
}

#[cfg(not(windows))]
pub(crate) fn no_console_window(cmd: &mut Command) -> &mut Command {
	cmd
}

/// `Command` for a well-known system tool, resolved to its absolute system
/// path when possible. Windows' search order includes the exe's directory and
/// (unless NoDefaultCurrentDirectoryInExePath is set) the current directory,
/// so a bare `Command::new("curl")` could be shadowed by a same-user binary
/// parked next to the (per-user installable) app. Only fixed system tools go
/// through here — user-installed tools (git, gh) stay on PATH.
pub(crate) fn system_command(tool: &str) -> Command {
	let absolute = if cfg!(windows) {
		std::env::var_os("WINDIR").map(|w| {
			let base = PathBuf::from(w);
			if tool.eq_ignore_ascii_case("explorer") {
				base.join("explorer.exe")
			} else {
				base.join("System32").join(format!("{tool}.exe"))
			}
		})
	} else {
		match tool {
			"open" => Some(PathBuf::from("/usr/bin/open")),
			"xdg-open" => Some(PathBuf::from("/usr/bin/xdg-open")),
			_ => None,
		}
	};
	match absolute.filter(|p| p.is_file()) {
		Some(p) => Command::new(p),
		None => Command::new(tool),
	}
}

/// Lock a mutex, recovering from a poisoned state instead of panicking.
pub(crate) fn lock_recover<T>(m: &Mutex<T>) -> MutexGuard<'_, T> {
	m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Strip Windows verbatim path prefixes (`\\?\` and `\\?\UNC\`).
pub(crate) fn strip_verbatim_prefix(path: &Path) -> PathBuf {
	let raw = path.to_string_lossy();
	if let Some(rest) = raw.strip_prefix(r"\\?\UNC\") {
		PathBuf::from(format!(r"\\{rest}"))
	} else if let Some(rest) = raw.strip_prefix(r"\\?\") {
		PathBuf::from(rest)
	} else {
		path.to_path_buf()
	}
}

/// Kill a child process and its entire process tree.
pub(crate) fn kill_process_tree(child: &mut std::process::Child) {
	#[cfg(windows)]
	{
		use std::process::Stdio;
		let mut taskkill = system_command("taskkill");
		taskkill
			.args(["/PID", &child.id().to_string(), "/T", "/F"])
			.stdin(Stdio::null())
			.stdout(Stdio::null())
			.stderr(Stdio::null());
		no_console_window(&mut taskkill);
		let _ = taskkill.status();
	}
	#[cfg(unix)]
	unsafe {
		let _ = libc::kill(-(child.id() as i32), libc::SIGKILL);
	}
	let _ = child.kill();
	let _ = child.wait();
}

fn open_new_file(path: &Path, private: bool) -> Result<std::fs::File, String> {
	let mut opts = OpenOptions::new();
	opts.write(true).create_new(true);
	#[cfg(unix)]
	if private {
		use std::os::unix::fs::OpenOptionsExt;
		opts.mode(0o600);
	}
	#[cfg(not(unix))]
	let _ = private;
	opts.open(path)
		.map_err(|e| format!("failed to create {}: {e}", path.display()))
}

struct DirLockGuard {
	lock_dir: PathBuf,
}

impl Drop for DirLockGuard {
	fn drop(&mut self) {
		let _ = std::fs::remove_dir(&self.lock_dir);
	}
}

fn lock_dir_for(path: &Path) -> PathBuf {
	let target = std::fs::canonicalize(path)
		.map(|p| strip_verbatim_prefix(&p))
		.unwrap_or_else(|_| path.to_path_buf());
	let mut os = target.into_os_string();
	os.push(".lock");
	PathBuf::from(os)
}

/// Cross-process file lock interoperable with Node `proper-lockfile`
/// (`<path>.lock` directory created atomically via `mkdir`).
pub(crate) fn with_pi_file_lock<T>(
	path: &Path,
	f: impl FnOnce() -> Result<T, String>,
) -> Result<T, String> {
	if let Some(parent) = path.parent() {
		std::fs::create_dir_all(parent)
			.map_err(|e| format!("failed to create {}: {e}", parent.display()))?;
	}
	let lock_dir = lock_dir_for(path);
	const STALE_AFTER: std::time::Duration = std::time::Duration::from_secs(30);
	const MAX_WAIT: std::time::Duration = std::time::Duration::from_secs(10);
	let deadline = std::time::Instant::now() + MAX_WAIT;
	let mut delay_ms = 20u64;
	let mut perm_retries = 0u32;
	let _guard = loop {
		match std::fs::create_dir(&lock_dir) {
			Ok(()) => {
				break DirLockGuard {
					lock_dir: lock_dir.clone(),
				}
			}
			Err(e) if e.kind() == std::io::ErrorKind::AlreadyExists => {
				let is_stale = std::fs::metadata(&lock_dir)
					.ok()
					.and_then(|m| m.modified().ok())
					.and_then(|mtime| std::time::SystemTime::now().duration_since(mtime).ok())
					.is_some_and(|age| age > STALE_AFTER);
				if is_stale {
					let _ = std::fs::remove_dir_all(&lock_dir);
					continue;
				}
				if std::time::Instant::now() >= deadline {
					return Err(format!(
						"timed out waiting for file lock on {}",
						path.display()
					));
				}
				std::thread::sleep(std::time::Duration::from_millis(delay_ms));
				delay_ms = (delay_ms * 2).min(100);
			}
			#[cfg(windows)]
			Err(e) if e.kind() == std::io::ErrorKind::PermissionDenied && perm_retries < 5 => {
				// Windows can briefly return ACCESS_DENIED while a just-removed
				// lock directory is still in DELETE_PENDING state.
				perm_retries += 1;
				std::thread::sleep(std::time::Duration::from_millis(20));
			}
			Err(e) => {
				let _ = &mut perm_retries;
				return Err(format!(
					"failed to acquire file lock {}: {e}",
					lock_dir.display()
				));
			}
		}
	};
	f()
}

/// Atomically write `data` to `path` via a unique sibling temp file + rename.
/// When `private` is true, creates the temp file with mode `0600` on Unix so
/// secrets are never readable during a chmod window.
pub(crate) fn write_atomic(path: &Path, data: &[u8], private: bool) -> Result<(), String> {
	if let Some(dir) = path.parent() {
		std::fs::create_dir_all(dir)
			.map_err(|e| format!("failed to create {}: {e}", dir.display()))?;
	}
	let name = path.file_name().unwrap_or_default().to_string_lossy();
	let tmp = path.with_file_name(format!(".{name}.{}.tmp", unique_suffix()));
	let write_res = (|| -> Result<(), String> {
		let mut f = open_new_file(&tmp, private)?;
		f.write_all(data)
			.and_then(|_| f.flush())
			.map_err(|e| format!("failed to write {}: {e}", tmp.display()))?;
		Ok(())
	})();
	if let Err(e) = write_res {
		let _ = std::fs::remove_file(&tmp);
		return Err(e);
	}
	std::fs::rename(&tmp, path).map_err(|e| {
		let _ = std::fs::remove_file(&tmp);
		format!("failed to persist {}: {e}", path.display())
	})
}

/// Write `data` to `path`, restricted to the current user on Unix. Temp files
/// carrying session drafts / shared sessions / request bodies must not fall
/// out world-readable through the default umask.
pub(crate) fn write_private(path: &Path, data: &[u8]) -> Result<(), String> {
	let mut f = open_new_file(path, true)?;
	f.write_all(data)
		.map_err(|e| format!("failed to write {}: {e}", path.display()))
}

pub fn unix_ms(t: std::time::SystemTime) -> u64 {
	t.duration_since(std::time::UNIX_EPOCH)
		.map(|d| d.as_millis() as u64)
		.unwrap_or(0)
}

/// Tau's dedicated working directory for "no project" sessions.
///
/// The default permission mode is full access (tools run without asking), so
/// this must NOT be the home directory: that would put every user file inside
/// the agent's blast radius and collide with pi's user-level config roots
/// (`~/.pi`, `~/.agents`). It also stays out of `app_config_dir()`, which holds
/// credentials. Every "is this a no-project session?" check funnels through
/// [`is_no_project`], so the location can move in one place.
pub(crate) fn no_project_dir() -> Result<PathBuf, String> {
	let dir = no_project_dir_path().ok_or_else(|| "home directory unavailable".to_string())?;
	std::fs::create_dir_all(&dir)
		.map_err(|e| format!("failed to create {}: {e}", dir.display()))?;
	Ok(dir)
}

/// Path-only form: session scanning calls this for every file, so it must not
/// touch the filesystem.
fn no_project_dir_path() -> Option<PathBuf> {
	super::session_store::home_dir().map(|home| home.join(".tau").join("no-project"))
}

/// Whether `path` is the no-project directory. Windows compares
/// case-insensitively (drive letters, `std::fs::canonicalize` casing) and
/// ignores both separator style and a trailing slash; elsewhere the comparison
/// is byte-exact.
pub(crate) fn is_no_project(path: &str) -> bool {
	let Some(dir) = no_project_dir_path() else {
		return false;
	};
	paths_equal_ci(Path::new(path), &dir, cfg!(windows))
}

/// Path identity key: verbatim (`\\?\`) prefix off, forward slashes, no
/// trailing slash.
fn path_key(path: &Path) -> String {
	let raw = path.to_string_lossy();
	let stripped = match raw.strip_prefix(r"\\?\UNC\") {
		Some(rest) => format!(r"\\{rest}"),
		None => raw
			.strip_prefix(r"\\?\")
			.map(str::to_string)
			.unwrap_or_else(|| raw.to_string()),
	};
	stripped
		.replace('\\', "/")
		.trim_end_matches('/')
		.to_string()
}

/// Compare two paths by identity key. `case_insensitive` is true only on
/// Windows; pass it explicitly so the behaviour is testable on any host.
pub(crate) fn paths_equal_ci(a: &Path, b: &Path, case_insensitive: bool) -> bool {
	let (key_a, key_b) = (path_key(a), path_key(b));
	if case_insensitive {
		key_a.to_lowercase() == key_b.to_lowercase()
	} else {
		key_a == key_b
	}
}

/// A time + counter based unique suffix for temporary files, so concurrent
/// operations on the same target can't collide (compact vs. move) and a
/// predictable name can't be symlinked by a same-user local attacker.
pub(crate) fn unique_suffix() -> String {
	use std::sync::atomic::{AtomicU64, Ordering};
	static COUNTER: AtomicU64 = AtomicU64::new(0);
	let nanos = std::time::SystemTime::now()
		.duration_since(std::time::UNIX_EPOCH)
		.map(|d| d.as_nanos())
		.unwrap_or(0);
	format!("{nanos}-{}", COUNTER.fetch_add(1, Ordering::Relaxed))
}

/// Runs a blocking closure on the dedicated blocking thread pool so the UI
/// thread is never frozen while scanning session files or running the pi
/// CLI. (Sync Tauri commands run on the main thread — every window would
/// freeze while a large session directory is scanned.)
pub async fn run_blocking<T, F>(f: F) -> Result<T, String>
where
	T: Send + 'static,
	F: FnOnce() -> Result<T, String> + Send + 'static,
{
	tauri::async_runtime::spawn_blocking(f)
		.await
		.map_err(|e| format!("background task failed: {e}"))?
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn path_keys_normalize_separators_trailing_slash_and_verbatim_prefix() {
		assert!(paths_equal_ci(
			Path::new(r"C:\Users\me\proj\"),
			Path::new("C:/Users/me/proj"),
			true
		));
		assert!(paths_equal_ci(
			Path::new(r"\\?\C:\Users\me"),
			Path::new(r"C:\Users\me"),
			true
		));
		// UNC verbatim form keeps its leading double backslash.
		assert!(paths_equal_ci(
			Path::new(r"\\?\UNC\server\share"),
			Path::new(r"\\server\share"),
			true
		));
	}

	#[test]
	fn path_comparison_honors_case_sensitivity() {
		// Off Windows the same spelling with different case is a different dir.
		assert!(!paths_equal_ci(
			Path::new("/home/Me/Proj"),
			Path::new("/home/me/proj"),
			false
		));
		assert!(paths_equal_ci(
			Path::new("/home/Me/Proj"),
			Path::new("/home/me/proj"),
			true
		));
	}

	#[test]
	fn no_project_dir_is_the_dedicated_tau_directory() {
		let dir = no_project_dir().expect("no-project dir must be creatable");
		assert!(dir.is_dir());
		assert_eq!(dir.file_name().and_then(|n| n.to_str()), Some("no-project"));
		assert_eq!(
			dir.parent()
				.and_then(|p| p.file_name())
				.and_then(|n| n.to_str()),
			Some(".tau")
		);
		assert!(is_no_project(&dir.to_string_lossy()));
		assert!(!is_no_project(""));
		// A sibling with a shared prefix must not match.
		let sibling = dir.with_file_name("no-project-other");
		assert!(!is_no_project(&sibling.to_string_lossy()));
	}

	#[test]
	fn file_lock_serializes_contenders_and_cleans_up_lock_dir() {
		let base = std::env::temp_dir().join(format!("tau-lock-test-{}", unique_suffix()));
		std::fs::create_dir_all(&base).unwrap();
		let target = base.join("auth.json");
		std::fs::write(&target, "{}").unwrap();
		let lock_path = lock_dir_for(&target);

		let target2 = target.clone();
		let (entered_tx, entered_rx) = std::sync::mpsc::channel();
		let (release_tx, release_rx) = std::sync::mpsc::channel();
		let t1 = std::thread::spawn(move || {
			with_pi_file_lock(&target2, || {
				entered_tx.send(()).unwrap();
				release_rx.recv().unwrap();
				std::fs::write(&target2, "{\"step\":1}").map_err(|e| e.to_string())
			})
		});
		entered_rx.recv().unwrap();
		assert!(lock_path.is_dir(), "lock directory must exist while held");

		let target3 = target.clone();
		let t2 = std::thread::spawn(move || {
			with_pi_file_lock(&target3, || {
				let cur = std::fs::read_to_string(&target3).map_err(|e| e.to_string())?;
				assert_eq!(cur, "{\"step\":1}");
				std::fs::write(&target3, "{\"step\":2}").map_err(|e| e.to_string())
			})
		});
		std::thread::sleep(std::time::Duration::from_millis(40));
		release_tx.send(()).unwrap();
		t1.join().unwrap().unwrap();
		t2.join().unwrap().unwrap();

		assert!(!lock_path.exists(), "lock directory must be cleaned up");
		assert_eq!(std::fs::read_to_string(&target).unwrap(), "{\"step\":2}");
		let _ = std::fs::remove_dir_all(&base);
	}
}
