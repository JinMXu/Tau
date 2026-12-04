# 自动化模块 — 可行性分析与开发方案

依据：ZCode 侧边栏「自动化」入口截图（2026-12-01 用户提供）。本文只做分析，没有改动任何源码。

> **对需求的读法**：「自动化」= *按计划无人值守地运行一个 agent 会话*——用户定义「名称 + 提示词 + 频率 + 项目」，到点自动跑一次，结果是一个可以回看的普通会话。这与 ZCode 里自动化的字段一致（标题、提示词、每隔 N / 每天 / 每周几 / N 分钟后、启用状态、运行次数）。如果你指的「自动化」是别的东西（比如多步骤工作流），请先纠正，下面的方案要重做。

---

## 0. 结论

**可行，量级 M–L**：比「创建项目 + 不在项目中工作」加起来大一些，远小于「远程连接」。

能做的根据：Tau 的会话由后端常驻守护进程执行，不依赖窗口渲染；会话就是磁盘上的 JSONL，自动化产出的会话天然可以回看。

需要新做的三块：

1. **调度内核**（Rust）：持久化的自动化定义 + 到点触发 + 错过补跑。
2. **无窗口会话通道**：守护进程的事件路由现在只认「窗口」，要泛化成「事件汇」——这是全案风险最高的一处，因为它在所有现有会话的关键路径上。
3. **无人值守策略**：权限确认、超时、密钥缺失、守护进程崩溃，都要有确定的行为。

**三个绕不过去的硬约束**（决定产品边界，见第 3 节）：Tau 不运行就不触发；电脑睡眠不触发；运行中不能有任何需要人点的交互。

---

## 1. 需求定义

| 概念 | 定义 |
| --- | --- |
| 自动化 | 名称、提示词、频率、项目（或「不在项目中工作」）、权限模式、可选的模型覆盖、超时、是否启用、可选的运行次数上限 |
| 运行 | 自动机的一次执行 = 一个普通 pi 会话（JSONL 落盘），带一条运行记录（开始/结束/状态/错误/摘要） |
| 入口 | 侧边栏「新建任务」下方（与参考图一致），打开自动化面板：列表、新建/编辑、运行历史 |
| 结果呈现 | 自动化会话出现在所属项目的会话列表里，带自动化角标；运行中的不可打开 |

不在本次范围：插件市场、用自然语言/让 agent 创建自动化（后者已于 2026-12-04 追加实现，见 5.8）、云端同步、闲时任务。

---

## 2. 可行性依据（代码事实）

