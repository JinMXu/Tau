#!/usr/bin/env node
// Vendor the pi runtime that ships inside the Tau installer.
//
// Produces src-tauri/resources/pi-runtime/:
//   node/node.exe (Windows) | node/node (macOS/Linux)      — standalone Node runtime
//   npm/                                                   — the npm shipped with that Node release
//   bin/npm.cmd (Windows) | bin/npm (macOS/Linux)          — starts that npm on that node
//   node_modules/…/pi-coding-agent/dist/bundle/cli.js      — npm-installed pi
//   manifest.json                                          — version stamp
//
// tauri.conf.json maps that folder into the bundle as `pi-runtime/`, and the
// Rust probe chain (probe_vendored_dir) picks it up ahead of PATH lookups, so
// end users never need to install the pi CLI themselves.
//
// npm ships with the runtime because pi's package manager shells out to `npm`
// to install extensions and skills, and Tau's premise is that the machine has
// no Node.js: without it every package install fails with `spawn npm ENOENT`.
// The launcher in bin/ is what the SDK's `npm` resolves to — see
// exposeBundledNpm() in session-controller.mjs.
//
// Usage:
//   node scripts/vendor-pi.mjs            # skip when the manifest already matches
//   node scripts/vendor-pi.mjs --force    # re-download / re-install
//   node scripts/vendor-pi.mjs --pi=0.85.1 --node=v22.23.2
//
// Note: run it through `node` (or `npm run vendor:pi -- --pi=…/--node=…`) —
// `npm run vendor:pi -- --force` does NOT work, npm swallows `--force` itself.
//
// The Node download matches the host platform: the official win-x64 zip on
// Windows, the <platform>-<arch> tarball elsewhere. Each archive is verified
// against nodejs.org's SHASUMS256.txt and carries the runtime and its npm, so
// one download and one checksum cover both. Extraction uses Windows' own
// bsdtar (System32) on Windows — a GNU tar on PATH, as in Git Bash, cannot
// read zip — and the system `tar` elsewhere. Run from the repo root via
// `npm run vendor:pi`.

import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
	copyFileSync,
	createWriteStream,
	chmodSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { Readable } from "node:stream";
import { basename, delimiter, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pipeline } from "node:stream/promises";

const PI_VERSION_DEFAULT = "1.11.0";
// LTS, ≥20 required by pi. Floor is v22.15.0: zlib gained zstd support there
// (zlib.createZstdDecompress), and pi's HTTP client dies with an unhandled
// `TypeError: zlib.createZstdDecompress is not a function` as soon as any
// endpoint answers `Content-Encoding: zstd` — pi.dev's model catalog and
// version endpoints already do on the older runtime, which crash-loops the
// whole app on startup.
const NODE_VERSION_DEFAULT = "v22.23.2";

const args = process.argv.slice(2);
const force = args.includes("--force");
const opt = (name) => {
	const hit = args.find((a) => a.startsWith(`--${name}=`));
	return hit ? hit.split("=").slice(1).join("=") : undefined;
};
const PI_VERSION = opt("pi") ?? PI_VERSION_DEFAULT;
const NODE_VERSION = (opt("node") ?? NODE_VERSION_DEFAULT).replace(/^v?/i, "v");
const TARGET_ARCH = opt("arch") || process.env.TAU_TARGET_ARCH || process.arch;

const log = (...m) => console.log("[vendor-pi]", ...m);
const die = (m) => {
	console.error("[vendor-pi]", m);
	process.exit(1);
};

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(PI_VERSION)) {
	die(`invalid --pi version '${PI_VERSION}' (expected semver e.g. 1.11.0)`);
}
if (!/^v\d+\.\d+\.\d+$/.test(NODE_VERSION)) {
	die(`invalid --node version '${NODE_VERSION}' (expected vMAJOR.MINOR.PATCH e.g. v22.23.2)`);
}
if (!["x64", "arm64"].includes(TARGET_ARCH)) {
	die(`invalid --arch / TAU_TARGET_ARCH '${TARGET_ARCH}' (expected x64 or arm64)`);
}
const isCrossArch = TARGET_ARCH !== process.arch;

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dest = resolve(root, "src-tauri", "resources", "pi-runtime");
const manifestPath = resolve(dest, "manifest.json");
const nodeExe = resolve(dest, "node", process.platform === "win32" ? "node.exe" : "node");
// Outside `dest/node_modules` on purpose: `npm ci` of the pi tree prunes
// whatever it does not own.
const npmDir = resolve(dest, "npm");
const npmCli = resolve(npmDir, "bin", "npm-cli.js");
const npmLauncher = resolve(dest, "bin", process.platform === "win32" ? "npm.cmd" : "npm");
const cliJs = resolve(
	dest,
	"node_modules",
	"@earendil-works",
	"pi-coding-agent",
	"dist",
	"bundle",
	"cli.js",
);

