// @vitest-environment happy-dom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { ToolCard } from "../components/ToolCard";
import { getMessages } from "../i18n";

const t = getMessages("en");
(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

describe("ToolCard result images", () => {
	it("renders non-empty result images, portals lightbox to document.body, and closes on Escape", async () => {
		const el = document.createElement("div");
		document.body.appendChild(el);
		const root = createRoot(el);

		await act(async () => {
			root.render(
				<ToolCard
					block={{
						kind: "tool",
						name: "screenshot",
						args: "{}",
						result: true,
						images: [
							{ mimeType: "image/png", data: "iVBORw0KGgo=" },
							{ mimeType: "image/jpeg", data: "" },
						],
					}}
					running={false}
					t={t}
				/>,
			);
		});

		// Open the compact collapsible tool card so its body renders.
		const trigger = el.querySelector<HTMLButtonElement>("button");
		expect(trigger).not.toBeNull();
		await act(async () => {
			trigger?.click();
		});

		const imgs = Array.from(el.querySelectorAll("img"));
		expect(imgs).toHaveLength(1);
		expect(imgs[0].getAttribute("src")).toBe("data:image/png;base64,iVBORw0KGgo=");

		// Click the thumbnail: overlay must portal to document.body (escaping transforms).
		const imgBtn = el.querySelector<HTMLButtonElement>(".msg-img-btn");
		expect(imgBtn).not.toBeNull();
		await act(async () => {
			imgBtn?.click();
		});
		expect(el.querySelector(".img-overlay")).toBeNull();
		expect(document.body.querySelector(".img-overlay")).not.toBeNull();

		// Escape closes the portaled overlay.
		await act(async () => {
			document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		});
		expect(document.body.querySelector(".img-overlay")).toBeNull();

		await act(async () => {
			root.unmount();
		});
		el.remove();
	});
});
