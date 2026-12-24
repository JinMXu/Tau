// Protocol & multiplexing tests for the unified Node Agent Daemon
// (src-tauri/resources/agent-sidecar/sidecar.mjs):
//   - SDK metadata truth source (providers.list, providers.models)
//   - Multiplexed concurrent session channels with distinct workspaces (cwds)
//   - Event isolation by channel key & clean per-channel teardown

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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

	static async start(extraEnv = {}) {
		const child = spawn(nodeBinary(), [SIDECAR_SCRIPT], {
			env: {
				...process.env,
				PI_OFFLINE: "1",
				TAU_PI_PKG: PI_PKG,
				...extraEnv,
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

daemonTest(
	"allowTrustPrompt surfaces select dialog during session.start and persists trust decision",
	async (t) => {
		const agentDir = mkdtempSync(join(tmpdir(), "tau-daemon-trust-agent-"));
		const cwd = mkdtempSync(join(tmpdir(), "tau-daemon-trust-cwd-"));
		const sessDir = mkdtempSync(join(tmpdir(), "tau-daemon-trust-sess-"));
		writeFileSync(
			join(agentDir, "settings.json"),
			JSON.stringify({ defaultProjectTrust: "ask" }),
		);
		mkdirSync(join(cwd, ".pi"), { recursive: true });
		writeFileSync(join(cwd, ".pi", "settings.json"), JSON.stringify({}));

		const trustDaemon = await AgentDaemonClient.start({ PI_CODING_AGENT_DIR: agentDir });
		t.after(async () => {
			await trustDaemon.close();
			rmSync(agentDir, { recursive: true, force: true });
			rmSync(cwd, { recursive: true, force: true });
			rmSync(sessDir, { recursive: true, force: true });
		});

		const key = "main\u0001trust";
		const startPromise = trustDaemon.call(
			"session.start",
			{
				key,
				workspace: cwd,
				sessionDir: sessDir,
				allowTrustPrompt: true,
				offlineMode: true,
			},
			{ timeoutMs: STARTUP_TIMEOUT_MS },
		);

		const promptFrame = await trustDaemon.waitForPush(
			(p) =>
				p.push === "pi_event" &&
				p.key === key &&
				p.ev?.type === "extension_ui_request" &&
				p.ev?.method === "select",
			{ timeoutMs: STARTUP_TIMEOUT_MS, what: "project trust select prompt" },
		);
		const trustOption = promptFrame.ev.options.find((opt) => opt === "Trust");
		assert.ok(trustOption, `expected Trust option in ${JSON.stringify(promptFrame.ev.options)}`);

		await trustDaemon.call("session.send", {
			key,
			command: {
				type: "extension_ui_response",
				id: promptFrame.ev.id,
				value: trustOption,
			},
		});

		try {
			await startPromise;
		} catch (err) {
			// Isolated agentDir has no configured credentials; trust persistence
			// still happens before the model check throws.
			if (!/no models available/i.test(String(err))) throw err;
		}

		const trustFile = JSON.parse(readFileSync(join(agentDir, "trust.json"), "utf8"));
		const values = Object.values(trustFile);
		assert.deepEqual(values, [true], `expected persisted trust=true, got ${JSON.stringify(trustFile)}`);

		// Stopping a channel while a startup trust prompt is open must cancel it
		// immediately instead of waiting for the 45s dialog timeout.
		const cwd2 = mkdtempSync(join(tmpdir(), "tau-daemon-trust-cancel-"));
		t.after(() => rmSync(cwd2, { recursive: true, force: true }));
		mkdirSync(join(cwd2, ".pi"), { recursive: true });
		writeFileSync(join(cwd2, ".pi", "settings.json"), JSON.stringify({}));
		const key2 = "main\u0001trust-cancel";
		const start2 = trustDaemon
			.call(
				"session.start",
				{
					key: key2,
					workspace: cwd2,
					sessionDir: sessDir,
					allowTrustPrompt: true,
					offlineMode: true,
				},
				{ timeoutMs: STARTUP_TIMEOUT_MS },
			)
			.catch(() => {});
		await trustDaemon.waitForPush(
			(p) =>
				p.push === "pi_event" &&
				p.key === key2 &&
				p.ev?.type === "extension_ui_request" &&
				p.ev?.method === "select",
			{ timeoutMs: STARTUP_TIMEOUT_MS, what: "second project trust select prompt" },
		);
		const t0 = Date.now();
		await trustDaemon.call("session.stop", { key: key2 }, { timeoutMs: 5_000 });
		assert.ok(Date.now() - t0 < 5_000, "session.stop must cancel pending startup prompt promptly");
		await start2;

		assert.deepEqual(trustDaemon._malformedLines, [], "stdout must remain pure JSONL");
	},
);

daemonTest(
	"skills.list and package.list discover ancestor .agents/skills, project packages, and honor distrust",
	async (t) => {
		const agentDir = mkdtempSync(join(tmpdir(), "tau-daemon-skills-agent-"));
		const repoRoot = mkdtempSync(join(tmpdir(), "tau-daemon-skills-repo-"));
		const subCwd = join(repoRoot, "apps", "web");
		const localPkgDir = join(repoRoot, "local-pkg");
		mkdirSync(join(repoRoot, ".git"), { recursive: true });
		mkdirSync(subCwd, { recursive: true });
		mkdirSync(join(localPkgDir, "skills", "pkg-skill"), { recursive: true });
		mkdirSync(join(agentDir, "skills", "user-skill"), { recursive: true });
		mkdirSync(join(repoRoot, ".agents", "skills", "ancestor-skill"), { recursive: true });
		mkdirSync(join(subCwd, ".pi", "skills", "proj-skill"), { recursive: true });

		writeFileSync(
			join(agentDir, "skills", "user-skill", "SKILL.md"),
			"---\nname: user-skill\ndescription: User level skill\n---\nUser instructions\n",
		);
		writeFileSync(
			join(repoRoot, ".agents", "skills", "ancestor-skill", "SKILL.md"),
			"---\nname: ancestor-skill\ndescription: Ancestor repo skill\n---\nAncestor instructions\n",
		);
		writeFileSync(
			join(subCwd, ".pi", "skills", "proj-skill", "SKILL.md"),
			"---\nname: proj-skill\ndescription: Project skill\n---\nProject instructions\n",
		);
		writeFileSync(
			join(localPkgDir, "skills", "pkg-skill", "SKILL.md"),
			"---\nname: pkg-skill\ndescription: Package skill\n---\nPackage instructions\n",
		);

		const skillsDaemon = await AgentDaemonClient.start({ PI_CODING_AGENT_DIR: agentDir });
		t.after(async () => {
			await skillsDaemon.close();
			rmSync(agentDir, { recursive: true, force: true });
			rmSync(repoRoot, { recursive: true, force: true });
		});

		// Install a local package at project scope (--local equivalent).
		await skillsDaemon.call("package.install", {
			cwd: subCwd,
			source: localPkgDir,
			local: true,
		});
		const pkgs = await skillsDaemon.call("package.list", { cwd: subCwd });
		assert.ok(
			Array.isArray(pkgs) && pkgs.some((p) => p.scope === "project"),
			`expected project package in ${JSON.stringify(pkgs)}`,
		);

		const { skills } = await skillsDaemon.call("skills.list", { cwd: subCwd });
		const byName = new Map(skills.map((s) => [s.name, s.location]));
		assert.equal(byName.get("user-skill"), "user");
		assert.equal(byName.get("ancestor-skill"), "project");
		assert.equal(byName.get("proj-skill"), "project");
		assert.equal(byName.get("pkg-skill"), "package");

		// Explicitly distrusting the project hides project-scoped skills and packages.
		writeFileSync(
			join(agentDir, "settings.json"),
			JSON.stringify({ defaultProjectTrust: "never" }),
		);
		const untrustedSkills = await skillsDaemon.call("skills.list", { cwd: subCwd });
		const untrustedNames = new Set(untrustedSkills.skills.map((s) => s.name));
		assert.ok(untrustedNames.has("user-skill"), "user skill remains visible");
		assert.ok(!untrustedNames.has("proj-skill"), "project skill hidden when untrusted");
		assert.ok(!untrustedNames.has("ancestor-skill"), "ancestor skill hidden when untrusted");
		assert.ok(!untrustedNames.has("pkg-skill"), "project package skill hidden when untrusted");
	},
);