// A local package.json makes npm treat `dest` as the project root — without
// it, npm walks up to Tau's own package.json and installs into (and prunes!)
// the app's node_modules instead. The dependency MUST be declared here:
// `npm ci` validates the lockfile against package.json and installs nothing
// for a package.json without dependencies (a bare --package-lock-only
// install generates a lockfile that package.json never agrees to).
// Always rewritten so a version bump lands in the manifest too.
function ensureLocalPackageJson() {
	const pkgPath = resolve(dest, "package.json");
	writeFileSync(
		pkgPath,
		JSON.stringify(
			{
				name: "tau-pi-runtime",
				private: true,
				description: "Vendored pi runtime; generated by scripts/vendor-pi.mjs",
				dependencies: {
					"@earendil-works/pi-coding-agent": PI_VERSION,
				},
			},
			null,
			2,
		) + "\n",
	);
}

function manifestMatches() {
	if (!existsSync(manifestPath)) return false;
	try {
		const m = JSON.parse(readFileSync(manifestPath, "utf8"));
		return (
			m.pi === PI_VERSION &&
			m.node === NODE_VERSION &&
			m.platform === process.platform &&
			m.arch === TARGET_ARCH &&
			existsSync(nodeExe) &&
			// Runtimes vendored before npm shipped have no package manager.
			existsSync(npmCli) &&
			existsSync(npmLauncher) &&
			existsSync(cliJs)
		);
	} catch {
		return false;
	}
}

let shasumsPromise = null;

/// SHASUMS256.txt of this Node release, fetched once per run. This is the
/// supply-chain anchor for the runtime we ship inside the installer — without
/// it, a compromised nodejs.org response (or CDN) means arbitrary code
/// execution on every user machine.
function loadShasums() {
	if (!shasumsPromise) {
		const url = `https://nodejs.org/dist/${NODE_VERSION}/SHASUMS256.txt`;
		log(`loading ${url}`);
		shasumsPromise = fetch(url, { redirect: "follow" }).then((res) => {
			if (!res.ok) die(`SHASUMS256.txt download failed: HTTP ${res.status}`);
			return res.text();
		});
	}
	return shasumsPromise;
}

/// Verify `filePath` against one line of it.
async function verifyShasums(filePath, artifactName) {
	const expected = (await loadShasums())
		.split("\n")
		.map((l) => l.trim().split(/\s+/))
		.find((parts) => parts.length === 2 && parts[1] === artifactName)?.[0];
	if (!expected) die(`${artifactName} not listed in SHASUMS256.txt for ${NODE_VERSION}`);
	const actual = createHash("sha256").update(readFileSync(filePath)).digest("hex");
	if (actual !== expected) {
		die(
			`SHA256 MISMATCH for ${artifactName}: expected ${expected}, got ${actual} — refusing to vendor a tampered runtime`,
		);
	}
	log(`sha256 verified: ${artifactName} (${actual.slice(0, 12)}…)`);
}

/// Windows ships bsdtar as System32\tar.exe. A `tar` earlier on PATH can be
/// GNU tar (Git Bash), which cannot read zip.
function windowsTar() {
	const systemRoot = process.env.SystemRoot || process.env.WINDIR;
	const bundled = systemRoot && resolve(systemRoot, "System32", "tar.exe");
	return bundled && existsSync(bundled) ? bundled : "tar";
}

