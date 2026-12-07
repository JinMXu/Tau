// Tau Agent Daemon — single long-lived Node process on the vendored runtime
// that serves BOTH SDK utility RPCs AND multiplexed AgentSessionRuntime
// channels over one JSONL stdio stream.
//
// Spawned by src-tauri/src/sidecar.rs with:
//   TAU_PI_PKG=<abs path to pi-coding-agent/dist/index.js> node sidecar.mjs
//
// Wire protocol (LF-delimited JSONL on stdin/stdout; stdout is taken over so
// stray console.log calls from extensions/dependencies go to stderr):
//
//   Request:   {"id": 1, "method": "ping", "params": {...}}
//   Response:  {"id": 1, "ok": true, "result": {...}}
//            | {"id": 1, "ok": false, "error": "..."}
//
//   Unsolicited session push frames (no "id" field):
//     {"push": "pi_event",  "key": "<window>\u0001<chan>", "ev": {...}}
//     {"push": "pi_stderr", "key": "<window>\u0001<chan>", "line": "..."}
//     {"push": "pi_exit",   "key": "<window>\u0001<chan>", "reason": "..."}

import { promises as fsPromises } from "node:fs";
import { pathToFileURL } from "node:url";
import {
	createSessionController,
	createStdioJsonlTransport,
	initSessionSdk,
} from "./session-controller.mjs";

const pkgIndex = process.env.TAU_PI_PKG;
if (!pkgIndex) {
	console.error("[tau-sidecar] TAU_PI_PKG is not set");
	process.exit(1);
}

const transport = createStdioJsonlTransport();
const sdk = await initSessionSdk(pkgIndex);
const pi = sdk.pi;

// The HTML exporter is not re-exported from the package index — deep-import
// it relative to the SDK entry (…/dist/index.js → …/dist/core/export-html/).
let exportHtmlMod = null;
async function exportHtmlModule() {
	if (!exportHtmlMod) {
		exportHtmlMod = await import(new URL("core/export-html/index.js", pathToFileURL(pkgIndex)));
	}
	return exportHtmlMod;
}

function packageManager(cwd) {
	const agentDir = pi.getAgentDir();
	return new pi.DefaultPackageManager({
		cwd,
		agentDir,
		settingsManager: pi.SettingsManager.create(cwd, agentDir),
	});
}

function countByType(entries) {
	const counts = {};
	for (const entry of entries) {
		counts[entry.type] = (counts[entry.type] ?? 0) + 1;
	}
	return counts;
}

// --- Built-in provider catalog (single source of truth from pi SDK) ----------
// modelsPath: null + refreshOnCreate: false returns the pure built-in catalog
// (without user models.json overlays or network requests) in a few ms, so the
// Rust backend no longer needs hardcoded OAUTH_PROVIDERS or node_modules JSON
// sniffing.
let builtinCatalogRuntimePromise = null;
function builtinCatalogRuntime() {
	if (!builtinCatalogRuntimePromise) {
		builtinCatalogRuntimePromise = pi.ModelRuntime.create({
			modelsPath: null,
			refreshOnCreate: false,
		});
	}
	return builtinCatalogRuntimePromise;
}

// --- OAuth login flows -------------------------------------------------------
let modelRuntimePromise = null;
function modelRuntime() {
	if (!modelRuntimePromise) modelRuntimePromise = pi.ModelRuntime.create();
	return modelRuntimePromise;
}

const oauthFlows = new Map();
const OAUTH_FLOW_TTL_MS = 15 * 60 * 1000;
let nextFlowId = 1;

function pruneOAuthFlows() {
	const cutoff = Date.now() - OAUTH_FLOW_TTL_MS;
	for (const [id, flow] of oauthFlows) {
		if (flow.createdAt < cutoff) {
			try {
				flow.controller.abort();
				flow.promptReject?.(new Error("OAuth flow expired"));
			} catch {
				// ignore
			}
			oauthFlows.delete(id);
		}
	}
}

