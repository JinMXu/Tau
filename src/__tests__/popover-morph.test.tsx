// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	MorphPopover,
	MorphPopoverContent,
	MorphPopoverTrigger,
} from "../components/motion/popover-morph";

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
	vi.restoreAllMocks();
});

describe("MorphPopoverContent viewport collision positioning", () => {
	it("flips from bottom to top when the trigger sits near the bottom of the window", () => {
		Object.defineProperty(window, "innerHeight", { value: 760, configurable: true });
		Object.defineProperty(document.documentElement, "clientWidth", {
			value: 1200,
			configurable: true,
		});

		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);

		act(() => {
			root?.render(
				<MorphPopover open>
					<MorphPopoverTrigger>
						<button type="button" id="near-bottom-trigger">
							Actions
						</button>
					</MorphPopoverTrigger>
					<MorphPopoverContent side="bottom" align="end" sideOffset={6}>
						<div>Menu Content</div>
					</MorphPopoverContent>
				</MorphPopover>,
			);
		});

		const trigger = container.querySelector<HTMLButtonElement>("button")!;
		const dialog = document.querySelector<HTMLDivElement>(
			'[data-morph-popover-portal] [role="dialog"]',
		)!;
		expect(trigger).not.toBeNull();
		expect(dialog).not.toBeNull();

		// Simulate trigger near bottom-left of sidebar (y = 708..732 in a 760px window)
		// and a 176x180 menu panel that cannot fit in the 28px room below.
		vi.spyOn(trigger, "getBoundingClientRect").mockReturnValue({
			left: 190,
			top: 708,
			right: 214,
			bottom: 732,
			width: 24,
			height: 24,
			x: 190,
			y: 708,
			toJSON: () => ({}),
		});
		Object.defineProperty(dialog, "offsetWidth", { value: 176, configurable: true });
		Object.defineProperty(dialog, "offsetHeight", { value: 180, configurable: true });

		act(() => {
			window.dispatchEvent(new Event("resize"));
		});

		const portal = document.querySelector<HTMLDivElement>("[data-morph-popover-portal]")!;
		expect(portal.getAttribute("data-side")).toBe("top");
		// Flipped above trigger: 708 - 6 - 180 = 522px, completely inside [8, 752]
		expect(Number.parseFloat(portal.style.top)).toBe(522);
		expect(Number.parseFloat(portal.style.left)).toBe(38);
	});
});
