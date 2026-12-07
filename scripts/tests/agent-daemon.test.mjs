// Protocol & multiplexing tests for the unified Node Agent Daemon
// (src-tauri/resources/agent-sidecar/sidecar.mjs):
//   - SDK metadata truth source (providers.list, providers.models)
//   - Multiplexed concurrent session channels with distinct workspaces (cwds)
//   - Event isolation by channel key & clean per-channel teardown

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { after, test } from "node:test";
import {
	AGENT_SIDECAR_DIR,
	CALL_TIMEOUT_MS,
	EXIT_TIMEOUT_MS,
	nodeBinary,
	PI_PKG,
	STARTUP_TIMEOUT_MS,
	TAU_EXTENSION,
	vendoredRuntimeSkipReason,
} from "./session-host-harness.mjs";

const SIDECAR_SCRIPT = join(AGENT_SIDECAR_DIR, "sidecar.mjs");

class AgentDaemonClient {
	constructor(child) {
		this.child = child;
		this._stdoutDecoder = new StringDecoder("utf8");
		this._stderrDecoder = new StringDecoder("utf8");
		this._buffer = "";
		this._nextId = 1;
		this._pending = new Map();
		this._pushEvents = [];
		this._pushWaiters = [];
		this._malformedLines = [];
		this._stderrTail = "";
		this._exitInfo = null;

		child.stdout.on("data", (chunk) => this._onStdout(chunk));
		child.stderr.on("data", (chunk) => {
			this._stderrTail = `${this._stderrTail}${this._stderrDecoder.write(chunk)}`.slice(-4000);
		});
		child.stdin.on("error", () => {});
		child.on("exit", (code, signal) => {
			this._exitInfo = { code, signal };
			for (const [, w] of this._pending) {
				clearTimeout(w.timer);
				w.reject(new Error(`daemon exited (code=${code} signal=${signal}): ${this._stderrTail}`));
			}
			this._pending.clear();
		});
	}

	static async start() {
		const child = spawn(nodeBinary(), [SIDECAR_SCRIPT], {
			env: {
				...process.env,
				PI_OFFLINE: "1",
				TAU_PI_PKG: PI_PKG,
			},
			stdio: ["pipe", "pipe", "pipe"],
			windowsHide: true,
		});
		const client = new AgentDaemonClient(child);
		await client.call("ping", {}, { timeoutMs: STARTUP_TIMEOUT_MS });
		return client;
	}

	call(method, params = {}, { timeoutMs = CALL_TIMEOUT_MS } = {}) {
		const id = this._nextId++;
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				this._pending.delete(id);
				reject(new Error(`daemon timeout on ${method} (id=${id}); stderr: ${this._stderrTail}`));
			}, timeoutMs);
			this._pending.set(id, { resolve, reject, timer });
			this.child.stdin.write(`${JSON.stringify({ id, method, params })}\n`);
		});
	}

	waitForPush(predicate, { timeoutMs = CALL_TIMEOUT_MS, what = "push frame" } = {}) {
		const found = this._pushEvents.find(predicate);
		if (found) return Promise.resolve(found);
		return new Promise((resolve, reject) => {
			const timer = setTimeout(() => {
				const idx = this._pushWaiters.findIndex((w) => w.resolve === resolve);
				if (idx !== -1) this._pushWaiters.splice(idx, 1);
				reject(new Error(`timeout waiting for ${what}; stderr: ${this._stderrTail}`));
			}, timeoutMs);
			this._pushWaiters.push({ predicate, resolve, reject, timer });
		});
	}

	_onStdout(chunk) {
		this._buffer += this._stdoutDecoder.write(chunk);
		while (true) {
			const nl = this._buffer.indexOf("\n");
			if (nl === -1) return;
			const line = this._buffer.slice(0, nl);
			this._buffer = this._buffer.slice(nl + 1);
			if (!line.trim()) continue;
			let msg;
			try {
				msg = JSON.parse(line);
			} catch {
				this._malformedLines.push(line);
				continue;
			}
			if (msg.push) {
				this._pushEvents.push(msg);
				for (let i = this._pushWaiters.length - 1; i >= 0; i--) {
					const w = this._pushWaiters[i];
					if (w.predicate(msg)) {
						this._pushWaiters.splice(i, 1);
						clearTimeout(w.timer);
						w.resolve(msg);
					}
				}
				continue;
			}
			if (msg.id !== undefined && this._pending.has(msg.id)) {
				const w = this._pending.get(msg.id);
				this._pending.delete(msg.id);
				clearTimeout(w.timer);
				if (msg.ok) w.resolve(msg.result);
				else w.reject(new Error(msg.error ?? "daemon error"));
			}
		}
	}

	async close() {
		if (this._exitInfo) return this._exitInfo;
		this.child.stdin.end();
		const exit = await new Promise((resolve) => {
			const timer = setTimeout(() => resolve(null), EXIT_TIMEOUT_MS);
			this.child.once("exit", (code, signal) => {
				clearTimeout(timer);
				resolve({ code, signal });
			});
		});
		if (!exit) {
			this.child.kill("SIGKILL");
		}
		return exit;
	}
}

