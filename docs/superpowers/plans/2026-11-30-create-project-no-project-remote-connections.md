# 开发计划 — 创建项目 / 不在项目中工作 / 远程连接

依据：ZCode 桌面端「项目切换器」三张截图（2026-11-30 用户提供）——① 切换下拉里的「创建项目」「新建远程连接…」「不在项目中工作」；② 「创建项目」对话框（项目名称 / 连接 / 源文件夹）；③ 「新建连接」对话框（SSH / WSL / Docker、从 SSH config 导入、主机 / 端口 / 用户名、密码 / 私钥、高级选项）。

> **实现状态（2026-11-30）**：A 部分 M0 / M1 / M2 已实现并通过前端类型检查、lint、单元测试与生产构建；B 部分（远程连接）尚未开始——按计划需先完成 S1–S4 技术验证，且第 7 节的第 4 项待拍板。
>
> 实现中的两处偏差：① M2-8 没有隐藏「项目信任」区块，而是复用现有的「未关联项目 + 禁用按钮」状态（既有空工作区分支本来就这么显示，隐藏会造成同一状态两种表现）；② `src/tauri-mock.ts` 补齐了 `pi_open_workspace` / `pi_no_project_dir` / `pi_project_files`，并新增一条无项目会话样例，否则浏览器预览页会在 `projectFileCache` 上崩溃。

---

## 0. 一页结论

| 功能 | 量级 | 结论 |
| --- | --- | --- |
| 创建项目 | S–M | 给已有文件夹绑定一个项目（可起显示名）。一个新对话框 + 一张别名表，后端零改动。 |
| 不在项目中工作 | M | 让会话在**专用目录**里跑，而不是弹选目录框。后端加一个命令和一个会话标记，前端改菜单、侧边栏分组、若干依赖工作区的界面。 |
| 新建远程连接（SSH / WSL / Docker） | XL | 与前两项不是一个量级。Tau 的运行时、会话文件、文件树、git、技能 / MCP / 信任全部读写**本机**路径，远程化等于新增一条「远端执行 + 远端数据面」的链路。建议作为独立子项目，先做 4 项技术验证再决定投入。 |

推荐顺序：**M0 → M1 → M2**（A 部分，三者可作为一个版本交付）→ 技术验证 S1–S4 → **R1 → R2 → R3**（连接的增删改查与「测试连接」真实可用）→ **R4 → R5 → R6**（远程会话端到端）→ **R7**。

---

## 1. 现状摸底（只列与本次相关的事实）

