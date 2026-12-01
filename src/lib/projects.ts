import type { PiSessionInfo } from "../pi";
import { sessionPathKey } from "../platform";

/**
 * Project paths for the composer picker and scope dropdowns: recently used
 * directories first, then any project discovered from existing sessions.
 *
 * "No project" is a mode, not a project — its directory must never show up in
 * these lists, otherwise picking it from the menu would look like a normal
 * project and leak the internal path into every project-scoped setting.
 */
export function collectProjectWorkspaces(
	recent: readonly string[],
	sessions: readonly PiSessionInfo[],
	noProjectDir: string | null,
): string[] {
	const noProjectKey = noProjectDir ? sessionPathKey(noProjectDir) : null;
	const seen = new Set<string>();
	const out: string[] = [];
	const push = (path: string) => {
		const key = sessionPathKey(path);
		if (noProjectKey !== null && key === noProjectKey) return;
		if (seen.has(key)) return;
		seen.add(key);
		out.push(path);
	};
	for (const path of recent) push(path);
	for (const session of sessions) {
		if (session.project && !session.noProject) push(session.project);
	}
	return out;
}