| 关注点 | 事实 | 对自动化的含义 |
| --- | --- | --- |
| 运行时是否依赖窗口 | 不依赖。`session.start` 只需要 `key` + 参数（`src-tauri/src/sidecar.rs:432-452`、`resources/agent-sidecar/sidecar.mjs:209`） | 无窗口也能跑会话 |
| 事件路由 | `DaemonChannelRoute { window, chan_id }`，推送直接 `emit_to` 窗口（`sidecar.rs:53-57`、`182-225`） | **必须改造**，否则无窗口的会话收不到完成信号 |
| 完成信号 | 每次运行结束在 `finally` 里发 `agent_settled`（`session-controller.mjs:725`，前端判定见 `src/App.tsx:1336`） | 运行器有明确的「结束」事件 |
| 自动重试 | 可重试错误会 `agent_end(willRetry)` 后重开，期间不发 `agent_settled`（`App.tsx:1295-1304`） | 无人值守要关掉自动重试或靠超时兜底 |
| 需要人点的交互 | `confirmChanges` 模式的确认框**没有超时**，一直等（`session-controller.mjs:348-374`）；`readOnly` 直接拦截并给理由（`354-361`）；项目信任在 RPC 上下文里默认拒绝（`325-335`） | 确认请求必须自动应答，否则运行永不结束 |
| 会话可回看 | 会话标题取自首条用户消息（`src-tauri/src/pi_session.rs:448-457`），即提示词片段 | 自动化会话会显示成提示词开头 → 需要用运行记录做标题/角标映射 |
| 应用生命周期 | **关掉最后一个窗口即退出**：`RunEvent::ExitRequested` 没有调用 `prevent_exit`，也没有托盘（`src-tauri/src/lib.rs:532-534`）；退出时 `kill_all_processes` + `sidecar::shutdown`（`535-549`） | 自动化只在 Tau 运行期间触发 |
| 会话占用 | 同一会话文件只允许一个通道（`pi_process.rs:1103-1111`）；通道登记在 `PiState` 表里（`56-72`） | 自动化通道登记进同一张表，就能复用占用保护与退出清理 |
| 可用的 RPC | `prompt` / `set_permission_mode` / `extension_ui_response` / `get_last_assistant_text` 都在白名单（`pi_process.rs:1246-1280`） | 运行器不需要新增 RPC 类型 |
| 现有调度代码 | 没有。内置运行时是 `@earendil-works/pi-coding-agent` 1.7.0，没有 vendor 任何 cron 包（`resources/pi-runtime/manifest.json`、`package.json`） | 调度从零写；依赖需要新增 |
| 守护进程冷启动 | 首次启动可能被杀毒扫描拖到分钟级（`lib.rs:395-399` 的 warmup 注释），而 `session.start` 超时是 60s（`sidecar.rs:44`） | 开机后第一次运行可能超时，需要重试策略 |
| Rust 测试 | 本机 `cargo test` 二进制无法启动（既有环境问题，旧构建同样失败） | 调度逻辑必须写成纯函数，测试靠 CI |

---

## 3. 硬约束与产品边界

- **H1 Tau 不运行就不触发。** 首版行为：启动时检查错过的计划点，按每个自动化的「错过策略」补跑一次或跳过。要真正做到「关着窗口也能跑」，需要托盘常驻 + 开机自启（A5，可选）。
- **H2 电脑睡眠不触发。** 唤醒后调度线程发现计划点已过，按错过策略处理；多个错过的周期合并成一次。
- **H3 运行中不能有需要人点的交互。** 自动化只允许 `readOnly` 和 `fullAccess` 两种权限；确认类请求一律自动拒绝并计数，写进运行记录。

这三条要原样写进界面文案，不能让用户以为它是云端定时任务。

---

## 4. 方案对比

### 4.1 调度放哪

| 方案 | 取舍 |
| --- | --- |
| **Rust 后端（推荐）** | 持久化、生命周期、事件汇总都在后端；窗口开关不影响调度；可用纯函数单测 |
| 前端定时器 | 窗口关了就没了；`App.tsx` 已 3700 行；否决 |
| Node 守护进程 | 守护进程是无状态 RPC 服务器，崩溃后被透明重启（`sidecar.rs:376-429`），调度状态会丢，仍要 Rust 重新注册；多一层往返 |

### 4.2 无窗口会话怎么跑

| 方案 | 取舍 |
| --- | --- |
| **泛化守护进程路由（推荐）** | 把「窗口」泛化成「事件汇」：复用常驻进程，多个自动化同时到点也只有一个 Node；改动集中在 `sidecar.rs`，回归面是全部现有会话，靠现有测试 + 人工回归兜底 |
| 每次运行拉起独立 `session-host.mjs` | 不碰 `sidecar.rs`，但每次多一个 Node 进程（约 120–180MB + 冷启动），且 `PiProcess::spawn` 同样绑定了窗口参数，改造量并不小 |
| 保留一个隐藏窗口 | 脆弱、和「关窗即杀进程」的设计冲突；否决 |

### 4.3 频率怎么表达