| 关注点 | 现状 | 位置 |
| --- | --- | --- |
| 项目切换入口 | Composer 底部的工作区 chip 菜单：搜索框 + 工作区列表 + 分隔线 +「打开文件夹…」 | `src/components/Composer.tsx:903-976` |
| 工作区模型 | 就是一个本机目录字符串 `workspace: string \| null`；最近列表存 localStorage，上限 12 | `src/App.tsx:119`、`122-129`、写入副作用 `420-431` |
| 项目列表来源 | 最近列表 + 所有会话的 `project` 去重 | `src/App.tsx:2058-2074` |
| 选目录 | `pickWorkspace` → `openWorkspace()` → Rust `pi_open_workspace`（tauri-plugin-dialog，跑在阻塞线程） | `src/App.tsx:2019`、`src/pi.ts:377`、`src-tauri/src/pi/misc_cmds.rs:830` |
| 没有工作区时 | `connect()` 直接弹系统选目录框；首次发送要求已选工作区；自动连接只在已有 workspace 时触发 | `src/App.tsx:1745-1749`、`2551-2555`、`3180-3190` |
| 会话的「项目」 | 会话文件头里的 `cwd`；侧边栏按 `s.project` 分组，`null` 归入 `DEFAULT_PROJECT_KEY`（文案「默认」） | `src-tauri/src/pi_session.rs:431`、`src/components/Sidebar.tsx:218`、`244-247` |
| 添加项目的另一个入口 | 侧边栏「项目」分组标题上的「+」，直接走选目录 | `src/components/Sidebar.tsx:606-614` |
| 对话框约定 | 统一 `Modal` 外壳；所有浮层状态集中在 `useDialogs`，新浮层必须计入 `anyOverlayOpen`，否则 Esc 会中断正在运行的会话 | `src/components/Modal.tsx`、`src/hooks/use-dialogs.ts:77-91` |
| 运行时 | 默认 daemon 模式：单个常驻 Node 进程跑 `sidecar.mjs`（**全局单例**），JSONL over stdio；会话经 `session.start` 以 `cwd: workspace` 启动 | `src-tauri/src/sidecar.rs:68`、`src-tauri/resources/agent-sidecar/sidecar.mjs:209`、`src-tauri/src/pi/pi_process.rs:995`、`1155-1174` |
| 本机强耦合点 | 会话文件在 `~/.pi/agent/sessions` 由 Rust 直接扫；工作区文件树 / 预览、git、技能、MCP、信任全部读本机路径 | `src-tauri/src/pi/session_store.rs:63-70`、`pi/misc_cmds.rs:90`、`249`、`660`、`extras/git.rs`、`extras/mcp.rs:239`、`extras/packages.rs:211` |
| Tau 自有密钥的存法 | `app_config_dir()` 下的 JSON，原子写 + unix 0600，值不回传 webview | `src-tauri/src/extras/auth.rs:276`、`src-tauri/src/pi/util.rs:53` |
| 系统工具解析 | 固定系统工具走绝对路径。实测本机 PATH 里 Git 自带的 `ssh.exe` 排在 Windows OpenSSH 之前 | `src-tauri/src/pi/util.rs:30` |
| 本机环境（实测） | Windows OpenSSH 位于 `%SystemRoot%\System32\OpenSSH\`（9.5p2）；WSL 已安装，默认发行版名为 `podman-machine-default`（`wsl.exe` 自身输出是 UTF-16）；`docker` 命令不存在 | — |

---

## 2. 设计决策

### D1 「创建项目」= 给已有文件夹绑定项目，不新建目录
依据是截图 ② 的文案「源文件夹 / 选择文件夹 / 可读取和编辑这些文件夹」。输入名称即新建目录的做法与参考不符，也和「打开文件夹」职责重叠，不做。

### D2 项目显示名单独存成一张别名表，路径仍是唯一键
`workspaces: string[]`、`PiSessionInfo.project`、所有后端命令的参数都不变，改动面最小。
备选是引入完整的「项目实体」`{ id, path, name }` 贯穿全栈——等远程连接真正需要 `connectionId` 时再升级（见 R5/R6），现在做没有收益。

### D3 无项目模式的工作目录 = 专用目录 `~/.tau/no-project`（由后端创建）
- 默认权限模式是 `fullAccess`（`src/stores/chat-store.ts:76`），工具不确认直接执行。工作目录放家目录，等于把用户全部文件放进误操作半径。
- pi 把 `<cwd>/.pi`、`<cwd>/.agents` 当作项目级配置目录；工作目录是家目录时会和用户级目录重叠。
- 不会和「用户主动把家目录当项目打开」混淆，判定规则只有一条：路径等于这个目录。
- 不放 `app_config_dir()`：那里紧挨着 `llama-auth.json` 和日志。
- 备选：家目录（更像「个人助理」，但见上）；`app_config_dir()/no-project`（紧邻密钥，否决）。

规则只存在于后端两个函数里（`no_project_dir()` / `is_no_project()`），以后想换目录只改这一处。

### D4 无项目会话的判定 = 后端打标，路径保留
`PiSessionInfo` 增加 `noProject: bool`，`project` 字段仍然存那个目录的路径。保留路径，是为了让 `connect()` 里「用 `known.project` 恢复 cwd」的现有逻辑（`src/App.tsx:1735-1760`）零改动就能工作；后端打标，是为了让侧边栏分组和项目列表过滤不依赖前端做路径比较。

### D5 远程连接路线 = 同一个 `sidecar.mjs` 经「传输层」在远端运行（推荐）
| 路线 | 做法 | 取舍 |
| --- | --- | --- |
| **a. 远端运行守护进程（推荐）** | 把「spawn 本地 node」换成「spawn `ssh` / `wsl` / `docker exec` + 远端命令」，协议、事件路由、会话控制器全部复用 | 远端需要 Node + 运行时，要做引导上传（R4） |
| b. Rust 原生 SSH 库 | 用 russh 之类的库替代调用 `ssh` | 密码认证、known_hosts 可控；但引入 tokio 等重型依赖，要自己实现 `~/.ssh/config` / ProxyJump / agent 语义，三平台 CI 变重。仅作为 a 路线密码认证验证失败时的退路 |
| c. 本地跑 pi、工具调用代理到远端 | 远端零安装 | 要重写全部内置工具（bash / read / write / edit / ls / find / grep），每次调用一趟连接，保真度差。否决 |

### D6 SSH 认证 = 调用系统 OpenSSH；私钥 / ssh-agent 优先，密码走 askpass（待验证）
不改 `~/.ssh/config`、ProxyJump、agent 转发这些既有习惯，「从 SSH config 导入」也能直接复用 `ssh -G` 的解析结果。Windows 上必须用 `%SystemRoot%\System32\OpenSSH\ssh.exe` 的绝对路径，不能走 PATH（见第 1 节实测）。

### D7 远程功能在端到端可用之前用开关隐藏
「新建远程连接…」入口和「连接」下拉里的远程选项，在 R5 + R6 最小闭环完成前由 `localStorage["pi-gui.flags.remoteConnections"] === "1"` 控制，默认不显示，避免用户看到一个存得起来但用不了的连接。

### D8 侧边栏「项目 +」改为打开「创建项目」对话框
它的文案本来就是「添加项目」。Composer 菜单里保留「打开文件夹…」作为一步到位的快捷入口。

---

## 3. A 部分：可立即实施

### M0 项目显示名基座

**M0-1 路径键**（`src/platform.ts`）
从 `sameSessionPath`（`platform.ts:37-48`）里抽出 `sessionPathKey(p)`：Windows 归一前缀、斜杠、大小写，其它平台原样返回；`sameSessionPath` 改为比较两个键。别名表用它做 key，避免 `C:\a\B` 与 `c:/a/b` 存成两条。

**M0-2 别名表**（新建 `src/stores/project-store.ts`，用现成的 `createStore`）
```ts
interface ProjectNamesState { names: Record<string, string> }   // key = sessionPathKey(path)
setProjectName(path, name | null)   // 去空白；为空或等于文件夹默认名 → 删除别名；写回 localStorage
projectDisplayName(path)            // 别名 ?? projectNameFromPath(path)
projectLabel(t, path)               // 无项目 → t.sidebar.defaultProject；否则 projectDisplayName
useProjectDisplayName(path)         // 订阅版，渲染处用，重命名后即时刷新
```
`src/app-constants.ts` 的 `STORAGE_KEYS` 增加 `projectNames: "pi-gui.projectNames.v1"`。
`src/format.ts` 的 `projectNameFromPath` 保留作兜底，`format.test.ts` 不动。

**M0-3 替换渲染点**（10 处、8 个文件，全部改为 `projectLabel(t, p)` 或 `projectDisplayName(p)`）
`Composer.tsx:912`、`958`、`503`（搜索匹配串）；`Sidebar.tsx:247`；`ChatArea.tsx:331`；`ScopeSelect.tsx:62`；`settings/ArchivedTab.tsx:101`、`115`；`settings/GeneralTab.tsx:223`；`hooks/use-session-actions.ts:233`。

**M0-4 项目重命名**
没有编辑入口的话，创建时打错的名字就改不了了。
`RenameState`（`src/components/RenameDialog.tsx:7-10`）增加可选字段 `project?: string`；App 的确认回调（`src/App.tsx:3614-3617`）按有无 `project` 分流到 `setProjectName` 或 `renameSession`；`Sidebar.tsx` 项目右键菜单（`renderResourceMenu`，`443-466`）增加「重命名项目」，新增 prop `onRenameProject(path)`。

**M0-5 测试**
`src/__tests__/project-store.test.ts`：别名增删、等于默认名时自动清除、Windows 下大小写不同的路径命中同一条。`sessionPathKey` 用例新建 `src/__tests__/platform.test.ts`。

---

### M1 创建项目

**M1-1 浮层状态**（`src/hooks/use-dialogs.ts`）
增加 `createProjectOpen` 与 `openCreateProject` / `closeCreateProject`，并计入 `anyOverlayOpen`。

**M1-2 对话框**（新建 `src/components/CreateProjectDialog.tsx`，按截图 ②）
- 用 `Modal` 外壳，标题「创建项目」，宽约 480px，有关闭按钮。
- 项目名称：`motion/input` 的 `Input`，占位「新项目」，最长 64 字符，可留空（留空即用文件夹名）。
- 连接：`motion/select` 的 `Select`（与 `ScopeSelect` 同一套封装），本阶段只有「此电脑」一项。R5 完成前保持只有这一项。
- 源文件夹：一个虚线框按钮，居中图标 +「选择文件夹」+ 副文案「Tau 可读取和编辑这个文件夹中的文件」。点击调用现成的 `openWorkspace()`；选中后显示文件夹名与完整路径，可重新选择。
- 底部：取消 / 创建项目。未选文件夹时「创建项目」禁用；名称框内回车即提交。
- props：`{ t, onClose, onCreate({ path, name }) }`。

**M1-3 动作透传**
`ChatWorkspaceActions`（`src/stores/chat-store.ts:104-152`）增加 `onCreateProject`；`Composer` 与 `ChatArea` 透传。

**M1-4 Composer 菜单动作区**（`Composer.tsx:964-974`）
分隔线之后依次是：「打开文件夹…」（现有）、「创建项目…」。动作行复用 `.workspace-open-btn` 的视觉，外面包一层 `.workspace-menu-actions`。

**M1-5 侧边栏「项目 +」**（`Sidebar.tsx:606-614`）
把 `App.tsx:3337` 的 `onOpenWorkspace={pickWorkspace}` 换成打开对话框的回调（prop 一并改名为 `onCreateProject`，因为语义已经变了）。

**M1-6 提交**（`src/App.tsx`）
`handleCreateProject({ path, name })`：先 `setProjectName(path, name)`，再 `selectWorkspace(path)`（复用 `App.tsx:2036`）。效果是在新项目里开一个新任务；正在运行的旧会话按现有规则转入后台继续。如果选的文件夹已经是已知项目，等同于「改个名字并切过去」，不报错。

**M1-7 样式**（`src/styles/dialogs-extra.css`）
`.create-project-dialog`、`.project-folder-picker`（含选中态）。沿用 beUI 单色风格。

**M1-8 文案**（`src/i18n.ts`，zh / en 成对，`i18n.test.ts` 会校验键一致）
`projects.*`：`createTitle`、`nameLabel`、`namePlaceholder`、`connectionLabel`、`connectionLocal`、`sourceFolderLabel`、`pickFolder`、`pickFolderHint`、`repick`、`createAction`；`sidebar.renameProject`。

**M1-9 Mock**（`src/tauri-mock.ts`）
不需要新命令（复用 `pi_open_workspace`），确认它已有 mock 分支即可。

---

### M2 不在项目中工作

**M2-1 后端：无项目目录**（`src-tauri/src/pi/util.rs`，在 `pi.rs` 的 `generate_handler!` 注册）
- `no_project_dir() -> Result<PathBuf, String>`：`home_dir()/.tau/no-project`，`create_dir_all`。`home_dir()` 复用 `session_store.rs:55` 的。
- `is_no_project(path: &str) -> bool`：路径比较抽成纯函数 `paths_equal_ci(a, b, case_insensitive)`，Windows 下忽略大小写与分隔符差异。
- 命令 `pi_no_project_dir() -> Result<String, String>`。

**M2-2 会话打标**
`PiSessionInfo`、`PiArchivedSession`、`PiSearchHit`（`session_store.rs:17-53`）增加 `#[serde(default)] no_project: bool`，在 `collect_sessions`（`242`）、归档列表、搜索结果三处赋值。

