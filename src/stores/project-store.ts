import { useCallback } from "react";
import { STORAGE_KEYS } from "../app-constants";
import { projectNameFromPath } from "../format";
import type { MessageCatalog } from "../i18n";
import { createStore, useStore } from "../lib/create-store";
import { isNoProjectPath } from "../lib/no-project";
import { sessionPathKey } from "../platform";

/**
 * Project display names ("创建项目" binds a name to a folder).
 *
 * Paths stay the only project identity — `workspaces`, `PiSessionInfo.project`
 * and every backend command keep using plain directory strings. This store is
 * a rename overlay on top: one alias per normalized path, with the folder's
 * basename as the fallback. Keeping it separate means renaming a project never
 * touches session files or the backend's notion of where a session lives.
 */
interface ProjectNamesState {
	/** Explicit names keyed by `sessionPathKey(path)`. */
	names: Record<string, string>;
}

function loadNames(): Record<string, string> {
	try {
		const raw = localStorage.getItem(STORAGE_KEYS.projectNames);
		if (!raw) return {};
		const parsed = JSON.parse(raw) as unknown;
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
		const out: Record<string, string> = {};
		for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
			if (typeof value === "string" && value.trim()) out[key] = value.trim();
		}
		return out;
	} catch {
		return {};
	}
}

export const projectNamesStore = createStore<ProjectNamesState>({ names: loadNames() });

function persist(names: Record<string, string>): void {
	try {
		localStorage.setItem(STORAGE_KEYS.projectNames, JSON.stringify(names));
	} catch {
		/* storage full or disabled: the in-memory name still applies this session */
	}
}

/**
 * Bind `name` to `path`, or clear the alias with null/empty. A name equal to
 * the folder's own basename is stored as "no alias" so a later folder rename
 * is not shadowed by a stale duplicate.
 */
export function setProjectName(path: string, name: string | null): void {
	if (!path) return;
	const key = sessionPathKey(path);
	const next = { ...projectNamesStore.getState().names };
	const trimmed = name?.trim() ?? "";
	if (!trimmed || trimmed === projectNameFromPath(path)) delete next[key];
	else next[key] = trimmed;
	projectNamesStore.setState({ names: next });
	persist(next);
}

/** Look up the explicit alias, if any (non-reactive). */
export function projectAlias(path: string | null | undefined): string | null {
	if (!path) return null;
	return projectNamesStore.getState().names[sessionPathKey(path)] ?? null;
}

/**
 * Display name without the "no project" translation: the alias when one is
 * bound, else the folder's basename. Used to seed the rename dialog.
 */
export function projectDisplayName(path: string | null | undefined): string {
	if (!path) return "";
	const alias = projectNamesStore.getState().names[sessionPathKey(path)];
	return alias ?? projectNameFromPath(path);
}

function labelOf(
	names: Record<string, string> | null,
	t: MessageCatalog,
	path: string | null | undefined,
): string {
	if (!path || isNoProjectPath(path)) return t.sidebar.defaultProject;
	const alias = (names ?? projectNamesStore.getState().names)[sessionPathKey(path)];
	return alias ?? projectNameFromPath(path);
}

/** Non-reactive label for callbacks (reads the store at call time). */
export function projectLabel(t: MessageCatalog, path: string | null | undefined): string {
	return labelOf(null, t, path);
}

/**
 * Reactive labeler for render code: `const labelFor = useProjectLabeler(t)`
 * then `labelFor(path)`. Subscribing once per component keeps rename
 * propagation immediate without a hook per list row.
 */
export function useProjectLabeler(t: MessageCatalog): (path: string | null | undefined) => string {
	const names = useStore(projectNamesStore, (s) => s.names);
	return useCallback((path: string | null | undefined) => labelOf(names, t, path), [names, t]);
}