| 方案 | 取舍 |
| --- | --- |
| **结构化（推荐首版）** | 每隔 N 分钟 / 每天 HH:mm / 每周几 HH:mm / 指定时刻一次。界面是选择器，不需要用户懂 cron；计算简单可单测 |
| cron 表达式 | 表达力强，但要引入 `cron` crate、用户要会写、错误信息难友好；留作后续「高级」选项 |
| 自然语言 | 面板侧不在本次范围；会话侧由当前模型把「每天早上 9 点」解析成结构化 schedule（见 5.8） |

### 4.4 无人值守的权限

| 方案 | 取舍 |
| --- | --- |
| **仅 只读 / 完全访问，确认请求自动拒绝（推荐）** | 行为确定、永不挂起；被拒绝的次数记进运行记录，用户知道这次运行受了什么限制 |
| 确认请求挂起等人 | 人不在就永远不结束；否决 |
| 一律只读 | 最安全，但「升级依赖」「整理文件」这类自动化就没法做 |

---

## 5. 设计

### 5.1 数据模型

```ts
type Schedule =
	| { kind: "interval"; everyMinutes: number }        // ≥ 1
	| { kind: "daily"; at: string }                       // "HH:mm"，本地时间
	| { kind: "weekly"; weekday: number; at: string }     // 1=周一 … 7=周日
	| { kind: "once"; atMs: number };

interface Automation {
	id: string;                 // "auto_<毫秒>_<序号>"
	title: string;              // ≤ 80 字符
	prompt: string;             // ≤ 30000 字符（与系统提示词上限一致）
	project: string | null;     // null = 不在项目中工作
	schedule: Schedule;
	enabled: boolean;
	permissionMode: "readOnly" | "fullAccess";
	model: string | null;       // "provider/model"，null = 当前默认
	timeoutMin: number;          // 1–240，默认 30
	maxRuns: number | null;     // 达到后自动停用
	missed: "skip" | "runOnce"; // 错过策略
	createdAt: number;
	runCount: number;
	lastRunAt: number | null;
	nextRunAt: number | null;   // 绝对时间（UTC 毫秒）
	lastStatus: "ok" | "failed" | "interrupted" | "running" | null;
}

interface AutomationRun {
	id: string; automationId: string;
	startedAt: number; endedAt: number | null;
	status: "running" | "ok" | "failed" | "interrupted";
	sessionFile: string | null;
	error: string | null;
	summary: string | null;    // 最后一条助手回复的前 500 字
	deniedPrompts: number;      // 被自动拒绝的确认请求次数
}
```

### 5.2 存储

`app_config_dir()/automations.json`：`{ version: 1, automations: [...], runs: [...] }`。原子写（临时文件 + rename），沿用 `util.rs:53` `write_private` 的 0600 习惯——提示词可能含敏感内容。运行记录每个自动化保留最近 30 条、全局 300 条。

### 5.3 调度内核（纯函数，`automations/schedule.rs`）

- `next_after(schedule, now) -> Option<DateTime<Local>>`：下一次计划点。
- `plan_wakeup(automations, now) -> Option<Duration>`：最早的下一次触发。
- `on_due(automation, now) -> (Option<RunRequest>, next_run_at)`：到点后是立即跑、排队，还是按 `missed` 跳过。
- 启动时：`nextRunAt <= now` 的视为「错过」，`runOnce` 的补跑一次，`skip` 的只重算下次时间；两者都从「现在」重新起算，不累积多次。
- `maxRuns` 达到 → `enabled = false`。
- 依赖：`chrono`（`clock` + `std` feature，无 C 依赖）用于本地时区与夏令时。A1 里先验证：夏令时切换日、`02:30` 这类不存在的时刻、跨周跨月。

调度线程：独立 `std::thread` + `Condvar::wait_timeout` 睡到最早的下一次触发；自动化增删改时 `notify_all` 立即重算；每 60s 醒一次以应对系统时间被手动调整。并发上限 2（模块常量），超出的排队。

### 5.4 运行器（`automations/runner.rs`）

一次运行：

