import { describe, expect, it } from "vitest";
import { getMessages } from "../i18n";
import type { GroupEntry } from "../components/chat-rows";
import {
	extractThoughtSummary,
	extractToolEditDiffCounts,
	formatRelativePath,
	groupTimelineSteps,
	normalizeThoughtText,
	toolVerb,
} from "../components/timeline-utils";

function makeTool(msgId: number, blockIndex: number, name: string, args: string, opts?: { running?: boolean; error?: boolean }): GroupEntry {
	return {
		kind: "tool",
		msgId,
		blockIndex,
		block: { kind: "tool", name, args, error: opts?.error },
		result: null,
		resultStreaming: false,
		running: Boolean(opts?.running),
	};
}

function makeThink(msgId: number, blockIndex: number, text: string, running = false): GroupEntry {
	return {
		kind: "thinking",
		msgId,
		blockIndex,
		text,
		result: null,
		resultStreaming: false,
		running,
	};
}

describe("timeline-utils", () => {
	it("formats Windows and POSIX paths relative to workspace with dir/base split", () => {
		expect(formatRelativePath("D:/agents/pi-gui/src/App.tsx", "D:\\agents\\pi-gui\\")).toEqual({
			full: "D:/agents/pi-gui/src/App.tsx",
			display: "src/App.tsx",
			dir: "src/",
			base: "App.tsx",
		});
		expect(formatRelativePath("d:\\agents\\pi-gui\\README.md", "D:\\agents\\pi-gui")).toEqual({
			full: "d:\\agents\\pi-gui\\README.md",
			display: "README.md",
			dir: "",
			base: "README.md",
		});
		expect(formatRelativePath("/other/place/file.ts", "/work/repo")).toEqual({
			full: "/other/place/file.ts",
			display: "/other/place/file.ts",
			dir: "/other/place/",
			base: "file.ts",
		});
	});

	it("extracts concise single-line thought summaries", () => {
		expect(extractThoughtSummary("   \n\n  ")).toBe("");
		expect(
			extractThoughtSummary("\n## **Analyzing** `src/App.tsx` architecture\nSecond line details"),
		).toBe("Analyzing src/App.tsx architecture");
		const longLine = "A".repeat(140);
		const summary = extractThoughtSummary(longLine, 50);
		expect(summary.length).toBeLessThanOrEqual(50);
		expect(summary.endsWith("…")).toBe(true);
		expect(normalizeThoughtText("**Inspecting architecture files****Reading core files**")).toBe(
			"**Inspecting architecture files**\n**Reading core files**",
		);
		expect(extractThoughtSummary("**Inspecting architecture files****Reading core files**")).toBe(
			"Inspecting architecture files",
		);
		expect(extractThoughtSummary("**Inspecting architecture files**Reading core files")).toBe(
			"Inspecting architecture files",
		);
	});

	it("computes compact diff counts for edit and write args", () => {
		expect(
			extractToolEditDiffCounts(
				"edit",
				JSON.stringify({ path: "a.ts", oldText: "one\ntwo", newText: "one\nchanged\nthree" }),
			),
		).toEqual({ added: 2, removed: 1 });
		expect(
			extractToolEditDiffCounts("write", JSON.stringify({ path: "b.ts", content: "a\nb\nc\n" })),
		).toEqual({ added: 3, removed: 0 });
		expect(extractToolEditDiffCounts("edit", "{partial")).toBeNull();
	});

	it("maps localized verbs for standard and unknown tools", () => {
		const zh = getMessages("zh");
		const en = getMessages("en");
		expect(toolVerb("read", false, zh)).toBe("读取");
		expect(toolVerb("bash", true, zh)).toBe("执行");
		expect(toolVerb("todo_write", false, zh)).toBe("更新任务清单");
		expect(toolVerb("read", false, en)).toBe("Read");
		expect(toolVerb("todo_write", false, en)).toBe("Update todos");
		expect(toolVerb("mcp_custom_tool", false, zh)).toBe("Mcp Custom Tool");
	});

	it("coalesces consecutive settled reads, skips empty thoughts, and preserves active/errored reads", () => {
		const entries: GroupEntry[] = [
			makeTool(2, 0, "bash", '{"command":"ls"}'),
			makeThink(2, 1, "   \n  ", false),
			makeThink(2, 2, "**Inspecting package setup**", false),
			makeTool(2, 3, "read", '{"path":"README.md"}'),
			makeTool(2, 4, "read", '{"path":"package.json"}'),
			makeTool(2, 5, "read", '{"path":"Cargo.toml"}', { error: true }),
			makeTool(2, 6, "read", '{"path":"src/App.tsx"}', { running: true }),
		];
		const nodes = groupTimelineSteps(entries);
		expect(nodes.map((n) => n.kind)).toEqual(["tool", "thinking", "read-batch", "tool", "tool"]);
		expect(nodes[1].kind === "thinking" && nodes[1].summary).toBe("Inspecting package setup");
		expect(nodes[2].kind === "read-batch" && nodes[2].entries).toHaveLength(2);
	});
});
