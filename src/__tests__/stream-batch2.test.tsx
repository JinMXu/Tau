// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MetaGroup } from "../components/MetaGroup";
import { buildDataRailItems } from "../components/ChatArea";
import { MessageScroller } from "../components/agents/message-scroller";
import { CodeBlock } from "../components/agents/code-block";
import { MessageList } from "../components/MessageList";
import { applyPendingDeltaToBlocks } from "../hooks/use-stream-transcript";
import type { GroupEntry } from "../components/chat-rows";
import type { Block, ChatMessage } from "../chat-types";
import { getMessages } from "../i18n";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
if (!(globalThis as Record<string, unknown>).ResizeObserver) {
	(globalThis as Record<string, unknown>).ResizeObserver = class {
		observe() {}
		unobserve() {}
		disconnect() {}
	};
}

const t = getMessages("en");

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
	vi.restoreAllMocks();
});

function makeEntries(): GroupEntry[] {
	return [
		{
			kind: "tool",
			msgId: 10,
			blockIndex: 0,
			block: { kind: "tool", id: "c1", name: "bash", args: '{"cmd":"npm test"}' },
			result: { kind: "tool", name: "bash", args: "ok", result: true },
			resultStreaming: false,
			running: true,
		},
		{
			kind: "tool",
			msgId: 10,
			blockIndex: 1,
			block: { kind: "tool", id: "c2", name: "read", args: '{"path":"a.ts"}' },
			result: null,
			resultStreaming: false,
			running: false,
		},
	];
}

describe("MetaGroup manual expand preservation", () => {
	it("collapses on completion when the user did not interact mid-run", async () => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		const entries = makeEntries();

		await act(async () => {
			root!.render(<MetaGroup entries={entries} live workspace="/w" t={t} />);
		});
		expect(container.querySelector('[data-state="working"]')).toBeTruthy();

		await act(async () => {
			root!.render(
				<MetaGroup
					entries={entries.map((e) => ({ ...e, running: false }))}
					live={false}
					workspace="/w"
					t={t}
				/>,
			);
		});
		expect(container.querySelector('[data-state="closed"]')).toBeTruthy();
	});

	it("stays open on completion when the user clicked inside the group while live", async () => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
		const entries = makeEntries();

		await act(async () => {
			root!.render(<MetaGroup entries={entries} live workspace="/w" t={t} />);
		});

		const innerButton = container.querySelector("button");
		expect(innerButton).toBeTruthy();
		await act(async () => {
			innerButton!.click();
		});

		await act(async () => {
			root!.render(
				<MetaGroup
					entries={entries.map((e) => ({ ...e, running: false }))}
					live={false}
					workspace="/w"
					t={t}
				/>,
			);
		});
		expect(container.querySelector('[data-state="open"]')).toBeTruthy();
	});
});

describe("data-driven PreviewRail", () => {
	it("builds user-paired rail items purely from committed messages", () => {
		const messages: ChatMessage[] = [
			{ id: 1, role: "user", blocks: [{ kind: "text", text: "First prompt" }], streaming: false },
			{
				id: 2,
				role: "assistant",
				blocks: [{ kind: "text", text: "First answer summary" }],
				streaming: false,
			},
			{ id: 3, role: "user", blocks: [{ kind: "text", text: "Second prompt" }], streaming: false },
			{
				id: 4,
				role: "assistant",
				blocks: [{ kind: "text", text: "Second answer summary" }],
				streaming: false,
			},
		];
		const items = buildDataRailItems(messages, {
			preview: "Message",
			goToUser: "Go to user {index}/{total}",
			goToAssistant: "Go to assistant {index}/{total}",
			goToMessage: "Go to message {index}/{total}",
		});
		expect(items).toHaveLength(2);
		expect(items[0]).toMatchObject({
			id: "msg-1",
			label: "First prompt",
			description: "First answer summary",
			ariaLabel: "Go to user 1/2",
		});
		expect(items[1]).toMatchObject({
			id: "msg-3",
			label: "Second prompt",
			description: "Second answer summary",
			ariaLabel: "Go to user 2/2",
		});
	});

	it("renders external rail items without DOM scanning and fires onExternalRailSelect", async () => {
		const onSelect = vi.fn();
		const externalRailItems = [
			{ id: "msg-1", label: "First", ariaLabel: "Go to 1" },
			{ id: "msg-3", label: "Second", ariaLabel: "Go to 2" },
		];
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);

		await act(async () => {
			root!.render(
				<MessageScroller
					navigation="rail"
					externalRailItems={externalRailItems}
					externalActiveRailId="msg-3"
					onExternalRailSelect={onSelect}
				>
					<div>transcript</div>
				</MessageScroller>,
			);
		});

		const buttons = container.querySelectorAll<HTMLButtonElement>(
			'[data-slot="preview-rail-item"]',
		);
		expect(buttons).toHaveLength(2);
		await act(async () => {
			buttons[0].click();
		});
		expect(onSelect).toHaveBeenCalledWith(externalRailItems[0]);
	});
});