async function downloadNode() {
	mkdirSync(dirname(nodeExe), { recursive: true });
	// One verified archive holds the runtime and its npm. It is unpacked into a
	// scratch dir inside `dest` (same volume, so the moves below are renames);
	// only those two are kept.
	const win32 = process.platform === "win32";
	const distName = `node-${NODE_VERSION}-${win32 ? "win-x64" : `${process.platform}-${TARGET_ARCH}`}`;
	const artifact = win32 ? `${distName}.zip` : `${distName}.tar.gz`;
	const url = `https://nodejs.org/dist/${NODE_VERSION}/${artifact}`;
	log(`downloading ${url}`);
	const res = await fetch(url, { redirect: "follow" });
	if (!res.ok) die(`node download failed: HTTP ${res.status} (${url})`);
	const tmp = resolve(dest, ".node-download");
	rmSync(tmp, { recursive: true, force: true });
	mkdirSync(tmp, { recursive: true });
	try {
		const archive = resolve(tmp, artifact);
		await pipeline(Readable.fromWeb(res.body), createWriteStream(archive));
		await verifyShasums(archive, artifact);
		const member = win32 ? `${distName}/node.exe` : `${distName}/bin/node`;
		const npmMember = win32 ? `${distName}/node_modules/npm` : `${distName}/lib/node_modules/npm`;
		const memberPath = resolve(tmp, member);
		const npmMemberPath = resolve(tmp, npmMember);
		// Naming the two members skips the rest of the archive (headers, docs,
		// corepack). Should a tar not unpack a named directory's contents, the
		// whole archive is the fallback.
		for (const extra of [[member, npmMember], []]) {
			const untar = spawnSync(
				win32 ? windowsTar() : "tar",
				[win32 ? "-xf" : "-xzf", archive, "-C", tmp, ...extra],
				{ stdio: "inherit" },
			);
			if (untar.error) die(`tar failed to start: ${untar.error.message}`);
			if (untar.status !== 0) die(`tar extraction failed (exit ${untar.status})`);
			if (existsSync(memberPath) && existsSync(npmMemberPath)) break;
			if (extra.length > 0) log("partial extraction — unpacking the whole archive");
		}
		if (!existsSync(memberPath) || !existsSync(npmMemberPath)) {
			die(`${artifact} holds neither ${member} nor ${npmMember}`);
		}
		// The zip's node.exe is the standalone win-x64/node.exe artifact; prove
		// it rather than trust the packaging.
		if (win32) await verifyShasums(memberPath, "win-x64/node.exe");
		renameSync(memberPath, nodeExe);
		rmSync(npmDir, { recursive: true, force: true });
		renameSync(npmMemberPath, npmDir);
		if (!win32) chmodSync(nodeExe, 0o755);
	} finally {
		rmSync(tmp, { recursive: true, force: true });
	}
	const mb = (p) => (statSync(p).size / 1024 / 1024).toFixed(1);
	log(`${basename(nodeExe)} written (${mb(nodeExe)} MB), npm unpacked into ${npmDir}`);
}

/// `npm` for PATH: starts the vendored npm on the vendored node, wherever the
/// runtime ends up installed. A launcher of our own rather than Node's shims,
/// which expect npm under node_modules/ and, on macOS, reach it through a
/// symlink.
function writeNpmLauncher() {
	mkdirSync(dirname(npmLauncher), { recursive: true });
	if (process.platform === "win32") {
		writeFileSync(
			npmLauncher,
			[
				"@ECHO OFF",
				"REM Tau: the npm vendored with the runtime, on the node vendored with it.",
				'"%~dp0..\\node\\node.exe" "%~dp0..\\npm\\bin\\npm-cli.js" %*',
				"exit /b %ERRORLEVEL%",
				"",
			].join("\r\n"),
		);
	} else {
		writeFileSync(
			npmLauncher,
			[
				"#!/bin/sh",
				"# Tau: the npm vendored with the runtime, on the node vendored with it.",
				'here="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"',
				'exec "$here/../node/node" "$here/../npm/bin/npm-cli.js" "$@"',
				"",
			].join("\n"),
		);
		chmodSync(npmLauncher, 0o755);
	}
}

/// The vendored npm is what installs pi packages on machines without Node.js:
/// refuse to vendor a runtime where it does not resolve. `npm` is looked up on
/// PATH the way the SDK runs it — through cmd.exe on Windows, directly
/// elsewhere — and on a PATH without any other npm, so a Node.js on the build
/// machine cannot hide a broken one.
function assertCrossArchNode() {
	if (!isCrossArch || process.platform !== "darwin") return;
	const expected = TARGET_ARCH === "x64" ? "x86_64" : "arm64";
	const probe = spawnSync("lipo", ["-info", nodeExe], { encoding: "utf8" });
	const out = `${probe.stdout ?? ""} ${probe.stderr ?? ""}`.trim();
	if (probe.error || probe.status !== 0 || !out.includes(expected)) {
		die(`cross-arch node binary check failed (expected ${expected}): ${out || probe.error?.message}`);
	}
	log(`mach-o arch verified: ${expected}`);
}

