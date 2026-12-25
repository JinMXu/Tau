import {
	memo,
	useCallback,
	useDeferredValue,
	useEffect,
	useMemo,
	useRef,
	useState,
	type ReactNode,
	type RefObject,
} from "react";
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
	FolderIcon,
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
import type { PreviewRailItem } from "./motion/preview-rail";
import { TodoPanel } from "./TodoPanel";
import { DiffSidebar, type DiffScope, type RightPanelTab } from "./DiffSidebar";
import { deriveTurnChanges, extractTodos, type TodoItem } from "./chat-rows";

function sameTodos(a: TodoItem[], b: TodoItem[]): boolean {
	if (a === b) return true;
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i].content !== b[i].content || a[i].status !== b[i].status) return false;
	}
	return true;
}
import { searchMessages } from "./message-utils";
import { MOD_KEY, MOD_KEY_SEP, isWin } from "../platform";
import { WindowControls, windowDragProps } from "./TitleBar";
import { cn } from "@/lib/utils";
import { isNoProjectPath } from "../lib/no-project";
import { useProjectLabeler } from "../stores/project-store";
import type { ChatMessage } from "../chat-types";
import {
	chatStore,
	useChatActions,
	useChatStore,
	type ChatWorkspaceState,
} from "../stores/chat-store";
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

import type { TurnChanges } from "./chat-rows";

const SCROLLER_LABELS_ZH = {
	label: "对话记录",
	jumpToLatest: "回到底部",
	jumpToLatestLive: "正在输出… 回到底部",
	navigationLabel: "对话导航",
	preview: "消息",
	goToUser: "跳转到第 {index}/{total} 条用户消息",
	goToAssistant: "跳转到第 {index}/{total} 条助手消息",
	goToMessage: "跳转到第 {index}/{total} 条消息",
} as const;

const RAIL_TITLE_LIMIT = 56;
const RAIL_DESC_LIMIT = 88;

function truncateRailText(text: string, limit: number): string {
	if (text.length <= limit) return text;
	const excerpt = text.slice(0, limit);
	const boundary = excerpt.lastIndexOf(" ");
	return `${excerpt.slice(0, boundary > limit * 0.65 ? boundary : limit).trim()}…`;
}

function plainMessageText(msg: ChatMessage): string {
	const out: string[] = [];
	for (const b of msg.blocks) {
		if (b.kind === "text" && b.text) out.push(b.text);
	}
	return out.join(" ").replace(/\s+/g, " ").trim();
}

/**
 * Pure data-driven PreviewRail builder for virtualized transcripts (150+ rows).
 * Reads only committed `messages` — zero DOM scanning, works for offscreen rows.
 */
export function buildDataRailItems(
	messages: ChatMessage[],
	labels: { preview: string; goToUser: string; goToAssistant: string; goToMessage: string },
): PreviewRailItem[] {
	const textMessages = messages.filter(
		(m) => (m.role === "user" || m.role === "assistant") && plainMessageText(m).length > 0,
	);
	const userMessages = textMessages.filter((m) => m.role === "user");
	const sources = userMessages.length >= 2 ? userMessages : textMessages;
	if (sources.length === 0) return [];

	const nextAssistantById = new Map<number, ChatMessage>();
	let nextAssistant: ChatMessage | undefined;
	for (let i = textMessages.length - 1; i >= 0; i--) {
		const m = textMessages[i];
		if (m.role === "user") {
			if (nextAssistant) nextAssistantById.set(m.id, nextAssistant);
		} else if (m.role === "assistant") {
			nextAssistant = m;
		}
	}

	const total = sources.length;
	return sources.map((msg, index) => {
		const text = plainMessageText(msg);
		const assistant = msg.role === "user" ? nextAssistantById.get(msg.id) : undefined;
		const assistantText = assistant ? plainMessageText(assistant) : "";
		let label = labels.preview;
		let description: string | undefined;
		if (text.length > 0 && text.length <= RAIL_TITLE_LIMIT) {
			label = text;
			description = assistantText ? truncateRailText(assistantText, RAIL_DESC_LIMIT) : undefined;
		} else if (text.length > RAIL_TITLE_LIMIT) {
			const excerpt = text.slice(0, RAIL_TITLE_LIMIT);
			const boundary = excerpt.lastIndexOf(" ");
			const end = boundary > RAIL_TITLE_LIMIT * 0.65 ? boundary : RAIL_TITLE_LIMIT;
			label = `${text.slice(0, end).trim()}…`;
			const rest = assistantText || text.slice(end).trim();
			description = rest ? truncateRailText(rest, RAIL_DESC_LIMIT) : undefined;
		}
		const template =
			msg.role === "user"
				? labels.goToUser
				: msg.role === "assistant"
					? labels.goToAssistant
					: labels.goToMessage;
		return {
			id: `msg-${msg.id}`,
			label,
			description,
			ariaLabel: template.replace("{index}", String(index + 1)).replace("{total}", String(total)),
		};
	});
}

