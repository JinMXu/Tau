import type { Block, ChatMessage } from "../chat-types";
import { computeLineDiff, searchMessages, type DiffLine } from "./message-utils";

/**
 * Chat row derivation (pure): messages → render rows for MessageList.
 * Port of the "grouping brain" from the Percho desktop UI:
 *
 * - An assistant message's thinking + tool blocks fold into a MetaGroup row;
 *   the first text block closes the group and renders as its own message row
 *   (text is the boundary). This is what turns a noisy stream of thinking /
 *   tool cards into one collapsible "Worked" line with category stats.
 * - A turn-diff row is emitted at each turn boundary (the next user message):
 *   timer + "modified N files +X −Y" derived from edit/write tool calls.
 * - Everything is derived, zero storage: history replays and live streams
 *   pass through the same code path.
 */

export type ToolBlockT = Extract<Block, { kind: "tool" }>;

/** Per-message attachment view (tool result message → its call). */
export interface MessageItem {
	msg: ChatMessage;
	attached: Map<number, ToolBlockT>;
	attachedStreaming: Map<number, boolean>;
	consumed: Set<number>;
}

/** One folded entry inside a meta group. */
export interface GroupEntry {
	kind: "thinking" | "tool";
	msgId: number;
	blockIndex: number;
	/** thinking text (kind: thinking). */
	text?: string;
	/** tool call block (kind: tool). */
	block?: ToolBlockT;
	result?: ToolBlockT | null;
	resultStreaming: boolean;
	running: boolean;
}

export type ChatRow =
	| {
			kind: "group";
			key: string;
			entries: GroupEntry[];
			/** The group the agent is currently working in (orb + preview + dots). */
			live: boolean;
	  }
	| {
			kind: "msg";
			key: string;
			item: MessageItem;
			/** Block indices lifted into a meta group (skipped by the row). */
			skip: Set<number>;
			/** When the message was split into text segments (text → tool → text),
			 * only these text blocks render on THIS row. */
			textAllow?: Set<number>;
			/** The last row of a message: carries the streaming cursor + error. */
			last: boolean;
	  }
	| {
			kind: "turn";
			key: string;
			changes: TurnChanges | null;
			startedAt: number | null;
			endedAt: number | null;
			/** The turn in flight right now — timer ticks live. */
			live: boolean;
			/** Chip that just appeared while the user watched (turn-end pop). */
			entering: boolean;
	  };

// ---------------------------------------------------------------------------
// Numbered diff (double-gutter rendering for the diff sidebar)
// ---------------------------------------------------------------------------

export interface NumDiffLine {
	kind: "ctx" | "add" | "del";
	text: string;
	oldNo: number | null;
	newNo: number | null;
}

/** Assign old/new line numbers to a plain +/- diff (ctx: both advance). */
export function numberDiff(lines: DiffLine[]): NumDiffLine[] {
	let oldNo = 1;
	let newNo = 1;
	return lines.map((l) => {
		if (l.type === "add")
			return { kind: "add" as const, text: l.text, oldNo: null, newNo: newNo++ };
		if (l.type === "del")
			return { kind: "del" as const, text: l.text, oldNo: oldNo++, newNo: null };
		return { kind: "ctx" as const, text: l.text, oldNo: oldNo++, newNo: newNo++ };
	});
}

// ---------------------------------------------------------------------------
// Turn file changes (edit/write tool calls → per-turn per-file diffs)
// ---------------------------------------------------------------------------

export interface TurnFileChange {
	path: string;
	added: number;
	removed: number;
	/** One section per tool call touching the file (rendered with separators). */
	sections: NumDiffLine[][];
}

export interface TurnChanges {
	turnIndex: number;
	files: TurnFileChange[];
	totalAdded: number;
	totalRemoved: number;
}