1. 登记一条 `running` 的运行记录，发 `automation://run`。
2. `daemon_session_start(key, Route::Headless(sink), params)`：`workspace` 取项目目录或无项目目录，`sessionDir` 取默认会话目录，`appendSystemPrompt` 注入无人值守声明：

   > 本次会话由自动化「{title}」无人值守触发（{时间}）。任何需要用户确认的操作都会被自动拒绝：请选择无需确认的做法；无法完成时，在回复中说明原因。

3. 在 `PiState` 表里以 `channel_key("automation", run_id)` 登记占位（会话文件一旦得知就填上）——这样占用保护和退出清理都自动生效。
4. 依次发送：`set_permission_mode` →（可选）`set_model` / `set_thinking_level` → `prompt`。
5. 事件汇消费推送帧：

   | 事件 | 处理 |
   | --- | --- |
   | `extension_ui_request`（confirm/select/input/editor） | 立即回 `extension_ui_response`（`confirmed:false` / `cancelled:true`），`deniedPrompts += 1` |
   | `extension_ui_request`（notify） | 丢弃 |
   | `message_end`（assistant） | 记下 `stopReason`、`errorMessage`、最后一段文本 |
   | `agent_settled` | 结束：最后一条助手消息 `stopReason === "error"` → `failed`，否则 `ok` |
   | `pi_exit`（非主动） | 结束：`failed`（「运行时退出」） |

6. 看门狗：超过 `timeoutMin` 仍未结束 → `session.stop` → `failed`（超时）。
7. 收尾：移除路由与 `PiState` 占位，写运行记录，更新 `lastRunAt` / `lastStatus` / `runCount` / `nextRunAt`，发 `automation://changed`。

其它确定性规则：

- 自动重试默认关闭（无人值守的重试循环只靠超时兜底不可取）。
- `session.start` 超时（多为开机后守护进程冷启动）：2 分钟后重试一次，再失败才记 `failed`。
- 应用退出时运行中的记录在下次启动时统一改为 `interrupted`。
- 守护进程崩溃：`sidecar.rs:325-343` 的退出清理会清空路由，需要让它同样通知事件汇。

### 5.5 守护进程路由泛化（`sidecar.rs`，全案风险最高）

```rust
pub(crate) enum DaemonRoute {
	Window { window: tauri::WebviewWindow, chan_id: String },
	Headless { sink: Arc<dyn Fn(DaemonPush) + Send + Sync> },
}
```

- `DaemonChannelRoute` 改为持有 `DaemonRoute`；`handle_push_frame` 按分支投递。
- `daemon_session_start(key, route, params)`；现有调用点（只有 `pi_process.rs:1169`）包成 `Window`，行为不变。
- 读线程退出时的孤儿路由处理（`sidecar.rs:325-343`）对 `Headless` 也调用事件汇。
- 不改 JSONL 协议、不改守护进程脚本。

### 5.6 界面

- **入口**：`Sidebar.tsx` 顶部导航「新建任务」下方加「自动化」（`CalendarClock` 图标），受 `anyOverlayOpen` 约束（进 `useDialogs`）。
- **面板**：`AutomationsPanel.tsx`，沿用 `SettingsPanel` 的覆盖面板形态（`SettingsPanel.tsx:162`）：
  - 列表：名称、频率摘要（「每周一 09:00」「每隔 30 分钟」）、下次运行、最近状态点、启用开关、「立即运行」、编辑/删除菜单。
  - 编辑器：名称、提示词（多行）、项目（含「不在项目中工作」，复用项目列表逻辑）、频率（结构化选择器）、权限（只读 / 完全访问）、模型（可选）、超时、运行次数上限（可选）。
  - 创建时在权限选项旁固定一行提示：「自动化无人值守运行。完全访问表示它会不经确认直接执行命令和修改文件。」
  - 运行历史：最近运行（状态、耗时、摘要、被拒绝次数、「打开会话」）。
