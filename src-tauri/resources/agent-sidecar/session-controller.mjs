// Shared pi SDK session engine used by both:
//   - sidecar.mjs      (single long-lived multiplexed Agent Daemon)
//   - session-host.mjs (standalone single-session RPC process for CLI/tests)
//
// Never assumes process.cwd() matches any session's workspace: every path,
// migration, SessionManager, AgentSessionServices, and export_html target
// uses the session's explicit `cwd`.

import * as crypto from "node:crypto";
import { existsSync } from "node:fs";
import { delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { pathToFileURL } from "node:url";

/**
 * Take over process.stdout so protocol JSONL is the ONLY thing that ever
 * reaches stdout (redirecting stray extension / dependency console.log calls
 * to stderr) and expose a backpressure-aware serialized write queue + LF-only
 * stdin JSONL reader.
 *
 * The takeover is the SDK's own (`core/output-guard.js`). Its package manager
 * consults that module before it lets an `npm` / `git` child inherit fd 1, so
 * a patch that merely behaves the same is not enough: with a Tau-private one
 * an install wrote `added N packages` into the protocol stream. A local patch
 * is the fallback for when the guard module cannot be loaded.
 */
export async function createStdioJsonlTransport(pkgIndex) {
	// Bound before anything replaces stdout.write: these are the real pipes.
	const rawStdoutWrite = process.stdout.write.bind(process.stdout);
	const rawStderrWrite = process.stderr.write.bind(process.stderr);
	let guard = null;
	try {
		guard = await import(pathToFileURL(join(dirname(pkgIndex), "core", "output-guard.js")));
	} catch {
		// Package commands run captured regardless (see createRuntime); only the
		// console.log redirect below depends on the patch.
	}
	if (typeof guard?.takeOverStdout === "function") {
		guard.takeOverStdout();
	} else {
		rawStderrWrite("[tau] pi output-guard unavailable — using the local stdout takeover\n");
		process.stdout.write = (chunk, encodingOrCallback, callback) => {
			if (typeof encodingOrCallback === "function") {
				return rawStderrWrite(String(chunk), encodingOrCallback);
			}
			return rawStderrWrite(String(chunk), callback);
		};
	}

	let writeTail = Promise.resolve();
	async function writeChunk(text) {
		while (true) {
			try {
				await new Promise((resolveWrite, rejectWrite) => {
					rawStdoutWrite(text, (error) => (error ? rejectWrite(error) : resolveWrite()));
				});
				return;
			} catch (error) {
				const code = error?.code;
				if (code !== "ENOBUFS" && code !== "EAGAIN" && code !== "EWOULDBLOCK") throw error;
				await new Promise((r) => setTimeout(r, 10));
			}
		}
	}

	function writeRaw(text) {
		if (text.length === 0) return;
		writeTail = writeTail.then(() => writeChunk(text));
		void writeTail.catch(() => process.exit(1));
	}

	function writeJson(obj) {
		writeRaw(`${JSON.stringify(obj)}\n`);
	}

	async function waitForBackpressure() {
		while (true) {
			const tail = writeTail;
			await tail;
			if (tail === writeTail) return;
		}
	}

	async function flushStdout() {
		await waitForBackpressure();
		await writeChunk("");
	}

	const stderr = (message) => rawStderrWrite(`${message}\n`);

	/**
	 * LF-only JSONL framing (not readline — readline also splits on U+2028/U+2029,
	 * which are legal inside JSON strings). Matches pi's modes/rpc/jsonl.js.
	 */
	function attachStdinLines(onLine, onEof) {
		const decoder = new StringDecoder("utf8");
		let buffer = "";
		let pos = 0;
		const onData = (chunk) => {
			buffer += typeof chunk === "string" ? chunk : decoder.write(chunk);
			while (true) {
				const newlineIndex = buffer.indexOf("\n", pos);
				if (newlineIndex === -1) {
					if (pos > 0) {
						buffer = buffer.slice(pos);
						pos = 0;
					}
					return;
				}
				const end = newlineIndex > pos && buffer[newlineIndex - 1] === "\r" ? newlineIndex - 1 : newlineIndex;
				const line = buffer.slice(pos, end);
				pos = newlineIndex + 1;
				onLine(line);
			}
		};
		const onEnd = () => {
			buffer += decoder.end();
			if (pos < buffer.length) {
				const rem = buffer.slice(pos);
				onLine(rem.endsWith("\r") ? rem.slice(0, -1) : rem);
			}
			buffer = "";
			pos = 0;
			onEof?.();
		};
		process.stdin.on("data", onData);
		process.stdin.on("end", onEnd);
		return () => {
			process.stdin.off("data", onData);
			process.stdin.off("end", onEnd);
		};
	}

	return {
		writeRaw,
		writeJson,
		waitForBackpressure,
		flushStdout,
		stderr,
		attachStdinLines,
	};
}

let sdkPromise = null;
const migratedCwds = new Set();

/**
 * Load the pi SDK + deep startup imports once per Node process and initialize
 * the theme proxy (pi >= 0.87 throws if extensions read `theme` before
 * initTheme() runs).
 */
export function initSessionSdk(pkgIndex) {
	if (!sdkPromise) {
		sdkPromise = (async () => {
			const distDir = dirname(pkgIndex);
			const [
				pi,
				{ resolveProjectTrusted },
				{ builtInExtensions },
				{ applyHttpProxySettings, configureHttpDispatcher },
				{ formatNoModelsAvailableMessage },
				{ runMigrations },
				{ initTheme, theme },
				{ killTrackedDetachedChildren },
			] = await Promise.all([
				import(pathToFileURL(pkgIndex)),
				import(pathToFileURL(join(distDir, "core/project-trust.js"))),
				import(pathToFileURL(join(distDir, "extensions/index.js"))),
				import(pathToFileURL(join(distDir, "core/http-dispatcher.js"))),
				import(pathToFileURL(join(distDir, "core/auth-guidance.js"))),
				import(pathToFileURL(join(distDir, "migrations.js"))),
				import(pathToFileURL(join(distDir, "modes/interactive/theme/theme.js"))),
				import(pathToFileURL(join(distDir, "utils/shell.js"))),
			]);

			const agentDir = pi.getAgentDir();
			const startupSettingsManager = pi.SettingsManager.create(process.cwd(), agentDir, {
				projectTrusted: false,
			});
			initTheme(startupSettingsManager.getTheme(), false);
			applyHttpProxySettings(startupSettingsManager.getGlobalSettings().httpProxy);
			configureHttpDispatcher();

			return {
				pi,
				agentDir,
				startupSettingsManager,
				resolveProjectTrusted,
				builtInExtensions,
				applyHttpProxySettings,
				configureHttpDispatcher,
				formatNoModelsAvailableMessage,
				runMigrations,
				theme,
				killTrackedDetachedChildren,
			};
		})();
	}
	return sdkPromise;
}

/**
 * Make the npm vendored with the runtime the `npm` the SDK's package manager
 * finds. Tau does not require a Node.js install, so without it every package
 * install fails with `spawn npm ENOENT`. The runtime's bin/ is appended to
 * PATH: an `npm` already there keeps winning, as does a user-configured
 * `npmCommand`. PATH rather than a settings override — the SDK rebuilds its
 * effective settings from the files on every reload and drops overrides, e.g.
 * when a session start resolves project trust.
 */
export function exposeBundledNpm() {
	const bin = resolve(dirname(process.execPath), "..", "bin");
	if (!existsSync(join(bin, process.platform === "win32" ? "npm.cmd" : "npm"))) return;
	const pathKey = Object.keys(process.env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
	const current = process.env[pathKey] ?? "";
	if (current.split(delimiter).includes(bin)) return;
	process.env[pathKey] = current ? `${current}${delimiter}${bin}` : bin;
}

// message_update events carry a non-serializable `partial` plus tool call
// details that must be flattened — same transform as pi's modes/json-event.js.
function toJsonAssistantMessageEvent(event) {
	if (event.type === "toolcall_start") {
		const toolCall = event.partial.content[event.contentIndex];
		if (toolCall?.type !== "toolCall") {
			throw new Error(`toolcall_start content at index ${event.contentIndex} is not a tool call`);
		}
		const { partial: _partial, ...deltaEvent } = event;
		return { ...deltaEvent, id: toolCall.id, toolName: toolCall.name };
	}
	if (!("partial" in event)) {
		return event;
	}
	const { partial: _partial, ...deltaEvent } = event;
	return deltaEvent;
}

function toJsonEvent(event) {
	if (event.type !== "message_update") {
		return event;
	}
	if (event.message.role !== "assistant") {
		throw new Error("message_update message is not an assistant message");
	}
	return {
		type: "message_update",
		usage: event.message.usage,
		assistantMessageEvent: toJsonAssistantMessageEvent(event.assistantMessageEvent),
	};
}

const makeSuccess = (id, command, data) => {
	if (data === undefined) {
		return { id, type: "response", command, success: true };
	}
	return { id, type: "response", command, success: true, data };
};

const makeError = (id, command, message) => ({
	id,
	type: "response",
	command,
	success: false,
	error: message,
});

/** Permission modes the Tau GUI can switch a session into. */
const PERMISSION_MODES = new Set(["fullAccess", "confirmChanges", "readOnly"]);

const normalizePermissionMode = (value) =>
	typeof value === "string" && PERMISSION_MODES.has(value) ? value : null;

/**
 * Tools that never mutate the workspace or run code. Everything else — bash,
 * powershell, edit, write, and any tool from extensions/skills/MCP that we
 * don't know to be safe — is gated in confirmChanges/readOnly modes.
 */
const READ_ONLY_TOOL_NAMES = new Set([
	"read",
	"ls",
	"find",
	"grep",
	"todo_write",
]);

/** One-line, user-facing summary of what a pending tool call would do. */
function summarizeToolCall(toolName, input) {
	const record = input && typeof input === "object" ? input : {};
	const detail =
		typeof record.command === "string"
			? record.command
			: typeof record.path === "string"
				? record.path
				: typeof record.file_path === "string"
					? record.file_path
					: Object.keys(record).length
						? JSON.stringify(record)
						: "";
	const text = detail.length > 200 ? `${detail.slice(0, 200)}…` : detail;
	return text ? `${toolName}: ${text}` : toolName;
}

/**
 * Instantiate one isolated pi AgentSessionRuntime bound to an explicit workspace
 * `cwd`, forwarding all RPC events/responses through `callbacks.emitEvent`.
 */
export async function createSessionController(sdk, options, callbacks) {
	const {
		pi,
		agentDir,
		startupSettingsManager,
		resolveProjectTrusted,
		builtInExtensions,
		applyHttpProxySettings,
		configureHttpDispatcher,
		formatNoModelsAvailableMessage,
		runMigrations,
		theme,
	} = sdk;

	const cwd = options.cwd || process.cwd();
	// Permission gate state lives for the whole session controller (across
	// rebinds and new_session re-invocations of createRuntime); the GUI pushes
	// updates via the `set_permission_mode` command.
	let permissionMode = normalizePermissionMode(options.permissionMode) ?? "fullAccess";
	const offlineMode =
		options.offlineMode ??
		(process.env.PI_OFFLINE === "1" || process.env.PI_OFFLINE === "true");
	const emitEvent = callbacks.emitEvent;
	const emitStderr = callbacks.emitStderr;
	const waitForBackpressure = callbacks.waitForBackpressure;
	const onShutdownRequested = callbacks.onShutdownRequested;

	if (!migratedCwds.has(cwd)) {
		runMigrations(cwd);
		migratedCwds.add(cwd);
	}

	const sessionDir = options.sessionDir || startupSettingsManager.getSessionDir();
	let sessionManager;
	if (options.forkOf) {
		sessionManager = pi.SessionManager.forkFrom(options.forkOf, cwd, sessionDir);
	} else if (options.sessionFile) {
		sessionManager = pi.SessionManager.open(options.sessionFile, sessionDir);
	} else {
		sessionManager = pi.SessionManager.create(cwd, sessionDir);
	}
	if (options.sessionName && String(options.sessionName).trim()) {
		sessionManager.appendSessionInfo(String(options.sessionName).trim());
	}

	const parsedTools = Array.isArray(options.tools) ? options.tools : null;
	const excludedTools = Array.isArray(options.excludedTools) ? options.excludedTools : [];
	const modelPatterns =
		Array.isArray(options.models) && options.models.length > 0
			? options.models
			: typeof options.models === "string" && options.models.trim()
				? options.models
						.split(",")
						.map((p) => p.trim())
						.filter(Boolean)
				: undefined;
	const additionalExtensionPaths = Array.isArray(options.extensionPaths)
		? options.extensionPaths.filter(Boolean)
		: [];
	const systemPrompt = options.systemPrompt || undefined;
	const appendSystemPrompt = options.appendSystemPrompt || undefined;

	const trustStore = new pi.ProjectTrustStore(agentDir);
	const projectTrustByCwd = new Map();
	const allowTrustPrompt = options.allowTrustPrompt === true;
	let disposed = false;
	const pendingExtensionRequests = new Map();

	const safeEmit = (obj) => {
		if (!disposed) emitEvent(obj);
	};

	function createDialogPromise(opts, defaultValue, request, parseResponse) {
		if (disposed || opts?.signal?.aborted) return Promise.resolve(defaultValue);
		const id = crypto.randomUUID();
		return new Promise((resolveDialog, rejectDialog) => {
			let timeoutId;
			const cleanup = () => {
				if (timeoutId) clearTimeout(timeoutId);
				opts?.signal?.removeEventListener("abort", onAbort);
				pendingExtensionRequests.delete(id);
			};
			const dismiss = () => {
				safeEmit({ type: "extension_ui_request", id, method: "dismiss" });
			};
			const onAbort = () => {
				cleanup();
				dismiss();
				resolveDialog(defaultValue);
			};
			opts?.signal?.addEventListener("abort", onAbort, { once: true });
			if (opts?.timeout) {
				timeoutId = setTimeout(() => {
					cleanup();
					dismiss();
					resolveDialog(defaultValue);
				}, opts.timeout);
			}
			pendingExtensionRequests.set(id, {
				resolve: (response) => {
					cleanup();
					resolveDialog(parseResponse(response));
				},
				cancel: () => {
					cleanup();
					dismiss();
					resolveDialog(defaultValue);
				},
				reject: rejectDialog,
			});
			safeEmit({ type: "extension_ui_request", id, ...request });
		});
	}

	const rpcTrustContext = (trustCwd) =>
		allowTrustPrompt
			? {
					cwd: trustCwd,
					mode: "rpc",
					hasUI: true,
					ui: {
						select: (title, selectOptions, opts) => {
							const timeout = opts?.timeout ?? 45_000;
							return createDialogPromise(
								{ ...opts, timeout },
								undefined,
								{ method: "select", title, options: selectOptions, timeout },
								(r) =>
									"cancelled" in r && r.cancelled
										? undefined
										: "value" in r
											? r.value
											: undefined,
							);
						},
						confirm: (title, message, opts) => {
							const timeout = opts?.timeout ?? 45_000;
							return createDialogPromise(
								{ ...opts, timeout },
								false,
								{ method: "confirm", title, message, timeout },
								(r) =>
									"cancelled" in r && r.cancelled
										? false
										: "confirmed" in r
											? r.confirmed
											: false,
							);
						},
						input: (title, placeholder, opts) => {
							const timeout = opts?.timeout ?? 45_000;
							return createDialogPromise(
								{ ...opts, timeout },
								undefined,
								{ method: "input", title, placeholder, timeout },
								(r) =>
									"cancelled" in r && r.cancelled
										? undefined
										: "value" in r
											? r.value
											: undefined,
							);
						},
						notify: (message) => emitStderr(message),
					},
				}
			: {
					cwd: trustCwd,
					mode: "rpc",
					hasUI: false,
					ui: {
						select: async () => undefined,
						confirm: async () => false,
						input: async () => undefined,
						notify: (message) => emitStderr(message),
					},
				};

	/**
	 * Inline extension enforcing the GUI's permission mode on every tool call.
	 * - fullAccess: pass everything (default; the handler returns immediately).
	 * - confirmChanges: read-only tools pass; anything else waits for the
	 *   user's confirmation through the extension UI dialog (routed to the GUI
	 *   as an `extension_ui_request` confirm and resolved by its response).
	 *   There is deliberately no timeout: a pending dialog only unwinds when
	 *   the user answers or the session controller is disposed.
	 * - readOnly: read-only tools pass; everything else is blocked with a
	 *   reason that steers the model to plan instead of mutate.
	 */
	const permissionGateExtension = (pi) => {
		pi.on("tool_call", async (event, ctx) => {
			if (permissionMode === "fullAccess") return undefined;
			const rawToolName = String(event.toolName ?? "");
			const toolName = rawToolName.toLowerCase();
			if (READ_ONLY_TOOL_NAMES.has(toolName)) return undefined;
			if (permissionMode === "readOnly") {
				return {
					block: true,
					reason:
						`Blocked: the session is in read-only (plan) mode and "${rawToolName}" would ` +
						"modify files, run code, or otherwise change state. Present a plan instead and " +
						"wait for the user to switch the session out of plan mode.",
				};
			}
			const approved = await ctx.ui.confirm(
				`Allow ${rawToolName}?`,
				summarizeToolCall(rawToolName, event.input),
			);
			if (approved) return undefined;
			return {
				block: true,
				reason:
					`User declined the "${rawToolName}" tool call. Do not retry it unchanged; ` +
					"ask the user how to proceed.",
			};
		});
	};

	const createRuntime = async ({
		cwd: runtimeCwd,
		agentDir: runtimeAgentDir,
		sessionManager: sm,
		sessionStartEvent,
		projectTrustContext,
	}) => {
		const diagnostics = [];
		const cachedTrust = projectTrustByCwd.get(runtimeCwd);
		const hasTrustRequiring = pi.hasTrustRequiringProjectResources(runtimeCwd);
		const shouldResolveTrust = cachedTrust === undefined && hasTrustRequiring;
		const projectTrusted = shouldResolveTrust
			? false
			: (cachedTrust ?? (!hasTrustRequiring || trustStore.get(runtimeCwd) === true));
		const settingsManager = pi.SettingsManager.create(runtimeCwd, runtimeAgentDir, {
			projectTrusted,
		});
		const services = await pi.createAgentSessionServices({
			cwd: runtimeCwd,
			agentDir: runtimeAgentDir,
			settingsManager,
			modelRuntimeSignal: AbortSignal.timeout(15_000),
			resourceLoaderReloadOptions: shouldResolveTrust
				? {
						resolveProjectTrust: async ({ extensionsResult }) => {
							const trusted = await resolveProjectTrusted({
								cwd: runtimeCwd,
								trustStore,
								defaultProjectTrust: startupSettingsManager.getDefaultProjectTrust(),
								extensionsResult,
								projectTrustContext: projectTrustContext ?? rpcTrustContext(runtimeCwd),
								onExtensionError: (message) => diagnostics.push({ type: "warning", message }),
							});
							projectTrustByCwd.set(runtimeCwd, trusted);
							return trusted;
						},
					}
				: undefined,
			resourceLoaderOptions: {
				// The default (`inherit`) lets the npm and git children of a
				// package install write into the protocol pipe. `capture` keeps
				// it clean and carries the end of their output in a failure;
				// the SDK's progress lines are all the install shows here.
				packageCommandOutput: "capture",
				onPackageProgress: (event) => {
					if (event.type !== "complete" && event.message) emitStderr(event.message);
				},
				additionalExtensionPaths,
				systemPrompt,
				appendSystemPrompt,
				extensionFactories: [...builtInExtensions, permissionGateExtension],
			},
		});
		diagnostics.push(
			...services.diagnostics,
			...services.resourceLoader.getExtensions().errors.map(({ path, error }) => ({
				type: "error",
				message: `Failed to load extension "${path}": ${error}`,
			})),
		);

		const patterns = modelPatterns ?? settingsManager.getEnabledModels();
		const scopedModels =
			patterns && patterns.length > 0
				? (
						await pi.resolveModelScopeWithDiagnostics(patterns, services.modelRuntime, {
							signal: AbortSignal.timeout(15_000),
						})
					).scopedModels
				: [];

		const sessionOptions = {};
		const hasExistingSession = sm.buildSessionContext().messages.length > 0;
		if (scopedModels.length > 0 && !hasExistingSession) {
			const savedProvider = settingsManager.getDefaultProvider();
			const savedModelId = settingsManager.getDefaultModel();
			const savedModel =
				savedProvider && savedModelId
					? services.modelRuntime.getModel(savedProvider, savedModelId)
					: undefined;
			const savedInScope = savedModel
				? scopedModels.find(
						(sm2) => sm2.model.id === savedModel.id && sm2.model.provider === savedModel.provider,
					)
				: undefined;
			const picked = savedInScope ?? scopedModels[0];
			sessionOptions.model = picked.model;
			if (picked.thinkingLevel) sessionOptions.thinkingLevel = picked.thinkingLevel;
		}
		if (scopedModels.length > 0) {
			sessionOptions.scopedModels = scopedModels.map((sm2) => ({
				model: sm2.model,
				thinkingLevel: sm2.thinkingLevel,
			}));
		}
		if (Array.isArray(parsedTools)) {
			if (parsedTools.length === 0) sessionOptions.noTools = "all";
			else sessionOptions.tools = [...parsedTools];
		}
		if (Array.isArray(excludedTools) && excludedTools.length > 0) {
			sessionOptions.excludeTools = [...excludedTools];
		}

		const created = await pi.createAgentSessionFromServices({
			services,
			sessionManager: sm,
			sessionStartEvent,
			model: sessionOptions.model,
			thinkingLevel: sessionOptions.thinkingLevel,
			scopedModels: sessionOptions.scopedModels,
			tools: sessionOptions.tools,
			excludeTools: sessionOptions.excludeTools,
			noTools: sessionOptions.noTools,
		});
		return { ...created, services, diagnostics };
	};

	callbacks.onExtensionUiReady?.({
		respond: (parsed) => {
			const pending = pendingExtensionRequests.get(parsed.id);
			if (!pending) return false;
			pendingExtensionRequests.delete(parsed.id);
			pending.resolve(parsed);
			return true;
		},
		cancelAll: () => {
			for (const pending of pendingExtensionRequests.values()) {
				pending.cancel?.();
			}
			pendingExtensionRequests.clear();
		},
	});

	const runtime = await pi.createAgentSessionRuntime(createRuntime, {
		cwd: sessionManager.getCwd() || cwd,
		agentDir,
		sessionManager,
	});

	const startupDiagnostics =
		typeof runtime.takeUnreportedDiagnostics === "function"
			? runtime.takeUnreportedDiagnostics()
			: runtime.diagnostics;
	for (const d of startupDiagnostics) {
		emitStderr(`${d.type === "error" ? "Error" : "Warning"}: ${d.message}`);
	}
	if (startupDiagnostics.some((d) => d.type === "error")) {
		const hasExtErr = startupDiagnostics.some((d) =>
			d.message.includes("Failed to load extension"),
		);
		if (hasExtErr) {
			emitStderr("Extension load failure — fix or remove the failing extension and restart.");
		}
		await runtime.dispose().catch(() => {});
		const firstErr =
			startupDiagnostics.find((d) => d.type === "error")?.message ?? "session init error";
		throw new Error(firstErr);
	}
	if (!runtime.session.model) {
		const msg = formatNoModelsAvailableMessage();
		emitStderr(msg);
		await runtime.dispose().catch(() => {});
		throw new Error(msg);
	}

	applyHttpProxySettings(runtime.services.settingsManager.getGlobalSettings().httpProxy);
	configureHttpDispatcher(runtime.services.settingsManager.getHttpIdleTimeoutMs());

	let refreshController = null;
	if (!offlineMode) {
		refreshController = new AbortController();
		const timeout = setTimeout(() => refreshController?.abort(), 15_000);
		void runtime.services.modelRuntime
			.refresh({ signal: refreshController.signal })
			.catch(() => {})
			.finally(() => clearTimeout(timeout));
	}

	let session = runtime.session;
	let unsubscribe;
	let unsubscribeBackpressure;
	let shutdownRequested = false;
	let activeCommands = 0;

	const createExtensionUIContext = () => ({
		select: (title, selectOptions, opts) =>
			createDialogPromise(
				opts,
				undefined,
				{ method: "select", title, options: selectOptions, timeout: opts?.timeout },
				(r) => ("cancelled" in r && r.cancelled ? undefined : "value" in r ? r.value : undefined),
			),
		confirm: (title, message, opts) =>
			createDialogPromise(
				opts,
				false,
				{ method: "confirm", title, message, timeout: opts?.timeout },
				(r) => ("cancelled" in r && r.cancelled ? false : "confirmed" in r ? r.confirmed : false),
			),
		input: (title, placeholder, opts) =>
			createDialogPromise(
				opts,
				undefined,
				{ method: "input", title, placeholder, timeout: opts?.timeout },
				(r) => ("cancelled" in r && r.cancelled ? undefined : "value" in r ? r.value : undefined),
			),
		// Structured confirm for the tau_create_automation tool. The GUI
		// validates the draft and answers with `{ confirmed: true, … }`,
		// `{ confirmed: false, error }` (rejected before any dialog), or
		// `{ cancelled }`. Like confirm there is no timeout: it only unwinds
		// when the user answers or the controller is disposed.
		createAutomation: (draft) =>
			createDialogPromise(undefined, { cancelled: true }, { method: "create_automation", draft }, (r) => r),
		notify(message, type) {
			safeEmit({
				type: "extension_ui_request",
				id: crypto.randomUUID(),
				method: "notify",
				message,
				notifyType: type,
			});
		},
		onTerminalInput() {
			return () => {};
		},
		setStatus(key, text) {
			safeEmit({
				type: "extension_ui_request",
				id: crypto.randomUUID(),
				method: "setStatus",
				statusKey: key,
				statusText: text,
			});
		},
		setWorkingMessage(_message) {},
		setWorkingVisible(_visible) {},
		setWorkingIndicator(_options) {},
		setHiddenThinkingLabel(_label) {},
		setWidget(key, content, widgetOptions) {
			if (content === undefined || Array.isArray(content)) {
				safeEmit({
					type: "extension_ui_request",
					id: crypto.randomUUID(),
					method: "setWidget",
					widgetKey: key,
					widgetLines: content,
					widgetPlacement: widgetOptions?.placement,
				});
			}
		},
		setFooter(_factory) {},
		setHeader(_factory) {},
		setTitle(title) {
			safeEmit({
				type: "extension_ui_request",
				id: crypto.randomUUID(),
				method: "setTitle",
				title,
			});
		},
		async custom() {
			return undefined;
		},
		pasteToEditor(text) {
			this.setEditorText(text);
		},
		setEditorText(text) {
			safeEmit({
				type: "extension_ui_request",
				id: crypto.randomUUID(),
				method: "set_editor_text",
				text,
			});
		},
		getEditorText() {
			return "";
		},
		async editor(title, prefill) {
			if (disposed) return undefined;
			const id = crypto.randomUUID();
			return new Promise((resolveEditor, rejectEditor) => {
				pendingExtensionRequests.set(id, {
					resolve: (response) => {
						pendingExtensionRequests.delete(id);
						if ("cancelled" in response && response.cancelled) {
							resolveEditor(undefined);
						} else if ("value" in response) {
							resolveEditor(response.value);
						} else {
							resolveEditor(undefined);
						}
					},
					cancel: () => {
						pendingExtensionRequests.delete(id);
						resolveEditor(undefined);
					},
					reject: rejectEditor,
				});
				safeEmit({ type: "extension_ui_request", id, method: "editor", title, prefill });
			});
		},
		addAutocompleteProvider() {},
		setEditorComponent() {},
		getEditorComponent() {
			return undefined;
		},
		get theme() {
			return theme;
		},
		getAllThemes() {
			return [];
		},
		getTheme(_name) {
			return undefined;
		},
		setTheme(_theme) {
			return { success: false, error: "Theme switching not supported in RPC mode" };
		},
		getToolsExpanded() {
			return false;
		},
		setToolsExpanded(_expanded) {},
	});

	async function checkShutdownRequested() {
		if (!shutdownRequested || disposed || activeCommands > 0 || session.isIdle === false) return;
		await onShutdownRequested?.();
	}

	const rebindSession = async () => {
		session = runtime.session;
		// Subscribe before binding so events emitted by session_start handlers
		// (e.g. appended entries) reach the client.
		unsubscribe?.();
		unsubscribeBackpressure?.();
		unsubscribe = session.subscribe((event) => {
			safeEmit(toJsonEvent(event));
			if (event.type === "agent_settled") {
				void checkShutdownRequested();
			}
		});
		unsubscribeBackpressure = session.agent.subscribe(async () => {
			await waitForBackpressure();
		});
		await session.bindExtensions({
			uiContext: createExtensionUIContext(),
			mode: "rpc",
			commandContextActions: {
				waitForIdle: () => session.waitForIdle(),
				newSession: async (opts) => runtime.newSession(opts),
				fork: async (entryId, forkOptions) => {
					const result = await runtime.fork(entryId, forkOptions);
					return { cancelled: result.cancelled };
				},
				navigateTree: async (targetId, opts) => {
					const result = await session.navigateTree(targetId, {
						summarize: opts?.summarize,
						customInstructions: opts?.customInstructions,
						replaceInstructions: opts?.replaceInstructions,
						label: opts?.label,
					});
					return { cancelled: result.cancelled };
				},
				switchSession: async (sessionPath, opts) => runtime.switchSession(sessionPath, opts),
				reload: async () => {
					await session.reload();
				},
			},
			shutdownHandler: () => {
				shutdownRequested = true;
				setImmediate(() => {
					void checkShutdownRequested();
				});
			},
			onError: (err) => {
				safeEmit({
					type: "extension_error",
					extensionPath: err.extensionPath,
					event: err.event,
					error: err.error,
				});
			},
		});
	};

	runtime.setRebindSession(async () => {
		await rebindSession();
		if (typeof runtime.takeUnreportedDiagnostics === "function") {
			for (const d of runtime.takeUnreportedDiagnostics()) {
				emitStderr(`${d.type === "error" ? "Error" : "Warning"}: ${d.message}`);
			}
		}
	});

	const handleCommand = async (command) => {
		const id = command.id;
		switch (command.type) {
			case "prompt": {
				let preflightSucceeded = false;
				activeCommands++;
				void session
					.prompt(command.message, {
						images: command.images,
						streamingBehavior: command.streamingBehavior,
						source: "rpc",
						preflightResult: (disposition) => {
							if (disposition !== false) {
								preflightSucceeded = true;
								safeEmit(
									makeSuccess(
										id,
										"prompt",
										typeof disposition === "string" ? { disposition } : undefined,
									),
								);
							}
						},
					})
					.catch((e) => {
						if (!preflightSucceeded) {
							safeEmit(makeError(id, "prompt", e.message));
						}
					})
					.finally(() => {
						activeCommands--;
						void checkShutdownRequested();
					});
				return undefined;
			}
			case "steer": {
				const disposition = await session.steer(command.message, command.images, { source: "rpc" });
				return makeSuccess(id, "steer", disposition !== undefined ? { disposition } : undefined);
			}
			case "follow_up": {
				const disposition = await session.followUp(command.message, command.images, {
					source: "rpc",
				});
				return makeSuccess(
					id,
					"follow_up",
					disposition !== undefined ? { disposition } : undefined,
				);
			}
			case "abort": {
				await session.abort();
				return makeSuccess(id, "abort");
			}
			case "new_session": {
				const opts = command.parentSession ? { parentSession: command.parentSession } : undefined;
				const result = await runtime.newSession(opts);
				return makeSuccess(id, "new_session", result);
			}
			case "get_state": {
				const state = {
					model: session.model,
					thinkingLevel: session.thinkingLevel,
					isStreaming: session.isStreaming,
					isCompacting: session.isCompacting,
					steeringMode: session.steeringMode,
					followUpMode: session.followUpMode,
					sessionFile: session.sessionFile,
					sessionId: session.sessionId,
					sessionName: session.sessionName,
					autoCompactionEnabled: session.autoCompactionEnabled,
					messageCount: session.messages.length,
					pendingMessageCount: session.pendingMessageCount,
					permissionMode,
				};
				return makeSuccess(id, "get_state", state);
			}
			case "set_permission_mode": {
				const mode = normalizePermissionMode(command.mode);
				if (!mode) {
					return makeError(id, "set_permission_mode", `Unknown permission mode: ${command.mode}`);
				}
				permissionMode = mode;
				return makeSuccess(id, "set_permission_mode", { mode });
			}
			case "set_model": {
				const models = session.modelRuntime.getAvailableSnapshot();
				const model = models.find((m) => m.provider === command.provider && m.id === command.modelId);
				if (!model) {
					return makeError(id, "set_model", `Model not found: ${command.provider}/${command.modelId}`);
				}
				await session.setModel(model, { persist: command.persist !== false });
				return makeSuccess(id, "set_model", model);
			}
			case "cycle_model": {
				const result = await session.cycleModel("forward", { persist: command.persist !== false });
				if (!result) {
					return makeSuccess(id, "cycle_model", null);
				}
				return makeSuccess(id, "cycle_model", result);
			}
			case "get_available_models": {
				const models = session.modelRuntime.getAvailableSnapshot();
				return makeSuccess(id, "get_available_models", { models });
			}
			case "set_thinking_level": {
				session.setThinkingLevel(command.level, { persist: command.persist !== false });
				return makeSuccess(id, "set_thinking_level");
			}
			case "cycle_thinking_level": {
				const level = session.cycleThinkingLevel({ persist: command.persist !== false });
				if (!level) {
					return makeSuccess(id, "cycle_thinking_level", null);
				}
				return makeSuccess(id, "cycle_thinking_level", { level });
			}
			case "get_available_thinking_levels": {
				const levels = session.getAvailableThinkingLevels();
				return makeSuccess(id, "get_available_thinking_levels", { levels });
			}
			case "set_steering_mode": {
				session.setSteeringMode(command.mode);
				return makeSuccess(id, "set_steering_mode");
			}
			case "set_follow_up_mode": {
				session.setFollowUpMode(command.mode);
				return makeSuccess(id, "set_follow_up_mode");
			}
			case "compact": {
				const result = await session.compact(command.customInstructions);
				return makeSuccess(id, "compact", result);
			}
			case "set_auto_compaction": {
				session.setAutoCompactionEnabled(command.enabled);
				return makeSuccess(id, "set_auto_compaction");
			}
			case "set_auto_retry": {
				session.setAutoRetryEnabled(command.enabled);
				return makeSuccess(id, "set_auto_retry");
			}
			case "abort_retry": {
				session.abortRetry();
				return makeSuccess(id, "abort_retry");
			}
			case "bash": {
				const eventResult = await session.extensionRunner.emitUserBash({
					type: "user_bash",
					command: command.command,
					excludeFromContext: command.excludeFromContext ?? false,
					cwd: session.sessionManager.getCwd(),
				});
				if (eventResult?.result) {
					session.recordBashResult(command.command, eventResult.result, {
						excludeFromContext: command.excludeFromContext,
					});
					return makeSuccess(id, "bash", eventResult.result);
				}
				const result = await session.executeBash(command.command, undefined, {
					excludeFromContext: command.excludeFromContext,
					id,
					operations: eventResult?.operations,
				});
				return makeSuccess(id, "bash", result);
			}
			case "abort_bash": {
				session.abortBash();
				return makeSuccess(id, "abort_bash");
			}
			case "get_session_stats": {
				const stats = session.getSessionStats();
				return makeSuccess(id, "get_session_stats", stats);
			}
			case "export_html": {
				let outputPath = command.outputPath;
				if (typeof outputPath === "string" && outputPath.trim() && !isAbsolute(outputPath)) {
					outputPath = resolve(session.sessionManager.getCwd() || cwd, outputPath);
				}
				const path = await session.exportToHtml(outputPath);
				return makeSuccess(id, "export_html", { path });
			}
			case "switch_session": {
				const result = await runtime.switchSession(command.sessionPath);
				return makeSuccess(id, "switch_session", result);
			}
			case "fork": {
				const result = await runtime.fork(command.entryId);
				return makeSuccess(id, "fork", {
					text: result.selectedText,
					cancelled: result.cancelled,
				});
			}
			case "clone": {
				const leafId = session.sessionManager.getLeafId();
				if (!leafId) {
					return makeError(id, "clone", "Cannot clone session: no current entry selected");
				}
				const result = await runtime.fork(leafId, { position: "at" });
				return makeSuccess(id, "clone", { cancelled: result.cancelled });
			}
			case "get_fork_messages": {
				const messages = session.getUserMessagesForForking();
				return makeSuccess(id, "get_fork_messages", { messages });
			}
			case "get_entries": {
				const sm = session.sessionManager;
				let entries = sm.getEntries();
				if (command.since !== undefined) {
					const sinceIndex = entries.findIndex((e) => e.id === command.since);
					if (sinceIndex === -1) {
						return makeError(id, "get_entries", `Entry not found: ${command.since}`);
					}
					entries = entries.slice(sinceIndex + 1);
				}
				return makeSuccess(id, "get_entries", { entries, leafId: sm.getLeafId() });
			}
			case "get_tree": {
				const sm = session.sessionManager;
				return makeSuccess(id, "get_tree", { tree: sm.getTree(), leafId: sm.getLeafId() });
			}
			case "get_last_assistant_text": {
				const text = session.getLastAssistantText();
				return makeSuccess(id, "get_last_assistant_text", { text });
			}
			case "set_session_name": {
				const name = command.name.trim();
				if (!name) {
					return makeError(id, "set_session_name", "Session name cannot be empty");
				}
				session.setSessionName(name);
				return makeSuccess(id, "set_session_name");
			}
			case "get_messages": {
				return makeSuccess(id, "get_messages", { messages: session.messages });
			}
			case "get_commands": {
				const commands = [];
				for (const cmd of session.extensionRunner.getRegisteredCommands()) {
					commands.push({
						name: cmd.invocationName,
						description: cmd.description,
						source: "extension",
						sourceInfo: cmd.sourceInfo,
					});
				}
				for (const template of session.promptTemplates) {
					commands.push({
						name: template.name,
						description: template.description,
						source: "prompt",
						sourceInfo: template.sourceInfo,
					});
				}
				for (const skill of session.resourceLoader.getSkills().skills) {
					commands.push({
						name: `skill:${skill.name}`,
						description: skill.description,
						source: "skill",
						sourceInfo: skill.sourceInfo,
					});
				}
				return makeSuccess(id, "get_commands", { commands });
			}
			default: {
				return makeError(id, command.type, `Unknown command: ${command.type}`);
			}
		}
	};

	await rebindSession();

	async function dispatchParsed(parsed) {
		if (disposed) return;
		if (
			typeof parsed === "object" &&
			parsed !== null &&
			"type" in parsed &&
			parsed.type === "extension_ui_response"
		) {
			const pending = pendingExtensionRequests.get(parsed.id);
			if (pending) {
				pendingExtensionRequests.delete(parsed.id);
				pending.resolve(parsed);
			}
			return;
		}
		activeCommands++;
		try {
			let response;
			try {
				response = await handleCommand(parsed);
			} finally {
				activeCommands--;
			}
			if (response) {
				safeEmit(response);
				await waitForBackpressure();
			}
			await checkShutdownRequested();
		} catch (commandError) {
			safeEmit(
				makeError(
					parsed?.id,
					parsed?.type,
					commandError instanceof Error ? commandError.message : String(commandError),
				),
			);
			await waitForBackpressure();
		}
	}

	async function handleRawLine(line) {
		let parsed;
		try {
			parsed = JSON.parse(line);
		} catch (parseError) {
			safeEmit(
				makeError(
					undefined,
					"parse",
					`Failed to parse command: ${parseError instanceof Error ? parseError.message : String(parseError)}`,
				),
			);
			await waitForBackpressure();
			return;
		}
		await dispatchParsed(parsed);
	}

	async function dispose() {
		if (disposed) return;
		disposed = true;
		refreshController?.abort();
		unsubscribe?.();
		unsubscribeBackpressure?.();
		for (const pending of pendingExtensionRequests.values()) {
			pending.cancel?.();
		}
		pendingExtensionRequests.clear();
		try {
			session.abortBash?.();
		} catch {
			// best effort
		}
		try {
			await session.abort?.();
		} catch {
			// best effort
		}
		await runtime.dispose().catch(() => {});
		await runtime.services?.modelRuntime?.settleCredentialWrites?.().catch(() => {});
	}

	return {
		get sessionFile() {
			return session.sessionFile;
		},
		get cwd() {
			return session.sessionManager.getCwd() || cwd;
		},
		dispatchParsed,
		handleRawLine,
		dispose,
	};
}
