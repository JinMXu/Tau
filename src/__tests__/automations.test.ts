import { describe, expect, it, vi } from "vitest";
import {
	agentDraftToInput,
	buildBadgeMap,
	formatDuration,
	formatNextRun,
	formatRunTime,
	getAutomationBadge,
	scheduleSummary,
	upsertErrorMessage,
	validateInput,
} from "../lib/automations";
import type { Automation, AutomationRun } from "../pi";
import { getMessages } from "../i18n";
import { STORAGE_KEYS } from "../app-constants";
import { isWin, sessionPathKey } from "../platform";

const zh = getMessages("zh");

function automation(partial: Partial<Automation>): Automation {
	return {
		id: "auto_1",
		title: "周报",
		prompt: "写周报",
		project: null,
		schedule: { kind: "daily", at: "09:00" },
		enabled: true,
		permissionMode: "readOnly",
		model: null,
		timeoutMin: 30,
		maxRuns: null,
		missed: "skip",
		createdAt: 0,
		runCount: 0,
		lastRunAt: null,
		nextRunAt: null,
		lastStatus: null,
		...partial,
	};
}

function run(partial: Partial<AutomationRun>): AutomationRun {
	return {
		id: "run_1",
		automationId: "auto_1",
		automationTitle: "周报",
		startedAt: 0,
		endedAt: null,
		status: "running",
		sessionFile: null,
		error: null,
		summary: null,
		deniedPrompts: 0,
		...partial,
	};
}

describe("scheduleSummary", () => {
	it("renders every schedule kind in Chinese", () => {
		expect(
			scheduleSummary({ kind: "interval", everyMinutes: 30 }, zh),
		).toBe("每隔 30 分钟");
		expect(scheduleSummary({ kind: "daily", at: "09:00" }, zh)).toBe("每天 09:00");
		expect(
			scheduleSummary({ kind: "weekly", weekday: 1, at: "09:00" }, zh),
		).toBe("每周一 09:00");
		expect(
			scheduleSummary({ kind: "once", atMs: new Date(2026, 11, 3, 9, 30).getTime() }, zh),
		).toBe("2026/12/03 09:30");
	});
});

describe("formatNextRun", () => {
	it("formats today, tomorrow, and other dates in zh and en", () => {
		expect(formatNextRun(null, "zh")).toBe("");
		const nowMs = new Date(2026, 11, 1, 8, 0).getTime();
		const todayMs = new Date(2026, 11, 1, 9, 5).getTime();
		const tomorrowMs = new Date(2026, 11, 2, 14, 30).getTime();
		const laterMs = new Date(2026, 11, 5, 9, 5).getTime();

		expect(formatNextRun(todayMs, "zh", nowMs)).toBe("今天 09:05");
		expect(formatNextRun(todayMs, "en", nowMs)).toBe("Today 09:05");
		expect(formatNextRun(tomorrowMs, "zh", nowMs)).toBe("明天 14:30");
		expect(formatNextRun(tomorrowMs, "en", nowMs)).toBe("Tomorrow 14:30");
		expect(formatNextRun(laterMs, "zh", nowMs)).toBe("12月5日 09:05");
		expect(formatNextRun(laterMs, "en", nowMs)).toBe("12/5 09:05");
	});
});

describe("formatRunTime and formatDuration", () => {
	it("formats timestamps and durations concisely", () => {
		const start = new Date(2026, 11, 1, 9, 5).getTime();
		expect(formatRunTime(start, "zh")).toBe("12/01 09:05");
		expect(formatDuration(start, null, "zh")).toBe("");
		expect(formatDuration(start, start + 12_000, "zh")).toBe("12秒");
		expect(formatDuration(start, start + 12_000, "en")).toBe("12s");
		expect(formatDuration(start, start + 135_000, "zh")).toBe("2分15秒");
		expect(formatDuration(start, start + 135_000, "en")).toBe("2m 15s");
	});
});

