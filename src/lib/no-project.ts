import { STORAGE_KEYS } from "../app-constants";
import { sessionPathKey } from "../platform";
import { noProjectDir } from "../pi";

/**
 * The working directory "no project" sessions run in, cached module-side.
 *
 * It is cached (and mirrored into localStorage) because the composer and the
 * sidebar need the answer during the very first render — before the backend
 * round-trip that creates/reports the directory settles. `null` means "not
 * known yet", which reads as "not the no-project directory" and simply
 * degrades to normal project behaviour.
 */
let cached: string | null = (() => {
	try {
		return localStorage.getItem(STORAGE_KEYS.noProjectDir);
	} catch {
		return null;
	}
})();

/** Synchronous check against the cached directory (never calls the backend). */
export function isNoProjectPath(path: string | null | undefined): boolean {
	if (!path || !cached) return false;
	return sessionPathKey(path) === sessionPathKey(cached);
}

/** The cached directory, or null when it has not been resolved yet. */
export function noProjectDirCached(): string | null {
	return cached;
}

/**
 * Resolve the directory from the backend (which also creates it on disk) and
 * cache it. Errors fall back to the previous cache so a transient failure does
 * not flip the UI back into "pick a folder" mode.
 */
export async function loadNoProjectDir(): Promise<string | null> {
	try {
		const dir = await noProjectDir();
		cached = dir;
		try {
			localStorage.setItem(STORAGE_KEYS.noProjectDir, dir);
		} catch {
			/* storage disabled: the module cache still works for this session */
		}
		return dir;
	} catch {
		return cached;
	}
}