function oauthFlow(params) {
	const flow = oauthFlows.get(String(params?.flowId ?? ""));
	if (!flow) throw new Error(`unknown oauth flow: ${params?.flowId}`);
	return flow;
}

async function handleOAuth(method, params) {
	switch (method) {
		case "oauth.begin": {
			pruneOAuthFlows();
			const providerId = String(params?.providerId ?? "");
			if (!providerId) throw new Error("params.providerId is required");
			const flowId = String(nextFlowId++);
			const flow = {
				createdAt: Date.now(),
				controller: new AbortController(),
				phase: "running",
				event: null,
				prompt: null,
				promptResolve: null,
				promptReject: null,
				error: null,
			};
			oauthFlows.set(flowId, flow);
			modelRuntime()
				.then((runtime) =>
					runtime.login(providerId, "oauth", {
						signal: flow.controller.signal,
						notify: (event) => {
							flow.event = event ?? null;
						},
						prompt: (p) =>
							new Promise((resolvePrompt, rejectPrompt) => {
								flow.phase = "awaiting_prompt";
								flow.prompt = {
									message: p.message,
									kind: p.type,
									options: p.options ?? null,
									placeholder: p.placeholder ?? null,
								};
								flow.promptResolve = resolvePrompt;
								flow.promptReject = rejectPrompt;
								p.signal?.addEventListener(
									"abort",
									() => {
										flow.prompt = null;
										flow.promptResolve = null;
										flow.promptReject = null;
										if (flow.phase === "awaiting_prompt") flow.phase = "running";
										rejectPrompt(new Error("prompt cancelled"));
									},
									{ once: true },
								);
							}),
					}),
				)
				.then(() => {
					if (flow.phase !== "cancelled") flow.phase = "done";
				})
				.catch((err) => {
					if (flow.phase !== "cancelled") {
						flow.phase = "error";
						flow.error = err?.message ?? String(err);
					}
				});
			return { flowId };
		}
		case "oauth.status": {
			const flow = oauthFlow(params);
			const status = {
				phase: flow.phase,
				event: flow.event,
				prompt: flow.prompt,
				error: flow.error,
			};
			if (flow.phase === "done" || flow.phase === "error" || flow.phase === "cancelled") {
				oauthFlows.delete(String(params?.flowId ?? ""));
			}
			return status;
		}
		case "oauth.prompt_response": {
			const flow = oauthFlow(params);
			if (!flow.promptResolve) throw new Error("flow has no pending prompt");
			const resolvePrompt = flow.promptResolve;
			flow.prompt = null;
			flow.promptResolve = null;
			flow.promptReject = null;
			flow.phase = "running";
			resolvePrompt(String(params?.value ?? ""));
			return {};
		}
		case "oauth.cancel": {
			const flow = oauthFlow(params);
			flow.promptReject?.(new Error("Login cancelled"));
			flow.prompt = null;
			flow.promptResolve = null;
			flow.promptReject = null;
			flow.controller.abort();
			flow.phase = "cancelled";
			flow.error = "Login cancelled";
			return {};
		}
		default:
			throw new Error(`unknown method: ${method}`);
	}
}

// --- Multiplexed session channels --------------------------------------------
const channels = new Map();
const channelOps = new Map();

function serializeChannelOp(key, fn) {
	const prev = channelOps.get(key) ?? Promise.resolve();
	const next = prev.then(fn, fn);
	const settled = next.finally(() => {
		if (channelOps.get(key) === settled) channelOps.delete(key);
	});
	channelOps.set(key, settled);
	return next;
}

async function stopChannel(key) {
	const existing = channels.get(key);
	if (!existing) return false;
	channels.delete(key);
	await existing.dispose();
	return true;
}