/** Parse one tool call's args into { path, numbered diff lines }; null otherwise. */
function fileChangeFromArgs(
	name: string,
	args: string,
): { path: string; lines: NumDiffLine[]; added: number; removed: number } | null {
	let parsed: Record<string, unknown>;
	try {
		parsed = JSON.parse(args) as Record<string, unknown>;
	} catch {
		return null; // args may be partial while streaming
	}
	const path =
		typeof parsed.path === "string"
			? parsed.path
			: typeof parsed.file_path === "string"
				? parsed.file_path
				: null;
	if (!path) return null;
	const key = name.toLowerCase();

	if (key === "edit" || key.includes("apply") || key.includes("patch")) {
		const { edits, oldText, newText, old_string, new_string } = parsed;
		const lines: NumDiffLine[] = [];
		if (Array.isArray(edits)) {
			for (const item of edits) {
				if (!item || typeof item !== "object") continue;
				const rec = item as Record<string, unknown>;
				const o = rec.oldText ?? rec.old_string;
				const n = rec.newText ?? rec.new_string;
				if (typeof o === "string" && typeof n === "string") {
					lines.push(...numberDiff(computeLineDiff(o, n)));
				}
			}
		} else {
			// Single replacement: pi sends { oldText, newText }; other tools
			// spell it { old_string, new_string }.
			const o = oldText ?? old_string;
			const n = newText ?? new_string;
			if (typeof o === "string" && typeof n === "string") {
				lines.push(...numberDiff(computeLineDiff(o, n)));
			}
		}
		if (lines.length === 0) return null;
		return { path, lines, added: count(lines, "add"), removed: count(lines, "del") };
	}

	if (key === "write") {
		// Full-file write: every line counts as added.
		const content = typeof parsed.content === "string" ? parsed.content : null;
		if (content === null || typeof parsed.command === "string") return null;
		const lines: NumDiffLine[] = content
			.replace(/\n$/, "")
			.split("\n")
			.map((text, i) => ({ kind: "add" as const, text, oldNo: null, newNo: i + 1 }));
		if (lines.length === 0) return null;
		return { path, lines, added: lines.length, removed: 0 };
	}

	return null;
}

function count(lines: NumDiffLine[], kind: "add" | "del"): number {
	let n = 0;
	for (const l of lines) if (l.kind === kind) n++;
	return n;
}

// Parsed file changes per tool CALL: deriveTurnChanges re-runs on every
// streamed delta, and a committed call's args never change, so the cache turns
// the repeated JSON.parse + LCS work into map hits — only the in-flight call
// re-parses while its args grow.
//
// Keyed on the block OBJECT rather than a `name + args` string: blocks are
// replaced immutably on every delta (flushDeltas / toolcall_end always build
// fresh objects), so a committed block is a permanent hit. Building the old
// string key cost O(total accumulated tool-arg bytes) per derive — i.e. once
// per streamed frame, megabytes per second on a session with large edits.
// A WeakMap needs no eviction: a block that stops being referenced is
// collected together with its entry.
const fileChangeCache = new WeakMap<ToolBlockT, ReturnType<typeof fileChangeFromArgs>>();

function cachedFileChangeFromArgs(block: ToolBlockT): ReturnType<typeof fileChangeFromArgs> {
	const hit = fileChangeCache.get(block);
	if (hit !== undefined) return hit;
	const parsed = fileChangeFromArgs(block.name, block.args);
	fileChangeCache.set(block, parsed);
	return parsed;
}

/**
 * Per-turn file changes derived from edit/write tool calls. Turn boundary =
 * user message (same rule as the row builder). Messages before the first
 * user message belong to turn 0.
 */
export function deriveTurnChanges(messages: ChatMessage[]): TurnChanges[] {
	const turns: TurnChanges[] = [];
	let turnIndex = -1;
	let current: TurnChanges | null = null;
	const flush = () => {
		if (current && current.files.length > 0) turns.push(current);
		current = null;
	};
	for (const msg of messages) {
		if (msg.role === "user") {
			flush();
			turnIndex++;
			current = { turnIndex, files: [], totalAdded: 0, totalRemoved: 0 };
			continue;
		}
		if (turnIndex < 0 || !current) continue;
		if (msg.role !== "assistant") continue;
		for (const b of msg.blocks) {
			if (b.kind !== "tool" || b.result) continue;
			const change = cachedFileChangeFromArgs(b);
			if (!change) continue;
			let file = current.files.find((f) => f.path === change.path);
			if (!file) {
				file = { path: change.path, added: 0, removed: 0, sections: [] };
				current.files.push(file);
			}
			file.sections.push(change.lines);
			file.added += change.added;
			file.removed += change.removed;
			current.totalAdded += change.added;
			current.totalRemoved += change.removed;
		}
	}
	flush();
	return turns;
}

export interface TurnTiming {
	startedAt: number | null;
	endedAt: number | null;
}

/**
 * Per-turn wall-clock timing from message timestamps: startedAt = the user
 * message time, endedAt = the newest timestamp inside the turn. History
 * turns settle; the live turn's endedAt stays null (timer ticks from
 * startedAt — or from the caller-provided live anchor when the session's
 * messages carry no timestamps at all, e.g. mid-first-run).
 */