describe("buildBadgeMap", () => {
	it("maps the newest run per session and flags running ones", () => {
		const path = isWin ? "C:\\Sessions\\one.jsonl" : "/s/one.jsonl";
		const snapshot = {
			automations: [automation({ id: "auto_1", title: "周报" })],
			runs: [
				run({
					id: "r2",
					status: "ok",
					sessionFile: path,
					startedAt: 200,
				}),
				run({
					id: "r3",
					status: "running",
					sessionFile: path,
					startedAt: 300,
				}),
				run({ id: "r4", status: "failed", sessionFile: null, startedAt: 400 }),
			],
		};
		const map = buildBadgeMap(snapshot);
		expect(Object.keys(map)).toEqual([sessionPathKey(path)]);
		expect(getAutomationBadge(map, path)).toEqual({ title: "周报", running: true });
		if (isWin) {
			expect(getAutomationBadge(map, "\\\\?\\c:/sessions/one.jsonl")).toEqual({
				title: "周报",
				running: true,
			});
		}
	});

	it("skips runs whose automation no longer exists", () => {
		const map = buildBadgeMap({ automations: [], runs: [run({ sessionFile: "/s/x" })] });
		expect(map).toEqual({});
	});
});

describe("validateInput", () => {
	const base = {
		id: null,
		title: "t",
		prompt: "p",
		project: null,
		permissionMode: "readOnly" as const,
		model: null,
		timeoutMin: 30,
		maxRuns: null,
		missed: "skip" as const,
	};

	it("requires a title, prompt, and valid timeout", () => {
		expect(validateInput({ ...base, title: " ", schedule: { kind: "daily", at: "09:00" } })).toBe(
			"nameRequired",
		);
		expect(validateInput({ ...base, prompt: "", schedule: { kind: "daily", at: "09:00" } })).toBe(
			"promptRequired",
		);
		expect(
			validateInput({ ...base, timeoutMin: 0, schedule: { kind: "daily", at: "09:00" } }),
		).toBe("invalidTimeout");
		expect(
			validateInput({ ...base, timeoutMin: 300, schedule: { kind: "daily", at: "09:00" } }),
		).toBe("invalidTimeout");
	});

	it("validates each schedule shape including past once times", () => {
		const nowMs = 1_000_000;
		expect(
			validateInput({ ...base, schedule: { kind: "interval", everyMinutes: 0 } }, nowMs),
		).toBe("invalidInterval");
		expect(validateInput({ ...base, schedule: { kind: "daily", at: "9:0" } }, nowMs)).toBe(
			"invalidTime",
		);
		expect(
			validateInput({ ...base, schedule: { kind: "weekly", weekday: 0, at: "09:00" } }, nowMs),
		).toBe("invalidWeekday");
		expect(
			validateInput({ ...base, schedule: { kind: "once", atMs: 0 } }, nowMs),
		).toBe("invalidTime");
		expect(
			validateInput({ ...base, schedule: { kind: "once", atMs: 500_000 } }, nowMs),
		).toBe("onceInPast");
		expect(
			validateInput({ ...base, schedule: { kind: "once", atMs: 500_000 } }, nowMs, true),
		).toBeNull();
		expect(
			validateInput({ ...base, schedule: { kind: "weekly", weekday: 3, at: "09:00" } }, nowMs),
		).toBeNull();
	});
});

describe("upsertErrorMessage", () => {
	it("maps new backend error codes to localized messages", () => {
		expect(upsertErrorMessage("maxRunsReached", zh)).toBe(zh.automations.maxRunsReached);
		expect(upsertErrorMessage("onceInPast", zh)).toBe(zh.automations.onceInPast);
		expect(upsertErrorMessage("automationAlreadyRunning", zh)).toBe(
			zh.automations.alreadyRunning,
		);
		expect(upsertErrorMessage("invalidTimeout", zh)).toBe(zh.automations.invalidTimeout);
		expect(upsertErrorMessage("unknownProject", zh)).toBe(zh.automations.unknownProject);
		expect(upsertErrorMessage("invalidSchedule", zh)).toBe(zh.automations.invalidSchedule);
	});
});

