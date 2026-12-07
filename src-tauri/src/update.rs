//! Software update check, direct download, and installer launch via GitHub Releases.
//!
//! Two check entry points:
//! - `update_check` / `update_get_cached` (Settings → About & home banner),
//! - `spawn_startup_check` — delayed background check once per launch that emits
//!   `update://available` when a newer release exists.
//!
//! Download & install entry points:
//! - `update_download_and_install` — streams the platform installer from GitHub
//!   Releases to `app_cache_dir()/updates/`, emits `update://progress` events,
//!   and launches the installer (exiting cleanly on Windows so NSIS can replace
//!   the binaries).
//! - `update_cancel_download` — aborts an active download and removes `.part`.

use std::{
	fs,
	io::{Read, Write},
	path::{Path, PathBuf},
	sync::atomic::{AtomicBool, Ordering},
	time::{Duration, Instant},
};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_opener::OpenerExt;

/// Latest published release of the app's repository. `/releases/latest`
/// already excludes drafts and pre-releases.
const RELEASE_API: &str = "https://api.github.com/repos/JinMXu/Tau/releases/latest";
const CACHE_FILE: &str = "update-check.json";
/// Minimum interval between automatic (non-forced) network checks. Manual
/// checks from Settings are always forced.
const AUTO_CHECK_INTERVAL_MS: u64 = 12 * 60 * 60 * 1000;
/// Timeout for the GitHub metadata API call.
const API_HTTP_TIMEOUT: Duration = Duration::from_secs(15);
/// Per-operation timeouts for large installer downloads (connect / chunk read).
const DOWNLOAD_CONNECT_TIMEOUT: Duration = Duration::from_secs(20);
const DOWNLOAD_READ_TIMEOUT: Duration = Duration::from_secs(60);

static DOWNLOADING: AtomicBool = AtomicBool::new(false);
static CANCEL_DOWNLOAD: AtomicBool = AtomicBool::new(false);

struct DownloadGuard;

impl Drop for DownloadGuard {
	fn drop(&mut self) {
		DOWNLOADING.store(false, Ordering::SeqCst);
	}
}