**M2-3 前端基础设施**
- `src/pi.ts`：`noProjectDir()`；`PiSessionInfo` 增加 `noProject?: boolean`。
- 新建 `src/lib/no-project.ts`：模块级缓存（初值读 `localStorage["pi-gui.noProjectDir.v1"]`，保证启动首帧就能判定）+ `isNoProjectPath(path)`。
- `src/app-constants.ts`：`STORAGE_KEYS.noProjectDir`。

**M2-4 App**（`src/App.tsx`）
- 挂载时调用 `noProjectDir()` 刷新缓存（后端顺带把目录建出来）。
- 新增 `startNoProject()`：取目录 → 复用「已经是新任务」的防抖（同 `2076-2087`）→ `selectWorkspace(dir)`。
- 持久化副作用（`420-431`）：工作区是无项目目录时只写 `STORAGE_KEYS.workspace`，**不进最近列表**。
- 项目列表（`2058-2074`）：过滤掉 `isNoProjectPath(w)` 的最近项与 `s.noProject` 的会话。建议把这段抽成纯函数 `collectProjectWorkspaces(recents, sessions, noProjectDir)` 放到 `src/lib/projects.ts`，方便测试。
- `pendingSession`（`2628-2639`）：带上 `noProject`。
- `newTaskInProject`（`2092-2117`）：展开集合的键，无项目时用 `__default__`。
- `connect()` 不用改：无项目会话的 `project` 是真实存在的目录，走现有 `known.project` 分支。

