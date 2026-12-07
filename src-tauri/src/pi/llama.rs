use super::util::run_blocking;

use std::time::Duration;

use tauri::AppHandle;

// ===================================================================
// llama.cpp router (/llama): direct in-process HTTP proxy via ureq.
// The webview CSP forbids direct fetches, and the Bearer key never
// leaves Rust memory or disk storage.
// ===================================================================

const LLAMA_MODELS_TIMEOUT_SECS: u64 = 10;
const LLAMA_ACTION_TIMEOUT_SECS: u64 = 300;

/// Extract the host from a scheme-checked http(s) router URL: userinfo and
/// port stripped, IPv6 brackets removed, lowercased.
pub fn router_host(url: &str) -> Option<String> {
	let authority = url.split_once("://")?.1;
	let authority = authority.split(['/', '?', '#']).next().unwrap_or("");
	// rsplit so a userinfo '@' can't spoof the host (user@evil host@good).
	let host_port = authority.rsplit('@').next().unwrap_or(authority);
	let host = if let Some(rest) = host_port.strip_prefix('[') {
		// [::1] or [::1]:8080
		rest.split(']').next().unwrap_or(rest)
	} else {
		host_port.split(':').next().unwrap_or(host_port)
	};
	(!host.is_empty()).then(|| host.to_ascii_lowercase())
}

/// True when the host is publicly routable — i.e. NOT where a llama.cpp router
/// lives. Loopback, RFC1918 private space, link-local and mDNS .local names are
/// the local/LAN shapes that pass.
pub fn is_public_host(host: &str) -> bool {
	if host == "localhost" || host.ends_with(".localhost") || host.ends_with(".local") {
		return false;
	}
	// Unbracketed IPv6 loopback spelling.
	if host == "::1" {
		return false;
	}
	let Ok(ip) = host.parse::<std::net::IpAddr>() else {
		// Not an IP literal: any other DNS name is treated as public.
		return true;
	};
	match ip {
		std::net::IpAddr::V4(v4) => {
			let o = v4.octets();
			!(o[0] == 127
				|| o[0] == 10
				|| (o[0] == 172 && (16..=31).contains(&o[1]))
				|| (o[0] == 192 && o[1] == 168)
				|| (o[0] == 169 && o[1] == 254))
		}
		std::net::IpAddr::V6(v6) => {
			let s = v6.segments();
			// fc00::/7 unique-local and fe80::/10 link-local are LAN shapes.
			!((s[0] & 0xfe00) == 0xfc00 || (s[0] & 0xffc0) == 0xfe80)
		}
	}
}

/// Validate a user-configured llama.cpp router base URL and join `suffix`,
/// refusing non-http(s) schemes and any publicly routable host so stored
/// credentials cannot be exfiltrated by an SSRF target.
pub fn validate_llama_url(url: &str, suffix: &str) -> Result<String, String> {
	let trimmed = url.trim();
	if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
		return Err("llama.cpp router URL must start with http:// or https://".into());
	}
	let host =
		router_host(trimmed).ok_or_else(|| "llama.cpp router URL has no host".to_string())?;
	if is_public_host(&host) {
		return Err(format!(
			"llama.cpp router URL must point at a local or private-network address, not {host}"
		));
	}
	Ok(format!("{trimmed}{suffix}"))
}

fn llama_agent(timeout_secs: u64) -> ureq::Agent {
	ureq::Agent::new_with_config(
		ureq::Agent::config_builder()
			// Never follow redirects off-LAN with an Authorization header.
			.max_redirects(0)
			.http_status_as_error(true)
			.timeout_global(Some(Duration::from_secs(timeout_secs)))
			.build(),
	)
}

fn map_ureq_err(err: ureq::Error) -> String {
	match err {
		ureq::Error::StatusCode(code) => format!("router returned HTTP {code}"),
		other => format!("router request failed: {other}"),
	}
}

fn ensure_no_redirect<T>(res: ureq::http::Response<T>) -> Result<ureq::http::Response<T>, String> {
	if res.status().is_redirection() {
		return Err(format!(
			"unexpected redirect HTTP {} from llama router",
			res.status().as_u16()
		));
	}
	Ok(res)
}

#[tauri::command]
pub async fn pi_llama_models(app: AppHandle, url: String) -> Result<Vec<String>, String> {
	let api_key = crate::extras::stored_llama_key(&app);
	run_blocking(move || {
		let endpoint = validate_llama_url(&url, "/v1/models")?;
		let agent = llama_agent(LLAMA_MODELS_TIMEOUT_SECS);
		let mut req = agent.get(&endpoint);
		if let Some(k) = api_key.as_deref().filter(|k| !k.is_empty()) {
			req = req.header("Authorization", &format!("Bearer {k}"));
		}
		let res = ensure_no_redirect(req.call().map_err(map_ureq_err)?)?;
		let body = res
			.into_body()
			.read_to_string()
			.map_err(|e| format!("failed to read router response: {e}"))?;
		let v: serde_json::Value = serde_json::from_str(&body).map_err(|e| {
			format!(
				"unexpected router response: {e} — {}",
				body.chars().take(160).collect::<String>()
			)
		})?;
		let ids = v
			.get("models")
			.and_then(|m| m.as_array())
			.map(|arr| {
				arr.iter()
					.filter_map(|m| m.get("id").and_then(|x| x.as_str()).map(|s| s.to_string()))
					.collect::<Vec<_>>()
			})
			.unwrap_or_default();
		Ok(ids)
	})
	.await
}

fn post_llama_model_action(
	url: &str,
	api_key: Option<&str>,
	suffix: &str,
	name: &str,
) -> Result<(), String> {
	let endpoint = validate_llama_url(url, suffix)?;
	let agent = llama_agent(LLAMA_ACTION_TIMEOUT_SECS);
	let mut req = agent.post(&endpoint);
	if let Some(k) = api_key.filter(|k| !k.is_empty()) {
		req = req.header("Authorization", &format!("Bearer {k}"));
	}
	let res = req
		.send_json(serde_json::json!({ "name": name }))
		.map_err(map_ureq_err)?;
	let _ = ensure_no_redirect(res)?;
	Ok(())
}

#[tauri::command]
pub async fn pi_llama_load(app: AppHandle, url: String, name: String) -> Result<(), String> {
	let api_key = crate::extras::stored_llama_key(&app);
	run_blocking(move || post_llama_model_action(&url, api_key.as_deref(), "/v1/load", &name)).await
}

#[tauri::command]
pub async fn pi_llama_unload(app: AppHandle, url: String, name: String) -> Result<(), String> {
	let api_key = crate::extras::stored_llama_key(&app);
	run_blocking(move || post_llama_model_action(&url, api_key.as_deref(), "/v1/unload", &name))
		.await
}
