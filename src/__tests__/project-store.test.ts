// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "vitest";
import type { MessageCatalog } from "../i18n";
import { projectAlias, projectLabel, projectNamesStore, setProjectName } from "../stores/project-store";
import { STORAGE_KEYS } from "../app-constants";

// Only the fields the labeler reads; the rest of the catalog is irrelevant here.
const t = { sidebar: { defaultProject: "No project" } } as unknown as MessageCatalog;

describe("project store", () => {
	beforeEach(() => {
		localStorage.clear();
		projectNamesStore.setState({ names: {} });
	});

	it("binds a display name and falls back to the folder name", () => {
		setProjectName("D:\\work\\demo", "检测报告");
		expect(projectAlias("D:\\work\\demo")).toBe("检测报告");
		expect(projectLabel(t, "D:\\work\\demo")).toBe("检测报告");

		setProjectName("D:\\work\\demo", null);
		expect(projectAlias("D:\\work\\demo")).toBeNull();
		expect(projectLabel(t, "D:\\work\\demo")).toBe("demo");
	});

	it("stores the folder's own name as no alias", () => {
		setProjectName("D:\\work\\demo", " demo ");
		expect(projectAlias("D:\\work\\demo")).toBeNull();
		expect(projectLabel(t, "D:\\work\\demo")).toBe("demo");
	});

	it("labels the empty path as the no-project group", () => {
		expect(projectLabel(t, null)).toBe("No project");
		expect(projectLabel(t, undefined)).toBe("No project");
	});

	it("persists aliases to localStorage and reloads them", () => {
		setProjectName("D:\\work\\demo", "Report");
		const raw = localStorage.getItem(STORAGE_KEYS.projectNames);
		expect(raw).toBeTruthy();
		expect(Object.values(JSON.parse(raw!) as Record<string, string>)).toContain("Report");

		// Simulate a reload: the loader drops malformed entries.
		const loaded = JSON.parse(raw!) as Record<string, string>;
		projectNamesStore.setState({ names: loaded });
		expect(projectLabel(t, "D:\\work\\demo")).toBe("Report");
	});
});