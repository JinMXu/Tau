import { describe, expect, it } from "vitest";
import { buildSidebarSections } from "../lib/sidebar-groups";
import type { PiSessionInfo } from "../pi";

function session(
	path: string,
	project: string | null,
	opts: { noProject?: boolean; pending?: boolean } = {},
): PiSessionInfo {
	return {
		path,
		name: path,
		title: path,
		project,
		noProject: opts.noProject,
		pending: opts.pending,
		model: null,
		createdAt: null,
		messageCount: 0,
		mtimeMs: 0,
		size: 0,
	};
}

describe("buildSidebarSections", () => {
	it("splits pinned sessions, pinned projects, projects and tasks", () => {
		const sections = buildSidebarSections(
			[
				session("/s/pinned-a", "/p/one"),
				session("/s/one", "/p/one"),
				session("/s/two", "/p/two"),
				session("/s/task", null, { noProject: true }),
			],
			["/s/pinned-a"],
			["/p/two"],
		);
		expect(sections.pinnedSessions.map((s) => s.path)).toEqual(["/s/pinned-a"]);
		expect(sections.pinnedProjects.map((g) => g.project)).toEqual(["/p/two"]);
		expect(sections.pinnedProjects[0].sessions.map((s) => s.path)).toEqual(["/s/two"]);
		expect(sections.projectGroups.map((g) => g.project)).toEqual(["/p/one"]);
		expect(sections.projectGroups[0].sessions.map((s) => s.path)).toEqual(["/s/one"]);
		expect(sections.taskSessions.map((s) => s.path)).toEqual(["/s/task"]);
	});

	it("orders pinned sessions and pinned projects by pin order", () => {
		const sections = buildSidebarSections(
			[
				session("/s/b", "/p/x"),
				session("/s/a", "/p/x"),
				session("/s/y2", "/p/y"),
				session("/s/y1", "/p/y"),
			],
			["/s/a", "/s/b"],
			["/p/y", "/p/x"],
		);
		expect(sections.pinnedSessions.map((s) => s.path)).toEqual(["/s/a", "/s/b"]);
		expect(sections.pinnedProjects.map((g) => g.project)).toEqual(["/p/y", "/p/x"]);
		// /p/x is pinned too, so its (fully pinned) sessions nest under it in
		// the pinned section and it never appears as an empty 项目 group.
		expect(sections.projectGroups.map((g) => g.project)).toEqual([]);
	});

	it("drops stale pins (archived/deleted sessions, empty projects)", () => {
		const sections = buildSidebarSections(
			[session("/s/live", "/p/one")],
			["/s/gone"],
			["/p/vanished"],
		);
		expect(sections.pinnedSessions).toEqual([]);
		expect(sections.pinnedProjects).toEqual([]);
		expect(sections.projectGroups.map((g) => g.project)).toEqual(["/p/one"]);
	});

	it("keeps a fully pinned unpinned project reachable as an empty group", () => {
		const sections = buildSidebarSections(
			[session("/s/only", "/p/one")],
			["/s/only"],
			[],
		);
		const group = sections.projectGroups.find((g) => g.project === "/p/one");
		expect(group).toBeDefined();
		expect(group!.sessions).toEqual([]);
	});

	it("never pins pending (optimistic) sessions into the pinned section", () => {
		const sections = buildSidebarSections(
			[
				session("pending://1", "/p/one", { pending: true }),
				session("/s/task", null, { noProject: true, pending: true }),
			],
			["pending://1", "/s/task"],
			[],
		);
		expect(sections.pinnedSessions).toEqual([]);
		// Pending rows stay visible in their normal bucket.
		expect(sections.projectGroups[0].sessions.map((s) => s.path)).toEqual(["pending://1"]);
		expect(sections.taskSessions.map((s) => s.path)).toEqual(["/s/task"]);
	});

	it("routes legacy sessions without a cwd to tasks", () => {
		const sections = buildSidebarSections([session("/s/legacy", null)], [], []);
		expect(sections.taskSessions.map((s) => s.path)).toEqual(["/s/legacy"]);
		expect(sections.projectGroups).toEqual([]);
	});
});