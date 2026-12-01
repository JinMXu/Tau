import { memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Bug, FolderTree, Layers, ScanSearch } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { MessageCatalog } from "../i18n";
import { EASE_OUT } from "@/lib/ease";
import {
	ArchiveIcon,
	BarChartIcon,
	BoltIcon,
	BranchIcon,
	CheckIcon,
	ChevronDownIcon,
	ChevronLeftIcon,
	ChevronRightIcon,
	ChevronUpIcon,
	CopyIcon,
	DownloadIcon,
	EditIcon,
	FolderOpenIcon,
	MoreIcon,
	PanelLeftOpenIcon,
	PlusIcon,
	SearchIcon,
	SparkleIcon,
	TrashIcon,
	XIcon,
} from "../icons";
import { Composer } from "./Composer";
import { MessageList, SubagentLivePanel } from "./MessageList";
import { MessageScroller } from "./agents/message-scroller";
import { TodoPanel } from "./TodoPanel";
import { DiffSidebar, type DiffScope, type RightPanelTab } from "./DiffSidebar";
import { deriveTurnChanges, extractTodos } from "./chat-rows";
import { searchMessages } from "./message-utils";
import { MOD_KEY, MOD_KEY_SEP, isMac } from "../platform";
import { isNoProjectPath } from "../lib/no-project";
import { useProjectLabeler } from "../stores/project-store";
import { useChatActions, useChatStore } from "../stores/chat-store";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuSeparator,
	DropdownMenuTrigger,
} from "./motion/dropdown-menu";
import { Tooltip } from "./motion/tooltip";
import { Button } from "./motion/button";

function greeting(t: MessageCatalog): string {
	const h = new Date().getHours();
	if (h < 12) return t.chat.greetingMorning;
	if (h < 18) return t.chat.greetingAfternoon;
	return t.chat.greetingEvening;
}

/**
 * Collapsed-sidebar actions: expand / back / forward / new task. Rendered in
 * the chat header when there are messages AND in a standalone top strip on
 * the welcome view (no header there) — so the buttons survive collapsing
 * even before the first message, and the sidebar can always be expanded
 * back with the mouse.
 */
function CollapsedActions({
	t,
	busy,
	canGoBack,
	canGoForward,
	onToggleSidebar,
	onBack,
	onForward,
	onNewTask,
}: {
	t: MessageCatalog;
	busy: boolean;
	canGoBack: boolean;
	canGoForward: boolean;
	onToggleSidebar: () => void;
	onBack: () => void;
	onForward: () => void;
	onNewTask: () => void;
}) {
	return (
		<div className="collapsed-actions">
			<Tooltip content={t.sidebar.expand} side="bottom">
				<Button
					variant="ghost"
					size="icon"
					className="size-7 rounded-lg"
					aria-label={t.sidebar.expand}
					onClick={onToggleSidebar}
				>
					<PanelLeftOpenIcon size={16} />
				</Button>
			</Tooltip>
			<div className="sidebar-nav-btns">
				<Tooltip content={t.sidebar.back} side="bottom">
					<Button
						variant="ghost"
						size="icon"
						className="size-7 rounded-lg"
						aria-label={t.sidebar.back}
						disabled={!canGoBack}
						onClick={onBack}
					>
						<ChevronLeftIcon size={16} />
					</Button>
				</Tooltip>
				<Tooltip content={t.sidebar.forward} side="bottom">
					<Button
						variant="ghost"
						size="icon"
						className="size-7 rounded-lg"
						aria-label={t.sidebar.forward}
						disabled={!canGoForward}
						onClick={onForward}
					>
						<ChevronRightIcon size={16} />
					</Button>
				</Tooltip>
			</div>
			<Tooltip content={t.sidebar.newTask} side="bottom">
				<Button
					variant="ghost"
					size="icon"
					className="size-7 rounded-lg"
					aria-label={t.sidebar.newTask}
					disabled={busy}
					onClick={onNewTask}
				>
					<PlusIcon size={16} />
				</Button>
			</Tooltip>
		</div>
	);
}

