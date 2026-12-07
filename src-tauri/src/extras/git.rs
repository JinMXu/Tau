//! Git branch inspection, checkout, and creation commands.

use std::process::Command;

use serde::{Deserialize, Serialize};

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitBranchState {
	pub(super) is_repository: bool,
	pub(super) branches: Vec<String>,
	pub(super) current_branch: Option<String>,
	pub(super) dirty_file_count: usize,
}

fn run_git(project: &str, args: &[&str]) -> Result<String, String> {
	let mut cmd = Command::new("git");
	cmd.arg("-C").arg(project).args(args);
	// Git is a console-subsystem binary: without CREATE_NO_WINDOW every
	// branch probe from the borderless GUI pops a flashing cmd window.
	let out = crate::pi::no_console_window(&mut cmd)
		.output()
		.map_err(|e| format!("git failed: {e}"))?;
	if !out.status.success() {
		let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
		return Err(if err.is_empty() {
			format!("git {} failed", args.join(" "))
		} else {
			err
		});
	}
	Ok(String::from_utf8_lossy(&out.stdout).to_string())
}

fn git_branch_state_sync(project: &str) -> Result<GitBranchState, String> {
	// Single `status --porcelain=v2 --branch` validates repo membership,
	// extracts current branch, and counts dirty entries in one subprocess.
	let Ok(status_out) = run_git(project, &["status", "--porcelain=v2", "--branch"]) else {
		return Ok(GitBranchState {
			is_repository: false,
			branches: vec![],
			current_branch: None,
			dirty_file_count: 0,
		});
	};
	let mut current_branch = None;
	let mut dirty_file_count = 0usize;
	for line in status_out.lines() {
		if let Some(head) = line.strip_prefix("# branch.head ") {
			let head = head.trim();
			if !head.is_empty() && head != "(detached)" {
				current_branch = Some(head.to_string());
			}
		} else if !line.starts_with('#') && !line.trim().is_empty() {
			dirty_file_count += 1;
		}
	}
	let branches = run_git(
		project,
		&["for-each-ref", "--format=%(refname:short)", "refs/heads"],
	)
	.map(|s| {
		s.lines()
			.map(|l| l.trim().to_string())
			.filter(|l| !l.is_empty())
			.collect::<Vec<_>>()
	})
	.unwrap_or_default();
	Ok(GitBranchState {
		is_repository: true,
		branches,
		current_branch,
		dirty_file_count,
	})
}

#[tauri::command]
pub async fn git_branch_state(project: String) -> Result<GitBranchState, String> {
	tauri::async_runtime::spawn_blocking(move || git_branch_state_sync(&project))
		.await
		.map_err(|e| e.to_string())?
}

fn validate_branch_name(project: &str, branch: &str) -> Result<String, String> {
	let name = branch.trim().to_string();
	if name.is_empty() {
		return Err("branch name must not be empty".into());
	}
	run_git(project, &["check-ref-format", "--branch", &name])?;
	Ok(name)
}

#[tauri::command]
pub async fn git_checkout_branch(
	project: String,
	branch: String,
) -> Result<GitBranchState, String> {
	tauri::async_runtime::spawn_blocking(move || {
		let name = validate_branch_name(&project, &branch)?;
		run_git(&project, &["switch", &name])?;
		git_branch_state_sync(&project)
	})
	.await
	.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn git_create_branch(project: String, branch: String) -> Result<GitBranchState, String> {
	tauri::async_runtime::spawn_blocking(move || {
		let name = validate_branch_name(&project, &branch)?;
		run_git(&project, &["switch", "-c", &name])?;
		git_branch_state_sync(&project)
	})
	.await
	.map_err(|e| e.to_string())?
}

/// One row of the commit-graph view: `git log` flattened for the frontend.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct GitCommitRow {
	pub hash: String,
	pub parents: Vec<String>,
	/// Decorations: `HEAD`, branch names, `tag: v0.1.6`, `origin/main`.
	pub refs: Vec<String>,
	pub author: String,
	/// Author time, unix seconds.
	pub time: i64,
	pub subject: String,
}