- **会话角标**：前端维护 `Map<sessionFile, { title, status }`（来自 `automation://changed` / `automation://run` 与 `automations_list`），侧边栏对应会话行显示自动化图标并把标题显示为「{自动化名} · {日期}」；`status === "running"` 的行禁用并提示「自动化运行中」。
- **i18n**：`automations.*`、`sidebar.automations`（zh / en 成对）；`tauri-mock.ts` 补命令与示例数据。

### 5.7 命令与事件

| 命令 | 作用 |
| --- | --- |
| `automations_list` | 返回自动化与最近运行 |
| `automation_upsert(input)` | 新建或编辑，返回保存后的对象 |
| `automation_delete(id)` | 删除（运行中的先停止） |
| `automation_set_enabled(id, enabled)` | 启用/停用 |
| `automation_run_now(id)` | 立即运行一次（不计入 `nextRunAt`），返回运行 id |
| `automation_stop(run_id)` | 停止运行中的任务 |

事件：`automation://changed`（列表变化）、`automation://run`（单次运行状态），广播到所有窗口。

### 5.8 由会话中的 agent 创建（2026-12-04 追加）

用户在任务会话里说「把刚才这套流程加到自动化」时，由 agent 调工具完成，不用再去面板手填：

- **工具** `tau_create_automation`（`tau-extension.mjs`）：参数为 `title` / `prompt` / `schedule`（扁平：`kind` + 对应字段，`once` 可用 `atLocal: "YYYY-MM-DD HH:mm"`）加可选的 `project`、`permissionMode`、`timeoutMin`。工具描述强制 `prompt` 自包含——自动化跑在看不到当前对话的新会话里。
- **确认桥** `ctx.ui.createAutomation(draft)`（`session-controller.mjs`）：作为 `extension_ui_request { method: "create_automation", draft }` 送到前端，没有超时，由用户的应答结束；应答原样返回给工具。
- **校验** `agentDraftToInput`（`src/lib/automations.ts`）：模型给的东西按不可信输入对待。名称 / 提示词 / 频率沿用后端同一套规则；权限只认显式的 `fullAccess`，其余一律只读；项目只接受 Tau 已知的目录或当前会话自己的目录；模型、运行次数上限、错过策略不开放，取默认值。校验不过直接回错误码（附当前本地时间或可用项目列表），不弹窗，模型可自行改正。
- **落库**：`AutomationConfirmDialog` 完整展示配置（提示词全文；完全访问时带无人值守警告），用户确认后前端调用现有的 `automation_upsert`——与面板共用一条写入路径，Rust 侧无改动。
- **无人值守防线不变**：自动化运行时 `extension_ui_request` 一律被 `runner.rs` 自动取消，所以自动化的会话不能再生成的自动化。

---

## 6. 实施计划

推荐顺序 **A1 → A2 → A3 → A4**，A5 视需要。

### A1 调度内核与存储（纯后端，不跑会话）
- `src-tauri/src/automations/{mod,schedule,store}.rs`：类型、存储、`schedule.rs` 纯函数、命令 `automations_list` / `automation_upsert` / `automation_delete` / `automation_set_enabled`；在 `pi.rs` 的 `generate_handler!` 注册。
- `Cargo.toml` 增加 `chrono`。
- 测试（CI）：`next_after` 的四种频率、跨日/跨周/跨月、夏令时；错过策略；`maxRuns`；存储往返与损坏文件回退。
- 验证：`cargo fmt` + `clippy -D warnings`；命令经 `tauri dev` 控制台手工调用。

### A2 无窗口会话通道
- `sidecar.rs`：`DaemonRoute` 枚举、投递分支、`daemon_session_start` 签名、孤儿路由通知；`pi_process.rs:1169` 调用点改包装。
- 验证：现有会话全回归（新任务、切换、后台运行、多窗口、`pi://exit` 重连）；`scripts/tests` 协议测试不变应全过；一个临时命令用事件汇跑一次只读会话确认能收到 `agent_settled`。

