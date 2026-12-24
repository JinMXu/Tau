// Host for sidecar-stdout-guard.test.mjs.
//
// Boots the real stdout takeover of session-controller.mjs, then uses the SDK's
// own package manager twice, the way package installs do:
//   * a child started in its default output mode, where it consults its
//     output-guard to decide whether the child may inherit fd 1 — wherever
//     that child's output ends up tells whether the decision protects the
//     protocol pipe;
//   * `npm --version` through the command it resolves, which must be the npm
//     vendored with the runtime (the test starts this host without any other).
//
//   <vendored node> stdout-guard-host.mjs <session-controller.mjs> <pi dist/index.js>

import { pathToFileURL } from "node:url";

const [controllerPath, pkgIndex] = process.argv.slice(2);
const { createStdioJsonlTransport, exposeBundledNpm } = await import(pathToFileURL(controllerPath));
const transport = await createStdioJsonlTransport(pkgIndex);
exposeBundledNpm();
const pi = await import(pathToFileURL(pkgIndex));
const { isStdoutTakenOver } = await import(new URL("core/output-guard.js", pathToFileURL(pkgIndex)));

// Stray prints from extensions and dependencies must not reach the pipe either.
console.log("STRAY_CONSOLE_LOG");

const cwd = process.cwd();
const agentDir = pi.getAgentDir();
const manager = new pi.DefaultPackageManager({
	cwd,
	agentDir,
	settingsManager: pi.SettingsManager.create(cwd, agentDir),
});

const exitCode = await new Promise((resolveExit, rejectExit) => {
	const child = manager.spawnCommand(process.execPath, [
		"-e",
		"process.stdout.write('CHILD_STDOUT\\n'); process.stderr.write('CHILD_STDERR\\n')",
	]);
	child.on("error", rejectExit);
	child.on("exit", (code) => resolveExit(code));
});

// Same route as an install: the package manager's capture spawn of its npm command.
const npm = await new Promise((resolveNpm, rejectNpm) => {
	const { command, args } = manager.getNpmCommand();
	const child = manager.spawnCaptureCommand(command, [...args, "--version"]);
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (chunk) => {
		stdout += chunk;
	});
	child.stderr.on("data", (chunk) => {
		stderr += chunk;
	});
	child.on("error", (error) => resolveNpm({ version: `spawn error: ${error.message}`, code: null }));
	child.on("exit", (code) => resolveNpm({ version: stdout.trim() || stderr.trim().slice(0, 200), code }));
});

transport.writeJson({ takenOver: isStdoutTakenOver(), exitCode, npm });
await transport.flushStdout();
process.exit(0);
