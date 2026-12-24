Placeholder for the vendored pi runtime.

`npm run vendor:pi` (scripts/vendor-pi.mjs) populates this directory with a
standalone Node runtime (node/node.exe on Windows, node/node on macOS/Linux),
the matching bundled npm (npm/) and PATH launcher (bin/npm.cmd on Windows,
bin/npm on macOS/Linux), the npm-installed pi package
(node_modules/@earendil-works/pi-coding-agent), and manifest.json. The sidecar
exposes bin/ on PATH so pi's package manager can install extensions and skills
on machines without Node.js. tauri.conf.json maps this folder into the bundle
as `pi-runtime/`, so the directory must exist for both `tauri dev` and
`tauri build` to pass the resource check.

The contents (except this file) are gitignored; in dev mode the Rust probe
chain (probe_pi in src-tauri/src/pi.rs) skips an incomplete directory and
falls back to PI_BIN / PATH.
