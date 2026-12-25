import { startTransition, useCallback, useEffect, useRef } from "react";
import type { Block, ChatMessage } from "../chat-types";
import { chatStore } from "../stores/chat-store";

export interface PendingDelta {
	text?: string;
	thinking?: string;
	tool?: string;
}

function findLastBlockIndex(blocks: Block[], pred: (b: Block) => boolean): number {
	for (let i = blocks.length - 1; i >= 0; i--) {
		if (pred(blocks[i])) return i;
	}
	return -1;
}

/**
 * Pure reducer that merges buffered deltas into the last matching block of each
 * kind instead of blindly inspecting `blocks[blocks.length - 1]`. Prevents
 * cross-boundary `thinking_delta` + `text_start` + `text_delta` batches (e.g.
 * OpenAI-compatible reasoning streams) from pushing phantom thinking/text blocks
 * that force React to unmount/remount the entire `<Markdown>` row at `message_end`.
 */
export function applyPendingDeltaToBlocks(blocks: Block[], d: PendingDelta): Block[] {
	if (!d.thinking && !d.text && !d.tool) return blocks;
	const next = [...blocks];
	if (d.thinking) {
		const idx = findLastBlockIndex(next, (b) => b.kind === "thinking");
		if (idx >= 0) {
			const prev = next[idx];
			if (prev.kind === "thinking") {
				next[idx] = { kind: "thinking", text: prev.text + d.thinking };
			}
		} else {
			next.push({ kind: "thinking", text: d.thinking });
		}
	}
	if (d.text) {
		const idx = findLastBlockIndex(next, (b) => b.kind === "text");
		if (idx >= 0) {
			const prev = next[idx];
			if (prev.kind === "text") {
				next[idx] = { kind: "text", text: prev.text + d.text };
			}
		} else {
			next.push({ kind: "text", text: d.text });
		}
	}
	if (d.tool) {
		const idx = findLastBlockIndex(next, (b) => b.kind === "tool" && !b.result);
		if (idx >= 0) {
			const prev = next[idx];
			if (prev.kind === "tool") {
				next[idx] = { ...prev, args: prev.args + d.tool };
			}
		} else {
			next.push({ kind: "tool", name: "…", args: d.tool });
		}
	}
	return next;
}

export const LIVE_TOOL_MAX_LINES = 200;
export const LIVE_TOOL_MAX_CHARS = 16_384;

/**
 * Keeps streaming `tool_execution_update` payloads bounded while a command is
 * actively running, preventing tens of thousands of log lines from thrashing
 * the main thread. The authoritative full `toolResult` replaces this on settle.
 */
export function capLiveToolOutput(
	raw: string,
	maxLines = LIVE_TOOL_MAX_LINES,
	maxChars = LIVE_TOOL_MAX_CHARS,
): string {
	if (!raw) return raw;
	let lineBreaks = 0;
	for (let i = 0; i < raw.length; i++) {
		if (raw.charCodeAt(i) === 10) lineBreaks++;
	}
	if (raw.length <= maxChars && lineBreaks < maxLines) return raw;

	// Slice to the trailing `maxChars` window first so we never allocate giant
	// arrays when a single build step emits megabytes of output.
	let tail = raw.length > maxChars ? raw.slice(raw.length - maxChars) : raw;
	let omittedLines = 0;
	if (raw.length > maxChars) {
		const prefixEnd = raw.length - maxChars;
		for (let i = 0; i < prefixEnd; i++) {
			if (raw.charCodeAt(i) === 10) omittedLines++;
		}
		const firstNl = tail.indexOf("\n");
		if (firstNl >= 0 && firstNl < tail.length - 1) {
			omittedLines += 1;
			tail = tail.slice(firstNl + 1);
		}
	}

	const lines = tail.split("\n");
	if (lines.length > maxLines) {
		omittedLines += lines.length - maxLines;
		tail = lines.slice(lines.length - maxLines).join("\n");
	}

	const header =
		omittedLines > 0
			? `… [${omittedLines} earlier lines omitted while streaming]\n`
			: "… [earlier output truncated while streaming]\n";
	return header + tail;
}

/**
 * Manages the committed transcript (`messages`) and the isolated in-flight
 * message (`stream`) together with animation-frame delta coalescing.
 *
 * Writes go straight into `chatStore` instead of React state in `App.tsx`, so
 * high-frequency streaming deltas never re-render the root shell and dialogs.
 */
