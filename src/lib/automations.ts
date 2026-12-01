import type { Language, MessageCatalog } from "../i18n";
import { sessionPathKey } from "../platform";
import type {
	Automation,
	AutomationInput,
	AutomationRun,
	AutomationSchedule,
} from "../pi";

export type {
	Automation,
	AutomationInput,
	AutomationMissed,
	AutomationPermission,
	AutomationRun,
	AutomationRunStatus,
	AutomationSchedule,
} from "../pi";

/**
 * One row of the sidebar/composer badge map: sessions produced by an
 * automation carry its title (the session's own title is the prompt prefix)
 * and whether it is still running (rows are not openable mid-run).
 */
export interface AutomationBadge {
	title: string;
	running: boolean;
}

/** Build the session-path → badge map the sidebar and chat area consume. */
export function buildBadgeMap(snapshot: {
	automations: Automation[];
	runs: AutomationRun[];
}): Record<string, AutomationBadge> {
	const byAutomation = new Map(snapshot.automations.map((a) => [a.id, a]));
	const map: Record<string, AutomationBadge> = {};
	// Newest run wins per session file.
	const runs = [...snapshot.runs].sort((a, b) => b.startedAt - a.startedAt);
	for (const run of runs) {
		if (!run.sessionFile) continue;
		const key = sessionPathKey(run.sessionFile);
		if (map[key]) continue;
		const automation = byAutomation.get(run.automationId);
		if (!automation) continue;
		map[key] = { title: automation.title, running: run.status === "running" };
	}
	return map;
}

/** Look up an automation badge normalizing Windows path casing/separators. */
export function getAutomationBadge(
	badges: Record<string, AutomationBadge>,
	path: string | null | undefined,
): AutomationBadge | undefined {
	if (!path) return undefined;
	return badges[sessionPathKey(path)] ?? badges[path];
}

const WEEKDAY_KEYS = [
	"weekdayMon",
	"weekdayTue",
	"weekdayWed",
	"weekdayThu",
	"weekdayFri",
	"weekdaySat",
	"weekdaySun",
] as const;

function weekdayLabel(t: MessageCatalog, weekday: number): string {
	const key = WEEKDAY_KEYS[weekday - 1];
	return key ? (t.automations[key] as string) : String(weekday);
}

function pad(n: number): string {
	return String(n).padStart(2, "0");
}

/** "每隔 30 分钟" / "每天 09:00" / "每周一 09:00" / "2026/12/03 09:00" */
export function scheduleSummary(
	schedule: AutomationSchedule,
	t: MessageCatalog,
): string {
	switch (schedule.kind) {
		case "interval":
			return t.automations.sumInterval.replace(
				"{n}",
				String(schedule.everyMinutes),
			);
		case "daily":
			return t.automations.sumDaily.replace("{time}", schedule.at);
		case "weekly":
			return t.automations.sumWeekly
				.replace("{day}", weekdayLabel(t, schedule.weekday))
				.replace("{time}", schedule.at);
		case "once": {
			const d = new Date(schedule.atMs);
			return t.automations.sumOnce
				.replace(
					"{date}",
					`${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}`,
				)
				.replace("{time}", `${pad(d.getHours())}:${pad(d.getMinutes())}`);
		}
	}
}

function isSameDay(a: Date, b: Date): boolean {
	return (
		a.getFullYear() === b.getFullYear() &&
		a.getMonth() === b.getMonth() &&
		a.getDate() === b.getDate()
	);
}

/** Friendly next-run line ("今天 09:00" / "明天 09:00" / "12月3日 09:00"); empty when unscheduled. */
export function formatNextRun(
	nextRunAt: number | null,
	lang: Language,
	nowMs = Date.now(),
): string {
	if (!nextRunAt) return "";
	const d = new Date(nextRunAt);
	const now = new Date(nowMs);
	const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
	const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
	if (isSameDay(d, now)) {
		return lang === "zh" ? `今天 ${time}` : `Today ${time}`;
	}
	if (isSameDay(d, tomorrow)) {
		return lang === "zh" ? `明天 ${time}` : `Tomorrow ${time}`;
	}
	const month = d.getMonth() + 1;
	const day = d.getDate();
	return lang === "zh" ? `${month}月${day}日 ${time}` : `${month}/${day} ${time}`;
}

