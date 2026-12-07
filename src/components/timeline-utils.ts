import type { MessageCatalog } from "../i18n";
import type { GroupEntry } from "./chat-rows";
import { computeLineDiff } from "./message-utils";

const MAX_INLINE_DIFF_CHARS = 60_000;

/**
 * Strip workspace prefix from an absolute path and split the remainder into
 * dim directory prefix + emphasized filename (`dir` + `base`), preserving the
 * original full path for tooltips.
 */
export function formatRelativePath(
	rawPath: string,
	workspace?: string | null,
): { full: string; display: string; dir: string; base: string } {
	const full = rawPath.trim();
	const normFull = full.replace(/\\/g, "/");
	let display = normFull;

	if (workspace) {
		const normWs = workspace.trim().replace(/\\/g, "/").replace(/\/+$/, "");
		if (normWs.length > 0) {
			const isWinPath = /^[a-zA-Z]:\//.test(normWs);
			const prefix = `${normWs}/`;
			const matchesPrefix = isWinPath
				? normFull.toLowerCase().startsWith(prefix.toLowerCase())
				: normFull.startsWith(prefix);
			if (matchesPrefix) {
				display = normFull.slice(prefix.length);
			} else if (isWinPath ? normFull.toLowerCase() === normWs.toLowerCase() : normFull === normWs) {
				display = ".";
			}
		}
	}

	const slash = display.lastIndexOf("/");
	if (slash === -1) {
		return { full, display, dir: "", base: display };
	}
	return {
		full,
		display,
		dir: display.slice(0, slash + 1),
		base: display.slice(slash + 1),
	};
}

/**
 * Normalize adjacent bold headings emitted without line breaks across streamed
 * thinking chunks (e.g. `**Inspecting files****Reading code**` or `**Title**Body`).
 */
export function normalizeThoughtText(text: string): string {
	return text
		.replace(/\*\*([^*\n]+)\*\*\s*(?=\*\*)/g, "**$1**\n")
		.replace(/\*\*([^*\n]+)\*\*(?=\S)/g, "**$1**\n");
}

/**
 * Extract a concise, single-line preview of a reasoning block by normalizing
 * concatenated bold headings, stripping markdown markers, and truncating cleanly.
 */
