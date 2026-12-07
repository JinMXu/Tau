import { startTransition, useCallback, useEffect, useRef } from "react";
import type { ChatMessage } from "../chat-types";
import { chatStore } from "../stores/chat-store";

export interface PendingDelta {
	text?: string;
	thinking?: string;
	tool?: string;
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

	const pendingDeltaRef = useRef<PendingDelta | null>(null);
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
		if (pending) {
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

	useEffect(() => clearPendingDeltas, [clearPendingDeltas]);

	const flushDeltas = useCallback(() => {
		const pending = deltaFlushRef.current;
		if (!pending) return;
		if (pending.raf !== null) cancelAnimationFrame(pending.raf);
		if (pending.timer !== null) window.clearTimeout(pending.timer);
		deltaFlushRef.current = null;
		const gens = { ...fieldGenRef.current };
		const d = pendingDeltaRef.current;
		pendingDeltaRef.current = null;
		if (!d) return;
		startTransition(() => {
			const cur = streamRef.current;
			if (!cur) return;
			const applyText = d.text && gens.text === fieldGenRef.current.text;
			const applyThinking = d.thinking && gens.thinking === fieldGenRef.current.thinking;
			const applyTool = d.tool && gens.tool === fieldGenRef.current.tool;
			if (!applyText && !applyThinking && !applyTool) return;
			const blocks = [...cur.blocks];
			if (applyText) {
				const last = blocks[blocks.length - 1];
				if (last?.kind === "text") {
					blocks[blocks.length - 1] = { kind: "text", text: last.text + d.text };
				} else {
					blocks.push({ kind: "text", text: d.text! });
				}
			}
			if (applyThinking) {
				const last = blocks[blocks.length - 1];
				if (last?.kind === "thinking") {
					blocks[blocks.length - 1] = {
						kind: "thinking",
						text: last.text + d.thinking,
					};
				} else {
					blocks.push({ kind: "thinking", text: d.thinking! });
				}
			}
			if (applyTool) {
				const last = blocks[blocks.length - 1];
				if (last?.kind === "tool") {
					blocks[blocks.length - 1] = {
						kind: "tool",
						name: last.name,
						args: last.args + d.tool,
					};
				} else {
					blocks.push({ kind: "tool", name: "…", args: d.tool! });
				}
			}
			const next = { ...cur, blocks };
			streamRef.current = next;
			chatStore.setState({ stream: next });
		});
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
		chatStore.setState({ messages: [], stream: null });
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
		scheduleDeltaFlush,
		patchStream,
		startStream,
		commitStream,
		clearStream,
		clearTranscript,
	};
}