export function deriveTurnTimings(messages: ChatMessage[]): TurnTiming[] {
	const timings: TurnTiming[] = [];
	let startedAt: number | null = null;
	let endedAt: number | null = null;
	let open = false;
	const toMs = (ts?: string): number | null => {
		if (!ts) return null;
		const d = new Date(ts).getTime();
		return Number.isNaN(d) ? null : d;
	};
	const push = () => timings.push({ startedAt, endedAt });
	for (const msg of messages) {
		if (msg.role === "user") {
			if (open) push();
			startedAt = toMs(msg.timestamp);
			endedAt = null;
			open = true;
			continue;
		}
		if (!open) continue;
		const ts = toMs(msg.timestamp);
		if (ts !== null && (endedAt === null || ts > endedAt)) endedAt = ts;
	}
	if (open) push();
	return timings;
}

// ---------------------------------------------------------------------------
// Todo list extraction (todo tool calls → task list panel)
// ---------------------------------------------------------------------------

export interface TodoItem {
	content: string;
	status: "pending" | "in_progress" | "completed";
}

const TODO_STATUSES = new Set(["pending", "in_progress", "completed"]);

/**
 * One `todo` tool call's task list, or null when the call is not a todo tool /
 * carries unparseable (partial, streaming) args. Cached on the block object —
 * extractTodos re-runs on every streamed delta and a committed call's args
 * never change, so the repeated JSON.parse becomes a map hit.
 *
 * null and [] mean different things: null = "not a todo call, skip", [] =
 * "a todo call that cleared the list" (which still becomes the latest state).
 */
const todoCache = new WeakMap<ToolBlockT, TodoItem[] | null>();

function todosFromBlock(block: ToolBlockT): TodoItem[] | null {
	const cached = todoCache.get(block);
	if (cached !== undefined) return cached;
	let parsed: unknown;
	try {
		parsed = JSON.parse(block.args);
	} catch {
		todoCache.set(block, null);
		return null; // partial args while streaming
	}
	const todos = (parsed as { todos?: unknown } | null)?.todos;
	if (!Array.isArray(todos)) {
		todoCache.set(block, null);
		return null;
	}
	const items: TodoItem[] = [];
	for (const raw of todos) {
		if (!raw || typeof raw !== "object") continue;
		const rec = raw as Record<string, unknown>;
		if (typeof rec.content !== "string" || rec.content.length === 0) continue;
		if (typeof rec.status !== "string" || !TODO_STATUSES.has(rec.status)) continue;
		items.push({ content: rec.content, status: rec.status as TodoItem["status"] });
	}
	todoCache.set(block, items);
	return items;
}

/**
 * Latest valid `todo` tool call args → task list (full-replace protocol,
 * TodoWrite-style). Returns [] when the session never used the tool, so the
 * panel can hide itself. Accepts the common spellings ("todo", "todowrite",
 * "todo_write") and ignores partial/streaming args.
 */
export function extractTodos(messages: ChatMessage[]): TodoItem[] {
	let latest: TodoItem[] | null = null;
	for (const msg of messages) {
		if (msg.role !== "assistant") continue;
		for (const b of msg.blocks) {
			if (b.kind !== "tool" || b.result) continue;
			const key = b.name.toLowerCase();
			if (key !== "todo" && key !== "todowrite" && key !== "todo_write") continue;
			const items = todosFromBlock(b);
			if (items === null) continue;
			latest = items;
		}
	}
	return latest ?? [];
}

// ---------------------------------------------------------------------------
// Row builder
// ---------------------------------------------------------------------------

/** Tool call categories for the folded summary line (Percho-style). */
export type ToolCategory = "read" | "edit" | "explore" | "search" | "bash" | "subagent" | "other";

function categoryOf(toolName: string): ToolCategory {
	const key = toolName.toLowerCase();
	if (key === "read") return "read";
	if (key === "edit" || key === "write" || key.includes("apply") || key.includes("patch"))
		return "edit";
	if (
		key.startsWith("ls") ||
		key.startsWith("glob") ||
		key.startsWith("find") ||
		key.startsWith("tree")
	)
		return "explore";
	if (key.startsWith("grep") || key.startsWith("search")) return "search";
	if (key.startsWith("bash") || key.startsWith("exec") || key.startsWith("shell") || key === "cmd")
		return "bash";
	if (key.includes("subagent") || key.includes("agent")) return "subagent";
	return "other";
}

export interface SummarySegment {
	category: ToolCategory;
	/** Original tool name (other category only). */
	name?: string;
	count: number;
}

