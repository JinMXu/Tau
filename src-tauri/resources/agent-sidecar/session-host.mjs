// Standalone single-session RPC host — thin wrapper over session-controller.mjs.
//
// In normal desktop operation Tau multiplexes all sessions inside the single
// long-lived Agent Daemon (sidecar.mjs). This standalone entry is retained for:
//   - `TAU_PI_RPC=isolated` fallback mode (one Node process per channel)
//   - Protocol / lifecycle / backpressure test suites in scripts/tests/
//
// Env contract:
//   TAU_PI_PKG                abs path to pi-coding-agent/dist/index.js (required)
//   TAU_SESSION_DIR           session directory
//   TAU_SESSION_FILE          open this session file (mutually exclusive with TAU_FORK_OF)
//   TAU_FORK_OF               fork from this session file
//   TAU_SESSION_NAME          optional session name
//   TAU_SYSTEM_PROMPT         optional system prompt override
//   TAU_APPEND_SYSTEM_PROMPT  optional system prompt suffix
//   TAU_TOOLS                 JSON: "null"/unset = defaults, [] = no tools, [...] = allowlist
//   TAU_EXCLUDED_TOOLS        JSON array of tools to exclude
//   TAU_MODELS                comma-separated model patterns (scoped models)
//   TAU_EXTENSION             abs path to tau-extension.mjs

import {
	createSessionController,
	createStdioJsonlTransport,
	initSessionSdk,
} from "./session-controller.mjs";

const pkgIndex = process.env.TAU_PI_PKG;
if (!pkgIndex) {
	console.error("[tau-session-host] TAU_PI_PKG is not set");
	process.exit(1);
}

const transport = createStdioJsonlTransport();
const sdk = await initSessionSdk(pkgIndex);

const parsedTools = process.env.TAU_TOOLS ? JSON.parse(process.env.TAU_TOOLS) : null;
const excludedTools = process.env.TAU_EXCLUDED_TOOLS
	? JSON.parse(process.env.TAU_EXCLUDED_TOOLS)
	: [];
const extensionPaths = process.env.TAU_EXTENSION ? [process.env.TAU_EXTENSION] : [];

let controller = null;
let detachInput = () => {};
let shuttingDown = false;
const signalCleanupHandlers = [];

async function shutdown(exitCode = 0, signal) {
	if (shuttingDown) {
		process.exit(exitCode);
	}
	shuttingDown = true;
	for (const cleanup of signalCleanupHandlers) {
		cleanup();
	}
	await controller?.dispose();
	detachInput();
	process.stdin.pause();
	if (signal !== "SIGTERM") {
		await transport.flushStdout();
	}
	process.exit(exitCode);
}

try {
	controller = await createSessionController(
		sdk,
		{
			cwd: process.cwd(),
			sessionDir: process.env.TAU_SESSION_DIR || undefined,
			sessionFile: process.env.TAU_SESSION_FILE || undefined,
			forkOf: process.env.TAU_FORK_OF || undefined,
			sessionName: process.env.TAU_SESSION_NAME || undefined,
			systemPrompt: process.env.TAU_SYSTEM_PROMPT || undefined,
			appendSystemPrompt: process.env.TAU_APPEND_SYSTEM_PROMPT || undefined,
			tools: parsedTools,
			excludedTools,
			models: process.env.TAU_MODELS || undefined,
			extensionPaths,
		},
		{
			emitEvent: (obj) => transport.writeJson(obj),
			emitStderr: (msg) => transport.stderr(msg),
			waitForBackpressure: () => transport.waitForBackpressure(),
			onShutdownRequested: () => shutdown(0),
		},
	);
} catch (error) {
	transport.stderr(`Error: ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
}

const signals = ["SIGTERM"];
if (process.platform !== "win32") {
	signals.push("SIGHUP");
}
for (const signal of signals) {
	const handler = () => {
		sdk.killTrackedDetachedChildren();
		void shutdown(signal === "SIGHUP" ? 129 : 143, signal);
	};
	process.on(signal, handler);
	signalCleanupHandlers.push(() => process.off(signal, handler));
}

detachInput = transport.attachStdinLines(
	(line) => {
		void controller.handleRawLine(line);
	},
	() => {
		void shutdown(0);
	},
);

process.on("uncaughtException", (err) => {
	transport.stderr(`[tau-session-host] uncaughtException: ${err?.stack ?? err}`);
	process.exit(1);
});
process.on("unhandledRejection", (reason) => {
	transport.stderr(`[tau-session-host] unhandledRejection: ${reason?.stack ?? reason}`);
	process.exit(1);
});
