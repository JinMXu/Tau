// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ContextUsagePopover } from "../components/ContextUsagePopover";
import { Modal } from "../components/Modal";
import { TooltipProvider } from "../components/motion/tooltip";
import { getMessages } from "../i18n";

let root: Root | null = null;
let container: HTMLDivElement | null = null;

afterEach(() => {
	if (root) {
		act(() => {
			root?.unmount();
		});
		root = null;
	}
	if (container) {
		container.remove();
		container = null;
	}
});

describe("ContextUsagePopover & Modal header layout", () => {
	it("renders cache hit rate, TTFT, tok/s, and cumulative token/turn telemetry when opened", () => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);

		act(() => {
			root?.render(
				<TooltipProvider>
					<ContextUsagePopover
						t={getMessages("zh")}
						connected={true}
						streaming={false}
						onCompact={vi.fn()}
						stats={{
							userMessages: 6,
							toolCalls: 14,
							tokens: {
								input: 12_000,
								output: 4_000,
								cacheRead: 52_000,
								cacheWrite: 2_000,
								total: 70_000,
							},
							contextUsage: {
								tokens: 66_000,
								contextWindow: 200_000,
								percent: 33,
							},
							perf: {
								cacheHitRate: 78.8,
								lastTTFT: 420,
								avgTTFT: 510,
								tokensPerSec: 64.2,
							},
						}}
					/>
				</TooltipProvider>,
			);
		});

		const trigger = container.querySelector<HTMLButtonElement>("button[aria-expanded]");
		expect(trigger).not.toBeNull();
		act(() => {
			trigger?.click();
		});

		const text = container.textContent ?? "";
		expect(text).toContain("缓存命中");
		expect(text).toContain("78.8%");
		expect(text).toContain("TTFT");
		expect(text).toContain("420 ms");
		expect(text).toContain("生成速率");
		expect(text).toContain("64.2 tok/s");
		expect(text).toContain("会话累计消耗");
		expect(text).toContain("70K tokens");
		expect(text).toContain("12K (+2K 写入)");
		expect(text).toContain("52K");
		expect(text).toContain("4K");
		expect(text).toContain("6 轮 · 14 次");
	});

	it("groups Modal headerActions inside the right-hand cluster next to close button", () => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);

		act(() => {
			root?.render(
				<Modal
					open
					onClose={vi.fn()}
					title="Git 图谱"
					closeLabel="关闭"
					headerActions={
						<button type="button" id="hdr-refresh">
							Refresh
						</button>
					}
				>
					<div>Body</div>
				</Modal>,
			);
		});

		const header = document.body.querySelector(".tree-dialog-header");
		expect(header).not.toBeNull();
		// Strictly 2 direct children: [h3 title] and [right actions cluster containing headerActions + close]
		expect(header?.children.length).toBe(2);
		expect(header?.children[1]?.querySelector("#hdr-refresh")).not.toBeNull();
	});
});