**M2-5 Composer**
- chip（`905-915`）：无项目时显示「不在项目中工作」+ `Ban` 图标（`lucide-react` 已是依赖），`title` 给一句说明。
- `@` 补全（`293-309`）：无项目时不请求文件列表，直接置空。
- 菜单动作区：增加「不在项目中工作」行，当前处于该模式时高亮。

**M2-6 侧边栏**（`src/components/Sidebar.tsx`）
- 分组键（`218`）：`s.noProject ? DEFAULT_PROJECT_KEY : s.project ?? DEFAULT_PROJECT_KEY`。无项目会话和历史上没有 `cwd` 的旧会话合到同一组——它们本来就是一回事。
- 默认组图标（`renderResourceIcon`，`392-396`）：换成 `Ban`。
- 默认组的右键菜单（`441-443`，现在直接返回 `null`）：增加「新建任务」，新增 prop `onNewTaskNoProject`；不显示「在文件夹中显示」「删除项目」。

**M2-7 聊天区**（`src/components/ChatArea.tsx`）
`projectLabel`（`329-332`）、欢迎页 pill（`462-469`）、面包屑（`603`）改用 `projectLabel(t, dir)`；pill 的 `title` 在无项目时不显示路径。右侧面板的「文件」页签在无项目模式下禁用，并给一句提示。