/// Parse one `%H%x1f%P%x1f%D%x1f%an%x1f%at%x1f%s` record from `git log`.
/// The unit separator keeps subjects containing `|` or spaces intact.
fn parse_commit_row(line: &str) -> Option<GitCommitRow> {
	let mut fields = line.split('\u{1f}');
	let hash = fields.next()?.trim().to_string();
	if hash.is_empty() {
		return None;
	}
	let parents = fields
		.next()?
		.split(' ')
		.map(|s| s.trim())
		.filter(|s| !s.is_empty())
		.map(|s| s.to_string())
		.collect::<Vec<_>>();
	// %D reads "HEAD -> main, tag: v0.1.6, origin/main"; "HEAD -> main"
	// decorates two refs, so split it too.
	let refs = fields
		.next()?
		.split(',')
		.map(|s| s.trim())
		.filter(|s| !s.is_empty())
		.flat_map(|s| match s.split_once(" -> ") {
			Some((a, b)) => vec![a.to_string(), b.to_string()],
			None => vec![s.to_string()],
		})
		.collect::<Vec<_>>();
	let author = fields.next()?.trim().to_string();
	let time = fields.next()?.trim().parse::<i64>().ok()?;
	let subject = fields.next().unwrap_or("").trim().to_string();
	Some(GitCommitRow {
		hash,
		parents,
		refs,
		author,
		time,
		subject,
	})
}

/// Commit history for the graph view, newest first (topo order keeps the
/// lane layout clean; the frontend derives lanes from hash + parents).
#[tauri::command]
pub async fn git_graph_log(
	project: String,
	limit: Option<u32>,
) -> Result<Vec<GitCommitRow>, String> {
	let limit = limit.unwrap_or(200).clamp(1, 2000).to_string();
	// The format rides on one `--format=<…>` arg: git treats a trailing
	// `--format <…>` value as a revision on some builds (os error seen in the
	// graph dialog on Windows).
	let format = "--format=%H%x1f%P%x1f%D%x1f%an%x1f%at%x1f%s";
	let out = tauri::async_runtime::spawn_blocking(move || {
		run_git(&project, &["log", "-n", &limit, "--topo-order", format])
	})
	.await
	.map_err(|e| e.to_string())??;
	Ok(out.lines().filter_map(parse_commit_row).collect())
}

#[cfg(test)]
mod tests {
	use super::*;

	#[test]
	fn parse_commit_row_splits_fields() {
		let row = parse_commit_row(
			"abc1234\x1fdef456 789abc\x1fHEAD -> main, tag: v0.1.6, origin/main\x1fJinMXu\x1f1764508800\x1fchore: release v0.1.6",
		)
		.unwrap();
		assert_eq!(row.hash, "abc1234");
		assert_eq!(row.parents, vec!["def456", "789abc"]);
		assert_eq!(row.refs, vec!["HEAD", "main", "tag: v0.1.6", "origin/main"]);
		assert_eq!(row.author, "JinMXu");
		assert_eq!(row.time, 1764508800);
		assert_eq!(row.subject, "chore: release v0.1.6");
	}

	#[test]
	fn parse_commit_row_handles_plain_commit() {
		let row = parse_commit_row("abc\x1f\x1f\x1fA U. Thor\x1f123\x1fsubject with | and spaces")
			.unwrap();
		assert!(row.parents.is_empty());
		assert!(row.refs.is_empty());
		assert_eq!(row.author, "A U. Thor");
		assert_eq!(row.subject, "subject with | and spaces");
	}

	#[test]
	fn parse_commit_row_rejects_garbage() {
		assert!(parse_commit_row("").is_none());
		assert!(parse_commit_row("only-hash").is_none());
		assert!(parse_commit_row("h\x1fp\x1f\x1fa\x1fnot-a-number\x1fs").is_none());
	}
}
