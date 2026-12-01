/* Tauri IPC mock (dev-only) — must be imported BEFORE any @tauri-apps/api
 * consumer so window.__TAURI_INTERNALS__ exists at module init. */

// ---- localStorage preset (before App reads it) -----------------------------
localStorage.setItem("pi-gui.workspace.v1", "D:/agents/pi-gui");
localStorage.setItem("pi-gui.model.v1", "mock-model");
localStorage.setItem("pi-gui.sidebar.collapsed.v1", "1");
// Preset pins so the three-section sidebar (已置顶 / 项目 / 任务) renders in
// the browser preview: one pinned session + one pinned project + one task.
localStorage.setItem(
	"pi-gui.pinnedSessions.v1",
	JSON.stringify(["D:/agents/pi-gui/.pi/sessions/alpha.jsonl"]),
);
localStorage.setItem("pi-gui.pinnedProjects.v1", JSON.stringify(["D:/agents/tau-docs"]));

// ---- Tauri IPC mock ---------------------------------------------------------
type Cb = (payload: unknown) => void;
const cbs = new Map<number, Cb>();
const listeners = new Map<string, Set<number>>();
let cbSeq = 0;
let eventSeq = 0;
const invoked: { cmd: string; args: unknown }[] = [];

(window as unknown as Record<string, unknown>).__TAURI_INTERNALS__ = {
	metadata: {
		currentWindow: { label: "main" },
		currentWebview: { windowLabel: "main", label: "main" },
	},
		transformCallback(cb: Cb) {
		const id = ++cbSeq;
		cbs.set(id, cb);
		return id;
	},
	invoke(cmd: string, args?: unknown) {
		invoked.push({ cmd, args });
		switch (cmd) {
			case "plugin:event|listen": {
				const a = args as { event: string; handler: number };
				const set = listeners.get(a.event) ?? new Set<number>();
				set.add(a.handler);
				listeners.set(a.event, set);
				return Promise.resolve(++eventSeq);
			}
			case "plugin:event|unlisten":
				return Promise.resolve(null);
			case "pi_binary":
				return Promise.resolve({ bin: "pi-mock", version: "0.0.0-mock", builtin: true });
			case "plugin:app|version":
				return Promise.resolve("0.1.0-mock");
			case "update_check":
				return Promise.resolve({
					checkedAtMs: Date.now(),
					current: "0.1.0-mock",
					latest: "v0.1.0-mock",
					available: false,
					url: "https://github.com/JinMXu/Tau/releases",
					notes: "",
					publishedAt: null,
					fromCache: false,
					assetName: null,
					assetSize: null,
					canDirectUpdate: false,
				});
			case "update_get_cached":
				return Promise.resolve(null);
			case "update_download_and_install":
				return Promise.resolve({ path: "C:/Temp/Tau-setup.exe", willExit: false });
			case "update_cancel_download":
				return Promise.resolve(null);
			case "pi_list_sessions":
				// Sample data so the sidebar/projects UI can be eyeballed in the
				// browser preview (app-mock.html) without a real pi install.
				return Promise.resolve([
					{
						path: "D:/agents/pi-gui/.pi/sessions/alpha.jsonl",
						name: "alpha",
						project: "D:/agents/pi-gui",
						title: "重构侧边栏为 beUI 组件",
						model: "mock-model",
						messageCount: 12,
						mtimeMs: Date.now() - 3 * 60_000,
						pending: false,
					},
					{
						path: "D:/agents/pi-gui/.pi/sessions/beta.jsonl",
						name: "beta",
						project: "D:/agents/pi-gui",
						title: "修复 diff 侧栏拖拽宽度",
						model: "mock-model",
						messageCount: 4,
						mtimeMs: Date.now() - 26 * 60_000,
						pending: false,
					},
					{
						path: "D:/agents/tau-docs/.pi/sessions/gamma.jsonl",
						name: "gamma",
						project: "D:/agents/tau-docs",
						title: "Draft release notes",
						model: "mock-model",
						messageCount: 7,
						mtimeMs: Date.now() - 5 * 3600_000,
						pending: false,
					},
					{
						// No-project session: exercises the dedicated sidebar group,
						// the Ban icon and the "not a project" list filtering.
						path: "D:/agents/no-project/.pi/sessions/delta.jsonl",
						name: "delta",
						project: "D:/agents/no-project",
						noProject: true,
						title: "快速问答（不在项目中）",
						model: "mock-model",
						messageCount: 2,
						mtimeMs: Date.now() - 12 * 60_000,
						pending: false,
					},
				]);
			case "pi_list_archived_sessions":
				// Sample archived rows so the archived-page toolbar (project and
				// time filter selects) renders in the browser preview.
				return Promise.resolve([
					{
						path: "D:/agents/pi-gui/.pi/archived/old1.jsonl",
						originalPath: "D:/agents/pi-gui/.pi/sessions/old1.jsonl",
						title: "旧的调试会话",
						project: "D:/agents/pi-gui",
						mtimeMs: Date.now() - 3 * 86_400_000,
						size: 18_432,
					},
					{
						path: "D:/agents/tau-docs/.pi/archived/old2.jsonl",
						originalPath: "D:/agents/tau-docs/.pi/sessions/old2.jsonl",
						title: "Draft outline",
						project: "D:/agents/tau-docs",
						mtimeMs: Date.now() - 20 * 86_400_000,
						size: 5_120,
					},
				]);
			case "pi_auth_status":
				// Pretend every provider has a key so the composer's send gate
				// (ensureProviderKey) lets scripted sends through.
				return Promise.resolve([
					{ provider: "anthropic", hasKey: true },
					{ provider: "openai", hasKey: true },
				]);
			case "pi_providers":
			case "pi_provider_models":
			case "pi_custom_providers":
			case "pi_mcp_servers":
			case "pi_packages":
				// Empty lists: the settings panel falls back to its bundled
				// provider catalog and renders empty MCP/packages sections.
				return Promise.resolve([]);
			case "pi_installed_skills":
				return Promise.resolve([]);
			case "pi_open_workspace":
				return Promise.resolve(null);
			case "pi_no_project_dir":
				return Promise.resolve("D:/agents/no-project");
			case "pi_project_files":
				return Promise.resolve([]);
			case "automations_list":
				return Promise.resolve({
					automations: [
						{
							id: "auto_mock_1",
							title: "每日晨报",
							prompt: "整理今天的待办与昨日进展，输出一份晨报。",
							project: "D:/agents/pi-gui",
							schedule: { kind: "daily", at: "09:00" },
							enabled: true,
							permissionMode: "readOnly",
							model: null,
							timeoutMin: 30,
							maxRuns: null,
							missed: "skip",
							createdAt: Date.now() - 86_400_000,
							runCount: 2,
							lastRunAt: Date.now() - 3_600_000,
							nextRunAt: Date.now() + 3_600_000,
							lastStatus: "ok",
						},
						{
							id: "auto_mock_2",
							title: "每周依赖体检",
							prompt: "检查依赖更新并给出升级建议（只读）。",
							project: null,
							schedule: { kind: "weekly", weekday: 1, at: "10:00" },
							enabled: false,
							permissionMode: "readOnly",
							model: null,
							timeoutMin: 15,
							maxRuns: 10,
							missed: "runOnce",
							createdAt: Date.now() - 7 * 86_400_000,
							runCount: 3,
							lastRunAt: Date.now() - 2 * 86_400_000,
							nextRunAt: null,
							lastStatus: "failed",
						},
					],
					runs: [
						{
							id: "run_mock_1",
							automationId: "auto_mock_1",
							automationTitle: "每日晨报",
							startedAt: Date.now() - 3_600_000,
							endedAt: Date.now() - 3_540_000,
							status: "ok",
							sessionFile: "D:/agents/pi-gui/.pi/sessions/auto-mock.jsonl",
							error: null,
							summary: "晨报已生成：2 条待办、1 条昨日进展。",
							deniedPrompts: 1,
						},
						{
							id: "run_mock_2",
							automationId: "auto_mock_2",
							automationTitle: "每周依赖体检",
							startedAt: Date.now() - 2 * 86_400_000,
							endedAt: Date.now() - 2 * 86_400_000 + 60_000,
							status: "failed",
							sessionFile: "D:/agents/no-project/.pi/sessions/auto-mock-2.jsonl",
							error: "运行超时",
							summary: null,
							deniedPrompts: 4,
						},
					],
				});
			case "automation_upsert":
				return Promise.resolve((args as { input: Record<string, unknown> }).input);
			case "automation_delete":
			case "automation_set_enabled":
			case "automation_stop":
				return Promise.resolve(null);
			case "automation_run_now":
				return Promise.resolve(`run_mock_${Date.now()}`);
			case "pi_status":
				return Promise.resolve({
					running: false,
					workspace: "D:/agents/pi-gui",
					sessionFile: null,
				});
			case "pi_subagent_runs":
				return Promise.resolve([]);
			case "pi_start":
				return Promise.resolve(null);
			case "pi_send":
				// Response envelope arrives as a pi://event of type "response".
				// RPC payloads the UI needs are dispatched by request type so
				// the model/thinking pickers have data to render.
				setTimeout(() => {
					const a = args as {
						id?: string;
						chan?: string;
						command?: { type?: string; id?: string };
					};
					let data: unknown = {};
					if (a.command?.type === "get_available_models") {
						data = {
							models: [
								{
									provider: "anthropic",
									id: "claude-opus-4-6",
									name: "Claude Opus 4.6",
									thinkingLevels: ["off", "low", "high"],
								},
								{
									provider: "anthropic",
									id: "claude-sonnet-4-6",
									name: "Claude Sonnet 4.6",
									thinkingLevels: ["off", "low", "high"],
								},
								{ provider: "openai", id: "gpt-5.2", name: "GPT-5.2" },
								{
									provider: "openai",
									id: "gpt-5.2-mini",
									name: "GPT-5.2 mini",
								},
							],
						};
					} else if (a.command?.type === "get_state") {
						data = {
							model: {
								provider: "anthropic",
								id: "claude-opus-4-6",
								name: "Claude Opus 4.6",
								thinkingLevels: ["off", "low", "high"],
							},
							thinkingLevel: "high",
						};
					} else if (a.command?.type === "get_session_stats") {
						// Context-ring numbers so the composer meter renders in the
						// browser preview (click-to-open panel).
						data = {
							tokens: {
								input: 12_000,
								output: 4_000,
								cacheRead: 52_000,
								cacheWrite: 2_000,
								total: 70_000,
							},
							cost: 0.42,
							contextUsage: { tokens: 66_000, contextWindow: 200_000, percent: 33 },
							perf: { cacheHitRate: 78.5 },
						};
					}
					emit("pi://event", {
						chan: a?.chan,
						ev: { type: "response", id: a?.command?.id, success: true, data },
					});
				}, 0);
				return Promise.resolve(null);
			case "pi_stop":
			case "rebuild_menu":
			case "pi_new_window":
				return Promise.resolve(null);
			default:
				console.warn("[mock] unhandled invoke:", cmd, args);
				return Promise.resolve(null);
		}
	},
};

function emit(event: string, payload: unknown) {
	const set = listeners.get(event);
	if (!set) return;
	for (const id of set) {
		const cb = cbs.get(id);
		if (cb) cb({ event, id: ++eventSeq, payload });
	}
}

(window as unknown as { __emit: typeof emit }).__emit = emit;
(window as unknown as { __invoked: typeof invoked }).__invoked = invoked;
