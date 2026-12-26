// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("../pi", () => ({
	authRemove: vi.fn().mockResolvedValue(undefined),
	authSetKey: vi.fn().mockResolvedValue(undefined),
	authStatus: vi.fn().mockResolvedValue([{ provider: "openai", hasKey: true, kind: "apiKey" }]),
	exportDiagnostics: vi.fn().mockResolvedValue({ ok: true }),
	llamaHasKey: vi.fn().mockResolvedValue(false),
	llamaSetKey: vi.fn().mockResolvedValue(undefined),
	piCustomProviders: vi.fn().mockResolvedValue([]),
	piInstalledSkills: vi.fn().mockResolvedValue([]),
	piMcpRemoveServer: vi.fn().mockResolvedValue(undefined),
	piMcpServers: vi.fn().mockResolvedValue([]),
	piMcpSetDisabled: vi.fn().mockResolvedValue(undefined),
	piMcpUpsertServer: vi.fn().mockResolvedValue(undefined),
	piPackageInstall: vi.fn().mockResolvedValue(undefined),
	piPackageRemove: vi.fn().mockResolvedValue(undefined),
	piPackages: vi.fn().mockResolvedValue([]),
	piProviderModelOverrideRemove: vi.fn().mockResolvedValue(undefined),
	piProviderModelRemove: vi.fn().mockResolvedValue(undefined),
	piProviderModels: vi.fn().mockResolvedValue([]),
	piProviders: vi.fn().mockResolvedValue([
		{ id: "openai", oauth: true, known: true },
		{ id: "deepseek", oauth: false, known: true },
		{ id: "anthropic", oauth: true, known: true },
	]),
	piRemoveCustomProvider: vi.fn().mockResolvedValue(undefined),
	sidecarPing: vi.fn().mockResolvedValue({ pi: "0.52.0", node: "22.0.0" }),
}));

import { SettingsPanel } from "../components/SettingsPanel";
import { getMessages } from "../i18n";
import { DEFAULT_SETTINGS, type AppSettings } from "../settings";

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

function renderSettings(opts?: {
	settings?: AppSettings;
	onChange?: (s: AppSettings) => void;
	onClose?: () => void;
	initialPage?:
		"general" | "appearance" | "providers" | "agent" | "prompt" | "mcp" | "about" | null;
	updateNotes?: string;
}) {
	if (!container) {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	}
	const onChange = opts?.onChange ?? vi.fn();
	const onClose = opts?.onClose ?? vi.fn();
	act(() => {
		root?.render(
			<SettingsPanel
				t={getMessages("zh")}
				settings={opts?.settings ?? DEFAULT_SETTINGS}
				onChange={onChange}
				sessionDir="C:/Users/test/.pi/sessions"
				archived={[]}
				onRestore={vi.fn()}
				onPurge={vi.fn()}
				onPurgeAll={vi.fn()}
				onPurgeProject={vi.fn()}
				onViewArchived={vi.fn()}
				onCompactArchived={vi.fn()}
				onClose={onClose}
				onOpenSessionDir={vi.fn()}
				onOpenScopedModels={vi.fn()}
				onReload={vi.fn()}
				onOpenLlama={vi.fn()}
				workspace="D:/agents/pi-gui"
				noProject={false}
				trustDecision={true}
				trustDefault="ask"
				onSetProjectTrust={vi.fn()}
				onSetDefaultTrust={vi.fn()}
				projects={["D:/agents/pi-gui"]}
				initialPage={opts?.initialPage ?? null}
				updateInfo={
					opts?.updateNotes
						? {
								available: true,
								current: "0.1.12",
								latest: "0.1.13",
								url: "https://github.com/example/tau/releases/tag/v0.1.13",
								notes: opts.updateNotes,
								checkedAtMs: Date.now(),
								publishedAt: null,
								fromCache: false,
							}
						: null
				}
			/>,
		);
	});
	return { onChange, onClose };
}

