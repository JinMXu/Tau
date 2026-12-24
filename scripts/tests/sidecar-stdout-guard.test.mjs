// The Agent Daemon's stdout is the JSONL protocol pipe to Rust. pi's package
// manager asks its own output-guard whether stdout is taken over and only then
// keeps its `npm` / `git` children off fd 1, so the takeover has to be the
// SDK's: a Tau-private patch that behaved the same from the outside let
// `added N packages` into the protocol stream during a package install.
//
// The same package manager also runs a bare `npm`, and Tau does not require a
// Node.js install: the npm vendored with the runtime has to be what that
// resolves to.
//
// Drives fixtures/stdout-guard-host.mjs on the vendored node, with no npm on
// PATH but the vendored one:
//   * the SDK reports stdout as taken over, a child the package manager
//     starts in inherit mode writes to stderr and stray console.log calls stay
//     off the pipe;
//   * the package manager's `npm` is the vendored one, and it runs.
//
//   src-tauri/resources/pi-runtime/node/node.exe --test "scripts/tests/*.test.mjs"

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
	PI_PKG,
	RUNTIME_DIR,
	AGENT_SIDECAR_DIR,
	STARTUP_TIMEOUT_MS,
	nodeBinary,
	vendoredRuntimeSkipReason,
} from "./session-host-harness.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const HOST_SCRIPT = join(HERE, "fixtures", "stdout-guard-host.mjs");
const CONTROLLER = join(AGENT_SIDECAR_DIR, "session-controller.mjs");

const skipReason = vendoredRuntimeSkipReason();

/** The environment of a machine without a Node.js install: no npm anywhere on PATH. */
function envWithoutNpm() {
	const env = { ...process.env };
	const pathKey = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
	const kept = (env[pathKey] ?? "")
		.split(delimiter)
		.filter((dir) => dir && !["npm.cmd", "npm", "npm.exe"].some((n) => existsSync(join(dir, n))));
	env[pathKey] = kept.join(delimiter);
	return env;
}

/** One run of the fixture host: its stdout lines, stderr text and exit code. */
function runHost() {
	const cwd = mkdtempSync(join(tmpdir(), "tau-stdout-guard-"));
	const agentDir = mkdtempSync(join(tmpdir(), "tau-stdout-guard-agent-"));
	const dirs = [cwd, agentDir];
	const child = spawn(nodeBinary(), [HOST_SCRIPT, CONTROLLER, PI_PKG], {
		cwd,
		env: { ...envWithoutNpm(), PI_CODING_AGENT_DIR: agentDir },
		stdio: ["ignore", "pipe", "pipe"],
		windowsHide: true,
	});
	const cleanup = () => {
		for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
	};
	return new Promise((resolve, reject) => {
		let stdout = "";
		let stderr = "";
		child.stdout.setEncoding("utf8");
		child.stderr.setEncoding("utf8");
		child.stdout.on("data", (chunk) => {
			stdout += chunk;
		});
		child.stderr.on("data", (chunk) => {
			stderr += chunk;
		});
		const timer = setTimeout(() => {
			child.kill();
			reject(new Error(`stdout-guard host did not exit within ${STARTUP_TIMEOUT_MS}ms`));
		}, STARTUP_TIMEOUT_MS);
		child.on("error", (error) => {
			clearTimeout(timer);
			cleanup();
			reject(error);
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			cleanup();
			resolve({ stdout, stderr, code });
		});
	});
}

// One host run serves both tests: booting the SDK is the slow part.
let hostRun = null;
function runHostOnce() {
	if (!hostRun) hostRun = runHost();
	return hostRun;
}

async function hostFrame(t) {
	if (skipReason) return t.skip(skipReason);
	const { stdout, stderr, code } = await runHostOnce();
	assert.equal(code, 0, `host exited with ${code}; stderr: ${stderr.slice(-1500)}`);

	const lines = stdout.split("\n").filter((line) => line.trim());
	const frames = [];
	const malformed = [];
	for (const line of lines) {
		try {
			frames.push(JSON.parse(line));
		} catch {
			malformed.push(line);
		}
	}
	assert.deepEqual(malformed, [], "stdout must carry protocol JSON only");
	assert.equal(frames.length, 1, `expected the single result frame, got ${frames.length}`);
	return { ...frames[0], stdout, stderr };
}

test("the SDK's package manager sees stdout as taken over and keeps its children off the pipe", async (t) => {
	const frame = await hostFrame(t);
	if (frame === undefined) return;

	assert.equal(frame.takenOver, true, "pi's output-guard must report the takeover");
	assert.equal(frame.exitCode, 0, "the child the package manager started must run to completion");
	assert.ok(!frame.stdout.includes("CHILD_STDOUT"), "an inherit-mode child wrote to the protocol pipe");
	assert.ok(!frame.stdout.includes("STRAY_CONSOLE_LOG"), "console.log reached the protocol pipe");
	// Both went to stderr instead: the SDK's own rule sent the child's fd 1 to
	// fd 2, and the transport's redirect caught the stray print.
	assert.ok(frame.stderr.includes("CHILD_STDOUT"), "the child's output must be redirected to stderr");
	assert.ok(frame.stderr.includes("STRAY_CONSOLE_LOG"), "console.log must be redirected to stderr");
});

test("with no other npm on PATH, the package manager's npm is the one vendored with the runtime", async (t) => {
	const frame = await hostFrame(t);
	if (frame === undefined) return;

	const npmCli = join(RUNTIME_DIR, "npm", "bin", "npm-cli.js");
	assert.ok(existsSync(npmCli), `no ${npmCli} — run \`npm run vendor:pi\``);
	assert.equal(
		frame.npm.code,
		0,
		`the package manager could not run npm: ${JSON.stringify(frame.npm)} — no launcher in ${join(RUNTIME_DIR, "bin")}? run \`npm run vendor:pi\``,
	);
	const vendored = JSON.parse(readFileSync(join(RUNTIME_DIR, "npm", "package.json"), "utf8")).version;
	assert.equal(frame.npm.version, vendored);
	assert.match(vendored, /^\d+\.\d+\.\d+$/);
	assert.equal(
		spawnSync(nodeBinary(), [npmCli, "--version"], { encoding: "utf8" }).stdout.trim(),
		vendored,
		"the launcher and npm-cli.js must report the same npm",
	);
});