const RAIL_LABELS_EN = {
	preview: "Message",
	goToUser: "Go to user message {index} of {total}",
	goToAssistant: "Go to assistant message {index} of {total}",
	goToMessage: "Go to conversation message {index} of {total}",
} as const;

/**
 * Primitive selector that changes only when a todo tool call is added or its
 * arguments grow inside `stream`, so `text_delta` / `thinking_delta` frames
 * never trigger todo extraction or re-render `TodoPanel`.
 */
export function selectStreamTodoSignature(s: ChatWorkspaceState): string {
	const cur = s.stream;
	if (!cur) return "";
	let sig = "";
	for (let i = 0; i < cur.blocks.length; i++) {
		const b = cur.blocks[i];
		if (b.kind !== "tool" || b.result) continue;
		const key = b.name.toLowerCase();
		if (key !== "todo" && key !== "todowrite" && key !== "todo_write") continue;
		sig += `${sig ? ";" : ""}${cur.id}|${i}:${b.name}:${b.args.length}`;
	}
	return sig;
}

/**
 * Primitive selector that changes only when an edit/write/patch tool call is
 * added or its arguments grow inside `stream`, so `text_delta` / `thinking_delta`
 * frames after an edit never recompute `deriveTurnChanges` or re-render `ChatActiveView`.
 */
export function selectStreamEditSignature(s: ChatWorkspaceState): string {
	const cur = s.stream;
	if (!cur) return "";
	let sig = "";
	for (let i = 0; i < cur.blocks.length; i++) {
		const b = cur.blocks[i];
		if (b.kind !== "tool" || b.result || !/edit|write|apply|patch/i.test(b.name)) continue;
		sig += `${sig ? ";" : ""}${cur.id}|${i}:${b.id ?? ""}:${b.name}:${b.args.length}`;
	}
	return sig;
}

const ChatTodoHost = memo(function ChatTodoHost({ t }: { t: MessageCatalog }) {
	const messages = useChatStore((s) => s.messages);
	const working = useChatStore((s) => s.working);
	const streamTodoSig = useChatStore(selectStreamTodoSignature);

	const committedTodos = useMemo(() => extractTodos(messages), [messages]);
	const rawTodos = useMemo(() => {
		if (!streamTodoSig) return committedTodos;
		const cur = chatStore.getState().stream;
		return cur ? extractTodos([...messages, cur]) : committedTodos;
	}, [streamTodoSig, messages, committedTodos]);

	const todosRef = useRef<TodoItem[]>(rawTodos);
	if (!sameTodos(todosRef.current, rawTodos)) {
		todosRef.current = rawTodos;
	}
	return <TodoPanel todos={todosRef.current} agentActive={working} t={t} />;
});