**M2-8 设置 → 通用**
无项目模式下隐藏「项目信任」区块（`src/components/settings/GeneralTab.tsx:223-240`），由 `SettingsPanel` 透传一个布尔 prop。这个目录不需要任何信任处理：pi 只在目录里出现「需要信任的配置」（如扩展）时才会解析信任（`session-controller.mjs:386-412`），空目录什么都不发生；即使之后出现扩展，RPC 上下文没有界面，默认即拒绝。

**M2-9 文案**
`sidebar.defaultProject`：由「默认 / Default」改为「不在项目中工作 / No project」。新增 `chat.noProjectHint`、`chat.noProjectFiles`、`composer.noProjectAction`。

**M2-10 Mock**
`src/tauri-mock.ts` 增加 `pi_no_project_dir` 分支。

**M2-11 测试**
- Rust：`paths_equal_ci` 的大小写 / 分隔符 / 尾斜杠用例；`PiSessionInfo` 反序列化时缺省 `no_project` 为 `false`。
- Vitest：`collectProjectWorkspaces` 的过滤行为；`isNoProjectPath`。

**M2 可选增强**（不阻塞交付）
- 会话右键「移出项目」：调用现成的 `pi_move_session(path, noProjectDir)`，后端不用改。
- 欢迎页增加「不在项目中工作」按钮。

---

## 4. B 部分：远程连接（独立子项目）

### 4.0 为什么单列
Tau 里所有跟「项目」有关的能力都默认文件在本机。远程连接不只是加一个对话框：要能把运行时放到远端并启动（R4、R5），还要让会话列表、历史、文件树、git、配置这些读本机的代码在远端也有对应实现（R6）。前两项功能加起来大约是一个版本的量，这一项是数个版本。

### 4.1 技术验证（先做；每项有通过标准和退路）

| 编号 | 要回答的问题 | 通过标准 | 不通过时的退路 |
| --- | --- | --- | --- |
| S1 | 三种传输方式下，子进程的 stdin / stdout 是否字节透明？ | 经 `ssh` / `wsl.exe` / `docker exec -i` 跑一个逐行回显的 `node -e`，JSONL 帧收发完全一致 | 该传输方式首版不支持 |
| S2 | 没有终端时 SSH 密码认证能否工作？（`SSH_ASKPASS` + `SSH_ASKPASS_REQUIRE=force`，需要 OpenSSH ≥ 8.4；Windows 上 askpass 辅助程序用什么形式可执行尚未确认） | Windows 与 macOS 上用密码登录成功，密码不出现在命令行参数里 | 该平台首版只支持私钥 / ssh-agent，界面说明；或改走 D5 的 b 路线 |
| S3 | `wsl.exe` 透传输出的编码 | 确认只有 `wsl.exe` 自身的报错是 UTF-16，透传内容是原样字节 | 错误解码加 BOM / NUL 嗅探 |
| S4 | 连接断开时远端进程的生命周期 | 明确本地 `ssh` 被杀后远端守护进程的行为（预期：随之退出，正在运行的回合被中断） | 首版接受该限制并如实告知；续跑作为后续独立工作（远端以 `setsid` 脱离 + 本地控制套接字） |

顺带实测：`src-tauri/resources/pi-runtime/node_modules` + `agent-sidecar` 打成 tar.gz 后的体积，以及一次上传耗时——决定 R4 是否需要做增量或断点。

这四项只写一次性验证代码，不进主干；结论回填到本文件后再启动 R1。

### R1 连接模型与存储（后端，无界面）
- 新模块 `src-tauri/src/remote/`：
  - `ConnectionSpec`：`Ssh { host, port, user, auth, advanced }` / `Wsl { distro? }` / `Container { runtime, container }`（`runtime` 取 docker 或 podman，两者的 `exec -i` 用法一致；本机没有 `docker` 命令，WSL 里是 podman machine 的发行版，所以不要写死 docker）。
  - `SshAuth`：`Key { path }` / `Password`（都不选即走 ssh-agent 与默认密钥）。
  - `SshAdvanced`：跳板机、连接超时（默认 15s）、保活间隔（默认 15s）、远端运行时目录。
  - `Connection { id, name, spec, created_at_ms, last_used_at_ms }`；对外只返回 `ConnectionView`（带 `has_password` 标志，不含密文）。
