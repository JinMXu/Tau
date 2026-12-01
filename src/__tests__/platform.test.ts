import { describe, expect, it } from "vitest";
import { isWin, normalizeWindowsPath, sessionPathKey } from "../platform";

describe("normalizeWindowsPath", () => {
	it("normalizes separators, case, verbatim prefixes and trailing slashes", () => {
		expect(normalizeWindowsPath("C:\\Projects\\Demo")).toBe("c:\\projects\\demo");
		expect(normalizeWindowsPath("c:/projects/demo/")).toBe("c:\\projects\\demo");
		expect(normalizeWindowsPath("\\\\?\\C:\\Projects\\Demo")).toBe("c:\\projects\\demo");
		expect(normalizeWindowsPath("\\\\?\\UNC\\server\\share")).toBe("\\\\server\\share");
	});

	it("keeps a bare drive root intact", () => {
		expect(normalizeWindowsPath("C:\\")).toBe("c:\\");
	});
});

describe("sessionPathKey", () => {
	it("is the identity on platforms whose paths are case-sensitive", () => {
		if (isWin) return;
		expect(sessionPathKey("/home/me/Project")).toBe("/home/me/Project");
	});

	it("normalizes on Windows", () => {
		if (!isWin) return;
		expect(sessionPathKey("C:\\Projects\\Demo\\")).toBe("c:\\projects\\demo");
	});
});