const ChatTranscriptPane = memo(function ChatTranscriptPane({
	t,
	sessionPath,
	searchQuery,
	searchActiveMessageId,
	turnChanges,
	onOpenDiff,
	onCopyMessage,
	onRecallMessage,
	onForkMessage,
	onRetryMessage,
	onCompact,
	onOpenSettings,
	workspace,
	scrollerRef,
}: {
	t: MessageCatalog;
	sessionPath?: string | null;
	searchQuery?: string;
	searchActiveMessageId: number | null;
	turnChanges: TurnChanges[];
	onOpenDiff: () => void;
	onCopyMessage: (text: string) => void;
	onRecallMessage: (msg: ChatMessage) => void;
	onForkMessage: (msg: ChatMessage) => void;
	onRetryMessage: (msg: ChatMessage) => void;
	onCompact: () => void;
	onOpenSettings: () => void;
	workspace: string | null;
	scrollerRef: RefObject<HTMLElement | null>;
}) {
	const messages = useChatStore((s) => s.messages);
	const stream = useChatStore((s) => s.stream);
	const liveToolOutputs = useChatStore((s) => s.liveToolOutputs);
	const streaming = useChatStore((s) => s.streaming);
	const textStreaming = useChatStore((s) => s.textStreaming);
	const working = useChatStore((s) => s.working);
	const autoRetry = useChatStore((s) => s.autoRetry);
	const subagentRuns = useChatStore((s) => s.subagentRuns);
	const showTurnWait = useChatStore((s) => s.showTurnWait);
	const jumpMessageId = useChatStore((s) => s.jumpMessageId);

	const [listWindowing, setListWindowing] = useState(false);
	const [railJumpId, setRailJumpId] = useState<number | null>(null);
	const turnActive = showTurnWait || streaming;
	const [turnStartTime, setTurnStartTime] = useState<number | null>(null);
	useEffect(() => {
		if (turnActive) {
			setTurnStartTime((cur) => cur ?? Date.now());
		} else {
			setTurnStartTime(null);
		}
	}, [turnActive]);
	useEffect(() => {
		setRailJumpId(null);
	}, [sessionPath, searchActiveMessageId, jumpMessageId]);

	const isZh = t.app.close === "关闭";
	const dataRailItems = useMemo(
		() =>
			listWindowing
				? buildDataRailItems(messages, isZh ? SCROLLER_LABELS_ZH : RAIL_LABELS_EN)
				: undefined,
		[listWindowing, messages, isZh],
	);
	const handleExternalRailSelect = useCallback((item: PreviewRailItem) => {
		if (!item.id.startsWith("msg-")) return;
		const parsed = Number(item.id.slice(4));
		if (Number.isFinite(parsed)) setRailJumpId(parsed);
	}, []);

	return (
		<MessageScroller
			viewportRef={scrollerRef}
			resetKey={sessionPath ?? messages[0]?.id ?? "empty"}
			busy={working || streaming}
			navigation="rail"
			externalRailItems={dataRailItems}
			externalActiveRailId={railJumpId !== null ? `msg-${railJumpId}` : undefined}
			onExternalRailSelect={dataRailItems ? handleExternalRailSelect : undefined}
			followOutput
			jumpButton
			className="min-h-0 flex-1"
			labels={isZh ? SCROLLER_LABELS_ZH : undefined}
		>
			<MessageList
				messages={messages}
				stream={stream}
				liveToolOutputs={liveToolOutputs}
				streaming={streaming}
				textStreaming={textStreaming}
				working={working}
				autoRetry={autoRetry}
				t={t}
				searchQuery={searchQuery}
				searchActiveMessageId={jumpMessageId ?? searchActiveMessageId ?? railJumpId}
				turnStartTime={turnStartTime}
				turnChanges={turnChanges}
				onOpenDiff={onOpenDiff}
				onCopyMessage={onCopyMessage}
				onRecallMessage={onRecallMessage}
				onForkMessage={onForkMessage}
				onRetryMessage={onRetryMessage}
				onCompact={onCompact}
				onOpenSettings={onOpenSettings}
				workspace={workspace}
				scrollerRef={scrollerRef}
				externalScrollControl
				onWindowingChange={setListWindowing}
			/>
			{subagentRuns.length > 0 && <SubagentLivePanel runs={subagentRuns} t={t} />}
		</MessageScroller>
	);
});

const ChatErrorBanner = memo(function ChatErrorBanner() {
	const error = useChatStore((s) => s.error);
	if (!error) return null;
	return (
		<div className="error-banner" role="alert">
			{error}
		</div>
	);
});

