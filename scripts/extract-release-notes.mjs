import { execFileSync } from "node:child_process";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const args = process.argv.slice(2);
const useGithubOutput = args.includes("--github-output");
const tagArg = args.find((arg) => !arg.startsWith("--"));
const rawTag = tagArg || process.env.GITHUB_REF_NAME || "";

if (!rawTag) {
	console.error("Usage: node scripts/extract-release-notes.mjs <tag> [--github-output]");
	process.exit(1);
}

const version = rawTag.replace(/^v/, "");

function escapeRegExp(value) {
	return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function extractFromChangelog(tag, ver) {
	if (!existsSync("CHANGELOG.md")) return "";
	const content = readFileSync("CHANGELOG.md", "utf8").replace(/\r\n/g, "\n");
	const lines = content.split("\n");
	const headingRe = new RegExp(`^##\\s+(?:${escapeRegExp(tag)}|v?${escapeRegExp(ver)})(?:\\s|$)`);

	let start = -1;
	for (let i = 0; i < lines.length; i++) {
		if (headingRe.test(lines[i])) {
			start = i + 1;
			break;
		}
	}
	if (start === -1) return "";

	const collected = [];
	for (let i = start; i < lines.length; i++) {
		if (/^##\s+/.test(lines[i])) break;
		collected.push(lines[i]);
	}
	return collected.join("\n").trim();
}

function extractFromGitLog(tag) {
	try {
		const tags = execFileSync("git", ["tag", "--sort=-v:refname"], { encoding: "utf8" })
			.split(/\r?\n/)
			.map((t) => t.trim())
			.filter(Boolean);
		const currentIndex = tags.indexOf(tag);
		const prevTag = currentIndex >= 0 ? tags[currentIndex + 1] : tags[0];
		const range = prevTag ? `${prevTag}..HEAD` : "HEAD";
		const log = execFileSync("git", ["log", "--no-merges", "--pretty=format:- %s", range], {
			encoding: "utf8",
		});
		return log
			.split(/\r?\n/)
			.map((line) => line.trim())
			.filter((line) => line && !/^- chore:\s*release\b/i.test(line))
			.join("\n");
	} catch {
		return "";
	}
}

let notes = extractFromChangelog(rawTag, version);
if (!notes) {
	notes = extractFromGitLog(rawTag);
}
if (!notes) {
	notes = `- ${rawTag}`;
}

if (useGithubOutput && process.env.GITHUB_OUTPUT) {
	const delimiter = "EOF_RELEASE_NOTES_TAU";
	appendFileSync(process.env.GITHUB_OUTPUT, `body<<${delimiter}\n${notes}\n${delimiter}\n`, "utf8");
} else {
	console.log(notes);
}