export function useStreamTranscript() {
	const messagesRef = useRef<ChatMessage[]>(chatStore.getState().messages);
	const streamRef = useRef<ChatMessage | null>(chatStore.getState().stream);
	const liveToolOutputsRef = useRef<Record<string, string>>(chatStore.getState().liveToolOutputs);

	const pendingDeltaRef = useRef<PendingDelta | null>(null);
	const pendingToolOutputsRef = useRef<Map<string, string>>(new Map());
	const deltaFlushRef = useRef<{ raf: number | null; timer: number | null } | null>(null);
	// Per-field generation counters prevent a low-priority startTransition delta
	// batch for one block kind from overwriting a terminal update (text_end /
	// toolcall_end) while letting unrelated fields in the same batch land.
	const fieldGenRef = useRef<Record<keyof PendingDelta, number>>({
		text: 0,
		thinking: 0,
		tool: 0,
	});

	const setMessages = useCallback(
		(next: ChatMessage[] | ((prev: ChatMessage[]) => ChatMessage[])) => {
			const resolved = typeof next === "function" ? next(messagesRef.current) : next;
			if (resolved === messagesRef.current) return;
			messagesRef.current = resolved;
			chatStore.setState({ messages: resolved });
		},
		[],
	);

	const getTranscript = useCallback(
		(): ChatMessage[] =>
			streamRef.current ? [...messagesRef.current, streamRef.current] : messagesRef.current,
		[],
	);

	const clearPendingDeltas = useCallback(() => {
		const pending = deltaFlushRef.current;
		if (pending && pendingToolOutputsRef.current.size === 0) {
			if (pending.raf !== null) cancelAnimationFrame(pending.raf);
			if (pending.timer !== null) window.clearTimeout(pending.timer);
			deltaFlushRef.current = null;
		}
		pendingDeltaRef.current = null;
		fieldGenRef.current.text += 1;
		fieldGenRef.current.thinking += 1;
		fieldGenRef.current.tool += 1;
	}, []);

	const discardPendingDelta = useCallback((field: keyof PendingDelta) => {
		if (pendingDeltaRef.current) {
			const rest = { ...pendingDeltaRef.current };
			delete rest[field];
			pendingDeltaRef.current =
				rest.text !== undefined || rest.thinking !== undefined || rest.tool !== undefined
					? rest
					: null;
		}
		fieldGenRef.current[field] += 1;
	}, []);

	useEffect(
		() => () => {
			pendingToolOutputsRef.current.clear();
			clearPendingDeltas();
		},
		[clearPendingDeltas],
	);

	const flushDeltas = useCallback(() => {
		const pending = deltaFlushRef.current;
		if (!pending) return;
		if (pending.raf !== null) cancelAnimationFrame(pending.raf);
		if (pending.timer !== null) window.clearTimeout(pending.timer);
		deltaFlushRef.current = null;
		const gens = { ...fieldGenRef.current };
		const d = pendingDeltaRef.current;
		pendingDeltaRef.current = null;
		const queuedTools =
			pendingToolOutputsRef.current.size > 0
				? Array.from(pendingToolOutputsRef.current.entries())
				: null;
		pendingToolOutputsRef.current.clear();
		if (!d && !queuedTools) return;
		startTransition(() => {
			let nextStream: ChatMessage | undefined;
			if (d) {
				const cur = streamRef.current;
				if (cur) {
					const applyText = d.text && gens.text === fieldGenRef.current.text;
					const applyThinking = d.thinking && gens.thinking === fieldGenRef.current.thinking;
					const applyTool = d.tool && gens.tool === fieldGenRef.current.tool;
					if (applyText || applyThinking || applyTool) {
						const blocks = applyPendingDeltaToBlocks(cur.blocks, {
							thinking: applyThinking ? d.thinking : undefined,
							text: applyText ? d.text : undefined,
							tool: applyTool ? d.tool : undefined,
						});
						nextStream = { ...cur, blocks };
						streamRef.current = nextStream;
					}
				}
			}

			let nextToolOutputs: Record<string, string> | undefined;
			if (queuedTools) {
				const curOutputs = liveToolOutputsRef.current;
				let changed = false;
				for (const [k, v] of queuedTools) {
					if (curOutputs[k] !== v) {
						changed = true;
						break;
					}
				}
				if (changed) {
					nextToolOutputs = { ...curOutputs };
					for (const [k, v] of queuedTools) {
						nextToolOutputs[k] = v;
					}
					liveToolOutputsRef.current = nextToolOutputs;
				}
			}

			if (nextStream && nextToolOutputs) {
				chatStore.setState({ stream: nextStream, liveToolOutputs: nextToolOutputs });
			} else if (nextStream) {
				chatStore.setState({ stream: nextStream });
			} else if (nextToolOutputs) {
				chatStore.setState({ liveToolOutputs: nextToolOutputs });
			}
		});
	}, []);

	/**
	 * Synchronously drains buffered deltas into `streamRef.current` before a
	 * block-boundary update (`text_start` / `thinking_start` / `toolcall_start`),
	 * advancing generation counters so an in-flight transition batch cannot
	 * double-apply them. Leaves `deltaFlushRef` alive if tool outputs are pending.
	 */
	const flushDeltasIntoStream = useCallback(() => {
		const d = pendingDeltaRef.current;
		if (!d) return;
		pendingDeltaRef.current = null;
		fieldGenRef.current.text += 1;
		fieldGenRef.current.thinking += 1;
		fieldGenRef.current.tool += 1;
		const cur = streamRef.current;
		if (!cur) return;
		const nextBlocks = applyPendingDeltaToBlocks(cur.blocks, d);
		if (nextBlocks !== cur.blocks) {
			streamRef.current = { ...cur, blocks: nextBlocks };
		}
	}, []);

	/** rAF is the fast path; a timer fallback guarantees flushes still commit
	 *  when a hidden/occluded window suspends rAF callbacks. */
	const scheduleDeltaFlush = useCallback(() => {
		if (deltaFlushRef.current !== null) return;
		deltaFlushRef.current = {
			raf: requestAnimationFrame(flushDeltas),
			timer: window.setTimeout(flushDeltas, 80),
		};
	}, [flushDeltas]);

	const queueToolOutput = useCallback(
		(key: string, rawText: string) => {
			if (!key || !rawText) return;
			const capped = capLiveToolOutput(rawText);
			if (
				pendingToolOutputsRef.current.get(key) === capped ||
				(!pendingToolOutputsRef.current.has(key) && liveToolOutputsRef.current[key] === capped)
			) {
				return;
			}
			pendingToolOutputsRef.current.set(key, capped);
			scheduleDeltaFlush();
		},
		[scheduleDeltaFlush],
	);

	const clearToolOutput = useCallback((key: string) => {
		if (!key) return;
		pendingToolOutputsRef.current.delete(key);
		if (!(key in liveToolOutputsRef.current)) return;
		const next = { ...liveToolOutputsRef.current };
		delete next[key];
		liveToolOutputsRef.current = next;
		chatStore.setState({ liveToolOutputs: next });
	}, []);

	const clearAllToolOutputs = useCallback(() => {
		pendingToolOutputsRef.current.clear();
		if (Object.keys(liveToolOutputsRef.current).length === 0) return;
		liveToolOutputsRef.current = {};
		chatStore.setState({ liveToolOutputs: {} });
	}, []);

	const patchStream = useCallback((fn: (m: ChatMessage) => ChatMessage) => {
		const cur = streamRef.current;
		if (!cur) return;
		const next = fn(cur);
		streamRef.current = next;
		chatStore.setState({ stream: next });
	}, []);

	/** Start a new in-flight message, committing any stale one first so aborted
	 *  runs that skip message_end never drop content. */
	const startStream = useCallback((msg: ChatMessage) => {
		const stale = streamRef.current;
		streamRef.current = msg;
		if (stale) {
			const nextMsgs = [...messagesRef.current, stale];
			messagesRef.current = nextMsgs;
			chatStore.setState({ messages: nextMsgs, stream: msg });
		} else {
			chatStore.setState({ stream: msg });
		}
	}, []);

	/** Commit the in-flight message into the transcript (preserving its id). */
	const commitStream = useCallback(
		(fn?: (m: ChatMessage) => ChatMessage, fallback?: () => ChatMessage) => {
			const cur = streamRef.current;
			streamRef.current = null;
			if (cur) {
				const nextMsgs = [...messagesRef.current, fn ? fn(cur) : cur];
				messagesRef.current = nextMsgs;
				chatStore.setState({ messages: nextMsgs, stream: null });
			} else if (fallback) {
				const nextMsgs = [...messagesRef.current, fallback()];
				messagesRef.current = nextMsgs;
				chatStore.setState({ messages: nextMsgs, stream: null });
			} else {
				chatStore.setState({ stream: null });
			}
		},
		[],
	);

	const clearStream = useCallback(() => {
		if (streamRef.current === null) return;
		streamRef.current = null;
		chatStore.setState({ stream: null });
	}, []);

	const clearTranscript = useCallback(() => {
		streamRef.current = null;
		messagesRef.current = [];
		pendingToolOutputsRef.current.clear();
		liveToolOutputsRef.current = {};
		chatStore.setState({ messages: [], stream: null, liveToolOutputs: {} });
	}, []);

	return {
		messagesRef,
		streamRef,
		getTranscript,
		setMessages,
		pendingDeltaRef,
		discardPendingDelta,
		clearPendingDeltas,
		flushDeltas,
		flushDeltasIntoStream,
		scheduleDeltaFlush,
		queueToolOutput,
		clearToolOutput,
		clearAllToolOutputs,
		patchStream,
		startStream,
		commitStream,
		clearStream,
		clearTranscript,
	};
}
