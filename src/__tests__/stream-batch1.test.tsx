// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import {
	LIVE_TOOL_MAX_CHARS,
	LIVE_TOOL_MAX_LINES,
	capLiveToolOutput,
} from "../hooks/use-stream-transcript";
import { selectStreamEditSignature, selectStreamTodoSignature } from "../components/ChatArea";
import { MessageScroller } from "../components/agents/message-scroller";
import { chatStore, type ChatWorkspaceState } from "../stores/chat-store";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

let resizeCallbacks: Array<() => void> = [];
class MockResizeObserver {
	private cb: () => void;
	constructor(cb: () => void) {
		this.cb = cb;
		resizeCallbacks.push(cb);
	}
	observe() {}
	unobserve() {}
	disconnect() {
		resizeCallbacks = resizeCallbacks.filter((c) => c !== this.cb);
	}
}
globalThis.ResizeObserver = MockResizeObserver as unknown as typeof ResizeObserver;

let container: HTMLElement | null = null;
let root: ReturnType<typeof createRoot> | null = null;

afterEach(async () => {
	if (root) {
		await act(async () => {
			root?.unmount();
		});
		root = null;
	}
	container?.remove();
	container = null;
	resizeCallbacks = [];
	window.getSelection()?.removeAllRanges();
	vi.restoreAllMocks();
});

function stateWithStream(stream: ChatWorkspaceState["stream"]): ChatWorkspaceState {
	return { ...chatStore.getState(), stream };
}

describe("capLiveToolOutput", () => {
	it("returns short output untouched", () => {
		const raw = "hello\nworld\n";
		expect(capLiveToolOutput(raw)).toBe(raw);
		expect(capLiveToolOutput("")).toBe("");
	});

	it("truncates output exceeding maxLines and keeps the trailing window", () => {
		const lines = Array.from({ length: LIVE_TOOL_MAX_LINES + 50 }, (_, i) => `line-${i}`);
		const capped = capLiveToolOutput(lines.join("\n"));
		expect(capped.startsWith("… [50 earlier lines omitted while streaming]\n")).toBe(true);
		const bodyLines = capped.split("\n").slice(1);
		expect(bodyLines.length).toBe(LIVE_TOOL_MAX_LINES);
		expect(bodyLines[0]).toBe("line-50");
		expect(bodyLines[bodyLines.length - 1]).toBe(`line-${LIVE_TOOL_MAX_LINES + 49}`);
	});

	it("truncates oversized single-line output exceeding maxChars", () => {
		const raw = "x".repeat(LIVE_TOOL_MAX_CHARS + 500);
		const capped = capLiveToolOutput(raw);
		expect(capped.startsWith("… [earlier output truncated while streaming]\n")).toBe(true);
		expect(capped.length).toBeLessThan(raw.length);
	});
});

describe("ChatArea stream primitive signature selectors", () => {
	it("keeps todo and edit signatures stable across text_delta and thinking_delta frames", () => {
		const baseStream: ChatWorkspaceState["stream"] = {
			id: 10,
			role: "assistant",
			streaming: true,
			blocks: [
				{ kind: "tool", id: "e1", name: "edit", args: '{"path":"a.ts"}' },
				{ kind: "tool", id: "t1", name: "todo_write", args: '{"todos":[]}' },
				{ kind: "text", text: "first" },
			],
		};
		const extendedTextStream: ChatWorkspaceState["stream"] = {
			...baseStream,
			blocks: [
				baseStream.blocks[0],
				baseStream.blocks[1],
				{ kind: "text", text: "first second third" },
				{ kind: "thinking", text: "more thought" },
			],
		};

		expect(selectStreamEditSignature(stateWithStream(extendedTextStream))).toBe(
			selectStreamEditSignature(stateWithStream(baseStream)),
		);
		expect(selectStreamTodoSignature(stateWithStream(extendedTextStream))).toBe(
			selectStreamTodoSignature(stateWithStream(baseStream)),
		);

		const grewEditStream: ChatWorkspaceState["stream"] = {
			...baseStream,
			blocks: [
				{ kind: "tool", id: "e1", name: "edit", args: '{"path":"a.ts","new":"x"}' },
				baseStream.blocks[1],
				baseStream.blocks[2],
			],
		};
		expect(selectStreamEditSignature(stateWithStream(grewEditStream))).not.toBe(
			selectStreamEditSignature(stateWithStream(baseStream)),
		);
		expect(selectStreamTodoSignature(stateWithStream(grewEditStream))).toBe(
			selectStreamTodoSignature(stateWithStream(baseStream)),
		);
	});
});

describe("MessageScroller batch 1 UX", () => {
	function defineScrollMetrics(
		el: HTMLElement,
		scrollHeight: number,
		clientHeight: number,
		initialScrollTop: number,
	) {
		let top = initialScrollTop;
		Object.defineProperty(el, "scrollHeight", { configurable: true, get: () => scrollHeight });
		Object.defineProperty(el, "clientHeight", { configurable: true, get: () => clientHeight });
		Object.defineProperty(el, "scrollTop", {
			configurable: true,
			get: () => top,
			set: (v: number) => {
				top = v;
			},
		});
		return {
			getTop: () => top,
			setMetrics: (nextHeight: number) => {
				scrollHeight = nextHeight;
			},
		};
	}

	async function renderScroller(busy: boolean) {
		if (!root) {
			container = document.createElement("div");
			document.body.appendChild(container);
			root = createRoot(container);
		}
		await act(async () => {
			root!.render(
				<MessageScroller busy={busy} followOutput jumpButton smooth={false}>
					<p id="sample-msg">Hello streaming transcript</p>
				</MessageScroller>,
			);
		});
	}

	it("shows live jump pill while busy and unsticks on touchmove drag down", async () => {
		await renderScroller(true);
		const viewport = container!.querySelector("section.chat-scroll") as HTMLElement;
		defineScrollMetrics(viewport, 1000, 400, 580);

		await act(async () => {
			const start = new Event("touchstart", { bubbles: true });
			Object.defineProperty(start, "touches", {
				value: [{ clientY: 100, target: viewport }],
			});
			viewport.dispatchEvent(start);

			const move = new Event("touchmove", { bubbles: true });
			Object.defineProperty(move, "touches", {
				value: [{ clientY: 130, target: viewport }],
			});
			viewport.dispatchEvent(move);
		});

		expect(container!.textContent).toContain("Streaming · Jump to latest");

		await renderScroller(false);
		expect(container!.textContent).toContain("Jump to latest");
		expect(container!.textContent).not.toContain("Streaming · Jump to latest");
	});

	it("freezes auto-scroll while user has a non-collapsed text selection inside the viewport", async () => {
		vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
			cb(0);
			return 1;
		});
		await renderScroller(true);
		const viewport = container!.querySelector("section.chat-scroll") as HTMLElement;
		const sample = container!.querySelector("#sample-msg")!;
		const metrics = defineScrollMetrics(viewport, 600, 400, 200);

		// Create a non-collapsed selection inside the viewport.
		const range = document.createRange();
		range.setStart(sample.firstChild!, 0);
		range.setEnd(sample.firstChild!, 5);
		const sel = window.getSelection()!;
		sel.removeAllRanges();
		sel.addRange(range);

		await act(async () => {
			metrics.setMetrics(950);
			for (const cb of resizeCallbacks) cb();
		});

		// Must remain anchored at 200 instead of jumping to 950.
		expect(metrics.getTop()).toBe(200);
		// And since content grew past followThreshold, the live jump pill surfaces.
		expect(container!.textContent).toContain("Streaming · Jump to latest");
	});
});