const ChatHeaderStatusChips = memo(function ChatHeaderStatusChips() {
	const extensionStatus = useChatStore((s) => s.extensionStatus);
	if (extensionStatus.length === 0) return null;
	return (
		<div className="chat-header-status">
			{extensionStatus.map((s, i) => (
				<span key={i} title={s}>
					{s}
				</span>
			))}
		</div>
	);
});

const ChatWidgetsBar = memo(function ChatWidgetsBar({
	placement,
}: {
	placement: "aboveEditor" | "belowEditor";
}) {
	const extensionWidgets = useChatStore((s) => s.extensionWidgets);
	const widgets = useMemo(
		() => Object.values(extensionWidgets).filter((w) => w.placement === placement),
		[extensionWidgets, placement],
	);
	if (widgets.length === 0) return null;
	return (
		<>
			{widgets.map((w, i) => (
				<div
					className={placement === "belowEditor" ? "ext-widget below" : "ext-widget"}
					key={`${placement}-${i}`}
				>
					{w.lines.map((line, j) => (
						<div className="ext-widget-line" key={j}>
							{line}
						</div>
					))}
				</div>
			))}
		</>
	);
});

const ChatComposerRegion = memo(function ChatComposerRegion({
	t,
	starterDraft,
	onStarterConsumed,
}: {
	t: MessageCatalog;
	starterDraft?: string | null;
	onStarterConsumed?: () => void;
}) {
	const connected = useChatStore((s) => s.connected);
	const streaming = useChatStore((s) => s.streaming);
	const working = useChatStore((s) => s.working);
	const busy = useChatStore((s) => s.busy);
	const models = useChatStore((s) => s.models);
	const model = useChatStore((s) => s.model);
	const thinkingLevel = useChatStore((s) => s.thinkingLevel);
	const thinkingLevels = useChatStore((s) => s.thinkingLevels);
	const permissionMode = useChatStore((s) => s.permissionMode);
	const sendDuringRun = useChatStore((s) => s.sendDuringRun);
	const aborting = useChatStore((s) => s.aborting);
	const composerFocusRequest = useChatStore((s) => s.composerFocusRequest);
	const gitState = useChatStore((s) => s.gitState);
	const workspace = useChatStore((s) => s.workspace);
	const workspaces = useChatStore((s) => s.workspaces);
	const queuedMessages = useChatStore((s) => s.queuedMessages);
	const queuePaused = useChatStore((s) => s.queuePaused);
	const editingQueueId = useChatStore((s) => s.editingQueueId);
	const modelsLoading = useChatStore((s) => s.modelsLoading);
	const commands = useChatStore((s) => s.commands);
	const showContextUsage = useChatStore((s) => s.showContextUsage);
	const stats = useChatStore((s) => s.stats);
	const externalDraft = useChatStore((s) => s.externalDraft);

	const {
		onModelChange,
		onThinkingLevelChange,
		onPermissionModeChange,
		onSendDuringRunChange,
		onSubmit,
		onAbort,
		onCompact,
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
		onExternalDraftConsumed,
		onCycleThinking,
	} = useChatActions();

	const effectiveExternalDraft = externalDraft ?? starterDraft ?? null;
	const handleExternalDraftConsumed = useCallback(() => {
		if (externalDraft != null) onExternalDraftConsumed();
		else onStarterConsumed?.();
	}, [externalDraft, onExternalDraftConsumed, onStarterConsumed]);

	return (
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
});

const ChatWelcomeView = memo(function ChatWelcomeView({
	t,
	updateBanner,
}: {
	t: MessageCatalog;
	updateBanner?: ReactNode;
}) {
	const reduce = useReducedMotion() ?? false;
	const session = useChatStore((s) => s.session);
	const workspace = useChatStore((s) => s.workspace);
	const gitState = useChatStore((s) => s.gitState);
	const sidebarCollapsed = useChatStore((s) => s.sidebarCollapsed);
	const busy = useChatStore((s) => s.busy);
	const canGoBack = useChatStore((s) => s.canGoBack);
	const canGoForward = useChatStore((s) => s.canGoForward);
	const connected = useChatStore((s) => s.connected);
	const { onToggleSidebar, onBack, onForward, onNewTask } = useChatActions();
	const [starterDraft, setStarterDraft] = useState<string | null>(null);
	const clearStarter = useCallback(() => setStarterDraft(null), []);
	const labelForProject = useProjectLabeler(t);
	const dir = session?.project ?? workspace;
	const projectLabel = useMemo(() => (dir ? labelForProject(dir) : null), [dir, labelForProject]);
	const projectPathTitle = dir && !isNoProjectPath(dir) ? dir : undefined;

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
			<header className={cn("welcome-topbar", isWin && "has-win-controls")} {...windowDragProps}>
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
						<div className="welcome-workspace-crumb" title={projectPathTitle}>
							<FolderIcon size={14} className="shrink-0 text-muted-foreground" />
							<span className="shrink-0 font-medium text-foreground/85">{projectLabel}</span>
							{gitState?.isRepository && gitState.currentBranch ? (
								<>
									<span className="text-muted-foreground/45" aria-hidden="true">
										·
									</span>
									<span className="max-w-[220px] truncate font-mono text-[11.5px] text-muted-foreground">
										{gitState.currentBranch}
									</span>
								</>
							) : null}
						</div>
					)}
				</div>
				<div className="welcome-topbar-right">
					<ChatHeaderStatusChips />
					<ConnectionPill connected={connected} label={t.app.connected} />
					<WindowControls t={t} />
				</div>
			</header>
			<div className="chat-surface">
				{updateBanner}
				<ChatErrorBanner />
				<div className="chat-scroll welcome">
					<motion.div
						className="empty-chat"
						initial={reduce ? false : { opacity: 0, y: 8 }}
						animate={{ opacity: 1, y: 0 }}
						transition={reduce ? { duration: 0 } : { duration: 0.24, ease: EASE_OUT }}
					>
						<div className="welcome-hero">
							<div className="welcome-emblem" aria-hidden="true">
								<svg width="28" height="28" viewBox="64 64 384 384" fill="none">
									<path
										d="M 108.5,219.2 A 152,152 0 1,0 168.82,131.49 C 114.75,169.35 128,218 202,218 L 322,218"
										stroke="#F8F8FA"
										strokeWidth="34"
										strokeLinecap="butt"
										strokeLinejoin="round"
									/>
									<path
										d="M 202,218 L 322,218"
										stroke="#F8F8FA"
										strokeWidth="34"
										strokeLinecap="round"
									/>
									<path
										d="M 258,218 L 258,302 C 258,327 272,339 293,339 C 300,339 305,337.5 309,335.5"
										stroke="#F8F8FA"
										strokeWidth="34"
										strokeLinecap="round"
										strokeLinejoin="round"
									/>
								</svg>
							</div>
							<h1 className="empty-chat-greeting">{greeting(t)}</h1>
							<p className="welcome-tagline">{t.chat.welcomeTagline}</p>
						</div>

						<ChatComposerRegion
							t={t}
							starterDraft={starterDraft}
							onStarterConsumed={clearStarter}
						/>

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
			</div>
		</main>
	);
});

