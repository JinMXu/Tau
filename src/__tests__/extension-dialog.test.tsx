// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ExtensionDialog, type ExtensionRequest } from "../components/ExtensionDialog";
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

describe("ExtensionDialog project trust localization", () => {
	it("renders localized Chinese copy and emits verbatim SDK option values", () => {
		const onRespond = vi.fn();
		const request: ExtensionRequest = {
			id: "trust-req-1",
			method: "select",
			title:
				"Trust project folder?\nD:\\agents\\pi-gui\n\nThis allows pi to load .pi settings and resources, install missing project packages, and execute project extensions.",
			options: [
				"Trust",
				"Trust parent folder (D:\\agents)",
				"Trust (this session only)",
				"Do not trust",
				"Do not trust (this session only)",
			],
		};

		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);

		act(() => {
			root?.render(<ExtensionDialog request={request} onRespond={onRespond} t={getMessages("zh")} />);
		});

		const text = document.body.textContent ?? "";
		expect(text).toContain("信任此项目目录？");
		expect(text).toContain("D:\\agents\\pi-gui");
		expect(text).toContain("信任后将允许加载该目录的 .pi 配置与资源");

		const buttons = Array.from(document.body.querySelectorAll("button"));
		const trustBtn = buttons.find((b) => b.textContent?.trim() === "信任此项目");
		const trustParentBtn = buttons.find((b) => b.textContent?.trim() === "信任父目录 (D:\\agents)");
		expect(trustBtn).toBeDefined();
		expect(trustParentBtn).toBeDefined();

		act(() => {
			trustBtn?.click();
		});
		expect(onRespond).toHaveBeenCalledWith("trust-req-1", { value: "Trust" });

		act(() => {
			trustParentBtn?.click();
		});
		expect(onRespond).toHaveBeenCalledWith("trust-req-1", {
			value: "Trust parent folder (D:\\agents)",
		});
	});
});
