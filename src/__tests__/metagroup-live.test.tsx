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
		// Once expanded, the tool card mounts and streams the output text
		const toolToggle = container.querySelector(
			'.meta-group button[aria-expanded="false"]',
		) as HTMLButtonElement | null;
		expect(toolToggle).toBeTruthy();
		await act(async () => {
			toolToggle?.click();
		});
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

	it("strips workspace prefix in tool paths and formats relative directory cleanly", async () => {
		const c: ChatMessage = {
			id: 10,
			role: "assistant",
			blocks: [
				{
					kind: "tool",
					name: "read",
					args: JSON.stringify({ path: "D:/agents/pi-gui/src/App.tsx" }),
				},
				{
					kind: "tool",
					name: "bash",
					args: JSON.stringify({ command: "tsc --noEmit" }),
				},
			],
			streaming: false,
		};
		const r1: ChatMessage = {
			id: 11,
			role: "tool",
			blocks: [{ kind: "tool", name: "read", args: "export function App() {}", result: true }],
			streaming: false,
		};
		const r2: ChatMessage = {
			id: 12,
			role: "tool",
			blocks: [{ kind: "tool", name: "bash", args: "ok", result: true }],
			streaming: false,
		};
		const done: ChatMessage = {
			id: 13,
			role: "assistant",
			blocks: [{ kind: "text", text: "Done." }],
			streaming: false,
		};
		await act(async () => {
			root.render(
				<div className="chat-scroll">
					<MessageList
						messages={[user, c, r1, r2, done]}
						stream={null}
						streaming={false}
						working={false}
						workspace="D:/agents/pi-gui"
						t={t}
					/>
				</div>,
			);
		});
		const headBtn = container.querySelector(
			'.meta-group button[aria-expanded="false"]',
		) as HTMLButtonElement | null;
		expect(headBtn).not.toBeNull();
		await act(async () => {
			headBtn?.click();
		});
		expect(container.textContent).toContain("src/");
		expect(container.textContent).toContain("App.tsx");
		expect(container.textContent).not.toContain("D:/agents/pi-gui");
	});

	it("coalesces consecutive settled read calls into a read batch pill row and expands on click", async () => {
		const mkCall = (id: number, path: string): ChatMessage => ({
			id,
			role: "assistant",
			blocks: [{ kind: "tool", name: "read", args: JSON.stringify({ path }) }],
			streaming: false,
		});
		const mkRes = (id: number): ChatMessage => ({
			id,
			role: "tool",
			blocks: [{ kind: "tool", name: "read", args: "ok", result: true }],
			streaming: false,
		});
		const done: ChatMessage = {
			id: 30,
			role: "assistant",
			blocks: [{ kind: "text", text: "Summary ready." }],
			streaming: false,
		};
		await act(async () => {
			root.render(
				<div className="chat-scroll">
					<MessageList
						messages={[
							user,
							mkCall(20, "D:/agents/pi-gui/src/a.ts"),
							mkRes(21),
							mkCall(22, "D:/agents/pi-gui/src/b.ts"),
							mkRes(23),
							mkCall(24, "D:/agents/pi-gui/src/c.ts"),
							mkRes(25),
							done,
						]}
						stream={null}
						streaming={false}
						working={false}
						workspace="D:/agents/pi-gui"
						t={t}
					/>
				</div>,
			);
		});
		const headBtn = container.querySelector(
			'.meta-group button[aria-expanded="false"]',
		) as HTMLButtonElement | null;
		await act(async () => {
			headBtn?.click();
		});
		const batch = container.querySelector(".meta-read-batch");
		expect(batch).not.toBeNull();
		expect(batch?.textContent).toContain("a.ts");
		expect(batch?.textContent).toContain("b.ts");
		expect(batch?.textContent).toContain("c.ts");
		expect(container.querySelector(".meta-read-batch-items")).toBeNull();

		const batchBtn = batch?.querySelector("button") as HTMLButtonElement | null;
		await act(async () => {
			batchBtn?.click();
		});
		expect(container.querySelector(".meta-read-batch-items")).not.toBeNull();
	});

	it("renders concise summary for settled non-empty thinking and skips empty thinking blocks", async () => {
		const c: ChatMessage = {
			id: 40,
			role: "assistant",
			blocks: [
				{ kind: "thinking", text: "   \n  " },
				{ kind: "thinking", text: "**Inspect workspace structure cleanly.**\nLet me read README." },
				{ kind: "tool", name: "read", args: JSON.stringify({ path: "README.md" }) },
			],
			streaming: false,
		};
		const r: ChatMessage = {
			id: 41,
			role: "tool",
			blocks: [{ kind: "tool", name: "read", args: "# Readme", result: true }],
			streaming: false,
		};
		const done: ChatMessage = {
			id: 42,
			role: "assistant",
			blocks: [{ kind: "text", text: "Checked." }],
			streaming: false,
		};
		await act(async () => {
			root.render(
				<div className="chat-scroll">
					<MessageList
						messages={[user, c, r, done]}
						stream={null}
						streaming={false}
						working={false}
						t={t}
					/>
				</div>,
			);
		});
		const headBtn = container.querySelector(
			'.meta-group button[aria-expanded="false"]',
		) as HTMLButtonElement | null;
		await act(async () => {
			headBtn?.click();
		});
		const thinkRows = container.querySelectorAll(".meta-think-row");
		expect(thinkRows.length).toBe(1);
		expect(thinkRows[0]?.textContent).toContain("Inspect workspace structure cleanly.");
	});

	it("summarizes todo_write calls and avoids stale tool names or duplicate timers during inter-tool pauses", async () => {
		const c: ChatMessage = {
			id: 50,
			role: "assistant",
			blocks: [
				{
					kind: "tool",
					name: "todo_write",
					args: JSON.stringify({
						todos: [
							{ content: "Scan repo", status: "completed" },
							{ content: "Reading core files", status: "in_progress" },
						],
					}),
				},
			],
			streaming: false,
		};
		const r: ChatMessage = {
			id: 51,
			role: "tool",
			blocks: [{ kind: "tool", name: "todo_write", args: "ok", result: true }],
			streaming: false,
		};

		// Inter-tool wait: call completed, run still active.
		await act(async () => {
			root.render(
				<div className="chat-scroll">
					<MessageList
						messages={[user, c, r]}
						stream={null}
						streaming={false}
						working
						textStreaming={false}
						t={t}
					/>
				</div>,
			);
		});

		const statusEl = container.querySelector('.meta-group.live [role="status"]');
		expect(statusEl).not.toBeNull();
		expect(statusEl?.textContent).toContain("Thinking");
		expect(statusEl?.textContent).not.toContain("Update todos");
		expect(container.querySelector('.meta-group [role="timer"]')).toBeNull();
		expect(container.textContent).toContain("Update todos");
		expect(container.textContent).toContain("1/2 · Reading core files");
	});
});
