<div align="center">

<img src="public/logo.png" alt="Tau Logo" width="120" height="120" />

# Tau（τ）

**π 只画了半个圆，Tau 把它补成完整的桌面体验。**

Tau（τ = 2π）是 [Pi Coding Agent](https://github.com/earendil-works/pi) 的极简桌面客户端，基于 **Tauri 2 + React 19** 构建。它用干净的原生窗口包裹 Pi，内置 Node 与 Pi SDK 运行时，提供多项目会话、工作区文件树与 Diff 联动、定时自动化、流式 Markdown 与持久化历史，让你在不离开代码库的情况下高效推进工作。

[![CI](https://github.com/JinMXu/Tau/actions/workflows/ci.yml/badge.svg)](https://github.com/JinMXu/Tau/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Tauri 2](https://img.shields.io/badge/Tauri-2-24c8db)](https://tauri.app)
[![React 19](https://img.shields.io/badge/React-19-61dafb)](https://react.dev)
[![Rust](https://img.shields.io/badge/Rust-1.85+-orange)](https://www.rust-lang.org)

</div>

---

## 📦 下载与安装

前往 [GitHub Releases](https://github.com/JinMXu/Tau/releases) 下载对应平台安装包：

- **Windows x64**（NSIS 安装包）
- **macOS Apple Silicon (arm64)** / **macOS Intel (x64)**（`.dmg`）

Tau 已内置对应平台的 Node 与 Pi 运行时，**开箱即用，无需另行安装 Node.js 或 `pi` CLI**；应用内「设置 → 关于」也支持检查更新与直接安装新版本。

> **macOS 提示**：当前发布的 macOS 包未配置 Apple Developer 签名，首次打开请右键应用选择「打开」，或在终端清除隔离属性后启动。

---

## ✨ 功能特性

### 💬 会话与项目

- **项目化会话** — 每个会话绑定工作目录，切换项目时上下文跟随；侧边栏支持项目分区与 hover 行操作（在文件夹中显示、删除项目并归档其下全部会话）。
- **标题生成与续接** — 自动从首条用户消息生成标题，支持重命名；选中已有会话即刻续接，历史消息即时回放（带 history 徽标），重启后自动恢复上次打开的会话。
- **新建与多维分支** — 一键新建会话，支持从已有会话分支（`TAU_FORK_OF`）与自定义名称；任意用户消息 hover 出现分支按钮，可从该消息直接 fork 出新会话并切换。
- **排序与移动** — 侧边栏会话支持拖拽重排并持久化顺序，也可一键移动到其他项目。
- **任务列表筛选视图** — 侧边栏「任务列表」标题行支持按 **项目 / 最近更新** 切换组织方式：按项目保持置顶与项目分区；最近更新按「今天 / 昨天 / 近 7 天 / 更早」分段平铺全部会话；选择持久化。标题行右侧提供搜索与筛选入口。
- **归档 / 回收站 / 导出** — 软删除移入归档区可随时恢复，彻底删除移入回收站后仍可手动 purge；归档管理页支持只读预览与导出。

### 🖥️ 聊天与代码体验

- **流式 Markdown** — 基于 `markstream-react` 增量渲染，助手回复以自适应速率平滑流出；支持 GFM 表格、引用、列表，KaTeX 公式与 Mermaid 图表按需加载，超长消息自动降级为纯文本直出。
- **轻量代码块** — 代码块由 **Shiki + beUI `<CodeBlock>`** 高亮渲染，支持行号与一键复制，无需挂载完整的编辑器实例。
- **折叠工作组与任务面板** — 思考过程与连续工具调用自动折叠为一行摘要（「读取 1 个文件 · 编辑 2 个文件」），工作中实时滚动预览活动；每轮结束展示耗时与文件改动 footer 并联动 Diff 侧栏；随会话自动出现 `todo` 任务清单与子代理实时状态面板。
- **附件支持** — Composer 支持拖拽、粘贴与选择文件；图片以 base64 dataURL 发送，文本文件内联注入，大文件仅记录路径；支持清理历史会话中的图片附件以释放空间。
- **模型、思考级别与权限模式** — 按 Provider 分组搜索切换模型，调节思考级别与权限模式，支持 `Ctrl+P` 循环切换 Scoped Models。
- **Steer / Follow-up 队列** — 运行中发送消息可选择「立即干预（steer）」或「排队等待（follow-up）」；排队消息支持立即发送、编辑、删除、拖拽排序，打断后可选择继续或暂停投递。
- **会话内与全局搜索** — `Ctrl/Cmd+F` 在当前会话内全文搜索（文本 / 思考 / 工具参数）并高亮定位；`⌘K` 唤起全局搜索浮层，按 **全部 / 操作 / 任务** 分类浏览：任务类支持跨会话标题与消息内容全文搜索并预览跳转，空查询显示最近任务；操作类聚合新任务、设置、切换侧边栏等常用入口。
- **上下文压缩与用量** — 一键 `Compact` 压缩上下文；标题栏实时显示上下文窗口占用百分比（悬停显示 tokens 明细与费用）及阈值变色提醒。
- **错误卡片与自动退避重试** — LLM / 网络 / 认证错误按类别渲染为可折叠错误卡（含明细、建议及重试 / 压缩上下文 / 打开设置动作），历史会话重开后保留错误卡；超时或过载由 Pi 自动指数退避重试并显示倒计时，支持一键重试或全局 `Esc` 中断。
- **消息复制与多格式导出** — 支持单条消息复制为 Markdown / 纯文本，以及整段会话导出为 Markdown、原始 JSONL 或由内置运行时生成的带样式 HTML。

### 🗂️ 工作区与 Git

- **工作区文件树预览** — 内置侧边文件树（`WorkspaceFilesPane`），随时浏览项目目录结构与文件源码。
- **文件改动 Diff 侧栏** — `DiffSidebar` 汇总当前改动统计并逐文件展示代码差异，与对话中的改动 footer 联动。
- **Git 分支与提交图** — 工作目录为 Git 仓库时，Composer 显示当前分支及未提交文件数徽标，支持一键切换或创建分支，并可打开提交图（`GitGraphDialog`）查看分支历史。

### ⏱️ 定时自动化与用量统计

- **定时自动化（Automations）** — 支持创建与管理按计划触发的自动化任务（由 Rust 后台调度器与运行器驱动），自动执行预设任务并记录运行状态；会话中的 Agent 可通过 `tau_create_automation` 工具把对话里讨论的流程一键转为定时自动化（弹窗确认后落库，默认只读权限，无人值守运行不可再嵌套创建自动化）。
- **用量统计面板** — `UsageStats` 提供概览卡片、活动热力图、用量趋势与模型分布，直观掌握 Token 与调用情况。

### 🧩 扩展、MCP 与模型接入

- **扩展与 Skills 目录** — 内置精选 Pi 包目录（100 个，按下载量排序并支持搜索），一键安装/移除扩展、skills、提示词与主题；支持 npm / git / 本地路径包源，并展示已安装的 skills。
- **自定义工具与系统提示词** — Composer 可勾选允许 Pi 使用的内置工具（`read`/`write`/`edit`/`bash`/`grep`/`find`/`ls`）；设置页内置 Markdown 编辑器自定义系统提示词。
- **多模型提供商与本地 `llama.cpp`** — 动态读取约 40 个内置 Provider（Anthropic / OpenAI / Gemini / DeepSeek / Kimi / OpenRouter 等）及 `models.json` 自定义提供商，读写 `~/.pi/agent/auth.json` 与 Pi CLI/TUI 凭据互通；支持聊天内直接补填 API Key、内置设备码/浏览器 OAuth 登录，以及本地 `llama.cpp` 路由接入。
- **MCP 服务器管理** — 合并展示 `shared` / `.agents` / `pi` 各全局与项目配置层的 MCP 服务器定义，标注来源层与传输类型，支持启停控制以及表单 / JSON 双模式编辑全局 `~/.pi/agent/mcp.json` 或项目 `.mcp.json`。
- **桌面工具与扩展 UI** — 内置 `tau-extension.mjs` 为 Agent 注册桌面专属工具（`tau_open_in_editor`、`todo`、`tau_create_automation`），并响应 Pi 的 `extension_ui_request`（select / confirm / input / notify）弹窗交互。

### 🪟 桌面体验与外观设置

- **多窗口协同** — 「新窗口」或 `Shift+⌘N` 打开独立窗口，每个窗口拥有独立会话频道并复用常驻 Agent Daemon；同一会话文件同时只允许在一个窗口打开，关闭窗口自动清理对应频道。
- **单色主题与排版定制** — 支持浅色 / 深色 / 跟随系统；**默认内置 OpenMono 字体**（中文自动回退原生系统字体），聊天正文支持切换「霞鹜文楷」与「朱雀仿宋」；支持调节字号、消息密度、内容宽度（标准/宽/超宽）与行距。
- **原生双语菜单与细节** — 中文 / English 一键切换并即时重建原生菜单；窗口大小、位置与最大化状态持久化；无工作目录时展示首次启动引导；事件日志写入应用配置目录 `logs/tau.log`。
- **快捷键** — `⌘K` 搜索、`⌘N` 新任务、`Shift+⌘N` 新窗口、`⌘,` 设置、`⌘B` 折叠侧边栏、`⌘L` 聚焦输入框、`⌘F` 会话内搜索、`Shift+⌘A` 归档当前会话（macOS 用 `⌘`，Windows/Linux 对应 `Ctrl`）。

---

## 🚀 快速开始（本地开发）

### 环境要求

- [Node.js](https://nodejs.org) ≥ 20
- [Rust](https://www.rust-lang.org)（stable，建议 1.85+）
- 开发与打包均使用**内置 Pi 运行时**（`npm run vendor:pi` 拉取到 `src-tauri/resources/pi-runtime/`，含宿主平台的 Node 与 `@earendil-works/pi-coding-agent` 包），不依赖系统全局安装的 `pi` CLI

### 常用命令

```bash
# 安装前端依赖
npm install

# 拉取内置 Pi 运行时到 src-tauri/resources/pi-runtime/（按宿主平台，约 100 MB，不入库）
# 开发前需执行一次；tauri build 会自动触发
npm run vendor:pi

# 启动 Tauri 桌面开发窗口
npm run tauri dev

# 仅启动前端 dev server（浏览器预览，无 Tauri IPC）
npm run dev

# 类型检查 + 生产构建
npm run build

# 代码规范检查
npm run lint

# 前端单元测试（Vitest）
npm test

# 会话宿主 RPC 协议集成测试（需先运行 npm run vendor:pi）
npm run test:protocol

# Rust 格式检查、Clippy 与单元测试
cargo fmt --manifest-path src-tauri/Cargo.toml -- --check
cargo clippy --manifest-path src-tauri/Cargo.toml --lib -- -D warnings
cargo test --manifest-path src-tauri/Cargo.toml --lib
```

### CI 检查矩阵（`.github/workflows/ci.yml`）

- **Frontend**（`ubuntu-latest`）：`npm audit` + `npx tsc --noEmit` + `npm run lint` + `npm test` + `npm run build`
- **Backend**（`windows-latest`）：`cargo fmt --check` + `cargo clippy --lib -D warnings` + `cargo test --lib` + `cargo audit`
- **Backend (macOS compile)**（`macos-latest`）：`cargo check --lib` 覆盖 `#[cfg(unix)]` / `#[cfg(target_os = "macos")]` 编译分支
- **Protocol**（`windows-latest`）：`npm run vendor:pi` + `npm run test:protocol`

---

## 🏗️ 技术架构

```
┌──────────────────────────────────────────────┐
│  前端 (React 19 + TypeScript + Vite)          │
│  ┌───────────┐  ┌──────────────────────────┐ │
│  │  Sidebar   │  │        ChatArea          │ │
│  │  项目分区   │  │  ┌────────────────────┐  │ │
│  │  会话列表   │  │  │ Markdown / Shiki   │  │ │
│  │  搜索/设置  │  │  │ 思考/工具卡/Diff   │  │ │
│  │  自动化/统计│  │  │ Composer / Git     │  │ │
│  └───────────┘  │  └────────────────────┘  │ │
│                 └──────────────────────────┘ │
└───────────┬──────────────────────────────────┘
            │ Tauri invoke() / events
┌───────────▼──────────────────────────────────┐
│  Rust 后端 (src-tauri)                        │
│  ┌────────────────────────────────────────┐  │
│  │  Pi Session & Daemon (pi/ + sidecar.rs)│  │
│  │  · 复用常驻 Agent Daemon 多路 channel   │  │
│  │  · JSONL 读取/解析/搜索/归档/恢复       │  │
│  ├────────────────────────────────────────┤  │
│  │  自动化与更新 (automations/ + update.rs)│  │
│  │  · 定时调度执行器 / 应用内更新安装      │  │
│  └────────────────────────────────────────┘  │
└───────────┬──────────────────────────────────┘
            │ stdin/stdout JSONL (单进程复用)
┌───────────▼──────────────────────────────────┐
│  sidecar.mjs（Tau Agent Daemon）              │
│  · session-controller.mjs 多会话通道复用      │
│  · SDK 工具 RPC（解析 / HTML 导出 / 包管理）  │
│  · tau-extension.mjs 桌面扩展工具             │
│  会话 JSONL: ~/.pi/agent/sessions/*.jsonl     │
└──────────────────────────────────────────────┘
```

前端通过 Tauri 的 `invoke()` 调用 Rust 命令，Rust 后端默认拉起**单一常驻 Agent Daemon（`src-tauri/resources/agent-sidecar/sidecar.mjs`）**，在同一个内置 Node 进程中通过一条 JSONL stdio 通道同时承载多个聊天窗口/会话频道的 `AgentSessionRuntime` 与 SDK 工具 RPC，避免每开一个会话都重复启动 Node 进程；同时 Rust 直接读取会话 JSONL 文件以实现高速回放、检索与归档。

- 运行时默认锁定 vendored `pi-runtime/`（可通过 `TAU_PI_RUNTIME` 覆盖），不再探测系统 PATH 中的 `pi`。
- 若需要排查隔离问题，可通过 `TAU_PI_RPC=isolated` 切回每频道独立进程模式（`session-host.mjs`），或通过 `TAU_PI_RPC=cli` 回退到旧版 CLI 模式。

### Pi RPC 命令

Tau 通过以下 JSON-RPC 命令与 Pi 会话控制器通信：

`prompt` · `steer` · `follow_up` · `abort` · `new_session` · `compact` · `set_model` · `set_thinking_level` · `get_available_models` · `get_state` · `get_available_thinking_levels` · `set_session_name` · `switch_session` · `fork` · `clone` · `get_messages` · `get_session_stats` · `extension_ui_response` · `set_auto_retry` · `set_auto_compaction` · `set_steering_mode` · `set_follow_up_mode`

图像附件格式：`{ type: "image", mimeType, data: <base64> }`

### SDK Sidecar 与桌面工具

- **Agent Daemon**（`src-tauri/resources/agent-sidecar/sidecar.mjs` + `session-controller.mjs`）— 主链路单进程服务端，统一处理多路会话调度、OAuth、包管理、`parseSessionEntries` 与 HTML 导出；`session-host.mjs` 保留作为 `TAU_PI_RPC=isolated` 回退入口。
- **桌面工具扩展**（`src-tauri/resources/agent-sidecar/tau-extension.mjs`）— 经 `additionalExtensionPaths` 注入，使用 SDK 的 `registerTool` 注册 `tau_open_in_editor`（在 VS Code / 记事本等桌面编辑器中打开文件或目录）、`todo`（驱动界面任务清单面板）与 `tau_create_automation`（把对话中的流程经用户确认后转为定时自动化）。
- **Pi SDK 升级基线** — 当前锁定 `@earendil-works/pi-coding-agent ^1.7.0`（见 `scripts/pi-runtime-lock.json`）。升级版本时更新 `scripts/vendor-pi.mjs` 与锁文件，对照新版 SDK 同步 `session-controller.mjs` / `session-host.mjs`，并运行 `scripts/spike/` 烟雾脚本与 `npm run test:protocol`。

---

## 🧰 技术栈

| 层 | 技术 |
| --- | --- |
| 桌面框架 | Tauri 2 |
| 前端 | React 19 + TypeScript + Vite + Tailwind CSS v4 |
| Markdown 与代码 | markstream-react（流式增量渲染、KaTeX / Mermaid 按需）+ Shiki（beUI `<CodeBlock>` 高亮） |
| UI 与字体 | beUI 零色相单色组件体系 + motion + **OpenMono** 默认内置字体（中文回退系统字体） |
| 后端 | Rust（`pi/`、`sidecar.rs`、`automations/`、`extras/`、`update.rs`） |
| Agent 运行时 | Pi Coding Agent SDK（`^1.7.0`，由 `sidecar.mjs` Agent Daemon 单进程多路复用，内置无需安装 pi） |
| 状态与存储 | localStorage + 会话 JSONL 直接读取 |

## 🎨 界面设计

- **beUI 零色相黑白灰单色体系**：只保留浅色 / 深色两套高对比极简表面与发丝边框，消除了多余装饰色噪点
- **OpenMono 默认等宽字体**：全软件默认采用 OpenMono（含代码连字），中文无缝回退原生系统字体（PingFang SC / 微软雅黑）
- **结构化工作区布局**：可折叠项目侧边栏 + 悬浮胶囊 Composer + 流式 Markdown 与折叠工作组 + 联动工作区文件树与 Diff 侧栏

Logo 设计概念：**τ = 2π** —— 半圆补全为完整的圆，象征 Tau 把 Pi 的体验“画完整”。

---

## 🤝 贡献

欢迎提交 Issue 与 Pull Request！提交前请确保：

- 前端改动通过 `npx tsc --noEmit`、`npm run lint`、`npm test` 与 `npm run build`
- Rust 改动通过 `cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`、`cargo clippy --manifest-path src-tauri/Cargo.toml --lib -- -D warnings` 与 `cargo test --manifest-path src-tauri/Cargo.toml --lib`（跨平台 `#[cfg]` 约定见 [AGENTS.md](AGENTS.md)）

## 📄 License

本项目基于 [MIT](LICENSE) 协议开源。

应用内捆绑的 **OpenMono** 字体采用 [SIL Open Font License 1.1](src/assets/fonts/openmono/OFL.txt) 协议分发。