function ConnectionPill({ connected, label }: { connected: boolean; label: string }) {
	if (!connected) return null;
	return (
		<span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-success/12 px-2.5 py-1 text-[11px] font-medium text-success">
			<span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
			<span>{label}</span>
		</span>
	);
}

const SCROLLER_LABELS_ZH = {
	label: "对话记录",
	jumpToLatest: "回到底部",
	navigationLabel: "对话导航",
	preview: "消息",
	goToUser: "跳转到第 {index}/{total} 条用户消息",
	goToAssistant: "跳转到第 {index}/{total} 条助手消息",
	goToMessage: "跳转到第 {index}/{total} 条消息",
} as const;

export const ChatArea = memo(function ChatArea({
	t,
	updateBanner,
}: {
	t: MessageCatalog;
	updateBanner?: ReactNode;
}) {
	const reduce = useReducedMotion() ?? false;
	const {
		session,
		messages,
		stream,
		streaming,
		textStreaming,
		working,
		autoRetry,
		subagentRuns,
		connected,
		busy,
		error,
		models,
		model,
		thinkingLevel,
		thinkingLevels,
		permissionMode,
		sendDuringRun,
		aborting,
		composerFocusRequest,
		showTurnWait,
		gitState,
		stats,
		workspace,
		workspaces,
		queuedMessages,
		queuePaused,
		editingQueueId,
		sidebarCollapsed,
		canGoBack,
		canGoForward,
		showContextUsage,
		modelsLoading,
		commands,
		extensionWidgets,
		extensionStatus,
		externalDraft,
	} = useChatStore((s) => s);
	const {
		onModelChange,
		onThinkingLevelChange,
		onPermissionModeChange,
		onSendDuringRunChange,
		onSubmit,
		onAbort,
		onCompact,
		onCopy,
		onExport,
		onExportHtml,
		onRename,
		onArchive,
		onDelete,
		onCompactImages,
		onReveal,
		onTree,
		onSessionInfo,
		onShare,
		onImport,
		onHotkeys,
		onCheckoutBranch,
		onCreateBranch,
		onPickWorkspace,
		onSelectWorkspace,
		onCreateProject,
		onStartNoProject,
		onQueueSendNow,
		onQueueEdit,
		onQueueDelete,
		onQueueReorder,
		onQueueCancelEdit,
		onToggleSidebar,
		onNewTask,
		onBack,
		onForward,
		onExternalDraftConsumed,
		onCycleThinking,
		onCopyMessage,
		onRecallMessage,
		onForkMessage,
		onRetryMessage,
		onCompactSession,
		openSettings,
	} = useChatActions();
	const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
	// In-session search (Ctrl+F): hits over all message blocks, one active.
	const [searchOpen, setSearchOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [activeHit, setActiveHit] = useState(0);
	const searchInputRef = useRef<HTMLInputElement>(null);
	// Committed transcript + the in-flight message: every derivation below (and
	// the rows downstream) has to see the same sequence the user is looking at.
	const liveMessages = useMemo(
		() => (stream ? [...messages, stream] : messages),
		[messages, stream],
	);
	const hits = useMemo(
		() => searchMessages(liveMessages, searchQuery),
		[liveMessages, searchQuery],
	);
	const activeMessageId = useMemo(() => {
		if (!searchOpen || hits.length === 0) return null;
		const hit = hits[Math.min(activeHit, hits.length - 1)];
		return liveMessages[hit.messageIndex]?.id ?? null;
	}, [searchOpen, hits, activeHit, liveMessages]);

	const stepHit = (delta: number) => {
		if (hits.length === 0) return;
		setActiveHit((cur) => (cur + delta + hits.length) % hits.length);
	};

	const closeSearch = () => {
		setSearchOpen(false);
		setSearchQuery("");
		setActiveHit(0);
	};

	// Turn-level status anchor (DSH "Deep diving..."): the elapsed clock
	// counts from when the turn opened — including the pre-first-token wait
	// — and is retained across the thinking / tool / text phases.
	const turnActive = showTurnWait || streaming;
	const [turnStartTime, setTurnStartTime] = useState<number | null>(null);
	useEffect(() => {
		if (turnActive) {
			setTurnStartTime((cur) => cur ?? Date.now());
		} else {
			setTurnStartTime(null);
		}
	}, [turnActive]);

	// ---- task list + turn changes + diff sidebar (Percho ports) ----
	// Todos: the latest `todo` tool call in the stream (empty → panel hidden).
	const todos = useMemo(() => extractTodos(liveMessages), [liveMessages]);
	// Per-turn file changes: one derivation shared by the turn footer rows,
	// the quiet header diff chip, and the diff sidebar.
	const turnChanges = useMemo(() => deriveTurnChanges(liveMessages), [liveMessages]);
	const diffTotals = useMemo(() => {
		const files = new Set(turnChanges.flatMap((c) => c.files.map((f) => f.path))).size;
		const added = turnChanges.reduce((n, c) => n + c.totalAdded, 0);
		const removed = turnChanges.reduce((n, c) => n + c.totalRemoved, 0);
		return { files, added, removed };
	}, [turnChanges]);
	const [diffOpen, setDiffOpen] = useState(false);
	const [rightTab, setRightTab] = useState<RightPanelTab>("diff");
	const [previewFilePath, setPreviewFilePath] = useState<string | null>(null);
	const [diffScope, setDiffScope] = useState<DiffScope>("all");
	const effectiveWorkspace = session?.project ?? workspace;
	// Clear previewed file when switching workspaces so stale paths don't linger.
	useEffect(() => {
		setPreviewFilePath(null);
	}, [effectiveWorkspace]);
	const noProject = isNoProjectPath(effectiveWorkspace);
	const labelForProject = useProjectLabeler(t);
	const toggleRightPanel = useCallback(
		(target: RightPanelTab) => {
			if (diffOpen && rightTab === target) {
				setDiffOpen(false);
			} else {
				setRightTab(target);
				setDiffOpen(true);
			}
		},
		[diffOpen, rightTab],
	);
	const scrollerRef = useRef<HTMLElement>(null);
	const [listWindowing, setListWindowing] = useState(false);
	// Starter prompt prefill on the welcome screen, layered cleanly with
	// extension-driven externalDraft without interfering with it.
	const [starterDraft, setStarterDraft] = useState<string | null>(null);
	const effectiveExternalDraft = externalDraft ?? starterDraft;
	const handleExternalDraftConsumed = useCallback(() => {
		if (externalDraft != null) onExternalDraftConsumed();
		else setStarterDraft(null);
	}, [externalDraft, onExternalDraftConsumed]);
	const projectLabel = useMemo(() => {
		const dir = session?.project ?? workspace;
		return dir ? labelForProject(dir) : null;
	}, [session?.project, workspace, labelForProject]);
	// Path shown in tooltips: the internal no-project directory is an
	// implementation detail, not something to advertise.
	const projectPathTitle = useMemo(() => {
		const dir = session?.project ?? workspace;
		return dir && !isNoProjectPath(dir) ? dir : undefined;
	}, [session?.project, workspace]);
	// Split once per render instead of twice inline (above/below the composer).
	const aboveEditorWidgets = useMemo(
		() => Object.values(extensionWidgets).filter((w) => w.placement === "aboveEditor"),
		[extensionWidgets],
	);
	const belowEditorWidgets = useMemo(
		() => Object.values(extensionWidgets).filter((w) => w.placement === "belowEditor"),
		[extensionWidgets],
	);

	// Ctrl+F opens/focuses the search bar; capture-phase Escape closes it
	// before the global Escape-interrupt handler sees the key.
	useEffect(() => {
		const onKeyDown = (e: KeyboardEvent) => {
			if (e.key === "Escape" && searchOpen) {
				e.stopPropagation();
				closeSearch();
				return;
			}
			if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") {
				e.preventDefault();
				setSearchOpen(true);
			}
		};
		window.addEventListener("keydown", onKeyDown, true);
		return () => window.removeEventListener("keydown", onKeyDown, true);
	}, [searchOpen]);

	// Focus the input whenever the bar opens.
	useEffect(() => {
		if (searchOpen) {
			searchInputRef.current?.focus();
		}
	}, [searchOpen]);

	const handleCopy = async () => {
		const ok = await onCopy();
		setCopyState(ok ? "copied" : "failed");
		setTimeout(() => setCopyState("idle"), 1500);
	};

	const composerEl = (
		<Composer
			connected={connected}
			streaming={streaming}
			working={working}
			busy={busy}
			models={models}
			model={model}
			onModelChange={onModelChange}
			thinkingLevel={thinkingLevel}
			thinkingLevels={thinkingLevels}
			onThinkingLevelChange={onThinkingLevelChange}
			permissionMode={permissionMode}
			onPermissionModeChange={onPermissionModeChange}
			sendDuringRun={sendDuringRun}
			onSendDuringRunChange={onSendDuringRunChange}
			onSubmit={onSubmit}
			onAbort={onAbort}
			aborting={aborting}
			composerFocusRequest={composerFocusRequest}
			gitState={gitState}
			onCheckoutBranch={onCheckoutBranch}
			onCreateBranch={onCreateBranch}
			workspace={workspace}
			workspaces={workspaces}
			onPickWorkspace={onPickWorkspace}
			onSelectWorkspace={onSelectWorkspace}
			onCreateProject={onCreateProject}
			onStartNoProject={onStartNoProject}
			queuedMessages={queuedMessages}
			queuePaused={queuePaused}
			editingQueueId={editingQueueId}
			onQueueSendNow={onQueueSendNow}
			onQueueEdit={onQueueEdit}
			onQueueDelete={onQueueDelete}
			onQueueReorder={onQueueReorder}
			onQueueCancelEdit={onQueueCancelEdit}
			modelsLoading={modelsLoading}
			commands={commands}
			showContextUsage={showContextUsage}
			stats={stats}
			onCompact={onCompact}
			workspacePath={workspace}
			externalDraft={effectiveExternalDraft}
			onExternalDraftConsumed={handleExternalDraftConsumed}
			onCycleThinking={onCycleThinking}
			t={t}
		/>
	);

	if (liveMessages.length === 0) {
		const starters = [
			{
				label: t.chat.starterReview,
				prompt: t.chat.starterReviewPrompt,
				icon: ScanSearch,
			},
			{
				label: t.chat.starterArch,
				prompt: t.chat.starterArchPrompt,
				icon: Layers,
			},
			{
				label: t.chat.starterFix,
				prompt: t.chat.starterFixPrompt,
				icon: Bug,
			},
		];
		const mod = `${MOD_KEY}${MOD_KEY_SEP}`;
		return (
			<main className="chat">
				<header
					className="welcome-topbar"
					data-tauri-drag-region={isMac ? "deep" : undefined}
				>
					<div className="welcome-topbar-left">
						{sidebarCollapsed && (
							<CollapsedActions
								t={t}
								busy={busy}
								canGoBack={canGoBack}
								canGoForward={canGoForward}
								onToggleSidebar={onToggleSidebar}
								onBack={onBack}
								onForward={onForward}
								onNewTask={onNewTask}
							/>
						)}
						{projectLabel && (
							<div
								className="welcome-workspace-pill"
								title={projectPathTitle}
							>
								<span className="truncate font-medium text-foreground/85">
									{projectLabel}
								</span>
								{gitState?.isRepository && gitState.currentBranch ? (
									<>
										<span className="text-muted-foreground/50">·</span>
										<span className="truncate font-mono text-[11px] text-muted-foreground">
											{gitState.currentBranch}
										</span>
									</>
								) : null}
							</div>
						)}
					</div>
					<div className="welcome-topbar-right">
						{extensionStatus.length > 0 && (
							<div className="chat-header-status">
								{extensionStatus.map((s, i) => (
									<span key={i} title={s}>
										{s}
									</span>
								))}
							</div>
						)}
						<ConnectionPill connected={connected} label={t.app.connected} />
					</div>
				</header>
				{updateBanner}
				{error && (
					<div className="error-banner" role="alert">
						{error}
					</div>
				)}
				<div className="chat-scroll welcome">
					<motion.div
						className="empty-chat"
						initial={reduce ? false : { opacity: 0, y: 8 }}
						animate={{ opacity: 1, y: 0 }}
						transition={reduce ? { duration: 0 } : { duration: 0.24, ease: EASE_OUT }}
					>
						<div className="welcome-hero">
							<div className="welcome-emblem" aria-hidden="true">
								<svg width="26" height="26" viewBox="0 0 32 32" fill="none">
									<circle
										cx="16"
										cy="16"
										r="12"
										stroke="rgba(255,255,255,0.28)"
										strokeWidth="1.2"
									/>
									<path
										d="M16 4 A12 12 0 0 1 26.8 11"
										stroke="#FFFFFF"
										strokeWidth="1.8"
										strokeLinecap="round"
									/>
									<path
										d="M9.5 11.5 H22.5 M15.5 11.5 V20.5 C15.5 23.2 17.5 24.5 20.5 24.5 C23.2 24.5 25.4 22.6 26.2 18"
										stroke="#FFFFFF"
										strokeWidth="2.5"
										strokeLinecap="round"
										strokeLinejoin="round"
									/>
									<circle cx="26.2" cy="13.5" r="2.4" fill="#FFFFFF" />
								</svg>
							</div>
							<h1 className="empty-chat-greeting">{greeting(t)}</h1>
							<p className="welcome-tagline">{t.chat.welcomeTagline}</p>
						</div>

						{composerEl}

						<div className="welcome-starter-grid">
							{starters.map((s) => {
								const Icon = s.icon;
								return (
									<button
										key={s.label}
										type="button"
										className="group/starter welcome-starter-card"
										disabled={!connected && !workspace}
										onClick={() => setStarterDraft(s.prompt)}
									>
										<div className="flex items-center justify-between gap-2">
											<span className="inline-flex size-7 items-center justify-center rounded-lg bg-foreground/[0.05] text-muted-foreground transition-colors group-hover/starter:bg-primary group-hover/starter:text-primary-foreground">
												<Icon className="size-3.5" />
											</span>
											<ArrowUpRight className="size-3.5 text-muted-foreground/40 transition-all group-hover/starter:translate-x-0.5 group-hover/starter:-translate-y-0.5 group-hover/starter:text-foreground/70" />
										</div>
										<span className="mt-2.5 block text-[13px] font-medium text-foreground">
											{s.label}
										</span>
										<span className="mt-1 line-clamp-2 block text-[11.5px] leading-relaxed text-muted-foreground">
											{s.prompt}
										</span>
									</button>
								);
							})}
						</div>

						<div className="welcome-hotkeys" aria-hidden="true">
							<span>
								<kbd>{mod}K</kbd> {t.app.search}
							</span>
							<span className="welcome-hotkeys-dot">·</span>
							<span>
								<kbd>{mod}N</kbd> {t.sidebar.newTask}
							</span>
							<span className="welcome-hotkeys-dot">·</span>
							<span>
								<kbd>{mod}B</kbd> {t.sidebar.collapse}
							</span>
						</div>
					</motion.div>
				</div>
			</main>
		);
	}

	return (
		<main className="chat">
			<header className="chat-header" data-tauri-drag-region={isMac ? "deep" : undefined}>
				<div className="chat-header-left">
					{sidebarCollapsed && (
						<CollapsedActions
							t={t}
							busy={busy}
							canGoBack={canGoBack}
							canGoForward={canGoForward}
							onToggleSidebar={onToggleSidebar}
							onBack={onBack}
							onForward={onForward}
							onNewTask={onNewTask}
						/>
					)}
					{projectLabel && (
						<>
							<span className="chat-breadcrumb-proj" title={projectPathTitle}>
								{projectLabel}
							</span>
							<span className="chat-breadcrumb-sep" aria-hidden="true">
								/
							</span>
						</>
					)}
					<h1 className="chat-title" title={session?.path}>
						{session?.title ?? t.app.newSession}
					</h1>
					{session?.model && <span className="session-model-badge">{session.model}</span>}
					{messages.length === 0 && !session && (
						<span className="session-model-badge neutral">{t.app.newSession}</span>
					)}
				</div>
				<div className="chat-header-right">
					{extensionStatus.length > 0 && (
						<div className="chat-header-status">
							{extensionStatus.map((s, i) => (
								<span key={i} title={s}>
									{s}
								</span>
							))}
						</div>
					)}
					{diffTotals.files > 0 && (
						<Tooltip content={t.diff.title} side="bottom">
							<button
								type="button"
								className={`header-diff-btn${diffOpen && rightTab === "diff" ? " active" : ""}`}
								aria-pressed={diffOpen && rightTab === "diff"}
								onClick={() => toggleRightPanel("diff")}
							>
								<span className="turn-diff-added">+{diffTotals.added}</span>
								<span className="turn-diff-removed">−{diffTotals.removed}</span>
								<span className="header-diff-files">
									· {t.diff.filesSummary.replace("{count}", String(diffTotals.files))}
								</span>
							</button>
						</Tooltip>
					)}
					{effectiveWorkspace && (
						<Tooltip content={noProject ? t.chat.noProjectFiles : t.files.title} side="bottom">
							<button
								type="button"
								className={`header-diff-btn${diffOpen && rightTab === "files" ? " active" : ""}`}
								aria-pressed={diffOpen && rightTab === "files"}
								aria-label={t.files.title}
								disabled={noProject}
								onClick={() => toggleRightPanel("files")}
							>
								<FolderTree className="size-3.5 text-muted-foreground" aria-hidden="true" />
								<span className="header-diff-files">{t.files.title}</span>
							</button>
						</Tooltip>
					)}
					<ConnectionPill connected={connected} label={t.app.connected} />
					<DropdownMenu>
						<DropdownMenuTrigger disabled={!session}>
							<Button
								variant="ghost"
								size="icon"
								className="size-7 rounded-lg"
								disabled={!session}
								aria-label={t.chat.moreActions}
								title={t.chat.moreActions}
							>
								<MoreIcon size={17} />
							</Button>
						</DropdownMenuTrigger>
						<DropdownMenuContent align="end" className="min-w-[196px]">
							<DropdownMenuItem disabled={!connected || streaming} onSelect={onCompact}>
								<ArchiveIcon size={14} />
								<span>{t.chat.compact}</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={onTree}>
								<BranchIcon size={14} />
								<span>{t.chat.tree}</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={onSessionInfo}>
								<BarChartIcon size={14} />
								<span>{t.chat.sessionInfo}</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => void handleCopy()}>
								{copyState === "copied" ? <CheckIcon size={14} /> : <CopyIcon size={14} />}
								<span>{copyState === "copied" ? t.chat.copied : t.chat.copy}</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => onExport("markdown")}>
								<DownloadIcon size={14} />
								<span>{t.chat.exportMarkdown}</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={() => onExport("jsonl")}>
								<DownloadIcon size={14} />
								<span>{t.chat.exportJsonl}</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={onExportHtml}>
								<DownloadIcon size={14} />
								<span>{t.chat.exportHtml}</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={onImport}>
								<DownloadIcon size={14} />
								<span>{t.chat.import}</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={onShare}>
								<SparkleIcon size={14} />
								<span>{t.chat.share}</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={onCompactImages}>
								<BoltIcon size={14} />
								<span>{t.chat.compactImages}</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={onRename}>
								<EditIcon size={14} />
								<span>{t.chat.rename}</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={onReveal}>
								<FolderOpenIcon size={14} />
								<span>{t.chat.reveal}</span>
							</DropdownMenuItem>
							<DropdownMenuSeparator />
							<DropdownMenuItem onSelect={onHotkeys}>
								<SearchIcon size={14} />
								<span>{t.chat.hotkeys}</span>
							</DropdownMenuItem>
							<DropdownMenuItem onSelect={onArchive}>
								<ArchiveIcon size={14} />
								<span>{t.chat.archiveSession}</span>
							</DropdownMenuItem>
							<DropdownMenuItem tone="destructive" onSelect={onDelete}>
								<TrashIcon size={14} />
								<span>{t.chat.deleteSession}</span>
							</DropdownMenuItem>
						</DropdownMenuContent>
					</DropdownMenu>
				</div>
			</header>

			{updateBanner}

			{error && (
					<div className="error-banner" role="alert">
						{error}
					</div>
				)}

			{searchOpen && (
				<div className="session-search-bar">
					<SearchIcon size={14} />
					<input
						ref={searchInputRef}
						value={searchQuery}
						placeholder={t.chat.searchInSession}
						onChange={(e) => {
							setSearchQuery(e.target.value);
							setActiveHit(0);
						}}
						onKeyDown={(e) => {
							if (e.key === "Escape") {
								e.stopPropagation();
								closeSearch();
							} else if (e.key === "Enter") {
								e.preventDefault();
								stepHit(e.shiftKey ? -1 : 1);
							}
						}}
					/>
					<span className="session-search-count">
						{searchQuery
							? hits.length
								? `${Math.min(activeHit + 1, hits.length)}/${hits.length}`
								: t.chat.noMatches
							: ""}
					</span>
					<button
						className="icon-btn"
						title={t.chat.searchPrev}
						disabled={hits.length === 0}
						onClick={() => stepHit(-1)}
					>
						<ChevronUpIcon size={14} />
					</button>
					<button
						className="icon-btn"
						title={t.chat.searchNext}
						disabled={hits.length === 0}
						onClick={() => stepHit(1)}
					>
						<ChevronDownIcon size={14} />
					</button>
					<button
						className="icon-btn"
						title={t.app.close}
						aria-label={t.app.close}
						onClick={closeSearch}
					>
						<XIcon size={14} />
					</button>
				</div>
			)}

			<div className="chat-main-row">
				<div className="chat-col">
					<MessageScroller
						viewportRef={scrollerRef}
						resetKey={session?.path ?? messages[0]?.id ?? "empty"}
						busy={working || streaming}
						navigation={listWindowing ? undefined : "rail"}
						followOutput
						jumpButton
						className="min-h-0 flex-1"
						labels={t.app.close === "关闭" ? SCROLLER_LABELS_ZH : undefined}
					>
						<MessageList
							messages={messages}
							stream={stream}
							streaming={streaming}
							textStreaming={textStreaming}
							working={working}
							autoRetry={autoRetry}
							t={t}
							searchQuery={searchOpen ? searchQuery : undefined}
							searchActiveMessageId={activeMessageId}
							turnStartTime={turnStartTime}
							turnChanges={turnChanges}
							onOpenDiff={() => {
								setRightTab("diff");
								setDiffOpen(true);
							}}
							onCopyMessage={onCopyMessage}
							onRecallMessage={onRecallMessage}
							onForkMessage={onForkMessage}
							onRetryMessage={onRetryMessage}
							onCompact={onCompactSession}
							onOpenSettings={openSettings}
							scrollerRef={scrollerRef}
							externalScrollControl
							onWindowingChange={setListWindowing}
						/>
						{subagentRuns.length > 0 && <SubagentLivePanel runs={subagentRuns} t={t} />}
					</MessageScroller>
					<TodoPanel todos={todos} agentActive={working} t={t} />
					{aboveEditorWidgets.map((w, i) => (
						<div className="ext-widget" key={`above-${i}`}>
							{w.lines.map((line, j) => (
								<div className="ext-widget-line" key={j}>
									{line}
								</div>
							))}
						</div>
					))}

					{composerEl}

					{belowEditorWidgets.map((w, i) => (
						<div className="ext-widget below" key={`below-${i}`}>
							{w.lines.map((line, j) => (
								<div className="ext-widget-line" key={j}>
									{line}
								</div>
							))}
						</div>
					))}
				</div>
				<DiffSidebar
					open={diffOpen}
					tab={rightTab}
					onTabChange={setRightTab}
					workspace={effectiveWorkspace}
					selectedFile={previewFilePath}
					onSelectFile={setPreviewFilePath}
					turns={turnChanges}
					scope={diffScope}
					onScopeChange={setDiffScope}
					onClose={() => setDiffOpen(false)}
					branch={gitState?.isRepository ? (gitState.currentBranch ?? null) : null}
					t={t}
				/>
			</div>
		</main>
	);
});