/** Compact run timestamp ("12/01 09:00"). */
export function formatRunTime(ms: number, lang: Language): string {
	const d = new Date(ms);
	const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
	if (lang === "zh") {
		return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${time}`;
	}
	return `${pad(d.getMonth() + 1)}/${pad(d.getDate())} ${time}`;
}

/** Human duration for a finished run; empty string while running. */
export function formatDuration(
	startedAt: number,
	endedAt: number | null,
	lang: Language,
): string {
	if (endedAt == null || endedAt < startedAt) return "";
	const totalSec = Math.max(1, Math.round((endedAt - startedAt) / 1000));
	if (totalSec < 60) {
		return lang === "zh" ? `${totalSec}秒` : `${totalSec}s`;
	}
	const mins = Math.floor(totalSec / 60);
	const secs = totalSec % 60;
	if (mins < 60) {
		return lang === "zh"
			? secs > 0
				? `${mins}分${secs}秒`
				: `${mins}分钟`
			: secs > 0
				? `${mins}m ${secs}s`
				: `${mins}m`;
	}
	const hours = Math.floor(mins / 60);
	const remMin = mins % 60;
	return lang === "zh"
		? remMin > 0
			? `${hours}小时${remMin}分`
			: `${hours}小时`
		: remMin > 0
			? `${hours}h ${remMin}m`
			: `${hours}h`;
}

export function runStatusLabel(
	status: AutomationRun["status"],
	t: MessageCatalog,
): string {
	switch (status) {
		case "running":
			return t.automations.statusRunning;
		case "ok":
			return t.automations.statusOk;
		case "failed":
			return t.automations.statusFailed;
		case "interrupted":
			return t.automations.statusInterrupted;
	}
}

/** Rust returns stable validation codes; map them to localized copy. */
export function upsertErrorMessage(error: string, t: MessageCatalog): string {
	switch (error) {
		case "invalidTitle":
			return t.automations.nameRequired;
		case "invalidPrompt":
			return t.automations.promptRequired;
		case "invalidInterval":
			return t.automations.invalidInterval;
		case "invalidTime":
			return t.automations.invalidTime;
		case "invalidWeekday":
			return t.automations.invalidWeekday;
		case "invalidPermission":
			return t.automations.invalidPermission;
		case "invalidTimeout":
			return t.automations.invalidTimeout;
		case "onceInPast":
			return t.automations.onceInPast;
		case "maxRunsReached":
			return t.automations.maxRunsReached;
		case "automationAlreadyRunning":
			return t.automations.alreadyRunning;
		case "automationBusy":
			return t.automations.busy;
		default:
			return error;
	}
}

/** Client-side mirror of the backend's validation, for inline form errors. */
export function validateInput(
	input: AutomationInput,
	nowMs = Date.now(),
	allowPastOnce = false,
): string | null {
	if (!input.title.trim()) return "nameRequired";
	if (!input.prompt.trim()) return "promptRequired";
	if (!Number.isFinite(input.timeoutMin) || input.timeoutMin < 1 || input.timeoutMin > 240) {
		return "invalidTimeout";
	}
	switch (input.schedule.kind) {
		case "interval":
			if (!Number.isFinite(input.schedule.everyMinutes) || input.schedule.everyMinutes < 1) {
				return "invalidInterval";
			}
			break;
		case "daily":
			if (!/^\d{2}:\d{2}$/.test(input.schedule.at)) return "invalidTime";
			break;
		case "weekly":
			if (input.schedule.weekday < 1 || input.schedule.weekday > 7) return "invalidWeekday";
			if (!/^\d{2}:\d{2}$/.test(input.schedule.at)) return "invalidTime";
			break;
		case "once":
			if (!Number.isFinite(input.schedule.atMs) || input.schedule.atMs <= 0) {
				return "invalidTime";
			}
			if (!allowPastOnce && input.schedule.atMs <= nowMs) {
				return "onceInPast";
			}
			break;
	}
	return null;
}