describe("agentDraftToInput", () => {
	const known = isWin ? ["C:\\work\\alpha", "C:\\work\\beta"] : ["/work/alpha", "/work/beta"];
	const nowMs = new Date(2026, 11, 4, 14, 0).getTime();
	type Options = Parameters<typeof agentDraftToInput>[1];
	const check = (draft: unknown, extra: Partial<Options> = {}) =>
		agentDraftToInput(draft, { knownProjects: known, nowMs, ...extra });
	const base = {
		title: "  晨报  ",
		prompt: " 汇总今天的 PR 并写进 notes/daily.md ",
		schedule: { kind: "daily", at: "09:00" },
		project: known[0],
	};

	it("turns a valid draft into input with safe defaults", () => {
		expect(check(base)).toEqual({
			input: {
				id: null,
				title: "晨报",
				prompt: "汇总今天的 PR 并写进 notes/daily.md",
				project: known[0],
				schedule: { kind: "daily", at: "09:00" },
				permissionMode: "readOnly",
				model: null,
				timeoutMin: 30,
				maxRuns: null,
				missed: "skip",
			},
		});
	});

	it("maps every schedule kind onto the tagged union", () => {
		expect(check({ ...base, schedule: { kind: "interval", everyMinutes: 45 } })).toMatchObject({
			input: { schedule: { kind: "interval", everyMinutes: 45 } },
		});
		expect(check({ ...base, schedule: { kind: "weekly", weekday: 7, at: "18:30" } })).toMatchObject(
			{ input: { schedule: { kind: "weekly", weekday: 7, at: "18:30" } } },
		);
		const atMs = new Date(2026, 11, 5, 9, 30).getTime();
		expect(
			check({ ...base, schedule: { kind: "once", atLocal: "2026-12-05 09:30" } }),
		).toMatchObject({ input: { schedule: { kind: "once", atMs } } });
		expect(check({ ...base, schedule: { kind: "once", atMs } })).toMatchObject({
			input: { schedule: { kind: "once", atMs } },
		});
	});

	it("stays read-only unless full access is spelled out", () => {
		expect(check({ ...base, permissionMode: "fullAccess", timeoutMin: 10 })).toMatchObject({
			input: { permissionMode: "fullAccess", timeoutMin: 10 },
		});
		expect(check({ ...base, permissionMode: "FULL_ACCESS" })).toMatchObject({
			input: { permissionMode: "readOnly" },
		});
	});

	it("rejects malformed drafts with the backend's error codes", () => {
		expect(check({ ...base, title: "   " })).toEqual({ error: "invalidTitle" });
		expect(check({ ...base, title: "x".repeat(81) })).toEqual({ error: "invalidTitle" });
		expect(check({ ...base, prompt: "" })).toEqual({ error: "invalidPrompt" });
		expect(check(null)).toEqual({ error: "invalidTitle" });
		expect(check({ ...base, schedule: { kind: "hourly" } })).toEqual({ error: "invalidSchedule" });
		expect(check({ ...base, schedule: { kind: "interval", everyMinutes: 0 } })).toEqual({
			error: "invalidInterval",
		});
		expect(check({ ...base, schedule: { kind: "daily", at: "9:00" } })).toEqual({
			error: "invalidTime",
		});
		expect(check({ ...base, schedule: { kind: "weekly", weekday: 8, at: "09:00" } })).toEqual({
			error: "invalidWeekday",
		});
		expect(check({ ...base, schedule: { kind: "once", atLocal: "2026-13-45 09:00" } })).toEqual({
			error: "invalidTime",
		});
		expect(check({ ...base, timeoutMin: 0 })).toEqual({ error: "invalidTimeout" });
	});

	it("reports the local clock for a one-time slot in the past", () => {
		expect(check({ ...base, schedule: { kind: "once", atLocal: "2026-12-01 09:00" } })).toEqual({
			error: "onceInPast",
			nowLocal: "2026-12-04 14:00",
		});
	});

	it("only accepts projects Tau knows or the asking session's own folder", () => {
		const other = isWin ? "D:\\elsewhere" : "/elsewhere";
		expect(check({ ...base, project: other })).toEqual({
			error: "unknownProject",
			availableProjects: known,
		});
		expect(check({ ...base, project: other }, { sessionWorkspace: other })).toMatchObject({
			input: { project: other },
		});
		// A missing project means "no project"; an unknown one is an error.
		expect(check({ ...base, project: "" })).toMatchObject({ input: { project: null } });
		expect(check({ ...base, project: undefined })).toMatchObject({ input: { project: null } });
	});

	it("maps the no-project directory to no project", async () => {
		const dir = isWin ? "C:\\Users\\me\\.tau\\no-project" : "/home/me/.tau/no-project";
		const store = new Map<string, string>([[STORAGE_KEYS.noProjectDir, dir]]);
		vi.stubGlobal("localStorage", {
			getItem: (key: string) => store.get(key) ?? null,
			setItem: (key: string, value: string) => void store.set(key, value),
			removeItem: (key: string) => void store.delete(key),
		});
		// The directory is cached when the module loads, so re-import it.
		vi.resetModules();
		try {
			const fresh = await import("../lib/automations");
			const result = fresh.agentDraftToInput(
				{ ...base, project: dir },
				{ knownProjects: [], nowMs },
			);
			expect(result).toMatchObject({ input: { project: null } });
		} finally {
			vi.unstubAllGlobals();
		}
	});
});