- 存储：`app_config_dir()/connections.json` 与 `connection-secrets.json`，沿用 `llama-auth.json` 的原子写 + `write_private` 惯例。后续可换系统钥匙串，接口不变。
- 命令：`connections_list` / `connection_upsert` / `connection_delete` / `ssh_config_hosts`（轻解析 `~/.ssh/config` 的 `Host` 行，忽略通配与 `Include`；选中后用 `ssh -G <alias>` 取解析后的 hostname / user / port / identityfile / proxyjump）。
- 测试：`ssh -G` 输出解析（纯函数喂样例文本）、`ConnectionView` 序列化里不出现密文、临时目录下的读写往返。

### R2 传输层（`src-tauri/src/remote/transport.rs`）
- `remote_command(spec, remote_cmd) -> Command`：返回一条 stdin / stdout 可管道化的命令。
  - SSH：`ssh -T -p <port> -o StrictHostKeyChecking=accept-new -o ServerAliveInterval=… -o ServerAliveCountMax=3 -o ConnectTimeout=… [-i key] [-o ProxyJump=…] <user>@<host> -- <远端命令>`；密码模式另加 `BatchMode=no` 与 askpass 相关环境变量。远端命令逐段做 POSIX 引号转义（`sh_quote`）。
  - WSL：`wsl.exe [-d <distro>] --cd ~ --exec sh -lc <cmd>`。
  - 容器：`<docker|podman> exec -i <container> sh -lc <cmd>`。
- `remote_capture(spec, cmd, timeout)`：一次性执行并收集退出码 / stdout / stderr，保留 stderr 尾部若干行（照搬 `sidecar.rs` 的 stderr tail 写法）。
- ssh 可执行文件解析：Windows 用 `%SystemRoot%\System32\OpenSSH\ssh.exe`（`system_command` 只拼 `System32\<tool>.exe`，需要单独写一个解析函数），macOS / Linux 用 `/usr/bin/ssh`，不存在时才退回 PATH。
- 所有 spawn 都过 `no_console_window`。
- 命令 `connection_test`：在远端执行探测（`uname -sm`、`node --version`、`tar` 是否存在），返回延迟、系统 / 架构、Node 版本、是否已有运行时。主机密钥变更时 `ssh` 会直接失败，把错误原样映射成「主机密钥已变更」的明确提示。
- 注意 AGENTS.md 的约定：Windows 专用常量与函数放在 `#[cfg(windows)]` 块内，并在块内 `use`，不要在文件顶部无条件引入。
- 测试：`sh_quote`、三种传输方式的参数拼装（纯函数）、ssh 路径解析。

### R3 连接管理界面（开关后面）
- 新建 `src/components/ConnectionDialog.tsx`，按截图 ③：顶部的 `user@host:22` 预览、SSH / WSL / Docker 分段标签、「从 SSH config 导入」下拉、主机 / 端口 / 用户名、密码 / 私钥切换（密码框带眼睛图标，私钥选文件）、可折叠的「高级选项」、底部取消 / 添加并连接。WSL 标签只在 Windows 显示（`isWin`）。
- 「添加并连接」= 保存后调用 `connection_test`：按钮进入加载态；成功则关闭并提示，失败则留在对话框里显示原因。
- 表单校验抽成纯函数 `src/lib/connection-form.ts`（主机必填、端口 1–65535、用户名 / 容器必填、预览串拼接），便于测试。
- 设置页增加「连接」页（`SettingsPage` 增加 `"connections"`，新建 `ConnectionsTab.tsx`）：列表、测试、编辑、删除。没有这一页，用户没法清理一个坏掉的连接。
- 浮层状态进 `useDialogs` 并计入 `anyOverlayOpen`。
- Composer 菜单增加「新建远程连接…」，受 D7 的开关控制。
- `src/pi.ts` 增加对应的 invoke 封装；`tauri-mock.ts` 补齐。