export function extractThoughtSummary(text: string, maxLen = 110): string {
	const trimmed = normalizeThoughtText(text).trim();
	if (!trimmed) return "";
	const lines = trimmed.split(/\r?\n/);
	let chosen = "";
	for (const rawLine of lines) {
		const cleaned = rawLine
			.trim()
			.replace(/^(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)/, "")
			.replace(/\*\*(.*?)\*\*/g, "$1")
			.replace(/__(.*?)__/g, "$1")
			.replace(/`([^`]+)`/g, "$1")
			.replace(/\s+/g, " ")
			.trim();
		if (cleaned) {
			chosen = cleaned;
			break;
		}
	}
	if (!chosen) return "";
	if (chosen.length <= maxLen) return chosen;
	return `${chosen.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

const DEFAULT_VERBS = {
	read: "Read",
	edit: "Edit",
	write: "Write",
	bash: "Run",
	search: "Search",
	explore: "Explore",
	todo: "Update todos",
};

/** Localized concise timeline verb for a tool name (e.g. read -> 读取 / Read). */
export function toolVerb(name: string, _running: boolean, t?: MessageCatalog): string {
	const key = name.toLowerCase();
	const verbs =
		(t?.chat as { toolVerbs?: typeof DEFAULT_VERBS } | undefined)?.toolVerbs ?? DEFAULT_VERBS;
	if (key === "read") return verbs.read;
	if (key === "edit" || key.includes("apply") || key.includes("patch")) return verbs.edit;
	if (key === "write") return verbs.write;
	if (/^bash$|^command$|^exec$|^shell$|^cmd$/.test(key)) return verbs.bash;
	if (/^todo(?:_?write)?$|^update_?todos?$/.test(key)) return verbs.todo;
	if (key.startsWith("grep") || key.startsWith("search")) return verbs.search;
	if (key.startsWith("ls") || key.startsWith("glob") || key.startsWith("find") || key.startsWith("tree")) {
		return verbs.explore;
	}
	return name
		.split("_")
		.map((part) => (part ? part.charAt(0).toUpperCase() + part.slice(1) : ""))
		.join(" ");
}

function countDiffPair(oldText: string, newText: string): { added: number; removed: number } | null {
	if (oldText.length + newText.length > MAX_INLINE_DIFF_CHARS) return null;
	const lines = computeLineDiff(oldText, newText);
	let added = 0;
	let removed = 0;
	for (const l of lines) {
		if (l.type === "add") added += 1;
		else if (l.type === "del") removed += 1;
	}
	return added > 0 || removed > 0 ? { added, removed } : null;
}

/** Compact `+N -M` line delta derived from valid JSON args of edit/write calls. */
export function extractToolEditDiffCounts(
	name: string,
	args: string,
): { added: number; removed: number } | null {
	if (!args || args === "{}" || args.length > MAX_INLINE_DIFF_CHARS * 2) return null;
	const key = name.toLowerCase();
	let parsed: Record<string, unknown>;
	try {
		parsed = JSON.parse(args) as Record<string, unknown>;
	} catch {
		return null;
	}

	if (key === "edit" || key.includes("apply") || key.includes("patch")) {
		if (Array.isArray(parsed.edits)) {
			let added = 0;
			let removed = 0;
			for (const item of parsed.edits) {
				if (!item || typeof item !== "object") continue;
				const rec = item as Record<string, unknown>;
				const oldStr = typeof rec.oldText === "string" ? rec.oldText : rec.old_string;
				const newStr = typeof rec.newText === "string" ? rec.newText : rec.new_string;
				if (typeof oldStr !== "string" || typeof newStr !== "string") continue;
				const delta = countDiffPair(oldStr, newStr);
				if (!delta) return null;
				added += delta.added;
				removed += delta.removed;
			}
			return added > 0 || removed > 0 ? { added, removed } : null;
		}
		const oldStr = typeof parsed.oldText === "string" ? parsed.oldText : parsed.old_string;
		const newStr = typeof parsed.newText === "string" ? parsed.newText : parsed.new_string;
		if (typeof oldStr === "string" && typeof newStr === "string") {
			return countDiffPair(oldStr, newStr);
		}
		return null;
	}

	if (key === "write" && typeof parsed.content === "string") {
		if (parsed.content.length > MAX_INLINE_DIFF_CHARS) return null;
		const lines = parsed.content.split(/\r?\n/);
		const added = lines.length > 0 && lines[lines.length - 1] === "" ? lines.length - 1 : lines.length;
		return added > 0 ? { added, removed: 0 } : null;
	}

	return null;
}

export type TimelineNode =
	| { kind: "thinking"; id: string; entry: GroupEntry; summary: string }
	| { kind: "tool"; id: string; entry: GroupEntry }
	| { kind: "read-batch"; id: string; entries: GroupEntry[] };

function isCoalescibleRead(entry: GroupEntry): boolean {
	if (entry.kind !== "tool" || entry.running) return false;
	if (entry.block?.error || entry.result?.error) return false;
	return entry.block?.name.toLowerCase() === "read";
}

/**
 * Shape raw chronological MetaGroup entries into clean timeline nodes:
 * - Drops whitespace-only settled thinking stubs.
 * - Coalesces >= 2 consecutive settled, error-free `read` calls into a compact
 *   `read-batch` row while preserving active, errored, or interleaved steps.
 */
export function groupTimelineSteps(entries: GroupEntry[]): TimelineNode[] {
	const nodes: TimelineNode[] = [];
	let readRun: GroupEntry[] = [];

	const flushReads = () => {
		if (readRun.length === 0) return;
		if (readRun.length === 1) {
			const single = readRun[0];
			nodes.push({
				kind: "tool",
				id: `tool:${single.msgId}:${single.blockIndex}`,
				entry: single,
			});
		} else {
			const first = readRun[0];
			nodes.push({
				kind: "read-batch",
				id: `batch:${first.msgId}:${first.blockIndex}`,
				entries: readRun,
			});
		}
		readRun = [];
	};

	for (const entry of entries) {
		if (entry.kind === "thinking") {
			const text = entry.text ?? "";
			if (!entry.running && !text.trim()) {
				continue;
			}
			flushReads();
			nodes.push({
				kind: "thinking",
				id: `think:${entry.msgId}:${entry.blockIndex}`,
				entry,
				summary: extractThoughtSummary(text),
			});
			continue;
		}

		if (isCoalescibleRead(entry)) {
			readRun.push(entry);
			continue;
		}

		flushReads();
		nodes.push({
			kind: "tool",
			id: `tool:${entry.msgId}:${entry.blockIndex}`,
			entry,
		});
	}
	flushReads();
	return nodes;
}