/** Category counts for the folded group summary line. */
export function summarizeCategories(entries: GroupEntry[]): SummarySegment[] {
	const order: ToolCategory[] = ["read", "edit", "explore", "search", "bash", "subagent"];
	const counts = new Map<string, number>();
	for (const e of entries) {
		if (e.kind !== "tool" || !e.block) continue;
		const cat = categoryOf(e.block.name);
		const key = cat === "other" ? `other:${e.block.name.toLowerCase()}` : cat;
		counts.set(key, (counts.get(key) ?? 0) + 1);
	}
	const segs: SummarySegment[] = [];
	for (const cat of order) {
		const n = counts.get(cat);
		if (n) segs.push({ category: cat, count: n });
	}
	for (const [key, n] of counts) {
		if (key.startsWith("other:")) segs.push({ category: "other", name: key.slice(6), count: n });
	}
	return segs;
}

/** Attachment pass (verbatim behaviour from the previous MessageList): attach
 * tool-result messages to the tool calls that produced them. */

/** One pass over a transcript, plus the tool calls still awaiting a result.
 *  Splitting the two lets a caller reuse the prefix result when only the
 *  in-flight message changed — see `extendAttachPass` and MessageList. */
export interface AttachPass {
	items: MessageItem[];
	/** Tool calls whose result message has not been seen yet. */
	pending: { item: MessageItem; index: number }[];
}

/** Attachment pass over a transcript. Exported for MessageList's incremental
 *  streaming path: the committed prefix pass is memoized and only the in-flight
 *  message is re-folded per delta. */
export function attachWithPending(messages: ChatMessage[]): AttachPass {
	const list: MessageItem[] = [];
	let pending: { item: MessageItem; index: number }[] = [];
	for (const msg of messages) {
		if (msg.role === "assistant") pending = [];
		const item: MessageItem = {
			msg,
			attached: new Map(),
			attachedStreaming: new Map(),
			consumed: new Set(),
		};
		if (msg.role === "tool") {
			msg.blocks.forEach((b, i) => {
				if (b.kind !== "tool") return;
				const slot = pending.shift();
				if (slot) {
					slot.item.attached.set(slot.index, b);
					slot.item.attachedStreaming.set(slot.index, msg.streaming);
					item.consumed.add(i);
				}
			});
			// Drop the message entirely once every block was attached.
			if (item.consumed.size < msg.blocks.length) list.push(item);
			continue;
		}
		list.push(item);
		if (msg.role === "assistant") {
			msg.blocks.forEach((b, i) => {
				if (b.kind === "tool" && !b.result) pending.push({ item, index: i });
			});
		}
	}
	return { items: list, pending };
}

export function attachToolResults(messages: ChatMessage[]): MessageItem[] {
	return attachWithPending(messages).items;
}

/**
 * Append the in-flight message to an already-computed prefix pass.
 *
 * The pass is a left fold with a single piece of carry-over state (`pending`),
 * so the prefix result is unchanged when only the tail message differs. Reusing
 * it keeps every committed `MessageItem` identity-stable across a stream, which
 * is what makes MessageRow's memo actually hit — a fresh `attachToolResults`
 * call allocated new items for the whole transcript on every delta.
 */
export function extendAttachPass(pass: AttachPass, stream: ChatMessage): AttachPass {
	// Shallow-clone items and copy-on-write any slot whose `attached` /
	// `attachedStreaming` map we mutate so we never corrupt the memoized
	// `committedPass` items or slots across concurrent renders.
	const items = [...pass.items];
	const itemClones = new Map<MessageItem, number>();
	items.forEach((it, idx) => itemClones.set(it, idx));
	const cloneSlotItem = (orig: MessageItem): MessageItem => {
		const idx = itemClones.get(orig);
		if (idx === undefined) return orig;
		const cloned: MessageItem = {
			...orig,
			attached: new Map(orig.attached),
			attachedStreaming: new Map(orig.attachedStreaming),
			consumed: new Set(orig.consumed),
		};
		items[idx] = cloned;
		itemClones.delete(orig);
		return cloned;
	};
	let pending = [...pass.pending];
	if (stream.role === "assistant") pending = [];
	const item: MessageItem = {
		msg: stream,
		attached: new Map(),
		attachedStreaming: new Map(),
		consumed: new Set(),
	};
	if (stream.role === "tool") {
		stream.blocks.forEach((b, i) => {
			if (b.kind !== "tool") return;
			const slot = pending.shift();
			if (slot) {
				const target = cloneSlotItem(slot.item);
				target.attached.set(slot.index, b);
				target.attachedStreaming.set(slot.index, stream.streaming);
				item.consumed.add(i);
			}
		});
		if (item.consumed.size < stream.blocks.length) {
			return { items: [...items, item], pending };
		}
		return { items, pending };
	}
	items.push(item);
	if (stream.role === "assistant") {
		stream.blocks.forEach((b, i) => {
			if (b.kind === "tool" && !b.result) pending.push({ item, index: i });
		});
	}
	return { items, pending };
}