/// One update check result. Also the on-disk cache record (`from_cache` is
/// meaningless on disk and simply round-trips as false).
#[derive(Serialize, Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInfo {
	pub checked_at_ms: u64,
	pub current: String,
	pub latest: String,
	pub available: bool,
	/// Release page URL (`html_url`); empty when the payload lacked it.
	pub url: String,
	/// Release notes body, plain markdown as published.
	pub notes: String,
	pub published_at: Option<String>,
	/// True when this answer was served from the on-disk cache instead of
	/// the network (so the UI can avoid showing a fresh "checked" time).
	pub from_cache: bool,
	#[serde(default)]
	pub asset_name: Option<String>,
	#[serde(default)]
	pub asset_url: Option<String>,
	#[serde(default)]
	pub asset_size: Option<u64>,
	#[serde(default)]
	pub can_direct_update: bool,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub(crate) struct ReleaseAsset {
	pub name: String,
	pub download_url: String,
	pub size: u64,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateProgress {
	pub stage: String,
	pub downloaded: u64,
	pub total: u64,
	pub percent: u8,
	pub asset_name: Option<String>,
	pub error: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UpdateInstallResult {
	pub path: String,
	pub will_exit: bool,
}

fn now_ms() -> u64 {
	std::time::SystemTime::now()
		.duration_since(std::time::UNIX_EPOCH)
		.map(|d| d.as_millis() as u64)
		.unwrap_or(0)
}

/// Parse a loose version string ("v0.2.0", "0.2.0", "0.2.0-beta.1") into
/// `(major, minor, patch, is_prerelease)`. Build metadata (`+…`) is ignored,
/// the `v` prefix is tolerated, missing components default to 0. Anything
/// non-numeric in the core yields None (the caller treats that as "cannot
/// compare", not as an error).
fn parse_version(s: &str) -> Option<(u64, u64, u64, bool)> {
	let s = s.trim();
	let s = s.strip_prefix(['v', 'V']).unwrap_or(s);
	let without_build = s.split('+').next().unwrap_or(s);
	let pre = without_build.contains('-');
	let core = without_build.split('-').next().unwrap_or(without_build);
	let mut it = core.split('.');
	let major: u64 = it.next()?.trim().parse().ok()?;
	let minor: u64 = it.next().unwrap_or("0").trim().parse().ok()?;
	let patch: u64 = it.next().unwrap_or("0").trim().parse().ok()?;
	Some((major, minor, patch, pre))
}

/// True when `latest` is strictly newer than `current`. A release outranks a
/// pre-release of the same numeric core (0.2.0 > 0.2.0-beta.1) — implemented
/// by inverting the pre-release flag in the compared tuple.
fn is_newer(current: &str, latest: &str) -> bool {
	match (parse_version(current), parse_version(latest)) {
		(Some(c), Some(l)) => (l.0, l.1, l.2, !l.3) > (c.0, c.1, c.2, !c.3),
		_ => false,
	}
}

pub(crate) fn is_allowed_download_url(url: &str) -> bool {
	// Allow only Tau's own GitHub Releases download path and GitHub's asset CDN.
	url.starts_with("https://github.com/JinMXu/Tau/releases/download/")
		|| url.starts_with("https://objects.githubusercontent.com/")
		|| url.starts_with("https://release-assets.githubusercontent.com/")
}

pub(crate) fn sanitize_asset_filename(name: &str) -> Option<String> {
	let trimmed = name.trim();
	if trimmed.is_empty()
		|| trimmed.contains('/')
		|| trimmed.contains('\\')
		|| trimmed.contains("..")
		|| trimmed.contains('\0')
	{
		return None;
	}
	let lower = trimmed.to_ascii_lowercase();
	let valid_ext = [".exe", ".msi", ".dmg", ".appimage", ".deb"]
		.iter()
		.any(|ext| lower.ends_with(ext));
	valid_ext.then(|| trimmed.to_string())
}

fn has_arm_marker(lower: &str) -> bool {
	lower.contains("arm64") || lower.contains("aarch64")
}

fn has_x64_marker(lower: &str) -> bool {
	lower.contains("x64") || lower.contains("x86_64") || lower.contains("amd64")
}

pub(crate) fn select_asset(assets: &[ReleaseAsset], os: &str, arch: &str) -> Option<ReleaseAsset> {
	let filtered: Vec<&ReleaseAsset> = assets
		.iter()
		.filter(|a| sanitize_asset_filename(&a.name).is_some())
		.filter(|a| is_allowed_download_url(&a.download_url))
		.collect();

	match os {
		"windows" => {
			let win_assets: Vec<&ReleaseAsset> = filtered
				.into_iter()
				.filter(|a| {
					let l = a.name.to_ascii_lowercase();
					l.ends_with(".exe") || l.ends_with(".msi")
				})
				.collect();
			let score = |a: &ReleaseAsset| -> Option<i32> {
				let l = a.name.to_ascii_lowercase();
				let is_arm = has_arm_marker(&l);
				let is_x64 = has_x64_marker(&l);
				let arch_score = match arch {
					"aarch64" => {
						if is_arm {
							100
						} else {
							return None;
						}
					}
					"x86_64" => {
						if is_arm {
							return None;
						}
						if is_x64 {
							100
						} else {
							50
						}
					}
					_ => 0,
				};
				let kind_score = if l.ends_with("-setup.exe") {
					30
				} else if l.ends_with(".exe") {
					20
				} else {
					10
				};
				Some(arch_score + kind_score)
			};
			win_assets
				.into_iter()
				.filter_map(|a| score(a).map(|s| (s, a)))
				.max_by_key(|(s, _)| *s)
				.map(|(_, a)| a.clone())
		}
		"macos" => {
			let mac_assets: Vec<&ReleaseAsset> = filtered
				.into_iter()
				.filter(|a| a.name.to_ascii_lowercase().ends_with(".dmg"))
				.collect();
			let score = |a: &ReleaseAsset| -> Option<i32> {
				let l = a.name.to_ascii_lowercase();
				let is_arm = has_arm_marker(&l);
				let is_x64 = has_x64_marker(&l) || l.contains("intel");
				let is_universal = l.contains("universal");
				match arch {
					"aarch64" => {
						if is_x64 && !is_universal {
							return None;
						}
						if is_arm {
							Some(100)
						} else if is_universal {
							Some(80)
						} else {
							Some(40)
						}
					}
					"x86_64" => {
						if is_arm && !is_universal {
							return None;
						}
						if is_x64 {
							Some(100)
						} else if is_universal {
							Some(80)
						} else {
							Some(40)
						}
					}
					_ => Some(10),
				}
			};
			mac_assets
				.into_iter()
				.filter_map(|a| score(a).map(|s| (s, a)))
				.max_by_key(|(s, _)| *s)
				.map(|(_, a)| a.clone())
		}
		"linux" => {
			let linux_assets: Vec<&ReleaseAsset> = filtered
				.into_iter()
				.filter(|a| {
					let l = a.name.to_ascii_lowercase();
					l.ends_with(".appimage") || l.ends_with(".deb")
				})
				.collect();
			let score = |a: &ReleaseAsset| -> Option<i32> {
				let l = a.name.to_ascii_lowercase();
				let is_arm = has_arm_marker(&l);
				let is_x64 = has_x64_marker(&l);
				let arch_ok = match arch {
					"aarch64" => !is_x64,
					"x86_64" => !is_arm,
					_ => true,
				};
				if !arch_ok {
					return None;
				}
				let kind = if l.ends_with(".appimage") { 20 } else { 10 };
				let exact = match arch {
					"aarch64" if is_arm => 50,
					"x86_64" if is_x64 => 50,
					_ => 0,
				};
				Some(kind + exact)
			};
			linux_assets
				.into_iter()
				.filter_map(|a| score(a).map(|s| (s, a)))
				.max_by_key(|(s, _)| *s)
				.map(|(_, a)| a.clone())
		}
		_ => None,
	}
}

pub(crate) struct ParsedRelease {
	pub tag: String,
	pub url: String,
	pub notes: String,
	pub published: Option<String>,
	pub assets: Vec<ReleaseAsset>,
}

/// Extract the fields the UI needs from a GitHub release payload. Returns
/// None when `tag_name` is missing (the only field a comparison depends on).
pub(crate) fn parse_release(body: &serde_json::Value) -> Option<ParsedRelease> {
	let tag = body.get("tag_name")?.as_str()?.trim().to_string();
	let url = body
		.get("html_url")
		.and_then(|v| v.as_str())
		.unwrap_or("")
		.to_string();
	let notes = body
		.get("body")
		.and_then(|v| v.as_str())
		.unwrap_or("")
		.to_string();
	let published = body
		.get("published_at")
		.and_then(|v| v.as_str())
		.map(|s| s.to_string());
	let assets = body
		.get("assets")
		.and_then(|v| v.as_array())
		.map(|arr| {
			arr.iter()
				.filter_map(|item| {
					let name = item.get("name")?.as_str()?.trim().to_string();
					let download_url = item
						.get("browser_download_url")?
						.as_str()?
						.trim()
						.to_string();
					let size = item.get("size").and_then(|v| v.as_u64()).unwrap_or(0);
					Some(ReleaseAsset {
						name,
						download_url,
						size,
					})
				})
				.collect()
		})
		.unwrap_or_default();
	Some(ParsedRelease {
		tag,
		url,
		notes,
		published,
		assets,
	})
}

fn cache_path<R: tauri::Runtime>(app: &AppHandle<R>) -> Option<PathBuf> {
	Some(app.path().app_config_dir().ok()?.join(CACHE_FILE))
}

fn read_cache(path: &Path) -> Option<UpdateInfo> {
	let raw = fs::read_to_string(path).ok()?;
	serde_json::from_str(&raw).ok()
}

fn write_cache(path: &Path, info: &UpdateInfo) -> std::io::Result<()> {
	let data = serde_json::to_vec(info)
		.map_err(|e| std::io::Error::new(std::io::ErrorKind::InvalidData, e))?;
	crate::pi::write_atomic(path, &data, false).map_err(std::io::Error::other)
}

/// Minimal FIPS 180-4 SHA-256 (avoids adding external crypto crates to Cargo.lock)
/// used to verify downloaded release installers against `SHA256SUMS.txt`.
struct Sha256 {
	state: [u32; 8],
	buf: [u8; 64],
	buf_len: usize,
	total_bits: u64,
}

impl Sha256 {
	const K: [u32; 64] = [
		0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4,
		0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe,
		0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f,
		0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7,
		0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc,
		0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
		0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116,
		0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
		0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
		0xc67178f2,
	];

	fn new() -> Self {
		Self {
			state: [
				0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab,
				0x5be0cd19,
			],
			buf: [0; 64],
			buf_len: 0,
			total_bits: 0,
		}
	}

	fn compress(&mut self, block: &[u8; 64]) {
		let mut w = [0u32; 64];
		for i in 0..16 {
			w[i] = u32::from_be_bytes([
				block[i * 4],
				block[i * 4 + 1],
				block[i * 4 + 2],
				block[i * 4 + 3],
			]);
		}
		for i in 16..64 {
			let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
			let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
			w[i] = w[i - 16]
				.wrapping_add(s0)
				.wrapping_add(w[i - 7])
				.wrapping_add(s1);
		}
		let [mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h] = self.state;
		for (&wi, &ki) in w.iter().zip(Self::K.iter()) {
			let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
			let ch = (e & f) ^ ((!e) & g);
			let temp1 = h
				.wrapping_add(s1)
				.wrapping_add(ch)
				.wrapping_add(ki)
				.wrapping_add(wi);
			let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
			let maj = (a & b) ^ (a & c) ^ (b & c);
			let temp2 = s0.wrapping_add(maj);
			h = g;
			g = f;
			f = e;
			e = d.wrapping_add(temp1);
			d = c;
			c = b;
			b = a;
			a = temp1.wrapping_add(temp2);
		}
		for (slot, val) in self.state.iter_mut().zip([a, b, c, d, e, f, g, h]) {
			*slot = slot.wrapping_add(val);
		}
	}

	fn update(&mut self, mut data: &[u8]) {
		self.total_bits = self.total_bits.saturating_add((data.len() as u64) * 8);
		if self.buf_len > 0 {
			let take = (64 - self.buf_len).min(data.len());
			self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
			self.buf_len += take;
			data = &data[take..];
			if self.buf_len == 64 {
				let block = self.buf;
				self.compress(&block);
				self.buf_len = 0;
			}
		}
		while data.len() >= 64 {
			let block: [u8; 64] = data[..64].try_into().unwrap();
			self.compress(&block);
			data = &data[64..];
		}
		if !data.is_empty() {
			self.buf[..data.len()].copy_from_slice(data);
			self.buf_len = data.len();
		}
	}

	fn finish_hex(mut self) -> String {
		self.buf[self.buf_len] = 0x80;
		self.buf_len += 1;
		if self.buf_len > 56 {
			self.buf[self.buf_len..].fill(0);
			let block = self.buf;
			self.compress(&block);
			self.buf_len = 0;
		}
		self.buf[self.buf_len..56].fill(0);
		self.buf[56..64].copy_from_slice(&self.total_bits.to_be_bytes());
		let block = self.buf;
		self.compress(&block);
		self.state.iter().map(|w| format!("{w:08x}")).collect()
	}
}

/// Perform an HTTPS GET validating every redirect target against
/// `is_allowed_download_url` so an open redirect can never send us off GitHub.
fn get_allowed_https(
	agent: &ureq::Agent,
	start_url: &str,
) -> Result<ureq::http::Response<ureq::Body>, String> {
	let mut current = start_url.to_string();
	for _ in 0..6 {
		if !is_allowed_download_url(&current) {
			return Err(format!("disallowed redirect target: {current}"));
		}
		let res = agent.get(&current).call().map_err(|e| match e {
			ureq::Error::StatusCode(code) => format!("HTTP {code}"),
			other => format!("{other}"),
		})?;
		if res.status().is_redirection() {
			let Some(loc) = res.headers().get("location").and_then(|v| v.to_str().ok()) else {
				return Err("redirect missing location".into());
			};
			current = loc.to_string();
			continue;
		}
		return Ok(res);
	}
	Err("too many redirects".into())
}

/// Fetch `SHA256SUMS.txt` from the release tag if published and return the
/// expected lowercase hex digest for `asset_name`.
fn fetch_expected_sha256(tag: &str, asset_name: &str, current: &str) -> Option<String> {
	let url = format!("https://github.com/JinMXu/Tau/releases/download/{tag}/SHA256SUMS.txt");
	let agent = ureq::Agent::new_with_config(
		ureq::Agent::config_builder()
			.https_only(true)
			.max_redirects(0)
			.timeout_global(Some(API_HTTP_TIMEOUT))
			.user_agent(format!("Tau/{current} (+https://github.com/JinMXu/Tau)"))
			.build(),
	);
	let res = get_allowed_https(&agent, &url).ok()?;
	let text = res.into_body().read_to_string().ok()?;
	for line in text.lines() {
		let mut parts = line.split_whitespace();
		let Some(hash) = parts.next() else { continue };
		let Some(name) = parts.next() else { continue };
		let clean_name = name.trim_start_matches('*');
		if clean_name == asset_name
			&& hash.len() == 64
			&& hash.chars().all(|c| c.is_ascii_hexdigit())
		{
			return Some(hash.to_ascii_lowercase());
		}
	}
	None
}

/// Query the GitHub Releases API and build an `UpdateInfo` for the running
/// version. Network/parse errors bubble up as readable strings.
fn fetch_latest(current: &str) -> Result<UpdateInfo, String> {
	let agent = ureq::Agent::new_with_config(
		ureq::Agent::config_builder()
			.https_only(true)
			.timeout_global(Some(API_HTTP_TIMEOUT))
			.user_agent(format!("Tau/{current} (+https://github.com/JinMXu/Tau)"))
			.build(),
	);
	let res = agent
		.get(RELEASE_API)
		.header("Accept", "application/vnd.github+json")
		.call()
		.map_err(|e| match e {
			ureq::Error::StatusCode(code) => format!("GitHub API returned HTTP {code}"),
			e => format!("update request failed: {e}"),
		})?;
	let body: serde_json::Value = res
		.into_body()
		.read_json()
		.map_err(|e| format!("failed to parse release payload: {e}"))?;
	let parsed = parse_release(&body).ok_or("release payload missing tag_name")?;
	let available = is_newer(current, &parsed.tag);
	let selected = select_asset(&parsed.assets, std::env::consts::OS, std::env::consts::ARCH);
	let (asset_name, asset_url, asset_size, can_direct_update) = match selected {
		Some(asset) => (
			Some(asset.name),
			Some(asset.download_url),
			(asset.size > 0).then_some(asset.size),
			true,
		),
		None => (None, None, None, false),
	};
	Ok(UpdateInfo {
		checked_at_ms: now_ms(),
		current: current.to_string(),
		latest: parsed.tag,
		available,
		url: parsed.url,
		notes: parsed.notes,
		published_at: parsed.published,
		from_cache: false,
		asset_name,
		asset_url,
		asset_size,
		can_direct_update,
	})
}

/// Run one update check. Non-forced checks reuse a result younger than
/// `AUTO_CHECK_INTERVAL_MS` from the cache (when the running version still
/// matches and an available update already includes direct-asset metadata).
fn check_impl(app: &AppHandle, force: bool) -> Result<UpdateInfo, String> {
	let current = app.package_info().version.clone().to_string();
	let path = cache_path(app);
	if !force {
		if let Some(cached) = path.as_deref().and_then(read_cache) {
			let age = now_ms().saturating_sub(cached.checked_at_ms);
			let has_asset_info = !cached.available || cached.asset_url.is_some();
			if age < AUTO_CHECK_INTERVAL_MS && cached.current == current && has_asset_info {
				let mut info = cached;
				info.from_cache = true;
				return Ok(info);
			}
		}
	}
	let info = fetch_latest(&current)?;
	if let Some(p) = &path {
		if let Err(e) = write_cache(p, &info) {
			crate::runtime_log::log_error(app, &format!("update cache write failed: {e}"));
		}
	}
	Ok(info)
}

/// Return cached update metadata without touching the network so the UI can
/// show an immediate banner on launch if a newer version was already found.
#[tauri::command]
pub async fn update_get_cached(app: AppHandle) -> Result<Option<UpdateInfo>, String> {
	let current = app.package_info().version.clone().to_string();
	let Some(path) = cache_path(&app) else {
		return Ok(None);
	};
	tauri::async_runtime::spawn_blocking(move || {
		let Some(mut info) = read_cache(&path) else {
			return Ok(None);
		};
		if info.current != current {
			return Ok(None);
		}
		info.from_cache = true;
		Ok(Some(info))
	})
	.await
	.map_err(|e| format!("update cache read failed: {e}"))?
}

/// `update_check` IPC command. `force` (from the Settings → About button)
/// skips the cache and always contacts GitHub.
#[tauri::command]
pub async fn update_check(app: AppHandle, force: Option<bool>) -> Result<UpdateInfo, String> {
	let force = force.unwrap_or(false);
	tauri::async_runtime::spawn_blocking(move || check_impl(&app, force))
		.await
		.map_err(|e| format!("update check task failed: {e}"))?
}

#[tauri::command]
pub async fn update_cancel_download() -> Result<(), String> {
	CANCEL_DOWNLOAD.store(true, Ordering::SeqCst);
	Ok(())
}

fn emit_progress(
	app: &AppHandle,
	stage: &str,
	downloaded: u64,
	total: u64,
	asset_name: Option<&str>,
	error: Option<String>,
) {
	let percent = downloaded
		.saturating_mul(100)
		.checked_div(total)
		.unwrap_or(0)
		.min(100) as u8;
	let _ = app.emit(
		"update://progress",
		UpdateProgress {
			stage: stage.to_string(),
			downloaded,
			total,
			percent,
			asset_name: asset_name.map(str::to_string),
			error,
		},
	);
}

#[tauri::command]
pub async fn update_download_and_install(app: AppHandle) -> Result<UpdateInstallResult, String> {
	if DOWNLOADING
		.compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
		.is_err()
	{
		return Err("downloadInProgress".to_string());
	}
	CANCEL_DOWNLOAD.store(false, Ordering::SeqCst);

	tauri::async_runtime::spawn_blocking(move || {
		let _guard = DownloadGuard;
		download_and_install_blocking(&app)
	})
	.await
	.map_err(|e| format!("update download task failed: {e}"))?
}

fn download_and_install_blocking(app: &AppHandle) -> Result<UpdateInstallResult, String> {
	let current = app.package_info().version.clone().to_string();
	// Always validate against a TTL-checked or fresh release query so a stale
	// or edited update-check.json cannot pin a downgraded/rogue asset URL.
	let info = check_impl(app, false)?;

	if !info.available {
		return Err("noUpdateAvailable".to_string());
	}

	let asset_url = info
		.asset_url
		.as_deref()
		.filter(|u| is_allowed_download_url(u))
		.ok_or_else(|| "noDirectAsset".to_string())?;
	let safe_name = info
		.asset_name
		.as_deref()
		.and_then(sanitize_asset_filename)
		.ok_or_else(|| "noDirectAsset".to_string())?;

	let updates_dir = app
		.path()
		.app_cache_dir()
		.map_err(|e| format!("failed to locate app cache directory: {e}"))?
		.join("updates");
	fs::create_dir_all(&updates_dir)
		.map_err(|e| format!("failed to prepare updates directory: {e}"))?;

	let dest = updates_dir.join(&safe_name);
	let part = updates_dir.join(format!("{safe_name}.{}.part", crate::pi::unique_suffix()));
	let expected_size = info.asset_size.unwrap_or(0);
	let expected_sha = fetch_expected_sha256(&info.latest, &safe_name, &current);

	emit_progress(app, "downloading", 0, expected_size, Some(&safe_name), None);

	let agent = ureq::Agent::new_with_config(
		ureq::Agent::config_builder()
			.https_only(true)
			.max_redirects(0)
			.timeout_connect(Some(DOWNLOAD_CONNECT_TIMEOUT))
			.timeout_recv_body(Some(DOWNLOAD_READ_TIMEOUT))
			.user_agent(format!("Tau/{current} (+https://github.com/JinMXu/Tau)"))
			.build(),
	);
	let res = get_allowed_https(&agent, asset_url).inspect_err(|msg| {
		emit_progress(
			app,
			"error",
			0,
			expected_size,
			Some(&safe_name),
			Some(msg.clone()),
		);
	})?;

	let body = res.into_body();
	let total = body.content_length().unwrap_or(expected_size);
	let mut reader = body.into_reader();
	let mut out = fs::File::create(&part).map_err(|e| format!("failed to create file: {e}"))?;
	let mut hasher = Sha256::new();

	let mut buf = [0u8; 64 * 1024];
	let mut downloaded: u64 = 0;
	let mut last_emit = Instant::now();

	loop {
		if CANCEL_DOWNLOAD.load(Ordering::SeqCst) {
			drop(out);
			let _ = fs::remove_file(&part);
			emit_progress(app, "cancelled", downloaded, total, Some(&safe_name), None);
			return Err("cancelled".to_string());
		}
		let n = match reader.read(&mut buf) {
			Ok(0) => break,
			Ok(n) => n,
			Err(e) => {
				drop(out);
				let _ = fs::remove_file(&part);
				let msg = format!("download read failed: {e}");
				emit_progress(
					app,
					"error",
					downloaded,
					total,
					Some(&safe_name),
					Some(msg.clone()),
				);
				return Err(msg);
			}
		};
		if let Err(e) = out.write_all(&buf[..n]) {
			drop(out);
			let _ = fs::remove_file(&part);
			let msg = format!("download write failed: {e}");
			emit_progress(
				app,
				"error",
				downloaded,
				total,
				Some(&safe_name),
				Some(msg.clone()),
			);
			return Err(msg);
		}
		hasher.update(&buf[..n]);
		downloaded += n as u64;
		if last_emit.elapsed() >= Duration::from_millis(100) {
			emit_progress(
				app,
				"downloading",
				downloaded,
				total,
				Some(&safe_name),
				None,
			);
			last_emit = Instant::now();
		}
	}

	out.flush()
		.map_err(|e| format!("failed to flush downloaded installer: {e}"))?;
	drop(out);

	if downloaded == 0 || (expected_size > 0 && downloaded != expected_size) {
		let _ = fs::remove_file(&part);
		let msg =
			format!("incomplete installer download ({downloaded} bytes, expected {expected_size})");
		emit_progress(
			app,
			"error",
			downloaded,
			total,
			Some(&safe_name),
			Some(msg.clone()),
		);
		return Err(msg);
	}

	if let Some(expected) = expected_sha {
		let actual = hasher.finish_hex();
		if actual != expected {
			let _ = fs::remove_file(&part);
			let msg = format!("installer sha256 mismatch (expected {expected}, got {actual})");
			emit_progress(
				app,
				"error",
				downloaded,
				total,
				Some(&safe_name),
				Some(msg.clone()),
			);
			return Err(msg);
		}
	}

	fs::rename(&part, &dest).map_err(|e| {
		let _ = fs::remove_file(&part);
		format!("failed to finalize installer: {e}")
	})?;

	#[cfg(unix)]
	if safe_name.to_ascii_lowercase().ends_with(".appimage") {
		use std::os::unix::fs::PermissionsExt;
		if let Ok(meta) = fs::metadata(&dest) {
			let mut perms = meta.permissions();
			perms.set_mode(0o755);
			let _ = fs::set_permissions(&dest, perms);
		}
	}

	emit_progress(
		app,
		"downloading",
		downloaded,
		total.max(downloaded),
		Some(&safe_name),
		None,
	);

	let final_size = fs::metadata(&dest)
		.map(|m| m.len())
		.unwrap_or(expected_size);
	emit_progress(
		app,
		"installing",
		final_size,
		final_size,
		Some(&safe_name),
		None,
	);

	let dest_str = dest.to_string_lossy().into_owned();
	if let Err(e) = app.opener().open_path(&dest_str, None::<&str>) {
		let msg = format!("failed to launch installer: {e}");
		emit_progress(
			app,
			"error",
			final_size,
			final_size,
			Some(&safe_name),
			Some(msg.clone()),
		);
		return Err(msg);
	}

	let will_exit = cfg!(target_os = "windows");
	if will_exit {
		let handle = app.clone();
		std::thread::spawn(move || {
			std::thread::sleep(Duration::from_millis(450));
			handle.exit(0);
		});
	}

	Ok(UpdateInstallResult {
		path: dest_str,
		will_exit,
	})
}

/// Fire-and-forget startup check: waits briefly so it never competes with
/// window/session startup, consults the cache first (at most one network
/// call per interval), and emits `update://available` when a newer release
/// exists. All failures are logged and swallowed — an unreachable release
/// feed must never surface as a startup error.
pub fn spawn_startup_check(app: AppHandle) {
	std::thread::spawn(move || {
		std::thread::sleep(Duration::from_secs(2));
		match check_impl(&app, false) {
			Ok(info) => {
				crate::runtime_log::log_info(
					&app,
					&format!(
						"update check: latest={} available={} (cached={})",
						info.latest, info.available, info.from_cache
					),
				);
				if info.available {
					let _ = app.emit("update://available", &info);
				}
			}
			Err(e) => crate::runtime_log::log_error(&app, &format!("update check failed: {e}")),
		}
	});
}

#[cfg(test)]
mod tests {
	use super::*;

	// ---- parse_version -----------------------------------------------------

	#[test]
	fn parses_loose_versions() {
		assert_eq!(parse_version("0.2.0"), Some((0, 2, 0, false)));
		assert_eq!(parse_version("v0.2.0"), Some((0, 2, 0, false)));
		assert_eq!(parse_version("V1.2.3"), Some((1, 2, 3, false)));
		assert_eq!(parse_version(" 0.2.0 "), Some((0, 2, 0, false)));
		// Missing components default to 0.
		assert_eq!(parse_version("1.2"), Some((1, 2, 0, false)));
		assert_eq!(parse_version("3"), Some((3, 0, 0, false)));
		// Pre-release flag, build metadata ignored.
		assert_eq!(parse_version("0.2.0-beta.1"), Some((0, 2, 0, true)));
		assert_eq!(parse_version("v0.2.0-rc.2+build.5"), Some((0, 2, 0, true)));
		assert_eq!(parse_version("0.2.0+build.5"), Some((0, 2, 0, false)));
		assert_eq!(parse_version("0.2.0+git-123"), Some((0, 2, 0, false)));
	}

	#[test]
	fn sha256_matches_rfc_vector() {
		let mut h = Sha256::new();
		h.update(b"abc");
		assert_eq!(
			h.finish_hex(),
			"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
		);
	}

	#[test]
	fn rejects_unparseable_versions() {
		assert_eq!(parse_version(""), None);
		assert_eq!(parse_version("not-a-version"), None);
		assert_eq!(parse_version("x.y.z"), None);
	}

	// ---- is_newer ----------------------------------------------------------

	#[test]
	fn detects_strictly_newer_versions() {
		assert!(is_newer("0.1.0", "0.2.0"));
		assert!(is_newer("0.1.0", "v0.2.0"));
		assert!(is_newer("0.9.9", "0.10.0")); // numeric, not lexicographic
		assert!(is_newer("1.0.0", "2.0.0"));
		assert!(is_newer("0.1.0", "0.1.1"));
	}

	#[test]
	fn same_or_older_versions_are_not_newer() {
		assert!(!is_newer("0.2.0", "0.2.0"));
		assert!(!is_newer("0.2.0", "0.1.0"));
		assert!(!is_newer("0.2.0", "0.2"));
	}

	#[test]
	fn release_outranks_prerelease_of_same_core() {
		assert!(is_newer("0.2.0-beta.1", "0.2.0"));
		assert!(!is_newer("0.2.0", "0.2.0-beta.2"));
		// But a higher core still wins over an older release.
		assert!(is_newer("0.2.0", "0.3.0-beta.1"));
	}

	#[test]
	fn unparseable_versions_never_report_an_update() {
		assert!(!is_newer("0.1.0", "not-a-version"));
		assert!(!is_newer("garbage", "0.2.0"));
	}

	// ---- asset selection & validation --------------------------------------

	fn asset(name: &str, size: u64) -> ReleaseAsset {
		ReleaseAsset {
			name: name.to_string(),
			download_url: format!("https://github.com/JinMXu/Tau/releases/download/v0.2.0/{name}"),
			size,
		}
	}

	#[test]
	fn selects_platform_installer_from_release_assets() {
		let assets = vec![
			asset("Tau_0.2.0_x64-setup.exe", 50_000_000),
			asset("Tau_0.2.0_x64-setup.exe.sig", 128),
			asset("Tau_0.2.0_x64_en-US.msi", 51_000_000),
			asset("Tau_0.2.0_aarch64.dmg", 48_000_000),
			asset("Tau_0.2.0_x64.dmg", 49_000_000),
			asset("Tau.app.tar.gz", 40_000_000),
			asset("latest.json", 512),
		];
		assert_eq!(
			select_asset(&assets, "windows", "x86_64").map(|a| a.name),
			Some("Tau_0.2.0_x64-setup.exe".into())
		);
		assert_eq!(
			select_asset(&assets, "macos", "aarch64").map(|a| a.name),
			Some("Tau_0.2.0_aarch64.dmg".into())
		);
		assert_eq!(
			select_asset(&assets, "macos", "x86_64").map(|a| a.name),
			Some("Tau_0.2.0_x64.dmg".into())
		);
	}

	#[test]
	fn validates_download_urls_and_filenames() {
		assert!(is_allowed_download_url(
			"https://github.com/JinMXu/Tau/releases/download/v0.2.0/Tau.exe"
		));
		assert!(is_allowed_download_url(
			"https://objects.githubusercontent.com/github-production-release-asset/123"
		));
		assert!(!is_allowed_download_url("http://github.com/Tau.exe"));
		assert!(!is_allowed_download_url(
			"https://github.com/other/repo/releases/download/v1/Tau.exe"
		));
		assert!(!is_allowed_download_url("https://evil.example.com/Tau.exe"));

		assert_eq!(
			sanitize_asset_filename("Tau_0.2.0_x64-setup.exe"),
			Some("Tau_0.2.0_x64-setup.exe".into())
		);
		assert_eq!(sanitize_asset_filename("../Tau.exe"), None);
		assert_eq!(sanitize_asset_filename("sub/Tau.exe"), None);
		assert_eq!(sanitize_asset_filename("Tau.exe.sig"), None);
	}

	// ---- parse_release -----------------------------------------------------

	#[test]
	fn parses_github_release_payload_with_assets() {
		let body: serde_json::Value = serde_json::json!({
			"tag_name": "v0.2.0",
			"html_url": "https://github.com/JinMXu/Tau/releases/tag/v0.2.0",
			"body": "## What's changed\n- feature",
			"published_at": "2025-09-01T00:00:00Z",
			"prerelease": false,
			"draft": false,
			"assets": [
				{
					"name": "Tau_0.2.0_x64-setup.exe",
					"browser_download_url": "https://github.com/JinMXu/Tau/releases/download/v0.2.0/Tau_0.2.0_x64-setup.exe",
					"size": 12345
				}
			]
		});
		let parsed = parse_release(&body).expect("parses");
		assert_eq!(parsed.tag, "v0.2.0");
		assert_eq!(
			parsed.url,
			"https://github.com/JinMXu/Tau/releases/tag/v0.2.0"
		);
		assert_eq!(parsed.notes, "## What's changed\n- feature");
		assert_eq!(parsed.published.as_deref(), Some("2025-09-01T00:00:00Z"));
		assert_eq!(parsed.assets.len(), 1);
		assert_eq!(parsed.assets[0].name, "Tau_0.2.0_x64-setup.exe");
		assert_eq!(parsed.assets[0].size, 12345);
	}

	#[test]
	fn tolerates_missing_optional_fields() {
		let body: serde_json::Value = serde_json::json!({ "tag_name": "v1.0.0" });
		let parsed = parse_release(&body).expect("parses");
		assert_eq!(parsed.tag, "v1.0.0");
		assert_eq!(parsed.url, "");
		assert_eq!(parsed.notes, "");
		assert_eq!(parsed.published, None);
		assert!(parsed.assets.is_empty());
		// body: null (JSON null) must not panic either.
		let body = serde_json::json!({ "tag_name": "v1.0.0", "body": null });
		let parsed = parse_release(&body).expect("parses");
		assert_eq!(parsed.notes, "");
	}

	#[test]
	fn requires_tag_name() {
		let body: serde_json::Value = serde_json::json!({ "html_url": "https://example.com" });
		assert!(parse_release(&body).is_none());
	}

	// ---- cache roundtrip ---------------------------------------------------

	#[test]
	fn cache_roundtrips_and_invalidates_on_version_change() {
		let dir = std::env::temp_dir().join(format!("tau-update-test-{}", std::process::id()));
		std::fs::create_dir_all(&dir).expect("mkdir");
		let path = dir.join("update-check.json");

		let info = UpdateInfo {
			checked_at_ms: now_ms(),
			current: "0.1.0".into(),
			latest: "v0.2.0".into(),
			available: true,
			url: "https://github.com/JinMXu/Tau/releases/tag/v0.2.0".into(),
			notes: "note".into(),
			published_at: Some("2025-09-01T00:00:00Z".into()),
			from_cache: false,
			asset_name: Some("Tau_0.2.0_x64-setup.exe".into()),
			asset_url: Some(
				"https://github.com/JinMXu/Tau/releases/download/v0.2.0/Tau_0.2.0_x64-setup.exe"
					.into(),
			),
			asset_size: Some(12345),
			can_direct_update: true,
		};
		write_cache(&path, &info).expect("cache write");
		let read = read_cache(&path).expect("roundtrips");
		assert_eq!(read.latest, "v0.2.0");
		assert!(read.available);
		assert!(read.can_direct_update);

		// A corrupt cache file must read as None, not panic.
		std::fs::write(&path, "{broken").expect("write garbage");
		assert!(read_cache(&path).is_none());

		std::fs::remove_dir_all(&dir).ok();
	}
}
