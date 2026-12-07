//! Persistent per-root index for session summaries and usage records.
//!
//! Avoids re-parsing hundreds of unchanged JSONL files on every cold startup
//! or whenever the usage dashboard opens. Keyed by `(mtime_ms, size)`: any
//! JSONL append changes `size`, and any rewrite moves `mtime_ms`.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};

use serde::{Deserialize, Serialize};

use super::session_store::PiSessionInfo;
use super::util::write_atomic;
use crate::pi_session::PiUsageEntry;

const INDEX_VERSION: u32 = 1;
const INDEX_FILENAME: &str = ".tau-session-index.json";

static INDEX_IO_LOCK: LazyLock<Mutex<()>> = LazyLock::new(|| Mutex::new(()));

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CachedSession {
	pub mtime_ms: u64,
	pub size: u64,
	pub info: PiSessionInfo,
}

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub(crate) struct CachedUsage {
	pub mtime_ms: u64,
	pub size: u64,
	pub entries: Vec<PiUsageEntry>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct SessionIndexDoc {
	version: u32,
	#[serde(default)]
	sessions: HashMap<String, CachedSession>,
	#[serde(default)]
	usage: HashMap<String, CachedUsage>,
}

impl Default for SessionIndexDoc {
	fn default() -> Self {
		Self {
			version: INDEX_VERSION,
			sessions: HashMap::new(),
			usage: HashMap::new(),
		}
	}
}

fn index_path(dir: &Path) -> PathBuf {
	dir.join(INDEX_FILENAME)
}

fn read_doc(path: &Path) -> SessionIndexDoc {
	let Ok(bytes) = std::fs::read(path) else {
		return SessionIndexDoc::default();
	};
	match serde_json::from_slice::<SessionIndexDoc>(&bytes) {
		Ok(doc) if doc.version == INDEX_VERSION => doc,
		_ => SessionIndexDoc::default(),
	}
}

pub(crate) fn load_sessions(dir: &Path) -> HashMap<String, CachedSession> {
	let _guard = INDEX_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
	read_doc(&index_path(dir)).sessions
}

pub(crate) fn save_sessions(dir: &Path, sessions: HashMap<String, CachedSession>) {
	if !dir.exists() {
		return;
	}
	let _guard = INDEX_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
	let path = index_path(dir);
	let mut doc = read_doc(&path);
	doc.version = INDEX_VERSION;
	doc.sessions = sessions;
	if let Ok(bytes) = serde_json::to_vec(&doc) {
		let _ = write_atomic(&path, &bytes, false);
	}
}

pub(crate) fn load_usage(dir: &Path) -> HashMap<String, CachedUsage> {
	let _guard = INDEX_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
	read_doc(&index_path(dir)).usage
}

pub(crate) fn save_usage(dir: &Path, usage: HashMap<String, CachedUsage>) {
	if !dir.exists() {
		return;
	}
	let _guard = INDEX_IO_LOCK.lock().unwrap_or_else(|e| e.into_inner());
	let path = index_path(dir);
	let mut doc = read_doc(&path);
	doc.version = INDEX_VERSION;
	doc.usage = usage;
	if let Ok(bytes) = serde_json::to_vec(&doc) {
		let _ = write_atomic(&path, &bytes, false);
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::pi::session_ops::collect_usage;
	use crate::pi::session_store::collect_sessions;

	fn temp_dir(label: &str) -> PathBuf {
		let nanos = std::time::SystemTime::now()
			.duration_since(std::time::UNIX_EPOCH)
			.map(|d| d.as_nanos())
			.unwrap_or(0);
		let dir = std::env::temp_dir().join(format!(
			"tau-session-index-{label}-{}-{nanos}",
			std::process::id()
		));
		std::fs::create_dir_all(&dir).unwrap();
		dir
	}

	#[test]
	fn index_persists_and_invalidates_on_change() {
		let root = temp_dir("roundtrip");
		let proj = root.join("proj-a");
		std::fs::create_dir_all(&proj).unwrap();
		let file = proj.join("s1.jsonl");
		let header = r#"{"type":"session","cwd":"/tmp/work","timestamp":"2026-01-01T00:00:00Z"}"#;
		let user = r#"{"type":"message","id":"u1","timestamp":"2026-01-01T00:00:01Z","message":{"role":"user","content":[{"type":"text","text":"First title"}]}}"#;
		let asst = r#"{"type":"message","id":"a1","timestamp":"2026-01-01T00:00:02Z","message":{"role":"assistant","provider":"openai","model":"gpt-5","content":[{"type":"text","text":"hi"}],"usage":{"input":10,"output":5,"cacheRead":0,"reasoning":0,"totalTokens":15,"cost":{"total":0.01}}}}"#;
		std::fs::write(&file, format!("{header}\n{user}\n{asst}\n")).unwrap();

		let mut out1 = Vec::new();
		collect_sessions(&root, &mut out1);
		assert_eq!(out1.len(), 1);
		assert_eq!(out1[0].title, "First title");
		assert_eq!(out1[0].message_count, 2);
		assert!(root.join(INDEX_FILENAME).exists());

		let mut usage1 = Vec::new();
		let skipped = collect_usage(&root, &mut usage1);
		assert_eq!(skipped, 0);
		assert_eq!(usage1.len(), 1);
		assert_eq!(usage1[0].total, 15);

		// Simulate cold start by clearing in-memory SCAN_CACHE and verifying disk index hit.
		crate::pi::session_store::scan_cache().clear();
		let mut out2 = Vec::new();
		collect_sessions(&root, &mut out2);
		assert_eq!(out2.len(), 1);
		assert_eq!(out2[0].message_count, out1[0].message_count);

		// Append another assistant usage record -> size changes -> index must invalidate and re-scan.
		let asst2 = r#"{"type":"message","id":"a2","timestamp":"2026-01-01T00:00:03Z","message":{"role":"assistant","provider":"openai","model":"gpt-5","content":[{"type":"text","text":"more"}],"usage":{"input":20,"output":10,"cacheRead":0,"reasoning":0,"totalTokens":30,"cost":{"total":0.02}}}}"#;
		std::fs::write(&file, format!("{header}\n{user}\n{asst}\n{asst2}\n")).unwrap();

		let mut out3 = Vec::new();
		collect_sessions(&root, &mut out3);
		assert_eq!(out3[0].message_count, 3);

		let mut usage2 = Vec::new();
		collect_usage(&root, &mut usage2);
		assert_eq!(usage2.len(), 2);

		let _ = std::fs::remove_dir_all(&root);
	}
}