async function handleSession(method, params) {
	switch (method) {
		case "session.start": {
			const key = String(params?.key ?? "");
			if (!key) throw new Error("params.key is required");
			const workspace = String(params?.workspace ?? "");
			if (!workspace) throw new Error("params.workspace is required");
			return serializeChannelOp(key, async () => {
				if (channels.has(key)) {
					await stopChannel(key);
				}
				const controller = await createSessionController(
					sdk,
					{
						cwd: workspace,
						sessionDir: params?.sessionDir || undefined,
						sessionFile: params?.sessionFile || undefined,
						forkOf: params?.forkOf || undefined,
						sessionName: params?.sessionName || undefined,
						systemPrompt: params?.systemPrompt || undefined,
						appendSystemPrompt: params?.appendSystemPrompt || undefined,
						tools: params?.tools ?? null,
						excludedTools: params?.excludedTools ?? [],
						models: params?.models || undefined,
						extensionPaths: params?.extensionPaths ?? [],
						offlineMode: params?.offlineMode,
					},
					{
						emitEvent: (ev) => transport.writeJson({ push: "pi_event", key, ev }),
						emitStderr: (line) => transport.writeJson({ push: "pi_stderr", key, line }),
						waitForBackpressure: () => transport.waitForBackpressure(),
						onShutdownRequested: async () => {
							if (channels.get(key) === controller) {
								channels.delete(key);
								await controller.dispose();
								transport.writeJson({ push: "pi_exit", key, reason: "shutdown_requested" });
							}
						},
					},
				);
				channels.set(key, controller);
				return {
					started: true,
					sessionFile: controller.sessionFile ?? null,
				};
			});
		}
		case "session.send": {
			const key = String(params?.key ?? "");
			const controller = channels.get(key);
			if (!controller) throw new Error(`session channel is not running: ${key}`);
			// Dispatch without awaiting full turn execution (matching stdio write
			// semantics: responses arrive asynchronously as pi_event frames).
			void controller.dispatchParsed(params?.command);
			return { accepted: true };
		}
		case "session.stop": {
			const keys = Array.isArray(params?.keys)
				? params.keys.map((k) => String(k))
				: params?.key
					? [String(params.key)]
					: [];
			let stopped = 0;
			for (const key of keys) {
				if (await serializeChannelOp(key, () => stopChannel(key))) stopped += 1;
			}
			return { stopped };
		}
		case "session.list": {
			return { keys: [...channels.keys()] };
		}
		default:
			throw new Error(`unknown method: ${method}`);
	}
}