/**
 * One assistant message's block layout: which indices fold into a meta group,
 * and how the rest split into [meta, text] segments in stream order.
 *
 * Cached on the message object because it is a pure function of `msg.blocks`
 * (plus the bypass flag) and `buildChatRows` re-runs on every streamed delta.
 * Reusing the Sets is what lets MessageRow's memo hit: freshly allocated
 * `skip`/`textAllow` Sets gave every row new prop identities on each frame, so
 * the whole transcript re-rendered per token even though nothing in it moved.
 *
 * Only the cheap, neighbour-independent parts are cached — the GroupEntry
 * objects carry the attached tool result and are rebuilt per pass.
 */
interface MessageLayout {
	/** Whether this layout was computed for a search-bypassed message. The
	 *  bypassed branch of buildChatRows renders every block inline and never
	 *  reads a layout, so in practice this is always false — the flag exists so
	 *  a future caller cannot silently reuse the wrong cached Sets. */
	bypassed: boolean;
	skip: Set<number>;
	/** One entry per segment: its text block indices, then its meta indices. */
	segments: { textIdx: number[]; meta: number[] }[];
	/** `textAllow` per segment — cached for the same reason as `skip`. */
	textAllow: Set<number>[];
	/** Index of the last segment that has text (carries the cursor + error). */
	lastTextSeg: number;
}

const layoutCache = new WeakMap<ChatMessage, MessageLayout>();

function layoutFor(msg: ChatMessage, bypassed: boolean): MessageLayout {
	const hit = layoutCache.get(msg);
	if (hit && hit.bypassed === bypassed) return hit;
	const skip = new Set<number>();
	const segments: { textIdx: number[]; meta: number[] }[] = [];
	let cur: { textIdx: number[]; meta: number[] } = { textIdx: [], meta: [] };
	const pushSeg = () => {
		if (cur.textIdx.length > 0 || cur.meta.length > 0) segments.push(cur);
	};
	msg.blocks.forEach((b, i) => {
		if (b.kind === "text") {
			// A text block closes the current meta segment…
			if (cur.meta.length > 0) {
				pushSeg();
				cur = { textIdx: [], meta: [] };
			}
			cur.textIdx.push(i);
			return;
		}
		skip.add(i);
		// …and a meta block after text opens a NEW segment (stream order).
		if (cur.textIdx.length > 0) {
			pushSeg();
			cur = { textIdx: [], meta: [] };
		}
		cur.meta.push(i);
	});
	pushSeg();
	let lastTextSeg = -1;
	segments.forEach((seg, si) => {
		if (seg.textIdx.length > 0) lastTextSeg = si;
	});
	const layout: MessageLayout = {
		bypassed,
		skip,
		segments,
		textAllow: segments.map((seg) => new Set(seg.textIdx)),
		lastTextSeg,
	};
	layoutCache.set(msg, layout);
	return layout;
}

/** Build one meta-group entry (rebuilt per pass: it carries the tool result,
 *  which comes from the following message and so cannot be cached on the call). */
function groupEntryFor(
	msg: ChatMessage,
	i: number,
	item: MessageItem,
	liveToolOutputs?: Record<string, string>,
): GroupEntry {
	const b = msg.blocks[i];
	if (b.kind === "thinking") {
		return {
			kind: "thinking",
			msgId: msg.id,
			blockIndex: i,
			text: b.text,
			result: null,
			resultStreaming: false,
			running: msg.streaming && i === msg.blocks.length - 1,
		};
	}
	// layoutFor only ever records non-text blocks as meta, so this is a tool
	// call; the guard keeps the type honest rather than asserting.
	if (b.kind !== "tool") {
		return {
			kind: "thinking",
			msgId: msg.id,
			blockIndex: i,
			text: "",
			result: null,
			resultStreaming: false,
			running: false,
		};
	}
	const attached = item.attached.get(i) ?? null;
	const livePartial =
		!b.result && !attached
			? ((b.id ? liveToolOutputs?.[b.id] : liveToolOutputs?.[b.name]) ?? b.partialResult)
			: undefined;
	const hasLivePartial = Boolean(livePartial);
	const result: ToolBlockT | null = b.result
		? b
		: (attached ??
			(hasLivePartial ? { kind: "tool", name: b.name, args: livePartial!, result: true } : null));
	const resultStreaming = (item.attachedStreaming.get(i) ?? false) || hasLivePartial;
	return {
		kind: "tool",
		msgId: msg.id,
		blockIndex: i,
		block: b,
		result,
		resultStreaming,
		running: (msg.streaming && i === msg.blocks.length - 1) || resultStreaming,
	};
}

