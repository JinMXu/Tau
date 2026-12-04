import type { PiSessionInfo } from "../pi";

/** Expand-toggle key for the "任务" section (no-project sessions, last). */
export const TASKS_KEY = "__tasks__";

/** Expand-toggle key for the "项目" section as a whole. */
export const PROJECTS_SECTION_KEY = "__projects__";

/** How the task list organizes sessions (筛选视图). */
export type SidebarView = "projects" | "recent";

/** One project folder plus the sessions currently shown under it. */
export interface SidebarProjectGroup {
	project: string;
	sessions: PiSessionInfo[];
}

export interface SidebarSections {
	/** Pinned sessions in pin order (stale/archived pins are dropped). */
	pinnedSessions: PiSessionInfo[];
	/** Pinned projects in pin order, each with its unpinned sessions. */
	pinnedProjects: SidebarProjectGroup[];
	/** Unpinned projects with their unpinned sessions. */
	projectGroups: SidebarProjectGroup[];
	/** Unpinned no-project sessions — the 任务 section, always last. */
	taskSessions: PiSessionInfo[];
	/**
	 * 最近更新 view: every session flattened, newest first, chunked into
	 * 今天/昨天/近 7 天/更早. Empty in the other views.
	 */
	recentBuckets: RecentBucket[];
	/** The view these sections were built for. */
	view: SidebarView;
}

/** One 最近更新 segment: sessions whose mtime falls into the same period. */
export interface RecentBucket {
	key: "today" | "yesterday" | "last7Days" | "earlier";
	sessions: PiSessionInfo[];
}

/**
 * Split the session list into the three sidebar sections: 已置顶 (pinned
 * sessions + pinned projects), 项目 (the remaining project folders) and 任务
 * (no-project sessions, which always render last).
 *
 * A pinned session leaves its project group entirely; a pinned project keeps
 * its unpinned sessions nested under it, inside the pinned section. A project
 * whose every session is pinned stays reachable in 项目 as an empty folder, so
 * it can still be un/pinned or renamed.
 *
 * `view` switches the organization (筛选视图): "projects" is the layout above;
 * "recent" ignores projects and pins entirely, flattening every session
 * newest-first into 今天/昨天/近 7 天/更早 buckets.
 */
export function buildSidebarSections(
	sessions: readonly PiSessionInfo[],
	pinnedSessionPaths: readonly string[],
	pinnedProjectPaths: readonly string[],
	options: {
		view?: SidebarView;
		nowMs?: number;
	} = {},
): SidebarSections {
	const view = options.view ?? "projects";
	if (view === "recent") {
		return {
			pinnedSessions: [],
			pinnedProjects: [],
			projectGroups: [],
			taskSessions: [],
			recentBuckets: buildRecentBuckets(sessions, options.nowMs ?? Date.now()),
			view,
		};
	}

	const pinnedSessionSet = new Set(pinnedSessionPaths);
	const pinnedProjectSet = new Set(pinnedProjectPaths);

	// Pending (optimistic) rows can never be pinned — keep them out of the
	// pinned section so a stale pin path can't resurrect them there.
	const pinnable = new Map(sessions.filter((s) => !s.pending).map((s) => [s.path, s]));
	const pinnedSessions = pinnedSessionPaths
		.map((path) => pinnable.get(path))
		.filter((s): s is PiSessionInfo => s !== undefined);

	const pinnedChildren = new Map<string, PiSessionInfo[]>();
	const projectSessions = new Map<string, PiSessionInfo[]>();
	const taskSessions: PiSessionInfo[] = [];

	for (const s of sessions) {
		if (!s.pending && pinnedSessionSet.has(s.path)) continue;
		// "No project" sessions (and legacy ones whose header has no cwd)
		// are tasks: both mean "not attached to a project directory".
		if (s.noProject || !s.project) {
			taskSessions.push(s);
			continue;
		}
		const bucket = pinnedProjectSet.has(s.project) ? pinnedChildren : projectSessions;
		const list = bucket.get(s.project);
		if (list) list.push(s);
		else bucket.set(s.project, [s]);
	}

	// A project whose every session is pinned must stay reachable in 项目
	// (as an empty folder) unless it is itself pinned.
	for (const s of sessions) {
		if (s.noProject || !s.project) continue;
		if (!pinnedProjectSet.has(s.project) && !projectSessions.has(s.project)) {
			projectSessions.set(s.project, []);
		}
	}

	const ownsSessions = (project: string) =>
		sessions.some((s) => !s.noProject && s.project === project);

	const projectGroups = [...projectSessions].map(([project, list]) => ({
		project,
		sessions: list,
	}));

	return {
		pinnedSessions,
		// Preserve the pin order (prepend-on-pin), not the session iteration
		// order. A pinned project shows even when all of its sessions are
		// themselves pinned (they nest under it), and a stale pin whose folder
		// has no sessions left is dropped.
		pinnedProjects: pinnedProjectPaths
			.filter(ownsSessions)
			.map((project) => ({ project, sessions: pinnedChildren.get(project) ?? [] })),
		projectGroups,
		taskSessions,
		recentBuckets: [],
		view,
	};
}

/**
 * Chunk a newest-first session list into 今天 / 昨天 / 近 7 天 / 更早 by
 * local calendar day, then a 7-day window. `sessions` may arrive in any
 * order; the buckets re-sort by mtime descending.
 */
export function buildRecentBuckets(
	sessions: readonly PiSessionInfo[],
	nowMs: number,
): RecentBucket[] {
	const now = new Date(nowMs);
	const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
	const DAY = 24 * 60 * 60 * 1000;
	const startOfYesterday = startOfToday - DAY;
	const startOf7Days = startOfToday - 6 * DAY;

	const buckets: RecentBucket[] = [
		{ key: "today", sessions: [] },
		{ key: "yesterday", sessions: [] },
		{ key: "last7Days", sessions: [] },
		{ key: "earlier", sessions: [] },
	];
	const indexByKey = new Map(buckets.map((b, i) => [b.key, i]));
	for (const s of sessions) {
		const mtime = s.mtimeMs;
		const key: RecentBucket["key"] =
			mtime >= startOfToday
				? "today"
				: mtime >= startOfYesterday
					? "yesterday"
					: mtime >= startOf7Days
						? "last7Days"
						: "earlier";
		buckets[indexByKey.get(key)!].sessions.push(s);
	}
	for (const bucket of buckets) {
		bucket.sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);
	}
	// Drop empty trailing buckets while preserving order.
	return buckets.filter((b) => b.sessions.length > 0);
}
