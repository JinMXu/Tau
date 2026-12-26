import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { MessageCatalog } from "../i18n";
import {
	ArchiveIcon,
	BarChartIcon,
	BoltIcon,
	ChevronRightIcon,
	EditIcon,
	GridIcon,
	InfoIcon,
	SearchIcon,
	SettingsIcon,
	SparkleIcon,
	WrenchIcon,
	XIcon,
} from "../icons";
import type { PiArchivedSession, UpdateInfo, UpdateInstallResult, UpdateProgress } from "../pi";
import type { AppSettings } from "../settings";
import { UsageStats } from "./UsageStats";
import { Button } from "./motion/button";
import { SharedLayoutBg } from "./motion/shared-layout-bg";
import { AboutTab } from "./settings/AboutTab";
import { AppearanceTab } from "./settings/AppearanceTab";
import { ArchivedTab } from "./settings/ArchivedTab";
import { ExtensionsTab } from "./settings/ExtensionsTab";
import { GeneralTab } from "./settings/GeneralTab";
import { McpTab } from "./settings/McpTab";
import { AgentTab } from "./settings/PromptTab";
import { ProvidersTab } from "./settings/ProvidersTab";

export type SettingsPage =
	| "general"
	| "appearance"
	| "providers"
	| "agent"
	| "prompt"
	| "mcp"
	| "extensions"
	| "archived"
	| "usage"
	| "about";

type CanonicalSettingsPage = Exclude<SettingsPage, "prompt">;

function normalizePage(p?: SettingsPage | null): CanonicalSettingsPage | null {
	if (!p) return null;
	return p === "prompt" ? "agent" : p;
}

// Persist last visited tab within the running app session so reopening Ctrl+,
// lands right back where the user was tweaking settings.
let lastVisitedSettingsPage: CanonicalSettingsPage = "general";

interface SettingsSearchItem {
	id: string;
	page: CanonicalSettingsPage;
	settingId?: string;
	title: string;
	description?: string;
	keywords: string;
}