/**
 * O(1) incremental extension of `deriveTurnTimings(messages)` when a new
 * in-flight `stream` message is appended. Returns the exact same reference
 * when `stream` carries no newer timestamp than the open turn.
 */
export function extendTurnTimings(
	committedTimings: TurnTiming[],
	stream: ChatMessage | null,
): TurnTiming[] {
	if (!stream) return committedTimings;
	const toMs = (ts?: string): number | null => {
		if (!ts) return null;
		const d = new Date(ts).getTime();
		return Number.isNaN(d) ? null : d;
	};
	const ts = toMs(stream.timestamp);
	if (stream.role === "user") {
		return [...committedTimings, { startedAt: ts, endedAt: null }];
	}
	if (committedTimings.length === 0) return committedTimings;
	const last = committedTimings[committedTimings.length - 1];
	if (ts === null || (last.endedAt !== null && ts <= last.endedAt)) {
		return committedTimings;
	}
	return [...committedTimings.slice(0, -1), { startedAt: last.startedAt, endedAt: ts }];
}

/** Shared empty `skip` for rows that fold nothing (user / orphan tool rows).
 *  Never mutated by any consumer, so sharing it keeps those rows' prop
 *  identities stable across the per-delta rebuilds. */
const EMPTY_SKIP: Set<number> = new Set();
const EMPTY_BYPASS_IDS: Set<number> = new Set();

export interface BuildChatRowsOptions {
	working: boolean;
	streaming: boolean;
	bypassIds?: Set<number>;
	turnChanges?: TurnChanges[];
	turnTimings?: TurnTiming[];
	/** The turn whose footer chip should play the entrance pop (percho's
	 *  enteringTurn); null when nothing new appeared while viewing. */
	enteringTurn?: number | null;
	/** Side-channel live `tool_execution_update` outputs keyed by toolCallId (or name fallback). */
	liveToolOutputs?: Record<string, string>;
}

export interface ChatRowPrefix {
	rows: ChatRow[];
	splitIndex: number;
	nextGroupKey: number;
	nextTurnIndex: number;
}

const EMPTY_ROW_PREFIX: ChatRowPrefix = {
	rows: [],
	splitIndex: 0,
	nextGroupKey: 0,
	nextTurnIndex: 0,
};