### R4 远端运行时引导
- 远端目录 `~/.tau/agent/<bundle 版本>/`：`agent-sidecar/*.mjs`、`pi-runtime/node_modules`、必要时附 `node/bin/node`、以及 `.bundle-version` 标记。
- bundle 版本 = Tau 版本 + 内置 pi 版本（`pi-runtime/manifest.json`）+ sidecar 脚本内容哈希。标记一致就跳过上传。
- 流程：探测 → 比对标记 → 上传（本地即时打 tar.gz 写入 `ssh … 'mkdir -p … && tar -xzf - -C …'` 的 stdin，不走 scp / sftp）→ 再读标记确认。并发窗口用远端 `mkdir` 锁 + 过期时间串行化。
- 远端 Node：优先用系统里版本合规的 Node；没有就按探测到的平台 / 架构下载官方 tarball（复用 `scripts/vendor-pi.mjs` 的下载与 SHASUMS 校验逻辑），只取 `bin/node` 一并上传；本地缓存在 `app_cache_dir()` 下。
- 进度通过 `remote://bootstrap` 事件发给界面。
- 删除连接时可选清理远端目录。

### R5 守护进程池与远程会话启动
- `sidecar.rs`：把全局单例 `CONN` 改成按 `connection_id`（`None` = 本机）索引的连接池；`call` 变成 `call_on(target, …)`，原有调用点全部走本机，行为不变。远端进程经 `transport::remote_command` 启动，`TAU_PI_PKG` 以 `env VAR=… node <远端 sidecar.mjs>` 的形式写进远端命令。首行握手：守护进程先输出一行 `{"tau":"ready"}`，之前的输出（远端 shell 启动脚本的杂讯）一律丢弃。
- `DaemonChannelRoute` 增加连接标识；退出钩子只清理该守护进程上的通道。远端守护进程按需启动，最后一个通道结束且空闲若干分钟后回收，应用退出时统一关闭。
- `PiProcess` 增加 `connection: Option<String>`；`pi_start` / `pi_start_inner`（`pi_process.rs:995`、`1042`）接收 `connection_id`。远端会话跳过本机的 `is_dir()` 校验与 `require_session_path`（会话文件在远端）——后者的包含性校验是防越界读文件的安全措施，不能就此丢掉，要由远端守护进程按远端会话目录做同样的校验。`sessionDir` 不再传本机路径，由远端 SDK 取默认值；目录不存在的错误由远端 `session.start` 抛回，映射成友好提示。
- 会话文件占用检查只在同一连接内比较。
- `TAU_PI_RPC=isolated|cli` 两个逃生模式保持只支持本机，界面上禁用远程项目。
- 前端：`start()` 增加 `connectionId`；`ChannelEntry`、`PiSessionInfo` 增加连接标识；「创建项目」对话框的「连接」下拉此时接入 `connections_list()`，项目模型升级为「连接 + 路径」（D2 推迟到这里做）。
- 到这里，SSH 远程会话可以跑起来；去掉 D7 开关的前提是 R6 的最小闭环也完成。

### R6 远端数据面（工作量最大的一块）
机制是统一的：在 `sidecar.mjs` 里增加宿主方法（在远端执行），结果整形成 Rust 现有的类型；Tauri 命令增加可选的 `connectionId`，Rust 按「本机 / 远程」分流。
- 会话：列表、读取历史、搜索、归档 / 恢复 / 彻底删除、分叉、导出、子代理记录、会话树、用量统计。
- 工作区：文件列表与预览；「在文件夹中显示」「用默认应用打开」对远程不可用，界面上隐藏。
- git：分支状态、切换、新建、提交图。
- 配置：技能 / 扩展包（`package.*` 本来就按 `cwd` 工作）、MCP、项目信任。
- 凭据：远端的 pi 读远端的 `~/.pi/agent/auth.json`。首选把现有 `OAuthDialog` 的 `oauth.*` 调用指向远端守护进程——`oauth.*` 本来就是守护进程方法，理论上只需换目标，但设备码与链接能否原样经界面展示需要验证；「同步本机凭据到远端」作为显式确认后的可选便利。
- **风险最高的是会话身份**：不同主机上可能有相同的路径字符串。建议远端会话进入**独立的侧边栏分区与独立的列表状态**，用 `{ connectionId, path }` 作为身份，只在新代码里使用；本机会话的那套 `sessionPathRef` / 导航历史 / 置顶与排序 / `lastSession` 持久化保持原样，不去逐处加连接维度。
- 界面：项目列表按连接分组（「此电脑」/ 各连接名），Composer 的工作区 chip 带连接前缀，侧边栏远程项目组带标识，连接状态点（已连接 / 连接中 / 离线）。

### R7 WSL / 容器专项与打磨
- WSL：发行版枚举（`wsl.exe -l -q`，UTF-16 解码）；仅 Windows。
- 容器：运行时自动探测（docker 优先，退回 podman）；容器未运行时给出明确提示。
- 断线后的重连与会话恢复（取决于 S4 的结论）。