describe("CodeBlock streaming auto-follow", () => {
	it("pins scrollTop directly during streaming and pauses when the user wheels up", async () => {
		vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
			cb(0);
			return 1;
		});
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);

		await act(async () => {
			root!.render(<CodeBlock code={"line 1\nline 2"} language="ts" status="streaming" />);
		});
		const vp = container.querySelector('[role="log"]') as HTMLElement;
		let top = 0;
		let scrollHeight = 500;
		Object.defineProperty(vp, "scrollHeight", { configurable: true, get: () => scrollHeight });
		Object.defineProperty(vp, "clientHeight", { configurable: true, get: () => 200 });
		Object.defineProperty(vp, "scrollTop", {
			configurable: true,
			get: () => top,
			set: (v: number) => {
				top = v;
			},
		});
		const scrollToSpy = vi.fn();
		vp.scrollTo = scrollToSpy;

		await act(async () => {
			root!.render(<CodeBlock code={"line 1\nline 2\nline 3"} language="ts" status="streaming" />);
		});
		expect(top).toBe(500);
		expect(scrollToSpy).not.toHaveBeenCalled();

		// User scrolls up to read earlier lines.
		top = 120;
		await act(async () => {
			const wheel = new Event("wheel", { bubbles: true });
			Object.defineProperty(wheel, "deltaY", { value: -40 });
			vp.dispatchEvent(wheel);
		});

		scrollHeight = 800;
		await act(async () => {
			root!.render(
				<CodeBlock code={"line 1\nline 2\nline 3\nline 4"} language="ts" status="streaming" />,
			);
		});
		expect(top).toBe(120);
	});
});

describe("post-stream remount regression guards", () => {
	it("routes cross-boundary thinking_delta + text_delta into existing matching blocks without creating phantom blocks", () => {
		const blocks: Block[] = [
			{ kind: "thinking", text: "step 1" },
			{ kind: "text", text: "" },
		];
		const next = applyPendingDeltaToBlocks(blocks, {
			thinking: " step 2",
			text: "Hello",
		});
		expect(next).toHaveLength(2);
		expect(next[0]).toEqual({ kind: "thinking", text: "step 1 step 2" });
		expect(next[1]).toEqual({ kind: "text", text: "Hello" });
	});

	it("keeps the exact same MessageRow and Markdown DOM nodes when a leading thinking block is stripped at message_end", async () => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);

		const user: ChatMessage = {
			id: 1,
			role: "user",
			blocks: [{ kind: "text", text: "describe project" }],
			streaming: false,
		};
		const streamingAssistant: ChatMessage = {
			id: 2,
			role: "assistant",
			blocks: [
				{ kind: "thinking", text: "analyzing" },
				{ kind: "text", text: "## Overview\n\nBody text" },
			],
			streaming: true,
		};
		const settledAssistant: ChatMessage = {
			id: 2,
			role: "assistant",
			blocks: [{ kind: "text", text: "## Overview\n\nBody text" }],
			streaming: false,
		};

		await act(async () => {
			root!.render(
				<div className="chat-scroll">
					<MessageList
						messages={[user]}
						stream={streamingAssistant}
						streaming
						working
						textStreaming
						t={t}
					/>
				</div>,
			);
		});
		const assistantRowBefore = container.querySelectorAll(".message")[1];
		const markdownHostBefore = assistantRowBefore?.querySelector(".markdown-host");
		expect(assistantRowBefore).toBeTruthy();
		expect(markdownHostBefore).toBeTruthy();

		await act(async () => {
			root!.render(
				<div className="chat-scroll">
					<MessageList
						messages={[user, settledAssistant]}
						stream={null}
						streaming={false}
						working={false}
						textStreaming={false}
						t={t}
					/>
				</div>,
			);
		});
		const assistantRowAfter = container.querySelectorAll(".message")[1];
		const markdownHostAfter = assistantRowAfter?.querySelector(".markdown-host");
		expect(assistantRowAfter).toBe(assistantRowBefore);
		expect(markdownHostAfter).toBe(markdownHostBefore);
	});
});