function buildSettingsSearchIndex(t: MessageCatalog): SettingsSearchItem[] {
	const s = t.settings;
	return [
		{
			id: "general-language",
			page: "general",
			settingId: "language",
			title: s.language,
			description: "中文 / English",
			keywords: "language locale zh en 语言 中文 英文 界面语言",
		},
		{
			id: "general-context-usage",
			page: "general",
			settingId: "showContextUsage",
			title: s.showContextUsage,
			description: s.showContextUsageHint,
			keywords: "context window usage percentage header 上下文 用量 百分比 标题栏",
		},
		{
			id: "general-trust",
			page: "general",
			settingId: "trust",
			title: s.generalSectionTrust,
			description: s.trustHint,
			keywords: "trust workspace permission security allow deny 项目信任 安全 权限 工作区 默认策略",
		},
		{
			id: "general-retry",
			page: "general",
			settingId: "autoRetryOnFailure",
			title: s.autoRetryOnFailure,
			description: s.autoRetryOnFailureHint,
			keywords: "retry failure error rate limit 5xx overload 自动重试 报错 限流 过载",
		},
		{
			id: "general-compaction",
			page: "general",
			settingId: "autoCompaction",
			title: s.autoCompaction,
			description: s.autoCompactionHint,
			keywords: "compact compaction context memory 自动压缩 上下文 摘要",
		},
		{
			id: "appearance-theme",
			page: "appearance",
			settingId: "theme",
			title: s.theme,
			description: `${s.themeLight} / ${s.themeDark} / ${s.themeSystem}`,
			keywords: "theme dark light system mode 主题 深色 浅色 暗色 亮色 跟随系统 外观",
		},
		{
			id: "appearance-font-size",
			page: "appearance",
			settingId: "fontSize",
			title: s.fontSize,
			description: "12px – 20px",
			keywords: "font size text scale zoom 字号 字体大小 文字大小 缩放",
		},
		{
			id: "appearance-density",
			page: "appearance",
			settingId: "density",
			title: s.density,
			description: `${s.densityCompact} / ${s.densityComfortable} / ${s.densityRelaxed}`,
			keywords: "density message spacing compact comfortable relaxed 消息间距 密度 紧凑 舒适 宽松",
		},
		{
			id: "appearance-font-family",
			page: "appearance",
			settingId: "chatFontFamily",
			title: s.chatFontFamily,
			description: s.chatFontFamilyHint,
			keywords:
				"font family typography openmono lxgw wenkai zhuque fangsong 聊天字体 霞鹜文楷 朱雀仿宋",
		},
		{
			id: "appearance-width",
			page: "appearance",
			settingId: "chatContentWidth",
			title: s.chatContentWidth,
			description: `${s.chatWidthStandard} / ${s.chatWidthWide} / ${s.chatWidthExtraWide}`,
			keywords: "chat content width column wide extra wide 聊天宽度 内容宽度 宽屏 超宽",
		},
		{
			id: "appearance-line-spacing",
			page: "appearance",
			settingId: "chatLineSpacing",
			title: s.chatLineSpacing,
			description: `${s.lineSpacingCompact} / ${s.lineSpacingStandard} / ${s.lineSpacingRelaxed}`,
			keywords: "line height spacing leading 行距 行高 排版",
		},
		{
			id: "providers-keys",
			page: "providers",
			title: s.providers,
			description: s.providersHint,
			keywords:
				"provider model api key auth oauth openai anthropic claude gemini google deepseek openrouter kimi moonshot qwen minimax groq xai grok copilot bedrock vertex 模型 服务商 密钥 登录",
		},
		{
			id: "providers-custom",
			page: "providers",
			title: s.customProviders,
			description: s.customProvidersHint,
			keywords:
				"custom provider models.json base url ollama vllm volcengine ark openai compatible 自定义 模型 方舟 本地",
		},
		{
			id: "providers-scoped",
			page: "providers",
			settingId: "scoped-models",
			title: s.scopedModels,
			description: s.scopedModelsHint,
			keywords: "ctrl+p cmd+p cycle scoped models shortcut 循环 切换 常用模型 快捷键",
		},
		{
			id: "providers-llama",
			page: "providers",
			settingId: "llama",
			title: s.llama,
			description: s.llamaHint,
			keywords: "llama llama.cpp llama-server local router gguf 本地模型 路由",
		},
		{
			id: "agent-append-prompt",
			page: "agent",
			settingId: "append-prompt",
			title: s.agentCustomInstructions,
			description: s.agentCustomInstructionsHint,
			keywords:
				"custom instructions append system prompt persona rules 自定义指令 追加 提示词 角色",
		},
		{
			id: "agent-override-prompt",
			page: "agent",
			settingId: "system-prompt",
			title: s.systemPrompt,
			description: s.systemPromptHint,
			keywords: "override system prompt replace 系统提示词 覆盖 替换",
		},
		{
			id: "agent-tools",
			page: "agent",
			settingId: "builtin-tools",
			title: s.agentSectionTools,
			description: s.agentBuiltinToolsHint,
			keywords:
				"tools builtin exclude disable enable read write edit bash grep find ls 内置工具 排除工具 禁用 启用 权限 命令",
		},
		{
			id: "agent-send-mode",
			page: "agent",
			settingId: "send-during-run",
			title: s.sendDuringRunMode,
			description: s.sendDuringRunModeHint,
			keywords: "send during run steer queue follow-up interrupt 运行中发送 干预 插话 排队 队列",
		},
		{
			id: "agent-continue-queued",
			page: "agent",
			settingId: "continue-queued",
			title: s.continueQueuedAfterInterrupt,
			description: s.continueQueuedAfterInterruptHint,
			keywords: "interrupt abort continue queued 打断 中断 继续排队",
		},
		{
			id: "agent-queue-delivery",
			page: "agent",
			settingId: "queue-delivery",
			title: s.agentQueueAdvancedToggle,
			description: `${s.steeringMode} / ${s.followUpMode}`,
			keywords: "steering follow-up delivery batch one at a time 投递 批量 逐轮",
		},
		{
			id: "mcp-servers",
			page: "mcp",
			title: s.mcp,
			description: s.mcpHint,
			keywords: "mcp model context protocol server stdio http mcp.json 工具服务 服务器",
		},
		{
			id: "extensions-skills",
			page: "extensions",
			title: `${s.extensions} · ${s.skillsTab}`,
			description: s.skillsHint,
			keywords: "skills extension skill.md agent skills 技能 扩展",
		},
		{
			id: "extensions-packages",
			page: "extensions",
			title: `${s.extensions} · ${s.packagesTab}`,
			description: s.customSourceHint,
			keywords: "packages extensions npm git plugins themes install 扩展包 插件 安装 市场",
		},
		{
			id: "usage-stats",
			page: "usage",
			title: s.usage,
			description: s.usageDailyTrend,
			keywords: "usage tokens cost stats activity chart 用量 统计 token 消耗 趋势",
		},
		{
			id: "archived-sessions",
			page: "archived",
			title: s.archivedTitle,
			description: s.searchArchived,
			keywords: "archived trash restore sessions chats 归档 回收站 恢复 历史会话",
		},
		{
			id: "about-updates",
			page: "about",
			title: `${s.about} · ${s.updates}`,
			description: s.updatesHint,
			keywords: "about version update release notes check 更新 版本 升级 关于",
		},
		{
			id: "about-diagnostics",
			page: "about",
			title: `${s.diagnostics} & ${s.sdkSidecar}`,
			description: s.diagnosticsHint,
			keywords: "diagnostics logs tau.log sidecar session directory 诊断 日志 目录 导出 排错",
		},
	];
}

