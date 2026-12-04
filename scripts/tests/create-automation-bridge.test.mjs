// Round trip for the create_automation extension UI bridge.
//
// tau_create_automation asks the user through ctx.ui.createAutomation(draft),
// which session-controller.mjs routes to the GUI as an `extension_ui_request`
// and resolves with whatever `extension_ui_response` comes back. This drives
// that bridge against a real session host: a throwaway extension calls
// createAutomation from session_start (without awaiting it, so startup is not
// blocked behind the dialog) and reports each answer back through a `notify`
// event.
//
// Skips like the other suites when the vendored runtime or a pi model is
// missing.

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, test } from "node:test";
import {
	CALL_TIMEOUT_MS,
	HostStartupError,
	SessionHostClient,
	TAU_EXTENSION,
	vendoredRuntimeSkipReason,
	waitForEventAfter,
} from "./session-host-harness.mjs";

const TAG = "TAU_TEST_AUTOMATION ";
const DRAFT = {
	title: "晨报",
	schedule: { kind: "daily", at: "09:00" },
	nested: { list: [1, 2, 3], flag: true },
};

let host = null;
let fixtureDir = null;
let skipReason = vendoredRuntimeSkipReason();

if (!skipReason) {
	// The host loads exactly one extension (TAU_EXTENSION), so the fixture
	// stands in for tau-extension.mjs and loads the real one itself.
	fixtureDir = mkdtempSync(join(tmpdir(), "tau-create-automation-ext-"));
	const fixture = join(fixtureDir, "test-extension.mjs");
	writeFileSync(
		fixture,
		[
			`import tauExtension from ${JSON.stringify(pathToFileURL(TAU_EXTENSION).href)};`,
			"",
			"export default function testExtension(pi) {",
			"\ttauExtension(pi);",
			'\tpi.on("session_start", (_event, ctx) => {',
			"\t\tvoid (async () => {",
			`\t\t\tconst first = await ctx.ui.createAutomation(${JSON.stringify(DRAFT)});`,
			`\t\t\tctx.ui.notify(${JSON.stringify(`${TAG}a `)} + JSON.stringify(first));`,
			'\t\t\tconst second = await ctx.ui.createAutomation({ title: "second" });',
			`\t\t\tctx.ui.notify(${JSON.stringify(`${TAG}b `)} + JSON.stringify(second));`,
			"\t\t})();",
			"\t});",
			"}",
			"",
		].join("\n"),
	);
	try {
		host = await SessionHostClient.start({ env: { TAU_EXTENSION: fixture } });
	} catch (error) {
		if (error instanceof HostStartupError && error.skipReason) {
			skipReason = error.skipReason;
		} else {
			throw error;
		}
	}
}

after(async () => {
	await host?.close();
	if (fixtureDir) rmSync(fixtureDir, { recursive: true, force: true });
});

const bridgeTest = (name, fn) =>
	test(name, { skip: skipReason || false, timeout: 120_000 }, fn);

/** The extension's echo of an answer, as the object it received. */
function echoedBy(event, tag) {
	const message = String(event.message ?? "");
	return message.startsWith(`${TAG}${tag} `)
		? JSON.parse(message.slice(`${TAG}${tag} `.length))
		: null;
}

bridgeTest("the draft reaches the GUI and the whole answer comes back", async () => {
	const first = await host.waitForEvent("extension_ui_request", {
		predicate: (event) => event.method === "create_automation",
		timeoutMs: CALL_TIMEOUT_MS,
	});
	assert.equal(typeof first.id, "string");
	assert.deepEqual(first.draft, DRAFT);

	// Created. The bridge must hand back the entire payload rather than a
	// reduced boolean: the tool tells "created" from "rejected, and why"
	// by looking at these fields.
	const created = {
		type: "extension_ui_response",
		id: first.id,
		confirmed: true,
		automationId: "auto_1",
		title: "晨报",
	};
	let from = host.events.length;
	await host.writeLine(JSON.stringify(created));
	const firstEcho = await waitForEventAfter(
		host,
		from,
		(event) => echoedBy(event, "a") !== null,
		{ what: "the confirmed answer echoed by the extension" },
	);
	assert.deepEqual(echoedBy(firstEcho, "a"), created);

	// Dismissed: answered with `cancelled`, not `confirmed: false`.
	const second = await host.waitForEvent("extension_ui_request", {
		predicate: (event) => event.method === "create_automation" && event.id !== first.id,
		timeoutMs: CALL_TIMEOUT_MS,
	});
	const dismissed = {
		type: "extension_ui_response",
		id: second.id,
		cancelled: true,
	};
	from = host.events.length;
	await host.writeLine(JSON.stringify(dismissed));
	const secondEcho = await waitForEventAfter(
		host,
		from,
		(event) => echoedBy(event, "b") !== null,
		{ what: "the dismissed answer echoed by the extension" },
	);
	assert.deepEqual(echoedBy(secondEcho, "b"), dismissed);
});