const ChatActiveView = memo(function ChatActiveView({
	t,
	updateBanner,
}: {
	t: MessageCatalog;
	updateBanner?: ReactNode;
}) {
	const session = useChatStore((s) => s.session);
	const messages = useChatStore((s) => s.messages);
	const streaming = useChatStore((s) => s.streaming);
	const connected = useChatStore((s) => s.connected);
	const busy = useChatStore((s) => s.busy);
	const gitState = useChatStore((s) => s.gitState);
	const workspace = useChatStore((s) => s.workspace);
	const sidebarCollapsed = useChatStore((s) => s.sidebarCollapsed);
	const canGoBack = useChatStore((s) => s.canGoBack);
	const canGoForward = useChatStore((s) => s.canGoForward);

	const {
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
		onToggleSidebar,
		onNewTask,
		onBack,
		onForward,
		onCopyMessage,
		onRecallMessage,
		onForkMessage,
		onRetryMessage,
		onCompactSession,
		openSettings,
	} = useChatActions();

	const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
	const [searchOpen, setSearchOpen] = useState(false);
	const [searchQuery, setSearchQuery] = useState("");
	const [activeHit, setActiveHit] = useState(0);
	const searchInputRef = useRef<HTMLInputElement>(null);

	const searchStreamRaw = useChatStore((s) => (searchOpen ? s.stream : null));
	const searchStream = useDeferredValue(searchStreamRaw);
	const searchMessagesList = useMemo(
		() => (searchStream ? [...messages, searchStream] : messages),
		[messages, searchStream],
	);
	const hits = useMemo(
		() => (searchOpen ? searchMessages(searchMessagesList, searchQuery) : []),
		[searchOpen, searchMessagesList, searchQuery],
	);
	const activeMessageId = useMemo(() => {
		if (!searchOpen || hits.length === 0) return null;
		const hit = hits[Math.min(activeHit, hits.length - 1)];
		return searchMessagesList[hit.messageIndex]?.id ?? null;
	}, [searchOpen, hits, activeHit, searchMessagesList]);

	const stepHit = (delta: number) => {
		if (hits.length === 0) return;
		setActiveHit((cur) => (cur + delta + hits.length) % hits.length);
	};

	const closeSearch = () => {
		setSearchOpen(false);
		setSearchQuery("");
		setActiveHit(0);
	};

	const streamEditSig = useChatStore(selectStreamEditSignature);
	const committedTurnChanges = useMemo(() => deriveTurnChanges(messages), [messages]);
	const turnChanges = useMemo(() => {
		if (!streamEditSig) return committedTurnChanges;
		const cur = chatStore.getState().stream;
		return cur ? deriveTurnChanges([...messages, cur]) : committedTurnChanges;
	}, [streamEditSig, messages, committedTurnChanges]);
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
	const openDiffPanel = useCallback(() => {
		setRightTab("diff");
		setDiffOpen(true);
	}, []);
	const closeDiffPanel = useCallback(() => setDiffOpen(false), []);
	const projectLabel = useMemo(() => {
		const dir = session?.project ?? workspace;
		return dir ? labelForProject(dir) : null;
	}, [session?.project, workspace, labelForProject]);
	const projectPathTitle = useMemo(() => {
		const dir = session?.project ?? workspace;
		return dir && !isNoProjectPath(dir) ? dir : undefined;
	}, [session?.project, workspace]);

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

	return (
		<main className="chat">
			<header className={cn("chat-header", isWin && "has-win-controls")} {...windowDragProps}>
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
					<ChatHeaderStatusChips />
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
					<WindowControls t={t} />
				</div>
			</header>

			<div className="chat-surface">
				{updateBanner}

				<ChatErrorBanner />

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
						<ChatTranscriptPane
							t={t}
							sessionPath={session?.path}
							searchQuery={searchOpen ? searchQuery : undefined}
							searchActiveMessageId={activeMessageId}
							turnChanges={turnChanges}
							onOpenDiff={openDiffPanel}
							onCopyMessage={onCopyMessage}
							onRecallMessage={onRecallMessage}
							onForkMessage={onForkMessage}
							onRetryMessage={onRetryMessage}
							onCompact={onCompactSession}
							onOpenSettings={openSettings}
							workspace={effectiveWorkspace}
							scrollerRef={scrollerRef}
						/>
						<ChatTodoHost t={t} />
						<ChatWidgetsBar placement="aboveEditor" />
						<ChatComposerRegion t={t} />
						<ChatWidgetsBar placement="belowEditor" />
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
						onClose={closeDiffPanel}
						branch={gitState?.isRepository ? (gitState.currentBranch ?? null) : null}
						t={t}
					/>
				</div>
			</div>
		</main>
	);
});

export const ChatArea = memo(function ChatArea({
	t,
	updateBanner,
}: {
	t: MessageCatalog;
	updateBanner?: ReactNode;
}) {
	const isEmpty = useChatStore((s) => s.messages.length === 0 && s.stream === null);
	return isEmpty ? (
		<ChatWelcomeView t={t} updateBanner={updateBanner} />
	) : (
		<ChatActiveView t={t} updateBanner={updateBanner} />
	);
});