### 远程部分首版的已知限制（需要如实呈现在界面上）
- SSH 断开即中断远端会话。
- 远端须具备可写的主目录与 `tar`。
- 容器需处于运行状态。
- `TAU_PI_RPC=isolated|cli` 下不可用。

---

## 5. 横切要求（每个任务都适用）

- **AGENTS.md**：`#[cfg(windows)]` / `#[cfg(unix)]` / `#[cfg(target_os = "macos")]` 下定义的项必须在该块内 `use`。远程部分新增的 Windows 专用内容（OpenSSH 路径、`wsl.exe`）尤其要注意。Windows 编过不代表 macOS 能编过。
- **i18n**：zh / en 成对新增，`src/__tests__/i18n.test.ts` 校验键形状一致；插值占位符两侧要一致。
- **Esc 守卫**：任何新浮层都要进 `useDialogs` 的 `anyOverlayOpen`。
- **主线程**：新的 Tauri 命令里只要有阻塞操作（网络探测、文件读写、等待子进程），一律 `run_blocking` 或 `spawn_blocking`。
- **Mock**：新命令在 `src/tauri-mock.ts` 补分支，否则浏览器预览直接报错。
- **验证命令**：`npm run lint`、`npm run build`、`npm run test`、`npm run test:protocol`、`cargo fmt --manifest-path src-tauri/Cargo.toml -- --check`、`cargo clippy --manifest-path src-tauri/Cargo.toml --lib -- -D warnings`、`cargo test --manifest-path src-tauri/Cargo.toml --lib`，与 `.github/workflows/ci.yml` 一致。

---

## 6. 验收清单

**创建项目**
- [ ] Composer 菜单与侧边栏「+」都能打开对话框；布局与截图 ② 一致（名称 / 连接 / 源文件夹）。
- [ ] 不填名称创建后，项目名是文件夹名；填了名称后，侧边栏、chip、欢迎页、归档页、信任提示、用量统计都显示该名称。
- [ ] 右键项目可重命名，清空名字回到文件夹名。
- [ ] 创建后直接进入该项目的新任务；之前在运行的会话仍在后台运行。

**不在项目中工作**
- [ ] 从菜单进入后不再弹出选目录框，可以直接发消息。
- [ ] chip 显示「不在项目中工作」；侧边栏里这类会话归到同一组，该组有「新建任务」。
- [ ] 该目录不出现在项目列表、「连接」下拉、设置里的项目范围选择器里。
- [ ] 重启应用后仍停留在该模式；自动连接不弹框。
- [ ] 从历史记录打开一个无项目会话，cwd 仍是该目录。
- [ ] `@` 补全、「文件」页签、git 分支 chip、项目信任区块在该模式下的表现符合 M2-5 ~ M2-8。
- [ ] 中英双语走查；Esc 关闭对话框不会中断正在运行的会话。

**远程连接（R3 完成时）**
- [ ] 开关打开后可新建 SSH / WSL / Docker 连接，「添加并连接」给出真实的探测结果。
- [ ] 密码与私钥口令不会出现在任何返回给界面的数据、命令行参数或日志里。
- [ ] 设置「连接」页可测试、编辑、删除。

**远程会话（R5 + R6 完成时）**
- [ ] 在 SSH 远程项目里跑完一个会话，历史可在重启后读回。
- [ ] 本机会话的所有既有行为无回归。
- [ ] 关闭开关后界面与现在完全一致。

---

## 7. 需要先拍板的事

1. **无项目模式的工作目录**：计划用专用目录 `~/.tau/no-project`（D3）。如果你更想要「工作目录就是家目录」的手感，改动只在 `no_project_dir()` 一处，但建议同时考虑在该模式下默认用更保守的权限模式。
2. **「创建项目」是否要支持新建文件夹**：计划不做（D1），与截图 ② 一致。
3. **侧边栏「+」的行为**：计划改为打开对话框（D8）；如果想保留一步选目录，把它留在 Composer 菜单的「打开文件夹…」即可，两者不冲突。
4. **远程连接的投入方式**：是否先只做 S1–S4 技术验证，按结果再决定 SSH 之后要不要继续 WSL / Docker。
5. **远程功能的隐藏开关**：计划用 localStorage 开关（D7）；如果想改成构建期开关也可以，但代码库目前没有用 `import.meta.env` 的先例。

---

## 8. 非目标

- 创建项目时一次绑定多个文件夹。
- 远程连接的断线续跑、远端守护进程的守护化（作为 S4 之后的独立工作）。
- `TAU_PI_RPC=isolated|cli` 模式下的远程支持。