describe("SettingsPanel modal UX, search, and refactored tabs", () => {
	it("clears Quick Search on first Escape and closes the modal on second Escape", () => {
		const onClose = vi.fn();
		renderSettings({ initialPage: "general", onClose });

		const searchInput = document.querySelector<HTMLInputElement>(".settings-search-box input");
		expect(searchInput).not.toBeNull();

		// Type a search query ("霞鹜文楷" -> matches Chat Font in Appearance)
		act(() => {
			const setter = Object.getOwnPropertyDescriptor(
				window.HTMLInputElement.prototype,
				"value",
			)?.set;
			setter?.call(searchInput, "霞鹜文楷");
			searchInput?.dispatchEvent(new Event("input", { bubbles: true }));
			searchInput?.dispatchEvent(new Event("change", { bubbles: true }));
		});

		expect(document.querySelectorAll(".settings-search-hit").length).toBeGreaterThan(0);

		// First Escape clears the search query without closing Settings
		act(() => {
			window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		});
		expect(onClose).not.toHaveBeenCalled();
		expect(searchInput?.value).toBe("");

		// Second Escape closes the Settings modal
		act(() => {
			window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
		});
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("jumps to target tab via Quick Search and remembers last visited tab across remounts", () => {
		renderSettings({ initialPage: "general" });

		const searchInput = document.querySelector<HTMLInputElement>(".settings-search-box input");
		act(() => {
			const setter = Object.getOwnPropertyDescriptor(
				window.HTMLInputElement.prototype,
				"value",
			)?.set;
			setter?.call(searchInput, "字号");
			searchInput?.dispatchEvent(new Event("input", { bubbles: true }));
			searchInput?.dispatchEvent(new Event("change", { bubbles: true }));
		});

		const firstHit = document.querySelector<HTMLButtonElement>(".settings-search-hit");
		expect(firstHit).not.toBeNull();
		act(() => {
			firstHit?.click();
		});

		// Landed on Appearance tab with live preview and font-size stepper
		expect(document.querySelector(".appearance-live-preview")).not.toBeNull();
		expect(document.querySelector(".font-size-stepper")).not.toBeNull();

		// Unmount & reopen without initialPage -> remembers "appearance"
		act(() => {
			root?.unmount();
			root = null;
			container?.remove();
			container = null;
		});
		renderSettings({ initialPage: null });
		expect(document.querySelector(".appearance-live-preview")).not.toBeNull();
	});

	it("uses positive-logic built-in tool toggles and one-click Enable All in AgentTab", () => {
		const onChange = vi.fn();
		renderSettings({
			initialPage: "prompt", // legacy alias maps cleanly to "agent"
			settings: { ...DEFAULT_SETTINGS, excludedTools: ["bash"] },
			onChange,
		});

		const pills = Array.from(document.querySelectorAll<HTMLButtonElement>(".agent-tool-pill"));
		expect(pills.length).toBe(7);

		const bashPill = pills.find((p) => p.textContent?.includes("bash"));
		const readPill = pills.find((p) => p.textContent?.includes("read"));
		expect(bashPill?.getAttribute("aria-pressed")).toBe("false");
		expect(readPill?.getAttribute("aria-pressed")).toBe("true");

		// Clicking an enabled tool ("read") adds it to excludedTools
		act(() => {
			readPill?.click();
		});
		expect(onChange).toHaveBeenCalledWith(
			expect.objectContaining({ excludedTools: ["read", "bash"] }),
		);

		// Clicking "全部启用" clears excludedTools
		const enableAllBtn = Array.from(document.querySelectorAll<HTMLButtonElement>("button")).find(
			(b) => b.textContent?.trim() === "全部启用",
		);
		expect(enableAllBtn).toBeDefined();
		act(() => {
			enableAllBtn?.click();
		});
		expect(onChange).toHaveBeenCalledWith(expect.objectContaining({ excludedTools: [] }));
	});

	it("renders unified ProvidersTab with configured providers pinned and dual OAuth/Key actions", async () => {
		await act(async () => {
			renderSettings({ initialPage: "providers" });
			await Promise.resolve();
		});

		// Configured group + built-in catalog group both render without splitting OAuth away from API Key
		const bodyText = document.body.textContent ?? "";
		expect(bodyText).toContain("已配置服务商");
		expect(bodyText).toContain("内置服务商目录");
		expect(bodyText).toContain("OpenAI");
		expect(bodyText).toContain("Anthropic (Claude)");
		expect(bodyText).toContain("DeepSeek");
	});

	it("renders software update release notes as formatted Markdown in AboutTab", async () => {
		await act(async () => {
			renderSettings({
				initialPage: "about",
				updateNotes: "### 新增与优化\n\n- **设置重构**：支持 `Ctrl+F` 全局搜索",
			});
			await Promise.resolve();
		});

		const notesBox = document.querySelector(".release-notes-markdown");
		expect(notesBox).not.toBeNull();
		expect(notesBox?.querySelector("pre")).toBeNull();
		expect(notesBox?.querySelector(".markdown-body")).not.toBeNull();
		expect(notesBox?.querySelector("strong")?.textContent).toBe("设置重构");
		expect(notesBox?.querySelector("code")?.textContent).toBe("Ctrl+F");
	});
});