function foldItemsIntoRows(
	items: MessageItem[],
	startIndex: number,
	endIndex: number,
	state: {
		groupKey: number;
		turnCount: number;
		closedPreviousTurn: boolean;
		bypass: Set<number>;
		changeByTurn: Map<number, TurnChanges>;
		timings: TurnTiming[];
		enteringTurn: number;
		liveToolOutputs?: Record<string, string>;
	},
): { rows: ChatRow[]; groupKey: number; turnCount: number; openGroup: GroupEntry[] | null } {
	const rows: ChatRow[] = [];
	let group: GroupEntry[] | null = null;
	let groupKey = state.groupKey;
	let turnCount = state.turnCount;
	let skipCloseForFirstUser = state.closedPreviousTurn;

	const flushGroup = () => {
		if (!group || group.length === 0) {
			group = null;
			return;
		}
		rows.push({ kind: "group", key: `g${groupKey++}`, entries: group, live: false });
		group = null;
	};

	const pushTurnRow = (turnIndex: number, live: boolean, force = false) => {
		const change = state.changeByTurn.get(turnIndex) ?? null;
		if (!change && !live && !force) return;
		const timing = state.timings[turnIndex];
		rows.push({
			kind: "turn",
			key: `t${turnIndex}`,
			changes: change,
			startedAt: timing?.startedAt ?? null,
			endedAt: timing?.endedAt ?? null,
			live,
			// 刚出现的那一轮才播入场 pop（percho TurnDiffChip 的 entering 门控：
			// 基线不随渲染更新，否则 turn_end 紧随的二次渲染会把动画类摘掉）。
			entering: turnIndex === state.enteringTurn,
		});
	};

	for (let idx = startIndex; idx < endIndex; idx++) {
		const item = items[idx];
		const msg = item.msg;
		if (msg.role === "user") {
			flushGroup();
			if (skipCloseForFirstUser) {
				skipCloseForFirstUser = false;
			} else if (turnCount > 0) {
				// Completed turn's footer row sits right before the next user row.
				// Forced: every turn shows its wall-clock duration, even pure-chat
				// turns with no file changes.
				pushTurnRow(turnCount - 1, false, true);
			}
			turnCount++;
			rows.push({ kind: "msg", key: `m${msg.id}`, item, skip: EMPTY_SKIP, last: true });
			continue;
		}
		if (msg.role === "tool") {
			// Orphan results (unattached) render inline; flush the group —
			// consumed tool messages were dropped by attachToolResults, so
			// reaching here means the result chain broke.
			flushGroup();
			rows.push({ kind: "msg", key: `m${msg.id}`, item, skip: EMPTY_SKIP, last: true });
			continue;
		}
		// assistant message — split into segments at text blocks so the render
		// order matches the stream order: [thinking, text, tool] renders as
		// group → text row → group (a tool after the text must NOT jump above
		// it). Each segment emits its group row (if any meta) then the text
		// row (if any text).
		if (state.bypass.has(msg.id)) {
			flushGroup();
			rows.push({ kind: "msg", key: `m${msg.id}`, item, skip: EMPTY_SKIP, last: true });
			continue;
		}
		// The bypassed branch above already returned for bypass.has(msg.id), so
		// the cached (non-bypassed) layout is the one to use here.
		const layout = layoutFor(msg, state.bypass.has(msg.id));
		const skip = layout.skip;
		const segments = layout.segments.map((seg) => ({
			entries: seg.meta.map((i) => groupEntryFor(msg, i, item, state.liveToolOutputs)),
			textIdx: seg.textIdx,
		}));
		const lastTextSeg = layout.lastTextSeg;
		let textOrdinal = 0;
		segments.forEach((seg, si) => {
			if (seg.entries.length > 0) {
				// Accumulate into the open group instead of emitting one group
				// per message: consecutive assistant messages (their tool-result
				// messages are dropped by attachToolResults) fold into ONE group
				// until a text block closes it — percho's core behaviour, so a
				// burst of calls reads as「执行 13 条命令」rather than 13 rows.
				group ??= [];
				group.push(...seg.entries);
			}
			if (seg.textIdx.length > 0) {
				// Text is the group boundary: close the group first so the
				// narration renders right after everything it narrates.
				flushGroup();
				rows.push({
					kind: "msg",
					// Key by the text segment ordinal (NOT the raw segment index `si`):
					// if a leading thinking/meta segment is added or stripped at
					// message_end, `si` would shift and force React to unmount/remount
					// the entire <Markdown> row (re-fading the finished answer).
					key: `m${msg.id}-t${textOrdinal++}`,
					item,
					skip,
					textAllow: layout.textAllow[si],
					last: si === lastTextSeg,
				});
			}
		});
	}

	return { rows, groupKey, turnCount, openGroup: group };
}

/**
 * Freezes all committed rows strictly before the final user message so
 * streaming frames only fold the active trailing turn (`O(activeTurn)` instead
 * of `O(transcript)`). Falls back to an empty prefix if any pending unattached
 * tool call lies before the split point.
 */
export function buildCommittedRowPrefix(
	items: MessageItem[],
	pending: AttachPass["pending"],
	opts: Omit<BuildChatRowsOptions, "working" | "streaming" | "liveToolOutputs">,
): ChatRowPrefix {
	let lastUserIdx = -1;
	for (let i = items.length - 1; i >= 0; i--) {
		if (items[i].msg.role === "user") {
			lastUserIdx = i;
			break;
		}
	}
	if (lastUserIdx <= 0) return EMPTY_ROW_PREFIX;

	if (pending.length > 0) {
		const prefixItems = new Set<MessageItem>();
		for (let i = 0; i < lastUserIdx; i++) prefixItems.add(items[i]);
		for (const slot of pending) {
			if (prefixItems.has(slot.item)) return EMPTY_ROW_PREFIX;
		}
	}

	const bypass = opts.bypassIds ?? EMPTY_BYPASS_IDS;
	const changes = opts.turnChanges ?? deriveTurnChanges(items.map((i) => i.msg));
	const changeByTurn = new Map<number, TurnChanges>();
	for (const c of changes) changeByTurn.set(c.turnIndex, c);
	const timings = opts.turnTimings ?? deriveTurnTimings(items.map((i) => i.msg));
	const enteringTurn = opts.enteringTurn ?? -1;

	const folded = foldItemsIntoRows(items, 0, lastUserIdx, {
		groupKey: 0,
		turnCount: 0,
		closedPreviousTurn: false,
		bypass,
		changeByTurn,
		timings,
		enteringTurn,
	});
	const rows = folded.rows;
	let groupKey = folded.groupKey;
	if (folded.openGroup && folded.openGroup.length > 0) {
		rows.push({ kind: "group", key: `g${groupKey++}`, entries: folded.openGroup, live: false });
	}
	if (folded.turnCount > 0) {
		const turnIndex = folded.turnCount - 1;
		const change = changeByTurn.get(turnIndex) ?? null;
		const timing = timings[turnIndex];
		rows.push({
			kind: "turn",
			key: `t${turnIndex}`,
			changes: change,
			startedAt: timing?.startedAt ?? null,
			endedAt: timing?.endedAt ?? null,
			live: false,
			entering: turnIndex === enteringTurn,
		});
	}
	return {
		rows,
		splitIndex: lastUserIdx,
		nextGroupKey: groupKey,
		nextTurnIndex: folded.turnCount,
	};
}

