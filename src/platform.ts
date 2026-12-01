/** Platform detection for keyboard shortcut labels. */
export const isMac =
	typeof navigator !== "undefined" &&
	/mac/i.test(
		(
			navigator as Navigator & {
				userAgentData?: { platform?: string };
			}
		).userAgentData?.platform ?? navigator.platform,
	);

/** Windows detection (custom title bar + in-app menu bar). */
export const isWin =
	typeof navigator !== "undefined" &&
	/win/i.test(
		(
			navigator as Navigator & {
				userAgentData?: { platform?: string };
			}
		).userAgentData?.platform ?? navigator.platform,
	);

/** Modifier key label: "⌘" on macOS, "Ctrl" elsewhere. */
export const MOD_KEY = isMac ? "⌘" : "Ctrl";
/** Separator used between modifier key and the next key in displayed shortcuts.
 *  On macOS the ⌘ glyph already acts as a visual separator; on other platforms
 *  we insert "+" so "CtrlN" reads as "Ctrl+N". */
export const MOD_KEY_SEP = isMac ? "" : "+";

/**
 * Windows path identity normalization: verbatim (`\\?\`) prefix off, forward
 * slashes, lower case, no redundant trailing separator (a bare drive root such
 * as `C:\` keeps its slash). Exported so the rules are testable on any host.
 */
export function normalizeWindowsPath(path: string): string {
	const normalized = path
		.replace(/^\\\\\?\\UNC\\/, "\\\\")
		.replace(/^\\\\\?\\/, "")
		.replace(/\//g, "\\")
		.toLowerCase();
	return normalized.length > 3 ? normalized.replace(/\\+$/, "") : normalized;
}

/**
 * Normalized identity key for a path.
 *
 * On Windows, pi's RPC `sessionFile` and the backend scan can disagree about
 * drive-letter case or path separators, and `std::fs::canonicalize` produces
 * verbatim (`\\?\`) prefixes. Keying any path-addressed map (project display
 * names, recently-used lists) by this string makes those spellings one entry.
 * Other platforms return the path unchanged.
 */
export function sessionPathKey(path: string): string {
	if (!isWin) return path;
	return normalizeWindowsPath(path);
}

/**
 * Compare two session-path spellings. A strict `===` would silently never
 * match on Windows (case / separators / verbatim prefix) and block the
 * new-session promotion, so compare normalized keys there. Other platforms
 * compare strictly.
 */
export function sameSessionPath(a: string, b: string): boolean {
	if (a === b) return true;
	if (!isWin) return false;
	return sessionPathKey(a) === sessionPathKey(b);
}
