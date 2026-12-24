<div align="center">

<img src="public/logo.png" alt="Tau Logo" width="112" height="112" />

# Tau (τ)

**π 只画了半个圆，Tau 把它补成完整的桌面体验。**

[Pi Coding Agent](https://github.com/earendil-works/pi) 的极简跨平台桌面客户端 · **Tauri 2 + React 19 + Rust**  
内置对应平台的 Node 与 Pi SDK 运行时，开箱即用。

<p>
  <a href="https://github.com/JinMXu/Tau/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/JinMXu/Tau/ci.yml?style=flat-square&label=CI" alt="CI" /></a>
  <a href="https://github.com/JinMXu/Tau/releases"><img src="https://img.shields.io/badge/version-0.1.8-171717?style=flat-square" alt="Version 0.1.8" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat-square" alt="License: MIT" /></a>
  <img src="https://img.shields.io/badge/platform-Windows%20%7C%20macOS-525252?style=flat-square" alt="Platform: Windows | macOS" />
  <a href="https://tauri.app"><img src="https://img.shields.io/badge/Tauri-2-24c8db?style=flat-square" alt="Tauri 2" /></a>
  <a href="https://react.dev"><img src="https://img.shields.io/badge/React-19-61dafb?style=flat-square" alt="React 19" /></a>
  <a href="https://www.rust-lang.org"><img src="https://img.shields.io/badge/Rust-1.85%2B-orange?style=flat-square" alt="Rust 1.85+" /></a>
</p>

<p>
  <a href="#下载与安装">下载安装</a> ·
  <a href="#核心能力">核心能力</a> ·
  <a href="#快捷键">快捷键</a> ·
  <a href="#技术架构">技术架构</a> ·
  <a href="#快速开始本地开发">本地开发</a> ·
  <a href="#技术栈">技术栈</a> ·
  <a href="#贡献与-license">贡献与协议</a>
</p>

</div>

---

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>开箱即用的内置运行时</h3>
      <p>内置对应宿主平台的 Node、配套 npm 与 <code>@earendil-works/pi-coding-agent</code>，安装 Pi 扩展/技能与运行会话均无需全局安装 Node.js、<code>npm</code> 或 <code>pi</code> CLI；单进程常驻 Agent Daemon 多路复用多个窗口与会话频道。</p>
    </td>
    <td width="50%" valign="top">
      <h3>零色相极简工作台与丝滑流式输出</h3>
      <p>基于 <strong>beUI</strong> 单色组件体系与 <code>markstream-react</code>，GPU 合成层加载动效、工作区相对路径提纯、连续读文件聚合胶囊与 150+ 行虚拟列表让长对话零卡顿。</p>
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>工作区、Diff 与 Git 深度联动</h3>
      <p>内置侧边文件树源码预览、与每轮文件改动强联动的 <code>DiffSidebar</code>、Git 分支状态与一键切换/建分支、提交图（<code>GitGraphDialog</code>）及会话分支。</p>
    </td>
    <td width="50%" valign="top">
      <h3>定时自动化、MCP 与多模型接入</h3>
      <p>Rust 调度器驱动的后台定时任务、分层 MCP 服务器配置、100 个精选包目录，以及 ~40 个内置 Provider、OAuth 登录与本地 <code>llama.cpp</code>。</p>
    </td>
  </tr>
</table>

---

## 下载与安装

前往 [GitHub Releases](https://github.com/JinMXu/Tau/releases) 获取最新安装包；应用内「设置 → 关于」同样支持检测并直接安装更新。

| 平台    | 架构                    | 安装包格式                         | 运行时说明                    |
| ------- | ----------------------- | ---------------------------------- | ----------------------------- |
| Windows | x64                     | NSIS 安装包（支持简中 / 英文向导） | 内置 Node + Pi 运行时，免配置 |
| macOS   | Apple Silicon (`arm64`) | `.dmg`                             | 内置 Node + Pi 运行时，免配置 |
| macOS   | Intel (`x64`)           | `.dmg`                             | 内置 Node + Pi 运行时，免配置 |

> [!NOTE]
> 当前发布的 macOS 构建未配置 Apple Developer 公证签名。首次打开时请右键点击应用选择「打开」，或通过终端移除隔离属性后再启动。

---

## 核心能力

### 项目与会话管理

- **以项目为中心的侧边栏** — 会话自动绑定工作目录并随项目切换上下文；项目行右侧悬停提供一键 **`+` 新建任务** 快捷入口，同时支持置顶项目、重命名、在文件夹中显示、一键全部展开/折叠及删除项目（连带归档下属会话）。
- **双视图切换与拖拽组织** — 侧边栏「任务列表」支持按 **项目**（置顶区 + 项目文件夹 + 无项目任务）或 **最近更新**（今天 / 昨天 / 近 7 天 / 更早）视图切换并持久化；支持拖拽排序及跨项目移动。
- **标题生成、回放与多点 Fork** — 首条消息自动生成标题，选中历史会话即刻回放（带 `history` 徽标），重启自动恢复上次会话；除整段会话分支（`TAU_FORK_OF`）外，悬停任意助手回复可从该节点分叉出新会话。
- **归档、回收站与导出** — 软删除移入归档区（支持只读预览、恢复与导出），彻底删除移入回收站并支持手动清理。

### 流式对话与执行过程

- **流式 Markdown 与轻量代码表面** — 基于 `markstream-react` 按自适应速率增量渲染，支持 GFM 表格、KaTeX 公式与 Mermaid 图表按需加载（超长消息自动纯文本直出）；代码块由 **Shiki + beUI `<CodeBlock>`** 高亮渲染，带行号与一键复制。
- **beUI 执行时间线与无卡顿流式管线**：
  - 思考与工具调用通过 beUI `<AgentActivity>` + `<ToolResult>` 收拢为连续可读的活动组，工作中在 Header 显示单行步骤预览与扫光提示，完成后平滑折叠为分类统计（如 `读取 4 个文件 · 编辑 2 个文件`），每轮尾部展示唯一耗时与文件改动统计。
  - **信息降噪与聚合**：自动剥离工作区前缀并按目录/文件名双色区分，连续无错 `read` 自动聚合为可展开的文件名胶囊，思考流中自动修复无换行拼接标题，工具参数胶囊单行截断并附带编辑 `+N −M` 行数变化。
  - **高性能零掉帧**：`Loader` 与 `TodoList` 进行中旋转动画全部下沉 GPU 合成层 CSS（`@keyframes beui-spin`）；`chatStore` 细粒度订阅 + `MessageList` 行级 `memo` 隔离 + 150 行以上消息虚拟窗口，使流式增量不触发左侧边栏与待办/Diff 面板重绘。
- **交互控制与任务队列**：
  - 随会话状态自动出现浮动 **beUI `<TodoList>` 任务清单** 与子代理实时状态面板。
  - 运行中发消息支持 **立即干预（Steer）** 与 **排队等待（Follow-up）**，队列消息可插队、编辑、删除与拖拽排序。
  - 支持文件拖拽/粘贴/选择（图片 base64、文本内联、大文件记录路径）及历史图片清理；支持按 Provider 切换模型、调整思考级别与权限模式（`Ctrl+P` 轮换 Scoped Models）。
  - 结构化错误卡片（按 LLM / 网络 / 认证分类并保留于历史回放）与自动指数退避重试倒计时；支持单条复制 Markdown/纯文本，以及整段导出为 Markdown、JSONL 或带样式 HTML。

### 工作区、Diff 与 Git 集成

- **工作区文件树 (`WorkspaceFilesPane`)** — 侧边内置代码目录浏览与源码预览，不切窗口即可查阅上下文。
- **改动 Diff 侧栏 (`DiffSidebar`)** — 汇总本轮及全会话代码增删统计，点击聊天中的改动行即可定位至对应文件 diff。
- **Git 状态与提交图** — Composer 实时显示当前分支与未提交文件数徽标，支持快捷切分支、新建分支，以及在 `GitGraphDialog` 中查看分支拓扑提交历史。

### 定时自动化与用量统计

- **定时自动化（Automations）** — 由 Rust 后台调度器与独立运行器驱动计划任务；对话中模型也可调用 `tau_create_automation` 将讨论好的流程经桌面弹窗确认后落库执行（默认只读权限，无人值守期间禁止递归创建）。
- **用量统计 (`UsageStats`)** — 提供总览指标卡、活跃热力图、趋势折线与模型分布圆环，清晰追踪 Token 消耗与调用分布。

### 扩展、MCP 与模型接入

- **多模型提供商与本地接入** — 动态加载约 40 个内置 Provider（Anthropic / OpenAI / Gemini / DeepSeek / Kimi / OpenRouter 等）及 `models.json` 自定义配置，读写 `~/.pi/agent/auth.json` 与 Pi CLI/TUI 共享凭据；支持对话内直填 API Key、设备码/浏览器 OAuth 登录，以及本地 `llama.cpp` 模型接入。
- **精选包与 Skills 管理** — 内置 100 个按热度排序的精选 Pi 包目录，支持一键安装/卸载 npm、git 或本地路径扩展、skills、提示词与主题，以及可勾选内置工具与系统提示词编辑器。
- **分层 MCP 管理** — 合并展示 `shared` / `.agents` / `pi` 的全局与项目级 MCP 配置，标明配置来源层与传输方式，支持启停切换及表单 / JSON 双模式编辑 `~/.pi/agent/mcp.json` 或 `.mcp.json`。
- **桌面扩展工具 (`tau-extension.mjs`)** — 为 Agent 注册 `tau_open_in_editor`（外部编辑器打开文件/目录）、`todo`、`tau_create_automation`，并完整响应 `extension_ui_request`（select / confirm / input / notify）。

### 桌面体验与外观设计

- **多窗口共享单一后台守护进程** — 「新窗口」或 `Shift+⌘N` 打开独立窗口与会话频道，同一会话同时仅限单窗口持有，避免写冲突。
- **极简单色视觉与排版** — 浅色 / 深色 / 跟随系统三模式，采用 **beUI 零色相高对比黑白灰体系** 与极低延迟即时弹窗；默认内置 **OpenMono** 字体（中文回退系统原生黑体），正文字体可选「霞鹜文楷」与「朱雀仿宋」，支持字号、密度、行距与正文宽度调节。
- **双语菜单与全局检索** — 中文 / English 实时切换并重建原生桌面菜单；全局 `⌘K` / `Ctrl+K` 支持按「全部 / 操作 / 任务」跨会话全文检索跳转，`Ctrl/Cmd+F` 支持会话内全文高亮定位；日志写入配置目录 `logs/tau.log`。

---

## 快捷键

| 功能               | macOS      | Windows / Linux |
| ------------------ | ---------- | --------------- |
| 全局搜索与快捷命令 | `⌘K`       | `Ctrl+K`        |
| 新建任务会话       | `⌘N`       | `Ctrl+N`        |
| 打开新窗口         | `Shift+⌘N` | `Shift+Ctrl+N`  |
| 轮换 Scoped Model  | `Ctrl+P`   | `Ctrl+P`        |
| 折叠 / 展开侧边栏  | `⌘B`       | `Ctrl+B`        |
| 聚焦消息输入框     | `⌘L`       | `Ctrl+L`        |
| 当前会话内搜索     | `⌘F`       | `Ctrl+F`        |
| 归档当前会话       | `Shift+⌘A` | `Shift+Ctrl+A`  |
| 打开设置           | `⌘,`       | `Ctrl+,`        |
| 中断当前生成       | `Esc`      | `Esc`           |

---

## 技术架构

```mermaid
flowchart TD
    UI["Frontend (React 19 + TypeScript + Vite + chatStore + beUI)"]
    RUST["Rust Backend (src-tauri: pi/, sidecar.rs, automations/, extras/, update.rs)"]
    DAEMON["sidecar.mjs (Tau Agent Daemon: session-controller.mjs + tau-extension.mjs)"]
    STORAGE[("~/.pi/agent/sessions/*.jsonl & ~/.pi/agent/{auth,mcp}.json")]

    UI <-->|"Tauri invoke() / events"| RUST
    RUST <-->|"stdio JSONL (Single-process Multi-channel)"| DAEMON
    RUST -.->|"Direct fast read / search / archive"| STORAGE
    DAEMON <-->|"AgentSessionRuntime & SDK RPC"| STORAGE
```

前端通过 `chatStore` 与 Tauri IPC 通信；Rust 后端默认拉起单一常驻 **Agent Daemon**（[`sidecar.mjs`](src-tauri/resources/agent-sidecar/sidecar.mjs)），在单个内置 Node 进程内多路复用多个窗口与会话频道的 `AgentSessionRuntime` 及 SDK 工具 RPC（解析、HTML 导出、包管理、OAuth），消除每次建会话拉起 Node 的冷启动；同时由 Rust 直接读写 JSONL 会话文件实现毫秒级历史加载与跨会话检索。

- **锁定运行时**：默认使用 `vendor:pi` 准备的本地 `src-tauri/resources/pi-runtime/`（可通过环境变量 `TAU_PI_RUNTIME` 覆盖），不依赖全局环境。
- **诊断回退**：如需排查进程隔离问题，可设置 `TAU_PI_RPC=isolated` 切回每频道独立进程（`session-host.mjs`），或设置 `TAU_PI_RPC=cli` 回退旧版 CLI 模式。

<details>
<summary>展开查看：Pi JSON-RPC 命令集、Sidecar 模块与 SDK 锁定基线</summary>

- **JSON-RPC 指令集**：
  `prompt` · `steer` · `follow_up` · `abort` · `new_session` · `compact` · `set_model` · `set_thinking_level` · `get_available_models` · `get_state` · `get_available_thinking_levels` · `set_session_name` · `switch_session` · `fork` · `clone` · `get_messages` · `get_session_stats` · `extension_ui_response` · `set_auto_retry` · `set_auto_compaction` · `set_steering_mode` · `set_follow_up_mode`
- **图像附件格式**：`{ "type": "image", "mimeType": "...", "data": "<base64>" }`
- **Sidecar 模块结构**（`src-tauri/resources/agent-sidecar/`）：
  - `sidecar.mjs` + `session-controller.mjs`：常驻多路守护进程与会话通道调度、`parseSessionEntries`、HTML 导出与包管理（通过 SDK `takeOverStdout()` 接管 stdout、以 `capture` 模式运行包命令，并由 `exposeBundledNpm()` 经 `PATH` 暴露内置 `npm` 启动器）。
  - `tau-extension.mjs`：通过 `additionalExtensionPaths` 注入，利用 SDK `registerTool` 注册 `tau_open_in_editor`、`todo` 与 `tau_create_automation`。
  - `session-host.mjs`：`TAU_PI_RPC=isolated` 模式下的单频道进程入口。
- **Pi SDK 基线**：当前锁定 `@earendil-works/pi-coding-agent ^1.10.0`（见 [`scripts/pi-runtime-lock.json`](scripts/pi-runtime-lock.json)）。升级 SDK 时同步更新 `scripts/vendor-pi.mjs`、锁文件与 `session-controller.mjs` / `session-host.mjs`，并运行 `npm run test:protocol`。

</details>

---

## 快速开始（本地开发）

### 环境要求

- **[Node.js](https://nodejs.org)** ≥ 20（CI 使用 Node 22）
- **[Rust](https://www.rust-lang.org)** stable（建议 1.85+）
- 运行依赖使用内置 Pi 运行时（`npm run vendor:pi` 会按宿主平台拉取 Node、配套 npm 与 Pi SDK 至 `src-tauri/resources/pi-runtime/`，约 100 MB，不入库；`tauri build` 时也会自动执行）

### 常用命令

```bash
# 1. 安装前端依赖
npm install

# 2. 拉取内置 Node 与 Pi 运行时（开发桌面端或跑协议测试前执行一次）
npm run vendor:pi

# 3. 启动完整桌面开发窗口
npm run tauri dev

# 4. 仅启动前端预览（含 /preview.html 组件调试页，无 Tauri IPC）
npm run dev
```

<details>
<summary>开发检查、构建与测试命令清单</summary>

```bash
# 前端类型检查与生产构建
npm run build

# 代码规范检查与格式检查
npm run lint
npm run format:check

# 前端单元测试（Vitest）
npm test

# 会话宿主 RPC 协议集成测试（需先运行 npm run vendor:pi）
npm run test:protocol

# Rust 格式、Clippy 严格检查与单元测试
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --lib -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

</details>

### CI 检查矩阵

配置见 [`.github/workflows/ci.yml`](.github/workflows/ci.yml)：

| Job                         | Runner           | 执行内容                                                                                                                 |
| --------------------------- | ---------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **Frontend**                | `ubuntu-latest`  | `npm audit --audit-level=high` · `npx tsc --noEmit` · `npm run lint` · `npm test` · `npm run build`                      |
| **Backend**                 | `windows-latest` | `cargo fmt --check` · `cargo clippy --lib -- -D warnings` · `cargo test --lib` · `cargo audit`                           |
| **Backend (macOS compile)** | `macos-latest`   | `cargo clippy --lib -- -D warnings` · `cargo test --lib`（专门覆盖 `#[cfg(unix)]` / `#[cfg(target_os = "macos")]` 分支） |
| **Protocol**                | `windows-latest` | `npm run vendor:pi` · `npm run test:protocol`                                                                            |

---

## 技术栈

| 层级            | 技术选型                                                                       |
| --------------- | ------------------------------------------------------------------------------ |
| 桌面容器        | Tauri 2（跨平台 Windows + macOS 多平台开发与发版）                             |
| 前端核心        | React 19 + TypeScript + Vite + Tailwind CSS v4 + `@tanstack/react-virtual`     |
| UI 与动效       | **beUI** 零色相组件库 + `motion` + CSS 合成层动效 + **OpenMono** 内置字体      |
| Markdown 与代码 | `markstream-react`（增量流式、KaTeX / Mermaid）+ `shiki`（beUI `<CodeBlock>`） |
| Rust 后端       | `pi/` · `sidecar.rs` · `automations/` · `extras/` · `update.rs`                |
| Agent 运行时    | Pi Coding Agent SDK（`^1.10.0`，由 `sidecar.mjs` 单进程守护复用）              |
| 状态与存储      | `chatStore` + `localStorage` + 本地会话 JSONL 直读                             |

---

## 贡献与 License

欢迎提交 Issue 与 Pull Request！提交前请确保前端通过 `npx tsc --noEmit`、`npm run lint`、`npm test`、`npm run build`，后端通过 `cargo fmt --check`、`cargo clippy --lib -- -D warnings`、`cargo test --lib`，并遵循 [AGENTS.md](AGENTS.md) 中的跨平台 `#[cfg]` 约定。

- 本项目源码基于 [MIT](LICENSE) 协议开源。
- 应用内捆绑的 **OpenMono** 字体采用 [SIL Open Font License 1.1](src/assets/fonts/openmono/OFL.txt) 协议分发。
