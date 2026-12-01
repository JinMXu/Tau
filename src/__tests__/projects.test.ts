import { describe, expect, it } from "vitest";
import { collectProjectWorkspaces } from "../lib/projects";
import type { PiSessionInfo } from "../pi";

function session(project: string | null, noProject = false): PiSessionInfo {
	return {
		path: `/sessions/${project ?? "none"}.jsonl`,
		name: "s",
		title: "s",
		project,
		noProject,
		model: null,
		createdAt: null,
		messageCount: 0,
		mtimeMs: 0,
		size: 0,
	};
}

describe("collectProjectWorkspaces", () => {
	it("keeps recents first, de-duplicates, and appends session projects", () => {
		const out = collectProjectWorkspaces(
			["D:/a", "D:/b", "D:/a"],
			[session("D:/c"), session("D:/b")],
			null,
		);
		expect(out).toEqual(["D:/a", "D:/b", "D:/c"]);
	});

	it("drops the no-project directory from both sources", () => {
		const out = collectProjectWorkspaces(
			["D:/a", "D:/scratch"],
			[session("D:/scratch", true), session("D:/b")],
			"D:/scratch",
		);
		expect(out).toEqual(["D:/a", "D:/b"]);
	});

	it("skips sessions flagged noProject even when their path differs", () => {
		// A stale flag must not leak an unrelated path into the project list.
		const out = collectProjectWorkspaces([], [session("D:/old-scratch", true)], null);
		expect(out).toEqual([]);
	});

	it("ignores sessions without a project", () => {
		expect(collectProjectWorkspaces([], [session(null)], null)).toEqual([]);
	});
});