function assertBundledNpm() {
	if (isCrossArch) {
		if (!existsSync(npmLauncher) || !existsSync(npmCli)) {
			die(`vendored npm files missing (${npmLauncher} / ${npmCli})`);
		}
		const probe = spawnSync(process.execPath, [npmCli, "--version"], { encoding: "utf8" });
		const version = (probe.stdout ?? "").trim();
		if (probe.error || probe.status !== 0 || !/^\d+\.\d+\.\d+$/.test(version)) {
			const reason = probe.error?.message ?? (probe.stderr ?? "").trim().slice(0, 400);
			die(`vendored npm failed under host node (exit ${probe.status}): ${reason}`);
		}
		log(`npm ${version} verified (cross-arch, host node)`);
		return version;
	}
	const win32 = process.platform === "win32";
	const env = { ...process.env };
	const pathKey = Object.keys(env).find((k) => k.toUpperCase() === "PATH") ?? "PATH";
	const systemDir = win32
		? join(process.env.SystemRoot || process.env.WINDIR || "C:\\Windows", "System32")
		: null;
	env[pathKey] = [systemDir, "/usr/bin", "/bin", dirname(npmLauncher)].filter(Boolean).join(delimiter);
	if (win32) {
		const pathextKey = Object.keys(env).find((k) => k.toUpperCase() === "PATHEXT") ?? "PATHEXT";
		env[pathextKey] = ".COM;.EXE;.BAT;.CMD";
	}
	const probe = win32
		? spawnSync(join(systemDir, "cmd.exe"), ["/d", "/c", "npm --version"], { encoding: "utf8", env })
		: spawnSync("npm", ["--version"], { encoding: "utf8", env });
	const version = (probe.stdout ?? "").trim();
	if (probe.error || probe.status !== 0 || !/^\d+\.\d+\.\d+$/.test(version)) {
		const reason = probe.error?.message ?? (probe.stderr ?? "").trim().slice(0, 400);
		die(`vendored npm does not resolve through ${npmLauncher} (exit ${probe.status}): ${reason}`);
	}
	log(`npm ${version} resolves through bin/`);
	return version;
}

/// Guard the zstd floor at vendor time: pi's HTTP client calls
/// `zlib.createZstdDecompress()` whenever a response says
/// `Content-Encoding: zstd`, and on Node < v22.15.0 that throws an unhandled
/// `'error'` event that kills the process — crash-looping the app on startup.
function assertNodeHasZstd() {
	if (isCrossArch) {
		const m = /^v(\d+)\.(\d+)\./.exec(NODE_VERSION);
		const major = Number(m?.[1] ?? 0);
		const minor = Number(m?.[2] ?? 0);
		if (!(major > 22 || (major === 22 && minor >= 15))) {
			die(
				`${NODE_VERSION} has no zlib zstd support (needs >= v22.15.0) — pi would crash on zstd responses`,
			);
		}
		log(`node ${NODE_VERSION} (${TARGET_ARCH}) meets >= v22.15.0 zstd floor (cross-arch)`);
		return;
	}
	const probe = spawnSync(
		nodeExe,
		["-e", "process.stdout.write(typeof require('node:zlib').createZstdDecompress)"],
		{ encoding: "utf8" },
	);
	if (probe.status !== 0 || probe.stdout.trim() !== "function") {
		die(
			`${NODE_VERSION} has no zlib zstd support (needs >= v22.15.0) — pi would crash on zstd responses`,
		);
	}
	log(`node ${NODE_VERSION} supports zstd`);
}

// A committed lockfile pins the whole transitive dependency tree of the
// vendored pi package: without it, every build resolves fresh sub-dependency
// versions from the npm registry, so a hijacked upstream package ships inside
// the next installer. The file carries the pi version it was generated for;
// bumping PI_VERSION regenerates it (commit the result).
const lockfilePath = resolve(root, "scripts", "pi-runtime-lock.json");