async function handle(method, params) {
	switch (method) {
		case "ping":
			return {
				pi: pi.VERSION,
				node: process.version,
				agentDir: pi.getAgentDir(),
				channels: channels.size,
			};
		case "agent.paths":
			return { agentDir: pi.getAgentDir(), configDir: pi.CONFIG_DIR_NAME };
		case "providers.list": {
			const runtime = await builtinCatalogRuntime();
			const providers = runtime
				.getProviders()
				.map((p) => ({
					id: p.id,
					name: p.name ?? p.id,
					oauth: Boolean(p.auth?.oauth),
				}))
				.sort((a, b) => a.id.localeCompare(b.id));
			return { providers };
		}
		case "providers.models": {
			const provider = String(params?.provider ?? "").trim();
			if (!provider) throw new Error("params.provider is required");
			const runtime = await builtinCatalogRuntime();
			const rawModels = runtime.getModels(provider) ?? [];
			const models = rawModels.map((m) => ({
				id: m.id,
				name: m.name ?? m.id,
				reasoning: Boolean(m.reasoning),
				image: Array.isArray(m.input) && m.input.includes("image"),
				contextWindow: Number(m.contextWindow) || 0,
				maxTokens: Number(m.maxTokens) || 0,
			}));
			return { models };
		}
		case "session.parse": {
			const path = String(params?.path ?? "");
			if (!path) throw new Error("params.path is required");
			const st = await fsPromises.stat(path);
			if (st.size > 64 * 1024 * 1024) {
				throw new Error("session file exceeds 64 MiB parse limit");
			}
			const content = await fsPromises.readFile(path, "utf8");
			const entries = pi.parseSessionEntries(content);
			const header = entries.find((e) => e.type === "session") ?? null;
			return {
				header,
				entryCount: entries.length,
				counts: countByType(entries),
			};
		}
		case "session.export_html": {
			const path = String(params?.path ?? "");
			const outPath = String(params?.outPath ?? "");
			if (!path) throw new Error("params.path is required");
			const mod = await exportHtmlModule();
			let produced;
			if (typeof mod.exportFromFile === "function") {
				produced = await mod.exportFromFile(path, outPath || undefined);
			} else {
				const sm = pi.SessionManager.open(path);
				produced = await mod.exportSessionToHtml(sm, undefined, outPath || undefined);
			}
			return { outPath: produced };
		}
		case "package.list": {
			const cwd = String(params?.cwd ?? "") || process.cwd();
			return packageManager(cwd).listConfiguredPackages();
		}
		case "package.install":
		case "package.remove": {
			const cwd = String(params?.cwd ?? "") || process.cwd();
			const source = String(params?.source ?? "");
			if (!source) throw new Error("params.source is required");
			const options = { local: params?.local === true };
			if (method === "package.install") {
				await packageManager(cwd).installAndPersist(source, options);
				return { installed: source };
			}
			return { removed: await packageManager(cwd).removeAndPersist(source, options) };
		}
		case "oauth.begin":
		case "oauth.status":
		case "oauth.prompt_response":
		case "oauth.cancel":
			return handleOAuth(method, params);
		case "session.start":
		case "session.send":
		case "session.stop":
		case "session.list":
			return handleSession(method, params);
		default:
			throw new Error(`unknown method: ${method}`);
	}
}

let shuttingDown = false;
let signalCount = 0;
let detachInput = () => {};

async function shutdown(exitCode = 0, signal) {
	if (shuttingDown) return;
	shuttingDown = true;
	detachInput();
	const active = [...channels.values()];
	channels.clear();
	await Promise.allSettled(active.map((c) => c.dispose()));
	if (modelRuntimePromise) {
		await modelRuntimePromise
			.then((rt) => rt.settleCredentialWrites?.())
			.catch(() => {});
	}
	process.stdin.pause();
	if (signal !== "SIGTERM") {
		await transport.flushStdout();
	}
	// Run after the last await so Windows taskkill waits for any bash child
	// spawned right before/during dispose().
	sdk.killTrackedDetachedChildren();
	process.exit(exitCode);
}

for (const signal of ["SIGTERM", "SIGHUP"]) {
	const exitCode = signal === "SIGHUP" ? 129 : 143;
	process.on(signal, () => {
		signalCount++;
		sdk.killTrackedDetachedChildren();
		if (!shuttingDown) {
			void shutdown(exitCode, signal);
		} else if (signalCount > 1) {
			process.exit(exitCode);
		}
	});
}

async function handleLine(line) {
	if (!line.trim()) return;
	let req;
	try {
		req = JSON.parse(line);
	} catch {
		return;
	}
	const { id, method, params } = req ?? {};
	try {
		const result = await handle(method, params ?? {});
		transport.writeJson({ id, ok: true, result });
		await transport.waitForBackpressure();
	} catch (err) {
		const error = err?.message ?? String(err);
		transport.writeJson({ id, ok: false, error });
		await transport.waitForBackpressure();
	}
}

detachInput = transport.attachStdinLines(
	(line) => {
		// Dispatch concurrently so a long-running call (package.install,
		// session.start) never stalls other channels or windows.
		void handleLine(line);
	},
	() => {
		void shutdown(0);
	},
);

process.on("uncaughtException", (err) => {
	transport.stderr(`[tau-sidecar] uncaughtException: ${err?.stack ?? err}`);
	process.exit(1);
});
process.on("unhandledRejection", (reason) => {
	transport.stderr(`[tau-sidecar] unhandledRejection: ${reason?.stack ?? reason}`);
});
