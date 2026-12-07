import { spawn, spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

const require = createRequire(process.env.TAU_PI_PKG);
const { Type } = require("typebox");

const OPEN_PARAMS = Type.Object({
	path: Type.String({ description: "Absolute path of the file or folder to open" }),
});

const TODO_STATUSES = ["pending", "in_progress", "completed"];

const TODO_PARAMS = Type.Object({
	todos: Type.Array(
		Type.Object({
			content: Type.String({ description: "Short imperative task description" }),
			status: Type.Union(TODO_STATUSES.map((s) => Type.Literal(s)), {
				description: "pending = not started, in_progress = currently working on, completed = done",
			}),
		}),
		{ description: "The FULL task list — replaces the previous list entirely" },
	),
});

const AUTOMATION_KINDS = ["interval", "daily", "weekly", "once"];
const AUTOMATION_PERMISSIONS = ["readOnly", "fullAccess"];

// Flat on purpose: a tagged union makes models mix variants up, and the
// GUI validates the combination anyway (the error comes back to the model).
const AUTOMATION_SCHEDULE = Type.Object({
	kind: Type.Union(
		AUTOMATION_KINDS.map((kind) => Type.Literal(kind)),
		{
			description:
				"interval = every N minutes; daily = at a local time; weekly = weekday + time; " +
				"once = a single future time",
		},
	),
	everyMinutes: Type.Optional(
		Type.Integer({ minimum: 1, description: "interval only: minutes between runs" }),
	),
	at: Type.Optional(
		Type.String({ description: "daily / weekly only: local 24h time as HH:mm" }),
	),
	weekday: Type.Optional(
		Type.Integer({ minimum: 1, maximum: 7, description: "weekly only: 1 = Monday … 7 = Sunday" }),
	),
	atMs: Type.Optional(
		Type.Integer({ minimum: 1, description: "once only: unix epoch milliseconds, in the future" }),
	),
	atLocal: Type.Optional(
		Type.String({
			description:
				"once only, instead of atMs: local wall-clock time as YYYY-MM-DD HH:mm. " +
				"Prefer it whenever the user names a date and time.",
		}),
	),
});

const AUTOMATION_PARAMS = Type.Object({
	title: Type.String({ description: "Short human-readable name, 80 characters at most" }),
	prompt: Type.String({
		description:
			"Complete self-contained instructions for the unattended run. It starts in a fresh " +
			"session that cannot see this conversation, so spell out the goal, file paths, steps, " +
			"and constraints instead of referring to what was discussed.",
	}),
	schedule: AUTOMATION_SCHEDULE,
	project: Type.Optional(
		Type.String({
			description:
				"Folder the run works in; defaults to this session's project. Pass an empty " +
				"string for no project.",
		}),
	),
	permissionMode: Type.Optional(
		Type.Union(
			AUTOMATION_PERMISSIONS.map((mode) => Type.Literal(mode)),
			{
				description:
					"readOnly (default) or fullAccess. fullAccess runs commands and edits files " +
					"without asking — only when the user explicitly asked for it.",
			},
		),
	),
	timeoutMin: Type.Optional(
		Type.Integer({
			minimum: 1,
			maximum: 240,
			description: "Stop the run after this many minutes (default 30)",
		}),
	),
});

/** Model-facing text for a draft the GUI refused before showing a dialog. */
function describeAutomationError(response) {
	const code = String(response?.error ?? "unknown");
	const notes = {
		invalidTitle: "Give it a title of 1–80 characters.",
		invalidPrompt: "The prompt must not be empty (30,000 bytes at most).",
		invalidInterval: "everyMinutes must be a whole number of at least 1.",
		invalidSchedule: "Set kind to interval, daily, weekly, or once.",
		invalidTime: "Use at: HH:mm for daily/weekly, or a future atLocal: YYYY-MM-DD HH:mm for once.",
		invalidWeekday: "weekday runs from 1 (Monday) to 7 (Sunday).",
		onceInPast: "Pick a time that is still in the future.",
		unknownProject: "Use one of availableProjects, or an empty string for no project.",
		invalidTimeout: "timeoutMin must be between 1 and 240.",
	};
	const parts = [`The automation was not created (${code}).`];
	if (notes[code]) parts.push(notes[code]);
	if (typeof response?.nowLocal === "string") {
		parts.push(`Current local time is ${response.nowLocal}.`);
	}
	if (Array.isArray(response?.availableProjects) && response.availableProjects.length > 0) {
		parts.push(`availableProjects: ${response.availableProjects.join(", ")}`);
	}
	return parts.join(" ");
}

function spawnDetached(cmd, args, onError) {
	try {
		const child = spawn(cmd, args, { stdio: "ignore", detached: true });
		child.on("error", (err) => {
			if (onError) onError(err);
		});
		child.unref();
		return true;
	} catch (err) {
		if (onError) onError(err);
		return false;
	}
}

/// Open `target` in a desktop editor and return a human-readable outcome.
/// VS Code when installed (resolved to its real exe — `code` is a .cmd shim
/// that either flashes a console or needs windowsHide, which would hide the
/// window), otherwise Notepad / macOS `open`, otherwise Explorer's default
/// handler. Every `spawn` attaches an `error` listener so a missing binary
/// (e.g. `code` absent from macOS GUI PATH) can never crash the shared daemon.
function openInEditor(target) {
	if (!existsSync(target)) {
		return `not found: ${target}`;
	}
	if (process.platform === "win32") {
		try {
			const where = spawnSync("cmd", ["/c", "where", "code"], {
				encoding: "utf8",
				windowsHide: true,
			});
			if (where.status === 0) {
				const shim = (where.stdout ?? "").split(/\r?\n/).find((l) => l.trim());
				if (shim) {
					const codeExe = join(dirname(dirname(shim.trim())), "Code.exe");
					if (existsSync(codeExe)) {
						spawnDetached(codeExe, [target], () => {
							spawnDetached("notepad.exe", [target]);
						});
						return `opening ${target} in VS Code`;
					}
				}
			}
		} catch {
			// fall through to Notepad
		}
		spawnDetached("notepad.exe", [target]);
		return `opening ${target} in Notepad`;
	}
	if (process.platform === "darwin") {
		spawnDetached("code", [target], () => {
			spawnDetached("open", [target]);
		});
		return `opening ${target} in editor`;
	}
	spawnDetached("code", [target], () => {
		spawnDetached("xdg-open", [target]);
	});
	return `opening ${target} in editor`;
}

/** @returns {import("@earendil-works/pi-coding-agent").ExtensionFactory} */
export default function tauExtension(pi) {
	pi.registerTool({
		name: "tau_open_in_editor",
		label: "Open in Editor",
		description:
			"Open a file in the user's desktop editor (VS Code when installed, otherwise Notepad). " +
			"Use after editing or inspecting a file when the user may want to see it in a real editor.",
		promptSnippet: "Open a file in the user's desktop editor",
		promptGuidelines: [
			"Use tau_open_in_editor when the user asks to open, show or review a file in their editor.",
		],
		parameters: OPEN_PARAMS,
		async execute(_toolCallId, params) {
			const text = openInEditor(String(params.path ?? ""));
			return {
				content: [{ type: "text", text }],
				details: { tool: "tau_open_in_editor", path: params.path },
			};
		},
	});

	// Task-list surface for the GUI: the Tau frontend parses `todo_write` tool
	// call args out of the live stream (full-replace protocol, TodoWrite-style)
	// and renders them in a floating task panel, so execute itself is a no-op.
	pi.registerTool({
		name: "todo_write",
		label: "Update Task List",
		description:
			"Write the session task list shown to the user. Each call REPLACES the whole list, " +
			"so always send every task with its current status, not just the changed one. " +
			"Mark tasks in_progress just before starting them and completed immediately when done.",
		promptSnippet: "Maintain the visible task list",
		promptGuidelines: [
			"Use todo_write to track multi-step work: one call when planning (all pending), " +
				"then a call each time a task starts or finishes. Never remove finished tasks; " +
				"mark them completed. Skip the tool for single-step requests.",
		],
		parameters: TODO_PARAMS,
		async execute(_toolCallId, params) {
			const todos = Array.isArray(params.todos) ? params.todos : [];
			const done = todos.filter((t) => t?.status === "completed").length;
			return {
				content: [{ type: "text", text: `Task list updated: ${done}/${todos.length} completed.` }],
				details: { tool: "todo_write", total: todos.length, completed: done },
			};
		},
	});

	// Turn a procedure from this conversation into a scheduled automation.
	// Nothing is ever created silently: the GUI shows the whole draft and
	// only writes it after the user confirms (the write itself goes through
	// the same automation_upsert path as the Automations panel, so the two
	// cannot drift). A draft the GUI rejects comes back as an error result
	// without any dialog, so the model can correct it.
	pi.registerTool({
		name: "tau_create_automation",
		label: "Create Automation",
		description:
			"Schedule a prompt to run unattended in Tau, on a recurring or one-time schedule. " +
			"The user must confirm the automation in a dialog before it is created. Use it when " +
			"the user asks to run something regularly, automatically, or at a set time — including " +
			"turning a procedure from this conversation into a scheduled task.",
		promptSnippet: "Turn a procedure into a scheduled automation",
		promptGuidelines: [
			"Use tau_create_automation only when the user asks to schedule recurring or delayed work. " +
				"Never schedule a task the user did not ask for.",
			"The prompt runs later in a fresh session that cannot see this conversation: write " +
				"stand-alone instructions with every file path, step, and constraint spelled out.",
			"Default to readOnly. Use fullAccess only when the user explicitly asked for the " +
				"automation to change files or run commands.",
		],
		parameters: AUTOMATION_PARAMS,
		// One dialog at a time: a second call must not replace the pending one.
		executionMode: "sequential",
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const details = { tool: "tau_create_automation", created: false };
			const ui = ctx?.ui;
			if (typeof ui?.createAutomation !== "function") {
				return {
					content: [
						{
							type: "text",
							text: "This session cannot show a confirmation dialog, so it cannot create automations.",
						},
					],
					details,
					isError: true,
				};
			}
			const draft = {
				title: String(params.title ?? ""),
				prompt: String(params.prompt ?? ""),
				schedule: params.schedule ?? {},
				project:
					typeof params.project === "string" ? params.project.trim() : String(ctx.cwd ?? ""),
				permissionMode: params.permissionMode === "fullAccess" ? "fullAccess" : "readOnly",
				timeoutMin: params.timeoutMin,
			};
			const response = await ui.createAutomation(draft);
			if (response?.confirmed === true) {
				const title = String(response.title ?? draft.title);
				return {
					content: [
						{
							type: "text",
							text:
								`Created the automation "${title}". It is enabled and will run unattended on ` +
								"its schedule; the user can change or disable it in the Automations panel.",
						},
					],
					details: { ...details, created: true, automationId: response.automationId ?? null },
				};
			}
			// `cancelled` also covers unattended runs: the runner denies every
			// dialog, so an automation can never schedule another one.
			const text = response?.error
				? describeAutomationError(response)
				: "The user dismissed the dialog, so nothing was created. Do not ask again unless they bring it up.";
			return { content: [{ type: "text", text }], details, isError: true };
		},
	});
}