/**
 * Extends a frozen `ChatRowPrefix` with the active trailing turn. Keeping
 * `prefix.rows` untouched guarantees referential identity for all historical
 * rows across streaming deltas.
 */
export function extendChatRows(
	prefix: ChatRowPrefix,
	items: MessageItem[],
	opts: BuildChatRowsOptions,
): ChatRow[] {
	const bypass = opts.bypassIds ?? EMPTY_BYPASS_IDS;
	const changes = opts.turnChanges ?? deriveTurnChanges(items.map((i) => i.msg));
	const changeByTurn = new Map<number, TurnChanges>();
	for (const c of changes) changeByTurn.set(c.turnIndex, c);
	const timings = opts.turnTimings ?? deriveTurnTimings(items.map((i) => i.msg));
	const enteringTurn = opts.enteringTurn ?? -1;

	const folded = foldItemsIntoRows(items, prefix.splitIndex, items.length, {
		groupKey: prefix.nextGroupKey,
		turnCount: prefix.nextTurnIndex,
		closedPreviousTurn: prefix.splitIndex > 0,
		bypass,
		changeByTurn,
		timings,
		enteringTurn,
		liveToolOutputs: opts.liveToolOutputs,
	});
	const tailRows = folded.rows;
	if (folded.openGroup && folded.openGroup.length > 0) {
		tailRows.push({
			kind: "group",
			key: `g${folded.groupKey}`,
			entries: folded.openGroup,
			live: false,
		});
	}
	if (folded.turnCount > 0) {
		const turnIndex = folded.turnCount - 1;
		const change = changeByTurn.get(turnIndex) ?? null;
		const timing = timings[turnIndex];
		tailRows.push({
			kind: "turn",
			key: `t${turnIndex}`,
			changes: change,
			startedAt: timing?.startedAt ?? null,
			endedAt: timing?.endedAt ?? null,
			live: opts.working,
			entering: turnIndex === enteringTurn,
		});
	}
	return prefix.rows.length > 0 ? [...prefix.rows, ...tailRows] : tailRows;
}

/**
 * Build the render rows. `bypassIds` marks messages that must render all
 * blocks inline (in-session search targets — highlights inside folded
 * groups would be invisible otherwise). `working`/`streaming` drive the
 * live-group and live-turn flags.
 */
export function buildChatRows(items: MessageItem[], opts: BuildChatRowsOptions): ChatRow[] {
	return extendChatRows(EMPTY_ROW_PREFIX, items, opts);
}

/** Message ids containing at least one search hit (for grouping bypass). */
export function searchBypassIds(messages: ChatMessage[], query?: string): Set<number> {
	if (!query || query.trim() === "") return EMPTY_BYPASS_IDS;
	const ids = new Set<number>();
	for (const hit of searchMessages(messages, query)) ids.add(messages[hit.messageIndex]?.id);
	return ids;
}

/**
 * Incremental bypass-id check for the in-flight `stream` message so active
 * search avoids re-scanning all committed history on every delta.
 */
export function extendSearchBypassIds(
	committedIds: Set<number>,
	stream: ChatMessage | null,
	query?: string,
): Set<number> {
	if (!query || query.trim() === "" || !stream) return committedIds;
	if (searchMessages([stream], query).length === 0) return committedIds;
	if (committedIds.has(stream.id)) return committedIds;
	return new Set([...committedIds, stream.id]);
}