export function SettingsPanel({
	t,
	settings,
	onChange,
	sessionDir,
	archived,
	onRestore,
	onPurge,
	onPurgeAll,
	onPurgeProject,
	onViewArchived,
	onCompactArchived,
	onClose,
	onOpenSessionDir,
	onOpenScopedModels,
	onReload,
	onOpenLlama,
	workspace,
	noProject,
	trustDecision,
	trustDefault,
	onSetProjectTrust,
	onSetDefaultTrust,
	projects,
	onCustomProvidersChanged,
	initialPage,
	updateInfo,
	checkingUpdates,
	updateProgress,
	updateInstallResult,
	updateError,
	onCheckUpdates,
	onInstallUpdate,
	onCancelUpdate,
	hasChildOverlayOpen = false,
}: {
	t: MessageCatalog;
	settings: AppSettings;
	onChange: (s: AppSettings) => void;
	sessionDir: string;
	archived: PiArchivedSession[];
	onRestore: (path: string) => void;
	onPurge: (path: string) => void;
	onPurgeAll: () => void;
	onPurgeProject: (project: string | null) => void;
	onViewArchived: (path: string, title: string) => void;
	onCompactArchived: (path: string) => void;
	onClose: () => void;
	onOpenSessionDir: () => void;
	onOpenScopedModels: () => void;
	onReload: () => void;
	onOpenLlama: () => void;
	workspace: string | null;
	/** True when the workspace is the internal no-project directory. */
	noProject?: boolean;
	trustDecision: boolean | null;
	trustDefault: string;
	onSetProjectTrust: (decision: boolean | null) => void;
	onSetDefaultTrust: (value: string) => void;
	/** Known workspace paths (from sessions), for scope dropdowns. */
	projects: string[];
	/** Fired after custom providers / models.json change so host can reconnect. */
	onCustomProvidersChanged?: () => void;
	/** Page to open on mount (menu commands jump straight to About). */
	initialPage?: SettingsPage | null;
	/** Latest known update state, owned by the host. */
	updateInfo?: UpdateInfo | null;
	checkingUpdates?: boolean;
	updateProgress?: UpdateProgress | null;
	updateInstallResult?: UpdateInstallResult | null;
	updateError?: string | null;
	onCheckUpdates?: () => void;
	onInstallUpdate?: () => void;
	onCancelUpdate?: () => void;
	/** True when a nested modal (e.g. ScopedModels, Llama, Confirm) sits above Settings. */
	hasChildOverlayOpen?: boolean;
}) {
	const [page, setPage] = useState<CanonicalSettingsPage>(
		() => normalizePage(initialPage) ?? lastVisitedSettingsPage,
	);
	const [searchQuery, setSearchQuery] = useState("");
	const [activeSearchIndex, setActiveSearchIndex] = useState(0);
	const [pendingFocusId, setPendingFocusId] = useState<string | null>(null);
	const [toastMsg, setToastMsg] = useState<string | null>(null);
	const [errorMsg, setErrorMsg] = useState<string | null>(null);
	const toastTimerRef = useRef<number>(0);
	const errorTimerRef = useRef<number>(0);
	const highlightTimerRef = useRef<number>(0);
	const searchInputRef = useRef<HTMLInputElement>(null);
	const bodyRef = useRef<HTMLDivElement>(null);

	const selectPage = useCallback((next: CanonicalSettingsPage) => {
		lastVisitedSettingsPage = next;
		setPage(next);
		setSearchQuery("");
	}, []);

	useEffect(() => {
		const explicit = normalizePage(initialPage);
		if (explicit) {
			lastVisitedSettingsPage = explicit;
			setPage(explicit);
			setSearchQuery("");
		}
	}, [initialPage]);

	useEffect(
		() => () => {
			window.clearTimeout(toastTimerRef.current);
			window.clearTimeout(errorTimerRef.current);
			window.clearTimeout(highlightTimerRef.current);
		},
		[],
	);

	// Scroll to and pulse-highlight a specific setting row/group after Quick Search jump.
	useEffect(() => {
		if (!pendingFocusId || searchQuery.trim()) return;
		const frame = requestAnimationFrame(() => {
			const container = bodyRef.current;
			if (!container) return;
			const escapedId =
				typeof CSS !== "undefined" && typeof CSS.escape === "function"
					? CSS.escape(pendingFocusId)
					: pendingFocusId;
			const target = container.querySelector<HTMLElement>(`[data-setting-id="${escapedId}"]`);
			setPendingFocusId(null);
			if (!target) return;
			target.scrollIntoView({ block: "center", behavior: "smooth" });
			target.classList.remove("settings-target-highlight");
			// Force reflow so consecutive jumps to the same row replay the highlight.
			void target.offsetWidth;
			target.classList.add("settings-target-highlight");
			window.clearTimeout(highlightTimerRef.current);
			highlightTimerRef.current = window.setTimeout(() => {
				target.classList.remove("settings-target-highlight");
			}, 1600);
		});
		return () => cancelAnimationFrame(frame);
	}, [page, pendingFocusId, searchQuery]);

	// Keyboard handling inside the modal:
	// - Escape clears active search first, otherwise closes Settings (unless a child modal
	//   or open inline dropdown consumed Escape first).
	// - Ctrl/Cmd+F focuses Quick Search.
	// - Ctrl/Cmd+, closes Settings even when an input inside Settings holds focus.
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (hasChildOverlayOpen) return;
			// Yield whenever a nested dialog (CenterMorphModal or .overlay-backdrop) sits above Settings.
			if (document.querySelector(".overlay-backdrop")) return;
			if (document.querySelectorAll('[role="dialog"][aria-modal="true"]').length > 1) return;

			const mod = e.metaKey || e.ctrlKey;
			if (mod && e.key === ",") {
				e.preventDefault();
				onClose();
				return;
			}
			if (mod && e.key.toLowerCase() === "f" && !e.shiftKey && !e.altKey) {
				e.preventDefault();
				searchInputRef.current?.focus();
				searchInputRef.current?.select();
				return;
			}
			if (e.key === "Escape") {
				if (e.defaultPrevented) return;
				if (searchQuery.trim()) {
					e.preventDefault();
					setSearchQuery("");
					return;
				}
				e.preventDefault();
				onClose();
			}
		};
		window.addEventListener("keydown", onKeyDown);
		return () => window.removeEventListener("keydown", onKeyDown);
	}, [hasChildOverlayOpen, onClose, searchQuery]);

	const notify = useCallback((msg: string) => {
		setToastMsg(msg);
		window.clearTimeout(toastTimerRef.current);
		toastTimerRef.current = window.setTimeout(() => setToastMsg(null), 2400);
	}, []);
	const notifyError = useCallback((msg: string) => {
		setErrorMsg(msg);
		window.clearTimeout(errorTimerRef.current);
		errorTimerRef.current = window.setTimeout(() => setErrorMsg(null), 4200);
	}, []);

	const navGroups: {
		label: string;
		items: {
			id: CanonicalSettingsPage;
			label: string;
			icon: React.ReactNode;
			badge?: React.ReactNode;
		}[];
	}[] = useMemo(
		() => [
			{
				label: t.settings.groupBasic,
				items: [
					{ id: "general", label: t.settings.general, icon: <SettingsIcon size={15} /> },
					{ id: "appearance", label: t.settings.appearance, icon: <SparkleIcon size={15} /> },
				],
			},
			{
				label: t.settings.groupAgent,
				items: [
					{ id: "providers", label: t.settings.providers, icon: <BoltIcon size={15} /> },
					{ id: "agent", label: t.settings.agentTab, icon: <EditIcon size={15} /> },
					{ id: "mcp", label: t.settings.mcp, icon: <WrenchIcon size={15} /> },
					{ id: "extensions", label: t.settings.extensions, icon: <GridIcon size={15} /> },
				],
			},
			{
				label: t.settings.groupData,
				items: [
					{ id: "usage", label: t.settings.usage, icon: <BarChartIcon size={15} /> },
					{
						id: "archived",
						label: t.sidebar.archived,
						icon: <ArchiveIcon size={15} />,
						badge:
							archived.length > 0 ? (
								<span className="settings-nav-badge mono">{archived.length}</span>
							) : undefined,
					},
					{
						id: "about",
						label: t.settings.about,
						icon: <InfoIcon size={15} />,
						badge: updateInfo?.available ? (
							<span className="settings-nav-dot" title={t.settings.newVersionBadge} />
						) : undefined,
					},
				],
			},
		],
		[archived.length, t, updateInfo?.available],
	);

	const navMetaById = useMemo(() => {
		const map = new Map<CanonicalSettingsPage, { label: string; icon: React.ReactNode }>();
		for (const g of navGroups) {
			for (const item of g.items) {
				map.set(item.id, { label: item.label, icon: item.icon });
			}
		}
		return map;
	}, [navGroups]);

	const searchIndex = useMemo(() => buildSettingsSearchIndex(t), [t]);
	const trimmedQuery = searchQuery.trim();
	const searchResults = useMemo(() => {
		if (!trimmedQuery) return [];
		const tokens = trimmedQuery.toLowerCase().split(/\s+/).filter(Boolean);
		return searchIndex.filter((item) => {
			const pageLabel = navMetaById.get(item.page)?.label ?? "";
			const hay =
				`${item.title} ${item.description ?? ""} ${pageLabel} ${item.keywords}`.toLowerCase();
			return tokens.every((tok) => hay.includes(tok));
		});
	}, [navMetaById, searchIndex, trimmedQuery]);

	useEffect(() => {
		setActiveSearchIndex(0);
	}, [trimmedQuery]);

	const jumpToSearchItem = useCallback((item: SettingsSearchItem) => {
		lastVisitedSettingsPage = item.page;
		setPage(item.page);
		setSearchQuery("");
		setPendingFocusId(item.settingId ?? null);
	}, []);

	const activePageLabel = trimmedQuery
		? t.settings.searchResultsCount.replace("{count}", String(searchResults.length))
		: (navMetaById.get(page)?.label ?? t.settings.title);

	return (
		<div
			className="settings-modal-backdrop"
			onMouseDown={(e) => {
				if (e.target === e.currentTarget) onClose();
			}}
		>
			<div className="settings-modal" role="dialog" aria-modal="true" aria-label={t.settings.title}>
				<nav className="settings-nav">
					<div className="settings-nav-header">
						<div className="settings-search-box">
							<SearchIcon size={14} className="settings-search-icon" />
							<input
								ref={searchInputRef}
								type="text"
								value={searchQuery}
								placeholder={t.settings.searchSettingsPlaceholder}
								spellCheck={false}
								onChange={(e) => setSearchQuery(e.target.value)}
								onKeyDown={(e) => {
									if (!trimmedQuery || searchResults.length === 0) return;
									if (e.key === "ArrowDown") {
										e.preventDefault();
										setActiveSearchIndex((i) => (i + 1) % searchResults.length);
									} else if (e.key === "ArrowUp") {
										e.preventDefault();
										setActiveSearchIndex(
											(i) => (i - 1 + searchResults.length) % searchResults.length,
										);
									} else if (e.key === "Enter") {
										e.preventDefault();
										const target = searchResults[activeSearchIndex] ?? searchResults[0];
										if (target) jumpToSearchItem(target);
									}
								}}
							/>
							{searchQuery && (
								<button
									type="button"
									className="settings-search-clear"
									aria-label={t.app.cancel}
									onClick={() => {
										setSearchQuery("");
										searchInputRef.current?.focus();
									}}
								>
									<XIcon size={12} />
								</button>
							)}
						</div>
					</div>

					<div className="settings-nav-scroll">
						{navGroups.map((group) => (
							<div className="settings-nav-group" key={group.label}>
								<div className="settings-nav-group-label">{group.label}</div>
								<SharedLayoutBg
									inset={0}
									pillClassName="rounded-lg bg-foreground/[0.06]"
									className="gap-0.5"
								>
									{group.items.map((item) => {
										const isActive = !trimmedQuery && page === item.id;
										return (
											<div key={item.id}>
												<button
													type="button"
													className={`settings-nav-item ${isActive ? "active" : ""}`}
													onClick={() => selectPage(item.id)}
												>
													{item.icon}
													<span className="settings-nav-item-label">{item.label}</span>
													{item.badge}
												</button>
											</div>
										);
									})}
								</SharedLayoutBg>
							</div>
						))}
					</div>
				</nav>

				<div className="settings-content">
					<header className="settings-topbar">
						<h2>{activePageLabel}</h2>
						<div className="settings-topbar-right">
							<kbd className="settings-esc-kbd">Esc</kbd>
							<Button
								variant="ghost"
								size="icon"
								className="size-7 shrink-0 rounded-full"
								title={t.settings.closeSettings}
								aria-label={t.settings.closeSettings}
								onClick={onClose}
							>
								<XIcon size={15} />
							</Button>
						</div>
					</header>

					<div ref={bodyRef} className="settings-body">
						{trimmedQuery ? (
							searchResults.length === 0 ? (
								<div className="settings-search-empty">{t.settings.searchNoResults}</div>
							) : (
								<ul className="settings-search-results" role="listbox">
									{searchResults.map((item, idx) => {
										const meta = navMetaById.get(item.page);
										const selected = idx === activeSearchIndex;
										return (
											<li key={item.id}>
												<button
													type="button"
													role="option"
													aria-selected={selected}
													className={`settings-search-hit ${selected ? "selected" : ""}`}
													onMouseEnter={() => setActiveSearchIndex(idx)}
													onClick={() => jumpToSearchItem(item)}
												>
													<div className="settings-search-hit-main">
														<div className="settings-search-hit-breadcrumb">
															{meta?.icon}
															<span>{meta?.label}</span>
														</div>
														<div className="settings-search-hit-title">{item.title}</div>
														{item.description && (
															<div className="settings-search-hit-desc">{item.description}</div>
														)}
													</div>
													<ChevronRightIcon size={14} className="settings-search-hit-arrow" />
												</button>
											</li>
										);
									})}
								</ul>
							)
						) : (
							<>
								{page === "appearance" && (
									<AppearanceTab t={t} settings={settings} onChange={onChange} />
								)}

								{page === "general" && (
									<GeneralTab
										t={t}
										settings={settings}
										onChange={onChange}
										workspace={workspace}
										noProject={noProject}
										trustDecision={trustDecision}
										trustDefault={trustDefault}
										onSetProjectTrust={onSetProjectTrust}
										onSetDefaultTrust={onSetDefaultTrust}
									/>
								)}

								{page === "providers" && (
									<ProvidersTab
										t={t}
										settings={settings}
										onChange={onChange}
										onOpenScopedModels={onOpenScopedModels}
										onOpenLlama={onOpenLlama}
										onNotify={notify}
										onNotifyError={notifyError}
										onCustomProvidersChanged={onCustomProvidersChanged}
									/>
								)}

								{page === "mcp" && (
									<McpTab
										t={t}
										workspace={workspace}
										projects={projects}
										onReload={onReload}
										onNotify={notify}
										onNotifyError={notifyError}
									/>
								)}

								{page === "agent" && <AgentTab t={t} settings={settings} onChange={onChange} />}

								{page === "extensions" && (
									<ExtensionsTab
										t={t}
										workspace={workspace}
										projects={projects}
										onReload={onReload}
										onNotify={notify}
										onNotifyError={notifyError}
									/>
								)}

								{page === "about" && (
									<AboutTab
										t={t}
										sessionDir={sessionDir}
										onOpenSessionDir={onOpenSessionDir}
										updateInfo={updateInfo}
										checkingUpdates={checkingUpdates}
										updateProgress={updateProgress}
										updateInstallResult={updateInstallResult}
										updateError={updateError}
										onCheckUpdates={onCheckUpdates}
										onInstallUpdate={onInstallUpdate}
										onCancelUpdate={onCancelUpdate}
										onNotify={notify}
										onNotifyError={notifyError}
									/>
								)}

								{page === "usage" && (
									<section className="settings-section">
										<UsageStats t={t} lang={settings.language} />
									</section>
								)}

								{page === "archived" && (
									<ArchivedTab
										t={t}
										language={settings.language}
										archived={archived}
										onRestore={onRestore}
										onPurge={onPurge}
										onPurgeAll={onPurgeAll}
										onPurgeProject={onPurgeProject}
										onViewArchived={onViewArchived}
										onCompactArchived={onCompactArchived}
									/>
								)}
							</>
						)}
					</div>

					{(toastMsg || errorMsg) && (
						<div
							role="status"
							aria-live="polite"
							className={`settings-toast ${errorMsg ? "error" : ""}`}
						>
							{errorMsg ?? toastMsg}
						</div>
					)}
				</div>
			</div>
		</div>
	);
}
