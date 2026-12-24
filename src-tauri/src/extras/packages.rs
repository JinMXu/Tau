//! Pi packages (extensions / skills / prompts / themes), installed skills
//! discovery, and moving a session JSONL to another project directory.

use std::{
	fs,
	io::{BufRead, BufReader, BufWriter, Read, Write},
	path::{Path, PathBuf},
};

use serde::{Deserialize, Serialize};

use crate::pi;

const MAX_SKILL_ENTRIES: usize = 512;

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PiPackageEntry {
	pub(super) source: String,
	/// npm package name when the source is `npm:<name>`.
	pub(super) package_name: Option<String>,
	pub(super) scope: String,
	pub(super) installed_path: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PiSkillEntry {
	pub(super) name: String,
	pub(super) description: Option<String>,
	/// "user" | "project" | "package" — which discovery root the skill came
	/// from (mirrors pi's own source scopes).
	pub(super) location: String,
	/// Absolute path of the skill's SKILL.md (or loose .md file), shown in the
	/// settings list so user vs project roots are distinguishable at a glance.
	pub(super) path: Option<String>,
}

pub(super) fn package_name_from_source(source: &str) -> Option<String> {
	if !source.starts_with("npm:") {
		return None;
	}
	let mut spec = &source["npm:".len()..];
	// drop the " (filtered)" suffix pi prints for filtered packages
	if let Some(idx) = spec.find(' ') {
		spec = &spec[..idx];
	}
	// strip @version suffix (keep scoped name)
	let name = if let Some(rest) = spec.strip_prefix('@') {
		let slash = rest.find('/')?;
		let after = &rest[slash + 1..];
		let ver = after.find('@').map(|i| &after[..i]).unwrap_or(after);
		format!("@{}/{}", &rest[..slash], ver)
	} else {
		spec.split('@').next().unwrap_or(spec).to_string()
	};
	if name.is_empty() {
		None
	} else {
		Some(name)
	}
}

/// Map one `ConfiguredPackage` from the sidecar's `package.list` onto the
/// entry shape the frontend already consumes.
pub(super) fn configured_package_entry(v: &serde_json::Value) -> PiPackageEntry {
	let raw_source = v.get("source").and_then(|s| s.as_str()).unwrap_or_default();
	let filtered = v.get("filtered").and_then(|f| f.as_bool()).unwrap_or(false);
	let source = if filtered {
		format!("{raw_source} (filtered)")
	} else {
		raw_source.to_string()
	};
	PiPackageEntry {
		package_name: package_name_from_source(&source),
		source,
		scope: v
			.get("scope")
			.and_then(|s| s.as_str())
			.unwrap_or("user")
			.to_string(),
		installed_path: v
			.get("installedPath")
			.and_then(|s| s.as_str())
			.map(str::to_string),
	}
}

fn resolve_workspace_cwd(workspace: Option<&str>) -> Option<PathBuf> {
	workspace
		.map(str::trim)
		.filter(|s| !s.is_empty())
		.map(PathBuf::from)
}

#[tauri::command]
pub async fn pi_packages(workspace: Option<String>) -> Result<Vec<PiPackageEntry>, String> {
	let result = pi::run_blocking(move || {
		let cwd = resolve_workspace_cwd(workspace.as_deref());
		crate::sidecar::package_list(cwd.as_deref())
	})
	.await?;
	let list = result
		.as_array()
		.ok_or_else(|| "unexpected sidecar package.list result".to_string())?;
	Ok(list.iter().map(configured_package_entry).collect())
}

#[tauri::command]
pub async fn pi_package_install(
	source: String,
	workspace: Option<String>,
	local: Option<bool>,
) -> Result<(), String> {
	let source = source.trim().to_string();
	if source.is_empty() {
		return Err("package source must not be empty".into());
	}
	let is_local = local.unwrap_or(false);
	let cwd = resolve_workspace_cwd(workspace.as_deref());
	if is_local && cwd.is_none() {
		return Err("workspace must be selected for project-scoped package install".into());
	}
	pi::run_blocking(move || {
		crate::sidecar::package_install(cwd.as_deref(), &source, is_local)?;
		Ok(())
	})
	.await
}

#[tauri::command]
pub async fn pi_package_remove(
	source: String,
	workspace: Option<String>,
	local: Option<bool>,
) -> Result<(), String> {
	let source = source.trim().to_string();
	if source.is_empty() {
		return Err("package source must not be empty".into());
	}
	let is_local = local.unwrap_or(false);
	let cwd = resolve_workspace_cwd(workspace.as_deref());
	if is_local && cwd.is_none() {
		return Err("workspace must be selected for project-scoped package removal".into());
	}
	pi::run_blocking(move || {
		if !crate::sidecar::package_remove(cwd.as_deref(), &source, is_local)? {
			return Err(format!("No matching package found for {source}"));
		}
		Ok(())
	})
	.await
}

pub(super) fn scan_skill_dir(dir: &Path, location: &str, out: &mut Vec<PiSkillEntry>) {
	scan_skill_dir_at(dir, location, out, 0)
}

fn scan_skill_dir_at(dir: &Path, location: &str, out: &mut Vec<PiSkillEntry>, depth: usize) {
	// Depth + total entry budget and no symlink following (`file_type` doesn't
	// traverse links) so cycles or huge package trees cannot stall the scan.
	if depth > 6 || out.len() >= MAX_SKILL_ENTRIES {
		return;
	}
	let Ok(entries) = fs::read_dir(dir) else {
		return;
	};
	for entry in entries.flatten() {
		if out.len() >= MAX_SKILL_ENTRIES {
			break;
		}
		let path = entry.path();
		let Ok(ft) = entry.file_type() else { continue };
		if ft.is_dir() {
			if path.join("SKILL.md").is_file() {
				let name = entry.file_name().to_string_lossy().into_owned();
				let description = fs::read_to_string(path.join("SKILL.md"))
					.ok()
					.and_then(|text| {
						text.lines()
							.find(|l| l.starts_with("description:"))
							.map(|l| {
								l.trim_start_matches("description:")
									.trim()
									.trim_matches('"')
									.to_string()
							})
					})
					.filter(|d| !d.is_empty());
				out.push(PiSkillEntry {
					name,
					description,
					location: location.to_string(),
					path: path.to_str().map(|s| s.to_string()),
				});
			} else if entry.file_name() != "node_modules" {
				scan_skill_dir_at(&path, location, out, depth + 1);
			}
		} else if ft.is_file()
			&& path.extension().and_then(|e| e.to_str()) == Some("md")
			&& path.file_name().and_then(|n| n.to_str()) != Some("SKILL.md")
		{
			let name = entry
				.file_name()
				.to_string_lossy()
				.trim_end_matches(".md")
				.to_string();
			out.push(PiSkillEntry {
				name: format!("{name}.md"),
				description: None,
				location: location.to_string(),
				path: path.to_str().map(|s| s.to_string()),
			});
		}
	}
}

fn find_git_repo_root(start_dir: &Path) -> Option<PathBuf> {
	let mut dir = start_dir.to_path_buf();
	loop {
		if dir.join(".git").exists() {
			return Some(dir);
		}
		if !dir.pop() {
			return None;
		}
	}
}

pub(super) fn collect_ancestor_agents_skill_dirs(
	start_dir: &Path,
	user_agents_skills: Option<&Path>,
) -> Vec<PathBuf> {
	let git_root = find_git_repo_root(start_dir);
	let mut dirs = Vec::new();
	let mut cur = start_dir.to_path_buf();
	loop {
		let candidate = cur.join(".agents").join("skills");
		let is_user_dir = user_agents_skills.is_some_and(|u| {
			#[cfg(windows)]
			{
				candidate
					.to_string_lossy()
					.eq_ignore_ascii_case(&u.to_string_lossy())
			}
			#[cfg(not(windows))]
			{
				candidate == u
			}
		});
		if !is_user_dir {
			dirs.push(candidate);
		}
		if git_root.as_deref() == Some(cur.as_path()) || !cur.pop() {
			break;
		}
	}
	dirs
}

fn discover_skills_fallback(
	packages: &[PiPackageEntry],
	workspace: Option<&Path>,
) -> Vec<PiSkillEntry> {
	let mut out: Vec<PiSkillEntry> = Vec::new();
	let agent_dir = pi::agent_dir();
	let user_agents_skills = pi::home_dir().map(|h| h.join(".agents").join("skills"));
	if let Some(ws) = workspace {
		scan_skill_dir(&ws.join(".pi").join("skills"), "project", &mut out);
		for dir in collect_ancestor_agents_skill_dirs(ws, user_agents_skills.as_deref()) {
			scan_skill_dir(&dir, "project", &mut out);
		}
	}
	scan_skill_dir(&agent_dir.join("skills"), "user", &mut out);
	if let Some(ref user_agents) = user_agents_skills {
		scan_skill_dir(user_agents, "user", &mut out);
	}
	for pkg in packages {
		if let Some(ref installed) = pkg.installed_path {
			let dir = PathBuf::from(installed);
			scan_skill_dir(&dir.join("skills"), "package", &mut out);
		}
	}
	// de-duplicate by name+location
	let mut seen = std::collections::HashSet::new();
	out.retain(|s| seen.insert((s.name.clone(), s.location.clone())));
	out
}

/// List skills available to pi across user, project, and package roots.
/// Prefers the SDK sidecar (`DefaultPackageManager` + `loadSkills`) for 100%
/// parity with pi's trust gating, settings overrides, package manifests, and
/// ancestor `.agents/skills` discovery; falls back to Rust directory scanning
/// when the sidecar runtime is unavailable (e.g. unit tests).
#[tauri::command]
pub async fn pi_installed_skills(
	packages: Vec<PiPackageEntry>,
	workspace: Option<String>,
) -> Result<Vec<PiSkillEntry>, String> {
	pi::run_blocking(move || {
		let ws_path = resolve_workspace_cwd(workspace.as_deref());
		if let Ok(payload) = crate::sidecar::skills_list(ws_path.as_deref()) {
			if let Some(arr) = payload
				.get("skills")
				.and_then(|v| v.as_array())
				.or_else(|| payload.as_array())
			{
				if let Ok(parsed) = serde_json::from_value::<Vec<PiSkillEntry>>(
					serde_json::Value::Array(arr.clone()),
				) {
					return Ok(parsed);
				}
			}
		}
		Ok(discover_skills_fallback(&packages, ws_path.as_deref()))
	})
	.await
}

#[tauri::command]
pub async fn pi_move_session(
	state: tauri::State<'_, crate::pi::PiState>,
	path: String,
	new_project: String,
) -> Result<(), String> {
	let path = pi::require_session_path(Path::new(&path))?;
	if pi::is_running_session(&state, &path) {
		return Err("stop the running session before moving it".into());
	}
	let new_project = new_project.trim().to_string();
	if new_project.is_empty() {
		return Err("target directory must not be empty".into());
	}
	let canonical =
		fs::canonicalize(&new_project).map_err(|e| format!("invalid target directory: {e}"))?;
	if !canonical.is_dir() {
		return Err(format!("not a directory: {new_project}"));
	}
	let clean_cwd = pi::strip_verbatim_prefix(&canonical)
		.to_string_lossy()
		.into_owned();
	pi::run_blocking(move || {
		let file = fs::File::open(&path).map_err(|e| format!("failed to read session: {e}"))?;
		let mut reader = BufReader::new(file);
		let tmp = path.with_extension(format!("jsonl.{}.tmp", pi::unique_suffix()));
		let write_result = (|| -> Result<(), String> {
			let mut writer = BufWriter::new(
				fs::File::create(&tmp).map_err(|e| format!("failed to write session: {e}"))?,
			);
			let mut changed = false;
			let mut buf: Vec<u8> = Vec::with_capacity(64 * 1024);
			loop {
				buf.clear();
				let mut limited = (&mut reader).take((pi::MAX_JSONL_LINE + 1) as u64);
				let n = limited
					.read_until(b'\n', &mut buf)
					.map_err(|e| format!("failed to read session: {e}"))?;
				if n == 0 {
					break;
				}
				if n > pi::MAX_JSONL_LINE {
					writer
						.write_all(&buf)
						.map_err(|e| format!("failed to write session: {e}"))?;
					loop {
						buf.clear();
						let mut sink = (&mut reader).take(64 * 1024);
						let m = sink
							.read_until(b'\n', &mut buf)
							.map_err(|e| format!("failed to read session: {e}"))?;
						if m == 0 {
							break;
						}
						writer
							.write_all(&buf)
							.map_err(|e| format!("failed to write session: {e}"))?;
						if buf.last() == Some(&b'\n') {
							break;
						}
					}
					continue;
				}
				let mut line = buf.as_slice();
				if line.last() == Some(&b'\n') {
					line = &line[..line.len() - 1];
				}
				if line.last() == Some(&b'\r') {
					line = &line[..line.len() - 1];
				}
				match serde_json::from_slice::<serde_json::Value>(line) {
					Ok(mut v) => {
						if v.get("type").and_then(|x| x.as_str()) == Some("session") {
							v["cwd"] = serde_json::Value::String(clean_cwd.clone());
							changed = true;
						}
						writer
							.write_all(
								serde_json::to_string(&v)
									.map_err(|e| format!("failed to serialize session: {e}"))?
									.as_bytes(),
							)
							.map_err(|e| format!("failed to write session: {e}"))?;
						writer
							.write_all(b"\n")
							.map_err(|e| format!("failed to write session: {e}"))?;
					}
					Err(_) => {
						writer
							.write_all(&buf)
							.map_err(|e| format!("failed to write session: {e}"))?;
					}
				}
			}
			if !changed {
				return Err("session header not found in file".into());
			}
			writer
				.flush()
				.map_err(|e| format!("failed to write session: {e}"))?;
			// Drop both handles before rename: Windows refuses to overwrite an open file.
			drop(writer);
			drop(reader);
			fs::rename(&tmp, &path).map_err(|e| format!("failed to persist session: {e}"))?;
			Ok(())
		})();
		if write_result.is_err() {
			let _ = fs::remove_file(&tmp);
		}
		write_result
	})
	.await
}