const skipReason = vendoredRuntimeSkipReason();
let daemon = null;
if (!skipReason) {
	daemon = await AgentDaemonClient.start();
}

after(async () => {
	await daemon?.close();
});

const daemonTest = (name, fn) => test(name, { skip: skipReason || false, timeout: 120_000 }, fn);

daemonTest("providers.list and providers.models expose built-in SDK catalog and OAuth flags", async () => {
	const { providers } = await daemon.call("providers.list");
	assert.ok(Array.isArray(providers) && providers.length >= 30, `expected >=30 providers, got ${providers.length}`);
	const byId = new Map(providers.map((p) => [p.id, p]));
	assert.equal(byId.get("anthropic")?.oauth, true);
	assert.equal(byId.get("openai-codex")?.oauth, true);
	// Previously missing from hardcoded Rust OAUTH_PROVIDERS — now derived from SDK truth source.
	assert.equal(byId.get("meta")?.oauth, true);

	const { models } = await daemon.call("providers.models", { provider: "anthropic" });
	assert.ok(Array.isArray(models) && models.length > 0, "anthropic must return built-in models");
	for (const m of models) {
		assert.equal(typeof m.id, "string");
		assert.equal(typeof m.reasoning, "boolean");
		assert.equal(typeof m.image, "boolean");
		assert.equal(typeof m.contextWindow, "number");
	}
});

daemonTest("multiplexes two concurrent sessions with distinct workspaces and isolates events", async (t) => {
	const cwdA = mkdtempSync(join(tmpdir(), "tau-daemon-a-"));
	const cwdB = mkdtempSync(join(tmpdir(), "tau-daemon-b-"));
	const sessDir = mkdtempSync(join(tmpdir(), "tau-daemon-sess-"));
	t.after(() => {
		rmSync(cwdA, { recursive: true, force: true });
		rmSync(cwdB, { recursive: true, force: true });
		rmSync(sessDir, { recursive: true, force: true });
	});

	const keyA = "main\u0001c1";
	const keyB = "main\u0001c2";

	try {
		await daemon.call(
			"session.start",
			{
				key: keyA,
				workspace: cwdA,
				sessionDir: sessDir,
				extensionPaths: [TAU_EXTENSION],
				offlineMode: true,
			},
			{ timeoutMs: STARTUP_TIMEOUT_MS },
		);
	} catch (err) {
		if (/no models available/i.test(String(err))) {
			t.skip("no pi models/credentials configured on this machine; skipping multiplexed session test");
			return;
		}
		throw err;
	}

	await daemon.call(
		"session.start",
		{
			key: keyB,
			workspace: cwdB,
			sessionDir: sessDir,
			extensionPaths: [TAU_EXTENSION],
			offlineMode: true,
		},
		{ timeoutMs: STARTUP_TIMEOUT_MS },
	);

	const listed = await daemon.call("session.list");
	assert.deepEqual(listed.keys.sort(), [keyA, keyB]);

	// Give each channel a distinct session name and prove commands + responses stay isolated.
	await daemon.call("session.send", {
		key: keyA,
		command: { id: "name-a", type: "set_session_name", name: "alpha-channel" },
	});
	await daemon.call("session.send", {
		key: keyB,
		command: { id: "name-b", type: "set_session_name", name: "beta-channel" },
	});
	await daemon.waitForPush((p) => p.push === "pi_event" && p.key === keyA && p.ev?.id === "name-a");
	await daemon.waitForPush((p) => p.push === "pi_event" && p.key === keyB && p.ev?.id === "name-b");

	await daemon.call("session.send", {
		key: keyA,
		command: { id: "state-a", type: "get_state" },
	});
	await daemon.call("session.send", {
		key: keyB,
		command: { id: "state-b", type: "get_state" },
	});
	const stateA = await daemon.waitForPush(
		(p) => p.push === "pi_event" && p.key === keyA && p.ev?.id === "state-a",
	);
	const stateB = await daemon.waitForPush(
		(p) => p.push === "pi_event" && p.key === keyB && p.ev?.id === "state-b",
	);
	assert.equal(stateA.ev.data.sessionName, "alpha-channel");
	assert.equal(stateB.ev.data.sessionName, "beta-channel");
	assert.notEqual(stateA.ev.data.sessionFile, stateB.ev.data.sessionFile);

	// Stop channel A; channel B must remain alive and serving.
	const stopA = await daemon.call("session.stop", { key: keyA });
	assert.equal(stopA.stopped, 1);
	await assert.rejects(
		daemon.call("session.send", { key: keyA, command: { id: "dead-a", type: "get_state" } }),
		/not running/,
	);

	await daemon.call("session.send", {
		key: keyB,
		command: { id: "state-b-2", type: "get_state" },
	});
	const stateB2 = await daemon.waitForPush(
		(p) => p.push === "pi_event" && p.key === keyB && p.ev?.id === "state-b-2",
	);
	assert.equal(stateB2.ev.success, true);

	const stopB = await daemon.call("session.stop", { keys: [keyB] });
	assert.equal(stopB.stopped, 1);
	assert.deepEqual((await daemon.call("session.list")).keys, []);
	assert.deepEqual(daemon._malformedLines, [], "stdout must remain pure JSONL");
});