### A3 运行器
- `automations/runner.rs`：调度线程（`lib.rs:384` 的 `setup` 里、`sidecar::start_warmup` 之后启动）、并发上限、运行状态机、看门狗、自动拒绝确认、运行记录、事件广播、启动时的 `interrupted` 修正与补跑。
- `automation_run_now` / `automation_stop`。
- 测试（CI）：状态机喂合成事件（ok / error / exit / 超时 / 确认被拒）；并发上限；错过补跑。
- 验证：真实环境建一个「每隔 2 分钟、只读、不在项目中工作」的自动化，观察两次运行；运行中停止；运行中退出应用再启动看 `interrupted`。

### A4 界面
- `AutomationsPanel.tsx`、`AutomationEditor.tsx`、`src/lib/automations.ts`（频率摘要、表单校验、下次运行格式化）、`src/pi.ts` 封装、`useDialogs`、侧边栏入口与会话角标、`tauri-mock.ts`、i18n。
- 测试：Vitest 覆盖纯函数；i18n 键一致性由现有测试保证。
- 验证：中英双语走查；Esc 关闭面板不中断正在运行的会话。

### A5 常驻与可靠性（可选）
- 托盘（`tauri` 的 `tray-icon` feature）+ 设置项「关闭最后一个窗口时保持后台运行」。
- 开机自启（`tauri-plugin-autostart`，可选）。
- 运行结束的系统通知（`tauri-plugin-notification`）。

量级：A1 S–M，A2 M，A3 M，A4 M，A5 M。

---

## 7. 风险与对策

| 风险 | 对策 |
| --- | --- |
| `sidecar.rs` 路由改造引入回归 | 改动限定在投递分支与签名；A2 独立成阶段并做全量人工回归后再进入 A3 |
| 无人值守的 `fullAccess` 误操作 | 创建时固定提示；新建默认「只读」，改用「完全访问」需显式切换；运行记录保留会话可回看；`readOnly` 是一等选项 |
| 提示词与运行记录明文落盘 | 0600 写入；文案提示不要在提示词里放密钥 |
| 开机后第一次运行超时 | 2 分钟后重试一次 |
| 守护进程崩溃导致运行悬空 | 孤儿路由通知事件汇 → `failed` |
| 被破坏的 webview 借自动化持久化恶意提示词 | 权限等同于现有「发送任意提示词」；不额外提升能力，删除自动化需在面板操作 |
| 本机无法跑 Rust 测试 | 调度与状态机纯函数化，全部单测交给 CI |

---

## 8. 验收清单

- [ ] 面板可新建/编辑/删除/启停自动化；频率摘要与下次运行时间正确（含跨周）。
- [ ] 到点后自动运行，产生一个可在侧边栏打开的会话，带自动化角标。
- [ ] 运行中的会话不可打开，结束后可打开。
- [ ] `confirmChanges` 类请求被自动拒绝，运行不挂起，拒绝次数出现在运行记录里。
- [ ] 超时自动停止并记为失败。
- [ ] Tau 退出时正在运行的，重启后显示为「已中断」；错过的按策略补跑或跳过。
- [ ] 现有会话行为无回归（新任务、切换、后台运行、多窗口、崩溃重连）。
- [ ] `tsc`、`lint`、`vitest`、`npm run build`、`cargo fmt`、`cargo clippy -D warnings`、CI 的 `cargo test` 全过。

---

## 9. 需要你拍板

1. **无人值守的默认权限**：建议新建时默认「只读」，要用「完全访问」需显式选择。如果你更希望默认跟随全局设置（当前默认是完全访问），也可以，但风险更高。
2. **Tau 不运行时的策略**：首版「启动时补跑一次」是否够用；是否要做 A5 的托盘常驻与开机自启。
3. **频率表达**：首版只做结构化频率；cron 表达式是否需要。
4. **自动化会话的呈现**：作为普通会话出现在项目里 + 角标（建议），还是单独放进自动化面板不进项目列表。
5. **确认我对「自动化」的理解**是否正确（见文首）。
