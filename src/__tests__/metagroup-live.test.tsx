// @vitest-environment happy-dom
// Regression guard for the MetaGroup memo comparator: a live group's tool
// entries must re-render while the call's args stream in (toolcall_delta) and
// when the result attaches — the comparator compares tool blocks by reference
// (deltas create fresh block objects), otherwise the group freezes on its
// first args snapshot and the preview / summary never update.
import { describe, expect, it } from "vitest";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { MessageList } from "../components/MessageList";
import type { ChatMessage } from "../chat-types";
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
const container = document.createElement("div");
document.body.appendChild(container);
const root = createRoot(container);

const user: ChatMessage = {
	id: 1,
	role: "user",
	blocks: [{ kind: "text", text: "run something" }],
	streaming: false,
};

async function render(stream: ChatMessage, messages: ChatMessage[] = [user]) {
	await act(async () => {
		root.render(
			<div className="chat-scroll">
				<MessageList messages={messages} stream={stream} streaming working t={t} />
			</div>,
		);
	});
}

describe("live meta group streaming", () => {
	it("updates the running tool summary as args stream in", async () => {
		const base: ChatMessage = {
			id: 2,
			role: "assistant",
			blocks: [{ kind: "tool", name: "bash", args: "" }],
			streaming: true,
		};
		await render(base);
		expect(container.textContent).not.toContain("git status");

		// toolcall_delta batches land as fresh block objects
		await render({ ...base, blocks: [{ kind: "tool", name: "bash", args: '{"comm' }] });
		await render({
			...base,
			blocks: [{ kind: "tool", name: "bash", args: '{"command":"git status --short"}' }],
		});
		expect(container.textContent).toContain("git status");
	});

	it("reflects the attached result streaming flag and content", async () => {
		const assistant: ChatMessage = {
			id: 2,
			role: "assistant",
			blocks: [{ kind: "tool", name: "bash", args: '{"command":"ls"}' }],
			streaming: true,
		};
		await render(assistant);
		// the result message streams in and attaches to the call
		await render({ id: 3, role: "tool", blocks: [], streaming: true }, [user, assistant]);
		await render(
			{
				id: 3,
				role: "tool",
				blocks: [{ kind: "tool", name: "bash", args: "file one\n", result: true }],
				streaming: true,
			},
			[user, assistant],
		);
		// the group's expanded body shows the output text
		expect(container.textContent).toContain("file one");
	});

	it("keeps the trailing work group continuously live across inter-tool pauses and folds once text starts", async () => {
		const call1: ChatMessage = {
			id: 2,
			role: "assistant",
			blocks: [{ kind: "tool", name: "read", args: '{"path":"readme.md"}' }],
			streaming: false,
		};
		const res1: ChatMessage = {
			id: 3,
			role: "tool",
			blocks: [{ kind: "tool", name: "read", args: "# readme", result: true }],
			streaming: false,
		};

		// Inter-tool pause: tool #1 has committed (nothing currently streaming),
		// but the turn is still `working`. The trailing group must stay live
		// (not collapse to .meta-bare or flash GapLiveChip).
		await act(async () => {
			root.render(
				<div className="chat-scroll">
					<MessageList
						messages={[user, call1, res1]}
						stream={null}
						streaming={false}
						working
						textStreaming={false}
						t={t}
					/>
				</div>,
			);
		});
		expect(container.querySelector(".meta-group.live")).toBeTruthy();
		expect(container.querySelector(".meta-bare")).toBeNull();
		expect(container.querySelector("[data-gap-chip]")).toBeNull();

		// Final answer text starts streaming: the preceding group folds ONCE.
		const finalText: ChatMessage = {
			id: 4,
			role: "assistant",
			blocks: [{ kind: "text", text: "Done reading." }],
			streaming: true,
		};
		await act(async () => {
			root.render(
				<div className="chat-scroll">
					<MessageList
						messages={[user, call1, res1]}
						stream={finalText}
						streaming
						working
						textStreaming
						t={t}
					/>
				</div>,
			);
		});
		expect(container.querySelector(".meta-group.live")).toBeNull();
	});
});