function storedLockMatches() {
	if (!existsSync(lockfilePath)) return false;
	try {
		const lock = JSON.parse(readFileSync(lockfilePath, "utf8"));
		return (
			lock.packages?.["node_modules/@earendil-works/pi-coding-agent"]?.version === PI_VERSION
		);
	} catch {
		return false;
	}
}

function installPi() {
	log(`installing @earendil-works/pi-coding-agent@${PI_VERSION} into ${dest}`);
	mkdirSync(dest, { recursive: true });
	ensureLocalPackageJson();
	const npm = process.platform === "win32" ? "npm.cmd" : "npm";
	const isCI = process.env.CI === "true" || process.env.CI === "1";
	const baseArgs = [
		"--omit=dev",
		"--no-audit",
		"--no-fund",
		"--loglevel=error",
		"--registry=https://registry.npmjs.org",
	];
	let res;
	if (storedLockMatches()) {
		// Pinned path: npm ci installs exactly the committed tree.
		log("using committed pi-runtime-lock.json (npm ci)");
		copyFileSync(lockfilePath, resolve(dest, "package-lock.json"));
		res = spawnSync(npm, ["ci", ...baseArgs], {
			cwd: dest,
			stdio: "inherit",
			shell: process.platform === "win32",
		});
		if (res.status !== 0 && isCI) {
			die(`npm ci failed in CI (exit ${res.status}) — refusing unpinned fallback`);
		}
	} else if (isCI) {
		die(`committed scripts/pi-runtime-lock.json does not match PI_VERSION=${PI_VERSION} in CI`);
	}
	if (!res || res.status !== 0) {
		if (res) log(`npm ci failed (exit ${res.status}) — falling back to npm install`);
		res = spawnSync(
			npm,
			["install", ...baseArgs, `@earendil-works/pi-coding-agent@${PI_VERSION}`],
			{ cwd: dest, stdio: "inherit", shell: process.platform === "win32" },
		);
		if (res.status !== 0) die(`npm install exited with ${res.status}`);
		// First install (or pi version bump): snapshot the resolved tree so the
		// next build is reproducible. Commit the updated lockfile.
		copyFileSync(resolve(dest, "package-lock.json"), lockfilePath);
		log(`wrote ${lockfilePath} — commit it to pin this dependency tree`);
	}
}

if (manifestMatches() && !force) {
	log(`already vendored (pi ${PI_VERSION}, node ${NODE_VERSION}) — nothing to do`);
	process.exit(0);
}

if (force) {
	rmSync(dest, { recursive: true, force: true });
	log("cleared previous runtime (--force)");
	mkdirSync(dest, { recursive: true });
}

await downloadNode();
writeNpmLauncher();
assertCrossArchNode();
assertNodeHasZstd();
const npmVersion = assertBundledNpm();
installPi();

if (!existsSync(cliJs)) die(`pi entrypoint missing after install: ${cliJs}`);

writeFileSync(
	manifestPath,
	JSON.stringify(
		{
			pi: PI_VERSION,
			node: NODE_VERSION,
			npm: npmVersion,
			platform: process.platform,
			arch: TARGET_ARCH,
			vendoredAt: new Date().toISOString(),
		},
		null,
		2,
	) + "\n",
);

// tauri-build copies resources/pi-runtime into target/{debug,release}/pi-runtime
// additively without deleting removed files. When upgrading pi, stale nested
// node_modules (e.g. an older @earendil-works/pi-ai) left in target/ shadow the
// newly hoisted packages and crash ESM resolution at runtime. Purge those copies
// so the next build re-copies a clean tree.
for (const triple of ["", "x86_64-apple-darwin", "aarch64-apple-darwin"]) {
	const base = triple ? resolve(root, "src-tauri", "target", triple) : resolve(root, "src-tauri", "target");
	for (const profile of ["debug", "release"]) {
		for (const stale of [
			resolve(base, profile, "pi-runtime"),
			resolve(base, profile, "resources", "pi-runtime"),
		]) {
			if (existsSync(stale)) {
				try {
					rmSync(stale, { recursive: true, force: true });
					log(`cleared stale build copy ${stale}`);
				} catch {
					// Best-effort: target/ may be locked if a dev instance is running.
				}
			}
		}
	}
}

log(`done — pi ${PI_VERSION}, node ${NODE_VERSION}, npm ${npmVersion} → ${dest}`);
