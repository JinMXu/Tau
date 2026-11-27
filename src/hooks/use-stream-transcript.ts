import { startTransition, useCallback, useRef, useState } from "react";
import type { ChatMessage } from "../chat-types";

export interface PendingDelta {
	text?: string;
	thinking?: string;
	tool?: string;
}

/**
 * Manages the committed transcript (`messages`) and the isolated in-flight
 * message (`stream`) together with animation-frame delta coalescing.
 *
 * Keeping the streaming message outside `messages` preserves memo identity
 * on every committed row while tokens arrive, and committing with the same
 * `id` lets markstream's smooth-streaming controller survive hand-off without
 * remounting.
 */
export function useStreamTranscript() {
	const [messages, setMessages] = useState<ChatMessage[]>([]);
	const [stream, setStream] = useState<ChatMessage | null>(null);
	const streamRef = useRef<ChatMessage | null>(null);
	streamRef.current = stream;

	const pendingDeltaRef = useRef<PendingDelta | null>(null);
	const deltaFlushRef = useRef<{ raf: number | null; timer: number | null } | null>(null);
	// Generation counter prevents a low-priority startTransition delta batch
	// from overwriting an authoritative terminal update (text_end / message_end).
	const deltaGenRef = useRef(0);

	const clearPendingDeltas = useCallback(() => {
		const pending = deltaFlushRef.current;
		if (pending) {
			if (pending.raf !== null) cancelAnimationFrame(pending.raf);
			if (pending.timer !== null) window.clearTimeout(pending.timer);
			deltaFlushRef.current = null;
		}
		pendingDeltaRef.current = null;
		deltaGenRef.current += 1;
	}, []);

	const flushDeltas = useCallback(() => {
		const pending = deltaFlushRef.current;
		if (!pending) return;
		if (pending.raf !== null) cancelAnimationFrame(pending.raf);
		if (pending.timer !== null) window.clearTimeout(pending.timer);
		deltaFlushRef.current = null;
		const gen = deltaGenRef.current;
		const d = pendingDeltaRef.current;
		pendingDeltaRef.current = null;
		if (!d) return;
		startTransition(() => {
			setStream((cur) => {
				if (gen !== deltaGenRef.current) return cur;
				if (!cur) return cur;
				const blocks = [...cur.blocks];
				if (d.text) {
					const last = blocks[blocks.length - 1];
					if (last?.kind === "text") {
						blocks[blocks.length - 1] = { kind: "text", text: last.text + d.text };
					} else {
						blocks.push({ kind: "text", text: d.text });
					}
				}
				if (d.thinking) {
					const last = blocks[blocks.length - 1];
					if (last?.kind === "thinking") {
						blocks[blocks.length - 1] = {
							kind: "thinking",
							text: last.text + d.thinking,
						};
					} else {
						blocks.push({ kind: "thinking", text: d.thinking });
					}
				}
				if (d.tool) {
					const last = blocks[blocks.length - 1];
					if (last?.kind === "tool") {
						blocks[blocks.length - 1] = {
							kind: "tool",
							name: last.name,
							args: last.args + d.tool,
						};
					} else {
						blocks.push({ kind: "tool", name: "…", args: d.tool });
					}
				}
				return { ...cur, blocks };
			});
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
		setStream((cur) => (cur ? fn(cur) : cur));
	}, []);

	/** Start a new in-flight message, committing any stale one first so aborted
	 *  runs that skip message_end never drop content. */
	const startStream = useCallback((msg: ChatMessage) => {
		const stale = streamRef.current;
		streamRef.current = msg;
		setStream(msg);
		if (stale) setMessages((prev) => [...prev, stale]);
	}, []);

	/** Commit the in-flight message into the transcript (preserving its id). */
	const commitStream = useCallback(
		(fn?: (m: ChatMessage) => ChatMessage, fallback?: () => ChatMessage) => {
			const cur = streamRef.current;
			streamRef.current = null;
			setStream(null);
			if (cur) setMessages((prev) => [...prev, fn ? fn(cur) : cur]);
			else if (fallback) setMessages((prev) => [...prev, fallback()]);
		},
		[],
	);

	const clearStream = useCallback(() => {
		streamRef.current = null;
		setStream(null);
	}, []);

	const clearTranscript = useCallback(() => {
		clearStream();
		setMessages([]);
	}, [clearStream]);

	return {
		messages,
		setMessages,
		stream,
		setStream,
		streamRef,
		pendingDeltaRef,
		deltaGenRef,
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
