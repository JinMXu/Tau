// Unit tests for the tau_create_automation tool in tau-extension.mjs.
//
// The tool is the agent-side half of "turn this procedure into an
// automation": it shapes the draft and turns the GUI's answer back into a
// model-facing result. The dialog round trip itself is covered by
// create-automation-bridge.test.mjs against a real session host; here the
// extension is loaded directly with a stub `pi`, so no model is needed.
//
// The vendored runtime is gitignored and the extension resolves typebox
// through TAU_PI_PKG, so the suite skips with an actionable message when
// `npm run vendor:pi` has not been run.

import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { PI_PKG, TAU_EXTENSION, vendoredRuntimeSkipReason } from "./session-host-harness.mjs";

const skipReason = vendoredRuntimeSkipReason();

let tauExtension = null;
if (!skipReason) {
	process.env.TAU_PI_PKG = PI_PKG;
	tauExtension = (await import(pathToFileURL(TAU_EXTENSION).href)).default;
}

const toolTest = (name, fn) => test(name, { skip: skipReason || false, timeout: 30_000 }, fn);

/** The extension registered against a stub `pi`, keyed by tool name. */
function loadTools() {
	const tools = new Map();
	tauExtension({ registerTool: (tool) => tools.set(tool.name, tool) });
	return tools;
}

const CWD = process.platform === "win32" ? "C:\\work\\alpha" : "/work/alpha";

function run(params, ui) {
	const tool = loadTools().get("tau_create_automation");
	return tool.execute("call_1", params, undefined, undefined, { cwd: CWD, ui });
}

const textOf = (result) => result.content.map((part) => part.text).join("\n");

const BASE = {
	title: "晨报",
	prompt: "汇总今天的 PR",
	schedule: { kind: "daily", at: "09:00" },
};

toolTest("registers tau_create_automation next to the existing tools", () => {
	const tools = loadTools();
	assert.deepEqual([...tools.keys()].sort(), [
		"tau_create_automation",
		"tau_open_in_editor",
		"todo_write",
	]);
	// One dialog at a time: a second call must not replace the pending one.
	assert.equal(tools.get("tau_create_automation").executionMode, "sequential");
});

toolTest("sends a draft with safe defaults and reports what the GUI created", async () => {
	let captured = null;
	const result = await run(BASE, {
		createAutomation: async (draft) => {
			captured = draft;
			return {
				type: "extension_ui_response",
				id: "req_1",
				confirmed: true,
				automationId: "auto_1",
				title: "晨报",
			};
		},
	});
	// The session's own folder and read-only permission unless the model said
	// otherwise; an unset timeout means "let the GUI pick its default".
	assert.deepEqual(captured, {
		title: "晨报",
		prompt: "汇总今天的 PR",
		schedule: { kind: "daily", at: "09:00" },
		project: CWD,
		permissionMode: "readOnly",
		timeoutMin: undefined,
	});
	assert.notEqual(result.isError, true);
	assert.match(textOf(result), /Created the automation "晨报"/);
	assert.deepEqual(result.details, {
		tool: "tau_create_automation",
		created: true,
		automationId: "auto_1",
	});
});

toolTest("passes an explicit project, permission, and timeout through", async () => {
	let captured = null;
	await run(
		{ ...BASE, project: "", permissionMode: "fullAccess", timeoutMin: 10 },
		{
			createAutomation: async (draft) => {
				captured = draft;
				return { cancelled: true };
			},
		},
	);
	assert.equal(captured.project, "", "an empty string means no project, not the session folder");
	assert.equal(captured.permissionMode, "fullAccess");
	assert.equal(captured.timeoutMin, 10);
});

toolTest("refuses to create anything without a dialog-capable UI", async () => {
	const result = await run(BASE, {});
	assert.equal(result.isError, true);
	assert.match(textOf(result), /cannot create automations/);
});

toolTest("a dismissed dialog is an error that tells the model not to retry", async () => {
	const result = await run(BASE, { createAutomation: async () => ({ cancelled: true }) });
	assert.equal(result.isError, true);
	assert.match(textOf(result), /nothing was created/);
	assert.match(textOf(result), /Do not ask again/);
});

toolTest("a rejected draft comes back with the reason and what fixes it", async () => {
	const once = await run(BASE, {
		createAutomation: async () => ({
			confirmed: false,
			error: "onceInPast",
			nowLocal: "2026-12-04 16:00",
		}),
	});
	assert.equal(once.isError, true);
	const onceText = textOf(once);
	assert.match(onceText, /not created \(onceInPast\)/);
	assert.match(onceText, /Current local time is 2026-12-04 16:00/);

	const project = await run(BASE, {
		createAutomation: async () => ({
			confirmed: false,
			error: "unknownProject",
			availableProjects: ["C:\\work\\alpha", "C:\\work\\beta"],
		}),
	});
	const projectText = textOf(project);
	assert.match(projectText, /unknownProject/);
	assert.match(projectText, /availableProjects: C:\\work\\alpha, C:\\work\\beta/);
});
