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
	let work_tree = run_git(project, &["rev-parse", "--is-inside-work-tree"]);
	let is_repository = work_tree
		.as_deref()
		.map(|s| s.trim() == "true")
		.unwrap_or(false);
	if !is_repository {
		return Ok(GitBranchState {
			is_repository: false,
			branches: vec![],
			current_branch: None,
			dirty_file_count: 0,
		});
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
	let current_branch = run_git(project, &["branch", "--show-current"])
		.ok()
		.map(|s| s.trim().to_string())
		.filter(|s| !s.is_empty());
	let dirty_file_count = run_git(project, &["status", "--porcelain=v1"])
		.map(|s| s.lines().filter(|l| !l.trim().is_empty()).count())
		.unwrap_or(0);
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
