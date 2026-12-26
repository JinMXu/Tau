import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { invoke } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
	binaryInfo,
	exportChat,
	exportHtml,
	fetchSubagentRuns,
	gitBranchState,
	gitCheckoutBranch,
	gitCreateBranch,
	importSession,
	listArchivedSessions,
	listSessions,
	openWorkspace,
	readSession,
	readTree,
	revealDir,
	revealSession,
	send,
	shareSession,
	start,
	status,
	stop,
	forkSessionAt,
	type GitBranchState,
	type PiArchivedSession,
	type PiCommand,
	type PiEvent,
	type PiSessionInfo,
	type SubagentRun,
} from "./pi";
import { getMessages } from "./i18n";
import { stripAnsi } from "./lib/ansi";
import { attachmentsToImages, attachmentsToText } from "./lib/attachments";
import { loadSettings, type AppSettings } from "./settings";
import type {
	Attachment,
	AutoRetryState,
	Block,
	ChatMessage,
	QueuedChatMessage,
	SendBehavior,
	SessionStats,
} from "./chat-types";
import { buildLlmUiError, isUserAbortError } from "./errors";
import { Sidebar } from "./components/Sidebar";
import {
	AnimatedSidebar,
	AnimatedSidebarProvider,
} from "./components/motion/animated-sidebar";
import { AnimatedToastStack } from "./components/motion/animated-toast-stack";
import { TooltipProvider } from "./components/motion/tooltip";
import { ChatArea } from "./components/ChatArea";
import { WindowResizeEdges } from "./components/TitleBar";
import { chatMessageToMarkdown, retryTextFor } from "./components/message-utils";
import type { ExtensionRequest } from "./components/ExtensionDialog";
import type { PiTreeData } from "./components/TreePanel";
import { UpdateBanner } from "./components/UpdateBanner";
import type { ModelEntry } from "./components/Composer";

const ApiKeyDialog = lazy(() =>
	import("./components/ApiKeyDialog").then((m) => ({ default: m.ApiKeyDialog })),
);
const ArchivedPreview = lazy(() =>
	import("./components/ArchivedPreview").then((m) => ({ default: m.ArchivedPreview })),
);
const AutomationConfirmDialog = lazy(() =>
	import("./components/AutomationConfirmDialog").then((m) => ({
		default: m.AutomationConfirmDialog,
	})),
);
const AutomationsPanel = lazy(() =>
	import("./components/AutomationsPanel").then((m) => ({ default: m.AutomationsPanel })),
);
const CompactDialog = lazy(() =>
	import("./components/CompactDialog").then((m) => ({ default: m.CompactDialog })),
);
const ConfirmDialog = lazy(() =>
	import("./components/ConfirmDialog").then((m) => ({ default: m.ConfirmDialog })),
);
const CreateProjectDialog = lazy(() =>
	import("./components/CreateProjectDialog").then((m) => ({ default: m.CreateProjectDialog })),
);
const ExtensionDialog = lazy(() =>
	import("./components/ExtensionDialog").then((m) => ({ default: m.ExtensionDialog })),
);
const HotkeysDialog = lazy(() =>
	import("./components/HotkeysDialog").then((m) => ({ default: m.HotkeysDialog })),
);
const LlamaDialog = lazy(() =>
	import("./components/LlamaDialog").then((m) => ({ default: m.LlamaDialog })),
);
const RenameDialog = lazy(() =>
	import("./components/RenameDialog").then((m) => ({ default: m.RenameDialog })),
);
const ScopedModelsDialog = lazy(() =>
	import("./components/ScopedModelsDialog").then((m) => ({ default: m.ScopedModelsDialog })),
);
const SearchOverlay = lazy(() =>
	import("./components/SearchOverlay").then((m) => ({ default: m.SearchOverlay })),
);
const SessionInfoDialog = lazy(() =>
	import("./components/SessionInfoDialog").then((m) => ({ default: m.SessionInfoDialog })),
);
const SettingsPanel = lazy(() =>
	import("./components/SettingsPanel").then((m) => ({ default: m.SettingsPanel })),
);
const ShareDialog = lazy(() =>
	import("./components/ShareDialog").then((m) => ({ default: m.ShareDialog })),
);
const TreePanel = lazy(() =>
	import("./components/TreePanel").then((m) => ({ default: m.TreePanel })),
);
// Tailwind entry: layered tailwind + preflight + App.css + shadcn token
// bridge for the beUI components. See beui.css for the layer ordering.
import "./beui.css";
import { isWin, sameSessionPath } from "./platform";
import { STORAGE_KEYS } from "./app-constants";
import {
	dispatchRpcCommand,
	rejectPendingForChannel,
	subscribePiWindowEvents,
	type PendingRpcEntry,
} from "./runtime/pi-runtime";
import { isNoProjectPath, loadNoProjectDir, noProjectDirCached } from "./lib/no-project";
import { collectProjectWorkspaces } from "./lib/projects";
import { PROJECTS_SECTION_KEY, TASKS_KEY } from "./lib/sidebar-groups";
import {
	agentDraftToInput,
	buildBadgeMap,
	getAutomationBadge,
	upsertErrorMessage,
	type AutomationBadge,
} from "./lib/automations";
import { automationsList, automationUpsert, type AutomationInput } from "./pi";
import { projectDisplayName, setProjectName } from "./stores/project-store";
import { keepStreamedText } from "./session-merge";
import { flagCodec, stringSetCodec, usePersistedState } from "./hooks/use-persisted-state";
import { useToasts } from "./hooks/use-toasts";
import { useSessionNav } from "./hooks/use-session-nav";
import { useDialogs } from "./hooks/use-dialogs";
import { useSessionActions } from "./hooks/use-session-actions";
import { useFullscreenState } from "./hooks/use-fullscreen-state";
import { useSettingsEffects } from "./hooks/use-settings-effects";
import { useApiKeyGate } from "./hooks/use-api-key-gate";
import { useStreamTranscript } from "./hooks/use-stream-transcript";
import { useTrustAndUpdates } from "./hooks/use-trust-and-updates";
import { useAppShortcuts } from "./hooks/use-app-shortcuts";
import {
	ChatActionsContext,
	chatStore,
	type ChatWorkspaceActions,
	type PermissionMode,
} from "./stores/chat-store";

let nextId = 1;

type ConnectOpts = {
	sessionFile?: string | null;
	forkOf?: string | null;
	sessionName?: string | null;
	workspace?: string | null;
};

/**
 * Session-path comparison moved to platform.ts (shared with the Sidebar).
 */

export default function App() {
	const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
	const t = useMemo(() => getMessages(settings.language), [settings.language]);
	// Latest translations for event listeners registered once at mount.
	const tRef = useRef(t);
	tRef.current = t;

	const [binError, setBinError] = useState<string | null>(null);
	const [workspace, setWorkspace] = useState<string | null>(() =>
		localStorage.getItem(STORAGE_KEYS.workspace),
	);
	const [recentWorkspaces, setRecentWorkspaces] = useState<string[]>(() => {
		try {
			const raw = localStorage.getItem(STORAGE_KEYS.recentWorkspaces);
			return raw ? (JSON.parse(raw) as string[]) : [];
		} catch {
			return [];
		}
	});
	const [connected, setConnected] = useState(false);
	const [busy, setBusy] = useState(false);
	const [sessions, setSessions] = useState<PiSessionInfo[]>([]);
	// Optimistic placeholder for a brand-new task: shown in the sidebar the
	// moment a prompt is sent, before pi has flushed the session file to disk.
	const [pendingSession, setPendingSession] = useState<PiSessionInfo | null>(null);
	const [archived, setArchived] = useState<PiArchivedSession[]>([]);
	const [selectedSessionPath, setSelectedSessionPath] = useState<string | null>(null);
	const {
		getTranscript,
		setMessages,
		pendingDeltaRef,
		discardPendingDelta,
		clearPendingDeltas,
		flushDeltasIntoStream,
		scheduleDeltaFlush,
		queueToolOutput,
		clearToolOutput,
		clearAllToolOutputs,
		patchStream,
		startStream,
		commitStream,
		clearStream,
		clearTranscript,
	} = useStreamTranscript();
	const pendingBashRef = useRef<{ messageId: number; delta: string } | null>(null);
	const bashRafRef = useRef<number>(0);
	const flushBashDelta = useCallback(() => {
		bashRafRef.current = 0;
		const pending = pendingBashRef.current;
		if (!pending) return;
		pendingBashRef.current = null;
		setMessages((prev) => {
			const idx = prev.findIndex((m) => m.id === pending.messageId);
			if (idx < 0) return prev;
			const next = [...prev];
			const m = next[idx];
			next[idx] = {
				...m,
				blocks: [
					{
						kind: "tool",
						name: "bash",
						args: (m.blocks[0]?.kind === "tool" ? m.blocks[0].args : "") + pending.delta,
						result: true,
					},
				],
			};
			return next;
		});
	}, [setMessages]);
	useEffect(() => {
		return () => {
			if (bashRafRef.current) cancelAnimationFrame(bashRafRef.current);
		};
	}, []);
	const [streaming, setStreaming] = useState(false);
	// Assistant TEXT streaming (percho streaming.text): true from text_start
	// until message_end / settle. Distinct from `streaming`, which is already
	// true during the thinking phase (message_start) — the live group must
	// keep its "Thinking" state while only thinking deltas are arriving.
	const [textStreaming, setTextStreaming] = useState(false);
	const [working, setWorking] = useState(false);
	// pi auto-retry backoff window (auto_retry_start → auto_retry_end): an LLM
	// retryable failure ends the run with agent_end(willRetry) and pi reopens
	// it after exponential backoff — WITHOUT agent_settled. `working` stays
	// true through the whole window; this state only drives the live
	// "retrying" chip so the gap doesn't read as the conversation ending.
	const [autoRetry, setAutoRetry] = useState<AutoRetryState | null>(null);
	// Live pi-subagents runs for the current session (polled while working).
	const [subagentRuns, setSubagentRuns] = useState<SubagentRun[]>([]);
	const [models, setModels] = useState<ModelEntry[]>([]);
	const [commands, setCommands] = useState<PiCommand[]>([]);
	const [model, setModel] = usePersistedState<string>(STORAGE_KEYS.model, "");
	const [thinkingLevels, setThinkingLevels] = useState<string[]>([]);
	const [thinkingLevel, setThinkingLevel] = usePersistedState<string>(
		STORAGE_KEYS.thinking,
		() => settings.thinkingLevel,
	);
	// Session permission mode (tool-call gate): persisted app-wide, pushed to
	// every channel on connect and on change; the sidecar enforces it.
	const [permissionMode, setPermissionMode] = usePersistedState<PermissionMode>(
		STORAGE_KEYS.permissionMode,
		"fullAccess",
	);
	const [sendDuringRun, setSendDuringRun] = usePersistedState<"steer" | "followUp">(
		STORAGE_KEYS.sendMode,
		() => (settings.sendDuringRunMode === "queue" ? "followUp" : "steer"),
	);
	const [error, setError] = useState<string | null>(null);
	const [aborting, setAborting] = useState(false);
	const [sidebarCollapsed, setSidebarCollapsed] = usePersistedState<boolean>(
		STORAGE_KEYS.collapsed,
		false,
		flagCodec,
	);
	const [sidebarWidth, setSidebarWidth] = usePersistedState<number>(STORAGE_KEYS.width, 280, {
		serialize: String,
		// A corrupt or out-of-range width falls back to the default rather
		// than collapsing the sidebar to something unusable.
		deserialize: (raw) => {
			const w = Number(raw);
			return w >= 200 && w <= 340 ? w : 280;
		},
	});
	const { fullscreen, fsTransitioning } = useFullscreenState();
	// ---- session navigation history (back / forward) ----
	const { canGoBack, canGoForward, pushNav, stepNav } = useSessionNav();
	const [expandedProjects, setExpandedProjects] = usePersistedState<Set<string>>(
		STORAGE_KEYS.expanded,
		// The 项目 section starts expanded (its key present); the 任务 section
		// starts collapsed (absent). Project folders start expanded too — their
		// keys land in the set when created/expanded.
		() => new Set([PROJECTS_SECTION_KEY]),
		{
			...stringSetCodec,
			deserialize: (raw) => {
				const set = stringSetCodec.deserialize(raw);
				// Sidebar data from before the section split carries the legacy
				// "__default__" group key: migrate it once so the 项目 section
				// doesn't start collapsed for existing users.
				if (set.delete("__default__")) {
					set.add(PROJECTS_SECTION_KEY);
				}
				return set;
			},
		},
	);
	const [sessionOrder, setSessionOrder] = usePersistedState<string[]>(
		STORAGE_KEYS.sessionOrder,
		[],
	);
	const [pinnedSessions, setPinnedSessions] = usePersistedState<string[]>(STORAGE_KEYS.pinned, []);
	const [pinnedProjects, setPinnedProjects] = usePersistedState<string[]>(
		STORAGE_KEYS.pinnedProjects,
		[],
	);
	// Session path → automation badge: sessions produced by scheduled runs
	// show the automation's title and are not openable while still running.
	const [automationBadges, setAutomationBadges] = useState<Record<string, AutomationBadge>>({});
	const [composerFocusRequest, setComposerFocusRequest] = useState(0);
	const [gitState, setGitState] = useState<GitBranchState | null>(null);
	const [stats, setStats] = useState<SessionStats | null>(null);
	const [extensionRequest, setExtensionRequest] = useState<ExtensionRequest | null>(null);
	// Mirrors `extensionRequest` for the event handler (a ref, so handleEvent
	// doesn't re-subscribe when the dialog changes). Used to cancel a pending
	// request before it is overwritten by a newer one.
	const extensionRequestRef = useRef<ExtensionRequest | null>(null);
	// Every modal / overlay, plus the `anyOverlayOpen` flag the Escape guard
	// reads. Lifted into useDialogs so adding a surface is a one-place change.
	const dialogs = useDialogs(extensionRequest);
	const {
		searchOpen,
		settingsOpen,
		settingsPage,
		treeOpen,
		treeData,
		sessionInfoOpen,
		sessionInfoData,
		hotkeysOpen,
		scopedModelsOpen,
		compactOpen,
		shareUrl,
		llamaOpen,
		confirmState,
		renameState,
		archivedPreview,
		apiKeyDialog,
		createProjectOpen,
		automationsOpen,
		anyOverlayOpen,
		// Setters keep their historical names so the call sites below read the
		// same as before the extraction.
		setSearchOpen,
		setSettingsOpen,
		openSettings,
		toggleSearch,
		toggleSettings,
		setTreeOpen,
		setTreeData,
		setSessionInfoOpen,
		setSessionInfoData,
		setHotkeysOpen,
		setScopedModelsOpen,
		setCompactOpen,
		setShareUrl,
		setLlamaOpen,
		setConfirmState,
		setRenameState,
		setArchivedPreview,
		setApiKeyDialog,
		openCreateProject,
		closeCreateProject,
		openAutomations,
		closeAutomations,
	} = dialogs;
	const { toasts, toast, dismiss } = useToasts();
	// Mirror for mount-once listeners (the pi://* subscriptions) that must not
	// re-subscribe when this callback's identity changes.
	const toastRef = useRef(toast);
	toastRef.current = toast;

	// ---- extension UI: widgets / status / window title / editor prefill ----
	const [extensionWidgets, setExtensionWidgets] = useState<
		Record<string, { lines: string[]; placement: "aboveEditor" | "belowEditor" }>
	>({});
	const [extensionStatus, setExtensionStatus] = useState<Record<string, string>>({});
	const [externalDraft, setExternalDraft] = useState<string | null>(null);

	// ---- direct bash command (!cmd / !!cmd) streaming ----
	const activeBashRef = useRef<{ id: string; messageId: number } | null>(null);
	// ---- /reload (restart pi to reload extensions/skills/prompts) ----
	// ---- /trust (project trust decisions) ----
	// ---- /trust & software updates ----
	const {
		trustDecision,
		trustDefault,
		setProjectTrust,
		setDefaultTrust,
		updateInfo,
		checkingUpdates,
		updateProgress,
		updateInstallResult,
		updateError,
		showHomeUpdateBanner,
		handleCheckUpdates,
		handleInstallUpdate,
		handleCancelUpdate,
		handleDismissUpdate,
	} = useTrustAndUpdates({ workspace, t, tRef, toast, setError });

	// ---- follow-up / steering queue (managed locally, delivered one at a time) ----
	const [queuedMessages, setQueuedMessages] = useState<QueuedChatMessage[]>([]);
	const [queuePaused, setQueuePaused] = useState(false);
	const [editingQueueId, setEditingQueueId] = useState<string | null>(null);
	const queuedRef = useRef<QueuedChatMessage[]>([]);
	const queuePausedRef = useRef(false);
	// Working state mirror for event-handler reads without re-subscribing.
	const workingRef = useRef(false);
	const streamingRef = useRef(false);
	const settingsRef = useRef(settings);
	// Permission-mode mirror: the connect effect pushes it to a (re)connected
	// channel without listing the mode as an effect dependency.
	const permissionModeRef = useRef(permissionMode);
	permissionModeRef.current = permissionMode;
	// Monotonic counter bumped every time a new run starts (submit / queued
	// delivery). The abort watchdog captures the epoch when it arms and only
	// force-kills when the epoch is unchanged — so a run started after the
	// abort can never be killed by the leftover watchdog.
	const runEpochRef = useRef(0);
	// Bumped whenever the user navigates to a different session (connect /
	// disconnect / new task). discoverNewSession() captures it so a polling
	// loop for a just-created session can detect the user switching away and
	// stop clobbering the new selection.
	const navEpochRef = useRef(0);

	// ---- concurrent session channels ----
	// Every session runs on its own pi process (a "channel", identified by a
	// frontend-generated id). The displayed channel streams into the UI;
	// background channels keep running when the user switches away — their
	// state-only events (agent start/settle, session info) are still routed,
	// while transcript events are ignored and rebuilt from the session JSONL
	// when the user switches back (re-attach).
	interface ChannelEntry {
		/** Session JSONL path; null until pi flushes a brand-new session's file. */
		sessionFile: string | null;
		workspace: string;
		working: boolean;
		queue: QueuedChatMessage[];
		queuePaused: boolean;
		pendingExtension: ExtensionRequest | null;
	}
	/** Concurrent pi processes allowed per window (working ones are never evicted). */
	const MAX_CHANNELS = 5;
	const chanSeqRef = useRef(0);
	const channelsRef = useRef<Map<string, ChannelEntry>>(new Map());
	const chanRef = useRef<string | null>(null);
	// Mirror of chanRef for effects that must re-run when the displayed
	// channel changes (model list, stats ring, ...).
	const [activeChan, setActiveChan] = useState<string | null>(null);
	// Session paths (sidebar spelling) with a run in flight — includes
	// background channels so the sidebar can spin every running session.
	const [workingPaths, setWorkingPaths] = useState<string[]>([]);
	// Which channel owns the extension dialog currently shown.
	const extensionRequestChanRef = useRef<string | null>(null);

	// ---- perf tracking: TTFT, generation speed, cache hit rate ----
	const turnStartRef = useRef<number | null>(null);
	const firstTokenRef = useRef<number | null>(null);
	const msgGenStartRef = useRef<number | null>(null);
	const totalGenTimeRef = useRef(0);
	const prevOutputTokensRef = useRef(0);
	const ttftHistoryRef = useRef<number[]>([]);
	const statsRef = useRef<SessionStats | null>(null);

	// ---- provider API-key gate (chat-time key dialog) ----
	const { ensureProviderKey, handleApiKeySave, handleApiKeyCancel } = useApiKeyGate({
		model,
		t,
		toast,
		setApiKeyDialog,
	});

	useEffect(() => {
		queuedRef.current = queuedMessages;
	}, [queuedMessages]);
	useEffect(() => {
		queuePausedRef.current = queuePaused;
	}, [queuePaused]);
	useEffect(() => {
		workingRef.current = working;
	}, [working]);
	useEffect(() => {
		streamingRef.current = streaming;
	}, [streaming]);
	useEffect(() => {
		settingsRef.current = settings;
	}, [settings]);
	useEffect(() => {
		statsRef.current = stats;
	}, [stats]);

	useSettingsEffects({
		settings,
		setSettings,
		connected,
		chanRef,
		setSendDuringRun,
	});

	const pendingRef = useRef(new Map<string, PendingRpcEntry>());
	const sessionPathRef = useRef<string | null>(null);
	const isNewSessionRef = useRef(false);

	// Guards against overlapping connect() calls (double clicks, racing
	// auto-connect effects): the second caller awaits the in-flight attempt.
	const connectInFlightRef = useRef<Promise<boolean> | null>(null);
	// Latest connect target requested while another connect was in flight;
	// re-run after the in-flight attempt settles so the click isn't dropped.
	const connectPendingRef = useRef<ConnectOpts | null>(null);
	const connectRef = useRef<((opts?: ConnectOpts) => Promise<boolean>) | null>(null);
	// Cooldown/failure tracking for the auto-connect effect so a broken pi
	// binary doesn't produce a reconnect loop.
	const autoConnectStateRef = useRef({ failures: 0 });
	// When the current channel's pi was last spawned. A pi that dies shortly
	// after spawn counts as a connect failure (see the pi://exit handler) so
	// the exponential backoff engages instead of hammering out new processes.
	const piLastSpawnAtRef = useRef(0);

	const workspaceRef = useRef<string | null>(workspace);
	workspaceRef.current = workspace;
	const recentWorkspacesRef = useRef<string[]>(recentWorkspaces);
	recentWorkspacesRef.current = recentWorkspaces;
	const sessionsRef = useRef<PiSessionInfo[]>(sessions);
	sessionsRef.current = sessions;
	const modelRef = useRef(model);
	modelRef.current = model;
	const thinkingLevelRef = useRef(thinkingLevel);
	thinkingLevelRef.current = thinkingLevel;
	const [jumpMessageId, setJumpMessageId] = useState<number | null>(null);
	const jumpTimerRef = useRef<number>(0);
	useEffect(() => () => window.clearTimeout(jumpTimerRef.current), []);

	// ---- persistence of misc UI state ----
	// The fields above persist themselves through usePersistedState; only
	// `workspace` still needs an effect, because writing it also maintains the
	// recent-workspaces list.
	useEffect(() => {
		if (!workspace) {
			localStorage.removeItem(STORAGE_KEYS.workspace);
			return;
		}
		localStorage.setItem(STORAGE_KEYS.workspace, workspace);
		// The no-project directory is an implementation detail, not a recently
		// used project — remembering it would put it in every project menu.
		if (isNoProjectPath(workspace)) return;
		setRecentWorkspaces((prev) => {
			const next = [workspace, ...prev.filter((w) => !sameSessionPath(w, workspace))].slice(0, 12);
			localStorage.setItem(STORAGE_KEYS.recentWorkspaces, JSON.stringify(next));
			return next;
		});
	}, [workspace]);

	// Resolve (and create) the no-project directory once at startup so the
	// composer/sidebar can recognize it from the first render onwards.
	useEffect(() => {
		void loadNoProjectDir();
	}, []);

	// Automation badges: rebuilt from the backend list on change/run events.
	const refreshAutomations = useCallback(async () => {
		try {
			setAutomationBadges(buildBadgeMap(await automationsList()));
		} catch {
			/* backend unavailable — keep the previous badges */
		}
	}, []);

	/**
	 * Remove a deleted/missing workspace from recents and, if active, fall back
	 * to another known project (or clear the workspace to null so auto-connect
	 * stops trying to spawn against the vanished directory).
	 */
	const forgetWorkspace = useCallback((targetPath: string): string | null => {
		const remainingRecent = recentWorkspacesRef.current.filter(
			(w) => !sameSessionPath(w, targetPath),
		);
		recentWorkspacesRef.current = remainingRecent;
		setRecentWorkspaces(remainingRecent);
		localStorage.setItem(STORAGE_KEYS.recentWorkspaces, JSON.stringify(remainingRecent));

		const fallback =
			remainingRecent[0] ??
			sessionsRef.current.find((s) => s.project && !sameSessionPath(s.project, targetPath))
				?.project ??
			null;

		const storedWs = localStorage.getItem(STORAGE_KEYS.workspace);
		const isCurrent =
			(workspaceRef.current != null && sameSessionPath(workspaceRef.current, targetPath)) ||
			(storedWs != null && sameSessionPath(storedWs, targetPath));
		if (isCurrent) {
			workspaceRef.current = fallback;
			setWorkspace(fallback);
			if (fallback) {
				localStorage.setItem(STORAGE_KEYS.workspace, fallback);
			} else {
				localStorage.removeItem(STORAGE_KEYS.workspace);
			}
		}
		return fallback;
	}, []);

	const refreshSessions = useCallback(async (): Promise<PiSessionInfo[]> => {
		let list: PiSessionInfo[] = [];
		try {
			list = await listSessions();
			setSessions(list);
		} catch {
			/* ignore */
		}
		try {
			setArchived(await listArchivedSessions());
		} catch {
			/* ignore */
		}
		return list;
	}, []);

	useEffect(() => {
		void refreshAutomations();
		const un1 = listen("automation://changed", () => {
			void refreshAutomations();
		});
		const un2 = listen("automation://run", () => {
			void refreshAutomations();
			void refreshSessions();
		});
		return () => {
			void Promise.all([un1, un2]).then((fns) => fns.forEach((f) => f()));
		};
	}, [refreshAutomations, refreshSessions]);

	const gitReqSeqRef = useRef(0);
	const refreshGit = useCallback(async (dir: string | null) => {
		const seq = ++gitReqSeqRef.current;
		if (!dir) {
			setGitState(null);
			return;
		}
		try {
			const state = await gitBranchState(dir);
			if (seq !== gitReqSeqRef.current) return;
			setGitState(state);
		} catch {
			if (seq !== gitReqSeqRef.current) return;
			setGitState(null);
		}
	}, []);

	useEffect(() => {
		void refreshGit(workspace);
	}, [workspace, refreshGit]);

	// ---- concurrent-channel helpers ----
	const syncWorkingPaths = useCallback(() => {
		setWorkingPaths(
			[...channelsRef.current.values()]
				.filter((e) => e.working && e.sessionFile)
				.map((e) => e.sessionFile!),
		);
	}, []);

	// Set the working flag for one channel (displayed or background). The
	// registry entry is the source of truth; the displayed `working` state
	// mirrors it so the UI keeps a single flag for the visible session.
	const setChanWorking = useCallback(
		(c: string | null, v: boolean) => {
			if (!c) return;
			const entry = channelsRef.current.get(c);
			if (entry && entry.working !== v) {
				entry.working = v;
				syncWorkingPaths();
			}
			if (c === chanRef.current) setWorking(v);
		},
		[syncWorkingPaths],
	);

	// Replace the DISPLAYED channel's queue (registry + UI in one step).
	// Background queues are mutated directly on their registry entries.
	const setQueueFor = useCallback((items: QueuedChatMessage[]) => {
		const c = chanRef.current;
		const entry = c ? channelsRef.current.get(c) : null;
		if (entry) entry.queue = items;
		queuedRef.current = items;
		setQueuedMessages(items);
	}, []);

	const setQueuePausedFor = useCallback((v: boolean) => {
		const c = chanRef.current;
		const entry = c ? channelsRef.current.get(c) : null;
		if (entry) entry.queuePaused = v;
		queuePausedRef.current = v;
		setQueuePaused(v);
	}, []);

	// Stop every channel of this window that is idle (not working, no queue,
	// not displayed) until we are under the concurrency cap. Working sessions
	// are never touched; if everything is busy the caller gets false and
	// refuses to start yet another session.
	const enforceChannelCapacity = useCallback(
		async (displayedChan: string | null): Promise<boolean> => {
			for (const [c, entry] of [...channelsRef.current.entries()]) {
				if (channelsRef.current.size < MAX_CHANNELS) break;
				if (c === displayedChan || c === chanRef.current) continue;
				if (entry.working || entry.queue.length > 0) continue;
				channelsRef.current.delete(c);
				syncWorkingPaths();
				try {
					await stop(c);
				} catch {
					/* already gone */
				}
			}
			return channelsRef.current.size < MAX_CHANNELS;
		},
		[syncWorkingPaths],
	);

	// ---- pi event handling ----

	const handleResponse = useCallback(
		(
			command: Record<string, unknown>,
			opts?: { id?: string; chan?: string },
		): Promise<PiEvent> =>
			dispatchRpcCommand({
				pending: pendingRef.current,
				id: opts?.id ?? `gui-${nextId++}`,
				command,
				chan: opts?.chan ?? chanRef.current,
			}),
		[],
	);

	// Poll for the on-disk session file of a just-created session on the given
	// channel so the sidebar can promote its optimistic placeholder to the
	// real session as soon as pi flushes the file (usually within a second of
	// the first prompt). Also binds the file to the channel registry so the
	// session can be re-attached (or shown as working) from anywhere.
	const discoverNewSession = useCallback(
		async (c: string, navEpoch: number) => {
			for (let i = 0; i < 20; i++) {
				const entry = channelsRef.current.get(c);
				// The channel stopped/exited, or another loop already bound the
				// file — nothing left to discover.
				if (!entry || entry.sessionFile) return;
				await new Promise((r) => setTimeout(r, 350));
				let file: string | null = null;
				try {
					const r = await handleResponse({ type: "get_state" }, { chan: c });
					file =
						((r.data as { sessionFile?: string | null } | undefined)?.sessionFile as
							string | null | undefined) ?? null;
				} catch {
					/* pi may still be starting; keep polling */
				}
				if (!file) continue;
				const list = await refreshSessions();
				// Promote only once the scan actually lists the file, and swap
				// the selection + drop the placeholder in ONE batched update.
				// Updating the selection first used to open a window where
				// neither the pending row nor the real row matched workingPath,
				// so the running spinner blinked off — and stayed off for the
				// whole first run when the strict match kept failing (Windows
				// path spellings differ between pi's RPC and the scan).
				if (list.some((s) => sameSessionPath(s.path, file))) {
					// Bind the file to the channel registry FIRST: this is what
					// makes the session re-attachable and lets the sidebar show
					// its spinner even while it runs in the background.
					const bound = channelsRef.current.get(c);
					if (bound && !bound.sessionFile) {
						bound.sessionFile = file;
						syncWorkingPaths();
					}
					// Only touch the selection when this channel is still the one
					// displayed and the user has not navigated since the poll
					// started (switching away must never yank the selection back;
					// background channels still get their file bound above).
					if (
						navEpochRef.current === navEpoch &&
						chanRef.current === c &&
						sessionPathRef.current !== file
					) {
						sessionPathRef.current = file;
						setSelectedSessionPath(file);
						localStorage.setItem(STORAGE_KEYS.lastSession, file);
					}
					if (chanRef.current === c) setPendingSession(null);
					return;
				}
			}
		},
		[handleResponse, refreshSessions, syncWorkingPaths],
	);

	const refreshStats = useCallback(
		async (withPerf = false) => {
			// Pin the channel for both the request and the result: a response
			// arriving after the user switched sessions must not paint the old
			// session's stats onto the new one.
			const c = chanRef.current;
			try {
				const r = await handleResponse({ type: "get_session_stats" }, { chan: c ?? undefined });
				if (c !== chanRef.current) return;
				const newStats = r.data as SessionStats;
				if (newStats.tokens) {
					const tk = newStats.tokens;
					const totalPrompt = tk.input + tk.cacheRead + (tk.cacheWrite ?? 0);
					const cacheHitRate = totalPrompt > 0 ? (tk.cacheRead / totalPrompt) * 100 : undefined;
					if (withPerf) {
						const ttft =
							firstTokenRef.current != null && turnStartRef.current != null
								? firstTokenRef.current - turnStartRef.current
								: null;
						if (ttft != null && ttft > 0) {
							ttftHistoryRef.current = [...ttftHistoryRef.current, ttft].slice(-20);
						}
						const avgTTFT =
							ttftHistoryRef.current.length > 0
								? ttftHistoryRef.current.reduce((a, b) => a + b, 0) / ttftHistoryRef.current.length
								: undefined;
						const outputDelta = tk.output - prevOutputTokensRef.current;
						const genTimeSec = totalGenTimeRef.current / 1000;
						const tokensPerSec =
							genTimeSec >= 0.05 && outputDelta > 0 ? outputDelta / genTimeSec : undefined;
						newStats.perf = {
							cacheHitRate,
							lastTTFT: ttft != null && ttft > 0 ? ttft : undefined,
							avgTTFT,
							tokensPerSec,
						};
					} else if (cacheHitRate !== undefined) {
						newStats.perf = { ...(newStats.perf ?? {}), cacheHitRate };
					}
				}
				// Mid-run polls (withPerf=false) must not wipe TTFT / tok/s from
				// the previous turn while keeping live cacheHitRate fresh.
				setStats((prev) =>
					!withPerf && prev?.perf
						? { ...newStats, perf: { ...prev.perf, ...(newStats.perf ?? {}) } }
						: newStats,
				);
			} catch {
				/* older pi or no session */
			}
		},
		[handleResponse],
	);

	// Renderer visibility (mirrors main.tsx's visibilitychange diagnostics).
	// Chromium marks a minimized / fully-occluded WebView2 page hidden, which
	// on Windows happens as soon as the window goes behind others.
	const [pageVisible, setPageVisible] = useState(() => document.visibilityState !== "hidden");
	useEffect(() => {
		const onVis = () => setPageVisible(document.visibilityState !== "hidden");
		document.addEventListener("visibilitychange", onVis);
		return () => document.removeEventListener("visibilitychange", onVis);
	}, []);

	// Live context ring: poll session stats while a run is in flight so the
	// composer's context-usage ring advances as each message completes
	// instead of jumping only when the turn settles. pi aggregates stats
	// from in-memory entries, so mid-run reads are cheap and responsive.
	// Paused while the window is hidden: WebView2 keeps page timers running
	// under occlusion, so a backgrounded long-running turn would otherwise
	// fire 1.5s RPCs for hours. Re-showing re-arms instantly with one fresh
	// read, so the context ring is up to date the moment the user looks.
	useEffect(() => {
		if (!connected || !pageVisible || (!working && !streaming)) return;
		void refreshStats(false);
		const id = window.setInterval(() => {
			// Skip a tick racing the hide transition (state flip not yet applied).
			if (document.hidden) return;
			void refreshStats(false);
		}, 1500);
		return () => window.clearInterval(id);
	}, [connected, pageVisible, working, streaming, refreshStats]);

	// Send one already-dequeued message: push the optimistic user message
	// (displayed channel only — a background channel's transcript is rebuilt
	// from the session file on re-attach), bump the run epoch, mark the
	// channel working, and dispatch the RPC to that channel's process. On
	// failure the optimistic message is marked with an error (never left as a
	// silent ghost). Shared by deliverQueuedNext and queueSendNow.
	const sendQueuedMessage = useCallback(
		async (item: QueuedChatMessage, sender: "steer" | "prompt", c: string) => {
			const message = item.text + attachmentsToText(item.attachments);
			const images = attachmentsToImages(item.attachments);
			const isCurrent = c === chanRef.current;
			if (isCurrent) {
				turnStartRef.current = Date.now();
				firstTokenRef.current = null;
				msgGenStartRef.current = null;
				totalGenTimeRef.current = 0;
				prevOutputTokensRef.current = statsRef.current?.tokens?.output ?? 0;
				setMessages((prev) => [
					...prev,
					{
						id: nextId++,
						role: "user",
						blocks: [{ kind: "text", text: message }],
						streaming: false,
						timestamp: new Date().toISOString(),
						images: images.map(({ mimeType, data }) => ({ mimeType, data })),
					},
				]);
			}
			runEpochRef.current += 1;
			setChanWorking(c, true);
			try {
				await send({ type: sender, message, images }, undefined, c);
			} catch (e) {
				setChanWorking(c, false);
				if (!isCurrent) return;
				setError(String(e));
				setMessages((prev) => {
					const next = [...prev];
					for (let i = next.length - 1; i >= 0; i--) {
						if (next[i].role === "user") {
							next[i] = { ...next[i], error: buildLlmUiError(String(e), Date.now()) };
							break;
						}
					}
					return next;
				});
			}
		},
		[setChanWorking, setMessages],
	);

	// Take the first queued message of one channel and send it to that
	// channel's pi. `sender` picks the RPC command: "steer" when the agent is
	// mid-turn (delivered after the current tool call), "prompt" when it is
	// idle. The entry's queue is updated synchronously so back-to-back
	// delivery triggers can't double-send. Defaults to the displayed channel.
	const deliverQueuedNext = useCallback(
		async (sender: "steer" | "prompt", c?: string | null) => {
			const target = c ?? chanRef.current;
			if (!target) return;
			const entry = channelsRef.current.get(target);
			if (!entry || entry.queuePaused) return;
			const head = entry.queue[0];
			if (!head) return;
			// Resolve the effective sender BEFORE sendQueuedMessage sets
			// working=true: the entry's working flag still reflects the
			// pre-delivery state.
			const effective = sender === "steer" && entry.working ? "steer" : "prompt";
			const batchAll =
				effective === "steer"
					? settingsRef.current.steeringMode === "all"
					: settingsRef.current.followUpMode === "all";
			let batchCount = 1;
			if (batchAll && entry.queue.length > 1) {
				if (effective === "steer") {
					while (
						batchCount < entry.queue.length &&
						entry.queue[batchCount].mode === "steer"
					) {
						batchCount++;
					}
				} else {
					batchCount = entry.queue.length;
				}
			}
			const batch = entry.queue.slice(0, batchCount);
			entry.queue = entry.queue.slice(batchCount);
			const next: QueuedChatMessage =
				batch.length === 1
					? head
					: {
							id: head.id,
							mode: head.mode,
							text: batch
								.map((m) => m.text)
								.filter((s) => s.length > 0)
								.join("\n\n"),
							attachments: batch.flatMap((m) => m.attachments),
						};
			if (target === chanRef.current) {
				queuedRef.current = entry.queue;
				setQueuedMessages(entry.queue);
				if (editingQueueId && batch.some((m) => m.id === editingQueueId)) {
					setEditingQueueId(null);
				}
			}
			await sendQueuedMessage(next, effective, target);
		},
		[editingQueueId, sendQueuedMessage],
	);

	// Queue operations exposed to the composer (always on the displayed
	// channel — the queue UI only ever shows the visible session's queue).
	const queueSendNow = useCallback(
		async (id: string) => {
			const c = chanRef.current;
			const entry = c ? channelsRef.current.get(c) : null;
			if (!c || !entry) return;
			const item = entry.queue.find((m) => m.id === id);
			if (!item) return;
			entry.queue = entry.queue.filter((m) => m.id !== id);
			queuedRef.current = entry.queue;
			setQueuedMessages(entry.queue);
			entry.queuePaused = false;
			queuePausedRef.current = false;
			setQueuePaused(false);
			setEditingQueueId((cur) => (cur === id ? null : cur));
			const effective = workingRef.current ? "steer" : "prompt";
			await sendQueuedMessage(item, effective, c);
		},
		[sendQueuedMessage],
	);

	const queueEdit = useCallback((id: string) => {
		setEditingQueueId((cur) => (cur === id ? null : id));
	}, []);

	const queueDelete = useCallback(
		(id: string) => {
			const next = queuedRef.current.filter((m) => m.id !== id);
			setQueueFor(next);
			setEditingQueueId((cur) => (cur === id ? null : cur));
		},
		[setQueueFor],
	);

	const queueReorder = useCallback(
		(activeId: string, overId: string) => {
			if (activeId === overId) return;
			const from = queuedRef.current.findIndex((m) => m.id === activeId);
			const to = queuedRef.current.findIndex((m) => m.id === overId);
			if (from < 0 || to < 0) return;
			const next = [...queuedRef.current];
			const [moved] = next.splice(from, 1);
			next.splice(to, 0, moved);
			setQueueFor(next);
		},
		[setQueueFor],
	);

	const handleEvent = useCallback(
		(event: PiEvent, chan: string) => {
			// Events are tagged with their session channel. Transcript content
			// (messages, tool output, extension UI) only applies to the
			// displayed channel; background channels still get their state-only
			// events (agent settle, session info) so their spinners and queues
			// stay accurate while they run unseen.
			const isCurrent = chan === chanRef.current;
			if (event.type === "response") {
				const id = event.id;
				if (id && pendingRef.current.has(id)) {
					const pending = pendingRef.current.get(id)!;
					pendingRef.current.delete(id);
					pending.resolve(event);
				}
				return;
			}
			if (event.type === "extension_ui_request") {
				const method = event.method as string | undefined;
				if (method === "notify") {
					toast(String(event.message ?? ""));
					return;
				}
				if (method === "dismiss") {
					const dismissedId = String(event.id ?? "");
					const entry = channelsRef.current.get(chan) ?? null;
					if (entry && entry.pendingExtension?.id === dismissedId) {
						entry.pendingExtension = null;
					}
					if (
						extensionRequestChanRef.current === chan &&
						extensionRequestRef.current?.id === dismissedId
					) {
						extensionRequestRef.current = null;
						extensionRequestChanRef.current = null;
						setExtensionRequest(null);
					}
					return;
				}
				if (
					method === "select" ||
					method === "confirm" ||
					method === "input" ||
					method === "editor" ||
					method === "create_automation"
				) {
					// Extension dialogs are per-channel: a newer request on the
					// SAME channel overwrites the pending one (explicitly cancel
					// it so its extension doesn't hang waiting forever); requests
					// from background channels are parked on their entry and
					// shown when the user switches back to that session.
					const entry = channelsRef.current.get(chan) ?? null;
					// An agent-proposed automation is checked before it can
					// reach a dialog. A rejected draft is answered right away
					// with the reason, so the model can correct it.
					let automation: AutomationInput | undefined;
					if (method === "create_automation") {
						const checked = agentDraftToInput(event.draft, {
							knownProjects: collectProjectWorkspaces(
								recentWorkspacesRef.current,
								sessionsRef.current,
								noProjectDirCached(),
							),
							sessionWorkspace: entry?.workspace,
						});
						if ("error" in checked) {
							toast(upsertErrorMessage(checked.error, tRef.current));
							void send(
								{
									type: "extension_ui_response",
									id: String(event.id),
									confirmed: false,
									error: checked.error,
									nowLocal: checked.nowLocal,
									availableProjects: checked.availableProjects,
								},
								undefined,
								chan,
							).catch(() => {});
							return;
						}
						automation = checked.input;
					}
					const previous = entry?.pendingExtension ?? null;
					if (previous) {
						const payload =
							previous.method === "confirm" ? { confirmed: false } : { cancelled: true };
						void send(
							{
								type: "extension_ui_response",
								id: previous.id,
								...payload,
							},
							undefined,
							chan,
						).catch(() => {});
					}
					const next: ExtensionRequest = {
						id: String(event.id),
						method,
						title: event.title as string | undefined,
						message: event.message as string | undefined,
						options: (event.options as string[] | undefined) ?? [],
						placeholder: event.placeholder as string | undefined,
						prefill: event.prefill as string | undefined,
						draft: automation,
					};
					if (entry) entry.pendingExtension = next;
					if (isCurrent) {
						extensionRequestRef.current = next;
						extensionRequestChanRef.current = chan;
						setExtensionRequest(next);
					} else {
						toast(tRef.current.app.backgroundAsk);
					}
					return;
				}
				// Fire-and-forget UI methods paint the displayed session's
				// chrome only.
				if (!isCurrent) return;
				if (method === "setStatus") {
					const key = String(event.statusKey ?? "");
					// Extension status text often carries ANSI color codes (meant
					// for the TUI); the webview would render the raw escapes as
					// tofu boxes + literal parameters.
					const text = stripAnsi(String(event.statusText ?? "")) || undefined;
					if (!key) return;
					setExtensionStatus((prev) => {
						const next = { ...prev };
						if (text) next[key] = text;
						else delete next[key];
						return next;
					});
					return;
				}
				if (method === "setWidget") {
					const key = String(event.widgetKey ?? "");
					if (!key) return;
					const lines = (event.widgetLines as string[] | undefined)?.map(stripAnsi);
					const placement = event.widgetPlacement === "belowEditor" ? "belowEditor" : "aboveEditor";
					setExtensionWidgets((prev) => {
						const next = { ...prev };
						if (lines && lines.length) next[key] = { lines, placement };
						else delete next[key];
						return next;
					});
					return;
				}
				if (method === "setTitle") {
					const title = stripAnsi(String(event.title ?? ""));
					document.title = title || "Tau";
					getCurrentWindow()
						.setTitle(title || "Tau")
						.catch(() => {
							/* ignore */
						});
					return;
				}
				if (method === "set_editor_text") {
					setExternalDraft(String(event.text ?? ""));
					return;
				}
				return;
			}
			if (event.type === "bash_execution_update") {
				// Stream direct `bash` command output into the open bash card,
				// coalesced per animation frame so high-volume stdout never
				// saturates store updates.
				if (!isCurrent) return;
				const id = event.id;
				const delta = (event.delta as string | undefined) ?? "";
				if (id && delta && activeBashRef.current?.id === id) {
					const messageId = activeBashRef.current.messageId;
					if (pendingBashRef.current && pendingBashRef.current.messageId === messageId) {
						pendingBashRef.current.delta += delta;
					} else {
						if (pendingBashRef.current) flushBashDelta();
						pendingBashRef.current = { messageId, delta };
					}
					if (!bashRafRef.current) {
						bashRafRef.current = requestAnimationFrame(flushBashDelta);
					}
				}
				return;
			}
			if (event.type === "message_start") {
				// A new message begins: drop any deltas that never flushed
				// (they belong to the previous message). Transcript events from
				// background channels are dropped — re-attaching rebuilds the
				// transcript from the session file instead.
				if (!isCurrent) return;
				if (bashRafRef.current) {
					cancelAnimationFrame(bashRafRef.current);
					bashRafRef.current = 0;
				}
				pendingBashRef.current = null;
				clearPendingDeltas();
				// New content is arriving — the retry run (or a steer sent
				// during the backoff window) is producing output, so the
				// "retrying" chip's wait is over.
				setAutoRetry(null);
				const message = event.message as { role?: string; id?: string } | undefined;
				if (message?.role === "assistant") {
					startStream({
						id: nextId++,
						role: "assistant",
						blocks: [],
						streaming: true,
						timestamp: new Date().toISOString(),
					});
					setStreaming(true);
				} else if (message?.role === "toolResult") {
					startStream({
						id: nextId++,
						role: "tool",
						blocks: [],
						streaming: true,
						timestamp: new Date().toISOString(),
					});
				} else if (message?.role === "user") {
					// Attach the entry id to the most recent user message so it can be
					// forked later.
					const entryId = message.id;
					if (entryId) {
						setMessages((prev) => {
							const idx = [...prev]
								.map((m, i) => ({ m, i }))
								.filter(({ m }) => m.role === "user")
								.pop();
							if (!idx) return prev;
							const next = [...prev];
							next[idx.i] = { ...next[idx.i], entryId };
							return next;
						});
					}
				}
				return;
			}
			if (event.type === "message_end") {
				if (!isCurrent) return;
				setTextStreaming(false);
				// The authoritative block list replaces the streamed one;
				// discard any deltas still waiting to flush.
				clearPendingDeltas();
				const message = event.message as
					| {
							role?: string;
							stopReason?: string;
							errorMessage?: string;
							toolName?: string;
							isError?: boolean;
							content?: {
								type?: string;
								id?: string;
								text?: string;
								thinking?: string;
								name?: string;
								arguments?: unknown;
								mimeType?: string;
								mime_type?: string;
								data?: string;
							}[];
					  }
					| undefined;
				if (message?.role === "assistant") {
					if (msgGenStartRef.current !== null) {
						totalGenTimeRef.current += Date.now() - msgGenStartRef.current;
						msgGenStartRef.current = null;
					}
					const blocks: Block[] = (message.content ?? [])
						.map((item): Block | null => {
							if (item.type === "text") return { kind: "text", text: item.text ?? "" };
							if (item.type === "thinking") return { kind: "thinking", text: item.thinking ?? "" };
							if (item.type === "toolCall" || item.type === "tool_call") {
								return {
									kind: "tool",
									...(typeof item.id === "string" && item.id ? { id: item.id } : {}),
									name: item.name ?? "tool",
									args: item.arguments !== undefined ? JSON.stringify(item.arguments, null, 2) : "",
								};
							}
							return null;
						})
						.filter((b): b is Block => b !== null);
					const errorMsg =
						message.stopReason === "error" && !isUserAbortError(message.errorMessage ?? "")
							? buildLlmUiError(message.errorMessage ?? "error", Date.now())
							: undefined;
					commitStream((m) => {
						const next = { ...m, streaming: false, error: errorMsg };
						// Keep the streamed block objects when the authoritative
						// content is identical: fresh identities here re-render
						// every row (and re-run the markdown final pass) for zero
						// visual change.
						if (JSON.stringify(m.blocks) !== JSON.stringify(blocks)) {
							next.blocks = keepStreamedText(m.blocks, blocks);
						}
						return next;
					});
				} else if (message?.role === "toolResult") {
					const text = (message.content ?? [])
						.filter((item) => item.type === "text")
						.map((item) => item.text ?? "")
						.join("");
					const images = (message.content ?? [])
						.filter(
							(item): item is { type: string; mimeType?: string; mime_type?: string; data: string } =>
								item.type === "image" && typeof item.data === "string" && item.data.length > 0,
						)
						.map((item) => ({
							mimeType: item.mimeType || item.mime_type || "image/png",
							data: item.data,
						}));
					const resultBlock: Block = {
						kind: "tool",
						name: message.toolName ?? "tool",
						args: text,
						result: true,
						error: message.isError ? true : undefined,
						...(images.length > 0 ? { images } : {}),
					};
					commitStream(
						(m) => ({ ...m, blocks: [resultBlock], streaming: false }),
						() => ({
							id: nextId++,
							role: "tool",
							blocks: [resultBlock],
							streaming: false,
							timestamp: new Date().toISOString(),
						}),
					);
				}
				setStreaming(false);
				return;
			}
			if (event.type === "message_update") {
				if (!isCurrent) return;
				const ame = event.assistantMessageEvent;
				if (!ame) return;
				switch (ame.type) {
					case "text_start":
						flushDeltasIntoStream();
						setTextStreaming(true);
						patchStream((m) => ({
							...m,
							blocks: [...m.blocks, { kind: "text", text: "" }],
						}));
						break;
					case "text_delta":
						if (firstTokenRef.current === null) firstTokenRef.current = Date.now();
						if (msgGenStartRef.current === null) msgGenStartRef.current = Date.now();
						pendingDeltaRef.current = {
							...(pendingDeltaRef.current ?? {}),
							text: (pendingDeltaRef.current?.text ?? "") + (ame.delta ?? ""),
						};
						scheduleDeltaFlush();
						break;
					case "text_end":
						// content is the authoritative full text; drop buffered
						// text deltas so they can't append on top of it without
						// discarding unrelated thinking/tool deltas in the queue.
						discardPendingDelta("text");
						patchStream((m) => {
							if (ame.content === undefined) return m;
							let idx = -1;
							for (let i = m.blocks.length - 1; i >= 0; i--) {
								if (m.blocks[i].kind === "text") {
									idx = i;
									break;
								}
							}
							if (idx < 0) return m;
							const target = m.blocks[idx];
							if (target.kind !== "text") return m;
							// pi's authoritative snapshot can lag the text we have
							// already rendered or trim leading/trailing whitespace.
							// Rewriting with a non-prefix snapshot makes markstream
							// hard-reset and re-render the entire message in one frame.
							const keepStreamed =
								target.text === ame.content ||
								(target.text.length > ame.content.length && target.text.startsWith(ame.content)) ||
								(target.text.length > 0 && target.text.trim() === ame.content.trim());
							if (keepStreamed) return m;
							const blocks = [...m.blocks];
							blocks[idx] = { kind: "text", text: ame.content };
							return { ...m, blocks };
						});
						break;
					case "thinking_start":
						flushDeltasIntoStream();
						patchStream((m) => ({
							...m,
							blocks: [...m.blocks, { kind: "thinking", text: "" }],
						}));
						break;
					case "thinking_delta":
						if (firstTokenRef.current === null) firstTokenRef.current = Date.now();
						if (msgGenStartRef.current === null) msgGenStartRef.current = Date.now();
						pendingDeltaRef.current = {
							...(pendingDeltaRef.current ?? {}),
							thinking: (pendingDeltaRef.current?.thinking ?? "") + (ame.delta ?? ""),
						};
						scheduleDeltaFlush();
						break;
					case "thinking_end":
						discardPendingDelta("thinking");
						patchStream((m) => {
							if (ame.content === undefined) return m;
							let idx = -1;
							for (let i = m.blocks.length - 1; i >= 0; i--) {
								if (m.blocks[i].kind === "thinking") {
									idx = i;
									break;
								}
							}
							if (idx < 0) return m;
							const target = m.blocks[idx];
							if (target.kind !== "thinking") return m;
							const keepStreamed =
								target.text === ame.content ||
								(target.text.length > ame.content.length && target.text.startsWith(ame.content)) ||
								(target.text.length > 0 && target.text.trim() === ame.content.trim());
							if (keepStreamed) return m;
							const blocks = [...m.blocks];
							blocks[idx] = { kind: "thinking", text: ame.content };
							return { ...m, blocks };
						});
						break;
					case "toolcall_start":
						flushDeltasIntoStream();
						patchStream((m) => ({
							...m,
							blocks: [...m.blocks, { kind: "tool", name: "…", args: "" }],
						}));
						break;
					case "toolcall_delta":
						if (firstTokenRef.current === null) firstTokenRef.current = Date.now();
						if (msgGenStartRef.current === null) msgGenStartRef.current = Date.now();
						pendingDeltaRef.current = {
							...(pendingDeltaRef.current ?? {}),
							tool: (pendingDeltaRef.current?.tool ?? "") + (ame.delta ?? ""),
						};
						scheduleDeltaFlush();
						break;
					case "toolcall_end": {
						// The full arguments replace the streamed ones; drop
						// buffered tool deltas without discarding unrelated
						// text/thinking deltas in the same transition batch.
						discardPendingDelta("tool");
						const toolCall = ame.toolCall as
							| { id?: string; name?: string; arguments?: unknown }
							| undefined;
						patchStream((m) => {
							let idx = -1;
							for (let i = m.blocks.length - 1; i >= 0; i--) {
								const b = m.blocks[i];
								if (b.kind !== "tool" || b.result) continue;
								if (toolCall?.id && b.id === toolCall.id) {
									idx = i;
									break;
								}
								if (idx < 0) idx = i;
							}
							if (idx < 0) return m;
							const target = m.blocks[idx];
							if (target.kind !== "tool") return m;
							const blocks = [...m.blocks];
							blocks[idx] = {
								kind: "tool",
								...(typeof toolCall?.id === "string" && toolCall.id
									? { id: toolCall.id }
									: target.id
										? { id: target.id }
										: {}),
								name: toolCall?.name ?? target.name,
								args:
									toolCall?.arguments !== undefined
										? JSON.stringify(toolCall.arguments, null, 2)
										: target.args,
							};
							return { ...m, blocks };
						});
						break;
					}
				}
				return;
			}
			if (
				event.type === "agent_end" ||
				event.type === "agent_settled" ||
				event.type === "agent_error"
			) {
				// The run on THIS channel settled. For the displayed channel
				// that means the usual UI reset; for a background channel it
				// just flips the sidebar spinner off (its transcript will be
				// rebuilt from the JSONL when the user switches back).
				//
				// pi auto-retry: a retryable LLM failure first ends the run
				// with agent_end(willRetry:true), waits with exponential
				// backoff (auto_retry_start → auto_retry_end) and then reopens
				// the run with agent_start — all WITHOUT agent_settled (which
				// only fires once the whole chain is done). Tearing the run
				// state down on agent_end flashes the UI back to idle
				// mid-conversation — copy/fork buttons surface, spinners die,
				// then output "resumes by itself" seconds later — so only a
				// non-retry agent_end or agent_settled may reset it.
				const willRetry =
					event.type === "agent_end" &&
					(event as { willRetry?: boolean }).willRetry === true;
				if (!willRetry) setChanWorking(chan, false);
				if (isCurrent) {
					setTextStreaming(false);
					clearPendingDeltas();
					clearAllToolOutputs();
					commitStream((m) => ({ ...m, streaming: false }));
					// Defensive sweep: a run that died without its message_end
					// must not leave a committed assistant message flagged as
					// streaming — it would keep the cursor alive and leave
					// markstream in unfinished mode forever.
					setMessages((prev) =>
						prev.some((m) => m.streaming && m.role === "assistant")
							? prev.map((m) =>
									m.streaming && m.role === "assistant" ? { ...m, streaming: false } : m,
								)
							: prev,
					);
					setStreaming(false);
					if (!willRetry) {
						setAutoRetry(null);
						setWorking(false);
						setPendingSession(null);
						setAborting(false);
						void refreshStats(true);
					}
				}
				void refreshSessions();
				// agent_settled is emitted in a `finally` block after every run
				// (success, error, abort or compaction) — the only reliable point
				// where pi is truly idle, so deliver the next queued message (if
				// any) on the channel that just settled.
				if (event.type === "agent_settled") {
					void deliverQueuedNext("prompt", chan);
				}
				return;
			}
			if (event.type === "auto_retry_start") {
				// pi auto-retry backoff window after a retryable LLM failure
				// (timeout / overloaded / unresponsive provider). The failed run
				// already ended with agent_end(willRetry) and `working` was kept
				// true; surface the wait instead of dead air, and drop the
				// failed attempt's error note: pi removed that assistant message
				// from its own state and will regenerate it on the retry.
				if (!isCurrent) return;
				setAutoRetry({
					attempt: Number(event.attempt) || 0,
					maxAttempts: Number(event.maxAttempts) || 0,
					delayMs: Number(event.delayMs) || 0,
					errorMessage: typeof event.errorMessage === "string" ? event.errorMessage : "",
					startedAt: Date.now(),
				});
				// Trailing retry debris: assistant messages that errored out or
				// never got content. Walk backwards so a whole failed tail goes;
				// stop at the first user/tool/text message.
				setMessages((prev) => {
					let end = prev.length;
					while (end > 0) {
						const m = prev[end - 1];
						if (m.role === "assistant" && (m.error || m.blocks.length === 0)) end--;
						else break;
					}
					return end === prev.length ? prev : prev.slice(0, end);
				});
				return;
			}
			if (event.type === "auto_retry_end" || event.type === "summarization_retry_finished" || event.type === "summarization_retry_attempt_start") {
				// The retry resolved: success=true fires on the next good
				// message_end (the retry run is already streaming), success=false
				// means retries are exhausted and agent_settled follows with the
				// full teardown (and the final attempt's error note).
				if (isCurrent) setAutoRetry(null);
				return;
			}
			if (event.type === "summarization_retry_scheduled") {
				if (!isCurrent) return;
				setAutoRetry({
					attempt: Number(event.attempt) || 0,
					maxAttempts: Number(event.maxAttempts) || 0,
					delayMs: Number(event.delayMs) || 0,
					errorMessage: typeof event.errorMessage === "string" ? event.errorMessage : "",
					startedAt: Date.now(),
				});
				return;
			}
			if (event.type === "tool_execution_update") {
				if (!isCurrent) return;
				const toolCallId = typeof event.toolCallId === "string" ? event.toolCallId : "";
				const toolName = typeof event.toolName === "string" ? event.toolName : "";
				const pr = event.partialResult as
					| string
					| { content?: { type?: string; text?: string }[] }
					| undefined;
				const partialText =
					typeof pr === "string"
						? pr
						: Array.isArray(pr?.content)
							? pr.content
									.filter((c) => c?.type === "text")
									.map((c) => c.text ?? "")
									.join("")
							: "";
				if (!partialText) return;
				queueToolOutput(toolCallId || toolName, partialText);
				return;
			}
			if (event.type === "entry_appended") {
				if (!isCurrent) return;
				const entry = event.entry as
					| { type?: string; id?: string; message?: { role?: string } }
					| undefined;
				const entryId = typeof entry?.id === "string" ? entry.id : "";
				const rawRole = entry?.type === "message" ? entry.message?.role : undefined;
				const targetRole =
					rawRole === "user" ? "user" : rawRole === "assistant" ? "assistant" : null;
				if (!entryId || !targetRole) return;
				setMessages((prev) => {
					for (let i = prev.length - 1; i >= 0; i--) {
						if (prev[i].role === targetRole && !prev[i].entryId) {
							const next = [...prev];
							next[i] = { ...prev[i], entryId };
							return next;
						}
					}
					return prev;
				});
				return;
			}
			if (event.type === "tool_execution_end") {
				if (isCurrent) {
					const toolCallId = typeof event.toolCallId === "string" ? event.toolCallId : "";
					const toolName = typeof event.toolName === "string" ? event.toolName : "";
					clearToolOutput(toolCallId || toolName);
				}
				// Steering messages are delivered between tool calls: if the head
				// of this channel's queue is a steer message, deliver it now (pi
				// waits until the current tool call finishes). Follow-ups wait
				// for settle.
				const entry = channelsRef.current.get(chan);
				if (entry && !entry.queuePaused && entry.queue[0]?.mode === "steer") {
					void deliverQueuedNext("steer", chan);
				}
				return;
			}
			if (event.type === "session_info_changed") {
				void refreshSessions();
				// A brand-new session just got its file flushed (or renamed):
				// bind it to the channel so the session becomes re-attachable.
				const entry = channelsRef.current.get(chan);
				if (entry && !entry.sessionFile) {
					void discoverNewSession(chan, navEpochRef.current);
				}
				return;
			}
			if (event.type === "extension_error") {
				const rawPath = String(event.extensionPath ?? "");
				const source = rawPath.split(/[/\\]/).filter(Boolean).pop() || "extension";
				toast(
					tRef.current.chat.extensionError
						.replace("{source}", source)
						.replace("{error}", String(event.error ?? "")),
				);
				return;
			}
			if (event.type === "compaction_start") {
				if (isCurrent) toast(tRef.current.chat.compacting);
				return;
			}
			if (event.type === "compaction_end") {
				if (isCurrent && event.errorMessage && !event.aborted && !event.willRetry) {
					toast(
						tRef.current.chat.compactionFailed.replace("{error}", String(event.errorMessage)),
					);
				}
				return;
			}
			if (event.type === "thinking_level_changed") {
				if (isCurrent && typeof event.level === "string") {
					setThinkingLevel(event.level);
				}
				return;
			}
		},
	[
		deliverQueuedNext,
		patchStream,
		startStream,
		commitStream,
		refreshSessions,
		refreshStats,
		toast,
		clearPendingDeltas,
		discardPendingDelta,
		flushBashDelta,
		flushDeltasIntoStream,
		scheduleDeltaFlush,
		queueToolOutput,
		clearToolOutput,
		clearAllToolOutputs,
		pendingDeltaRef,
		setMessages,
		setChanWorking,
		setThinkingLevel,
		discoverNewSession,
	],
);
// The Tauri listeners below must NOT re-subscribe when handleEvent changes
// (it does, via deliverQueuedNext ← editingQueueId): every unsubscribe →
// resubscribe round-trip drops the pi://event events in flight during it, and
// a lost message_start/message_end pair makes the whole reply vanish. Route
// through a ref instead: one subscription for the window's lifetime.
const handleEventRef = useRef(handleEvent);
useEffect(() => {
	handleEventRef.current = handleEvent;
}, [handleEvent]);

useEffect(() => {
	const unsubscribe = subscribePiWindowEvents({
		onEvent: (ev, chan) => handleEventRef.current(ev, chan),
		onStderr: (line) => console.warn("[pi stderr]", line),
		onExit: (c) => {
			const entry = c ? channelsRef.current.get(c) : undefined;
			rejectPendingForChannel(pendingRef.current, c);
			if (c) {
				channelsRef.current.delete(c);
				syncWorkingPaths();
			}
			if (!c || c === chanRef.current) {
				// The displayed channel (or a legacy untagged exit) died.
				chanRef.current = null;
				setActiveChan(null);
				setConnected(false);
				setStreaming(false);
				setTextStreaming(false);
				setWorking(false);
				setAutoRetry(null);
				turnStartRef.current = null;
				firstTokenRef.current = null;
				msgGenStartRef.current = null;
				totalGenTimeRef.current = 0;
				prevOutputTokensRef.current = 0;
				ttftHistoryRef.current = [];
				setPendingSession(null);
				// A short-lived pi (exits seconds after spawn) counts as an
				// auto-connect failure so the exponential backoff actually
				// engages; otherwise connect success resets the counter and
				// every retry fires immediately — a measured 270 spawns in
				// 15 minutes.
				const aliveMs = Date.now() - piLastSpawnAtRef.current;
				if (aliveMs < 15000) {
					autoConnectStateRef.current.failures = Math.min(
						autoConnectStateRef.current.failures + 1,
						10,
					);
				}
				void invoke("log_frontend", {
					message: `[exit] pi died after ${aliveMs}ms (failures=${autoConnectStateRef.current.failures})`,
				}).catch(() => {});
				// The backend only emits this on real crashes (deliberate
				// stops are flagged), so surface it; the auto-connect effect
				// below will try to resume the session.
				toastRef.current(tRef.current.app.piExited);
			} else if (entry?.working) {
				// A background session crashed mid-run: the user is not
				// looking at it, but they should know it died.
				toastRef.current(tRef.current.app.piExited);
			}
			// A background IDLE channel exiting (evicted to stay under the
			// concurrency cap) exits silently — nothing was lost.
		},
	});
	void (async () => {
		try {
			await binaryInfo();
			setBinError(null);
		} catch (e) {
			setBinError(String(e));
		}
		await refreshSessions();
		try {
			const s = await status();
			setConnected(s.running);
			setWorkspace((prev) => prev ?? s.workspace);
			if (s.sessionFile) {
				sessionPathRef.current = s.sessionFile;
				setSelectedSessionPath(s.sessionFile);
			}
		} catch {
			/* not running */
		}
	})();
	return unsubscribe;
	// Mount-once: see the handleEventRef note above.
	// eslint-disable-next-line react-hooks/exhaustive-deps
}, []);

	// Keep retrying while the runtime-missing banner is shown (the backend
	// re-probes after its own backoff) so the banner clears itself once the
	// vendored runtime becomes available instead of sticking until a restart.
	useEffect(() => {
		if (binError === null) {
			return;
		}
		const id = setInterval(() => {
			binaryInfo()
				.then(() => {
					setBinError(null);
				})
				.catch(() => {
					/* keep the original error text; retry on the next tick */
				});
		}, 10000);
		return () => clearInterval(id);
	}, [binError]);

	// ---- live subagent runs ----
	// Poll the pi-subagents extension's on-disk run status while the session
	// has activity (working, or a run seen recently). Idle sessions cost
	// nothing: no interval is armed until something is happening.
	const hasSubagentRunsRef = useRef(false);
	hasSubagentRunsRef.current = subagentRuns.length > 0;
	const hasActiveSubagent = subagentRuns.some(
		(r) =>
			r.state === "running" ||
			r.state === "pending" ||
			r.state === "queued" ||
			r.steps.some((s) => s.status === "running" || s.status === "pending"),
	);
	useEffect(() => {
		const path = selectedSessionPath;
		if (!path || (!working && !hasActiveSubagent)) {
			if (!path && hasSubagentRunsRef.current) {
				setSubagentRuns([]);
			}
			return;
		}
		let cancelled = false;
		const tick = () => {
			fetchSubagentRuns(path)
				.then((runs) => {
					if (!cancelled) setSubagentRuns(runs);
				})
				.catch(() => {});
		};
		tick();
		const id = setInterval(tick, 2500);
		return () => {
			cancelled = true;
			clearInterval(id);
		};
	}, [working, selectedSessionPath, hasActiveSubagent]);

	// ---- connection ----
	// (`messagesRef` is maintained directly inside `useStreamTranscript`.)

	/** Content signature for identity matching across transcript rebuilds:
	 *  role + the head of the first substantial text/thinking block. Streamed
	 *  and JSONL-reloaded versions of the same message agree on the head even
	 *  when the tail differs by a few buffered characters. */
	const messageSignature = (m: ChatMessage): string => {
		const head =
			m.blocks
				.map((b) => (b.kind === "text" || b.kind === "thinking" ? b.text : ""))
				.find((t) => t.trim().length > 0)
				?.slice(0, 80) ?? "";
		return `${m.role}|${head}`;
	};

	/**
	 * Reuse already-rendered message objects when a rebuilt transcript matches
	 * what is on screen (auto-reconnect resume, re-attach). Fresh objects for
	 * unchanged messages would change every row key and remount every
	 * <Markdown> — replaying the whole conversation's entrance animation right
	 * after the reconnect, which reads as "the entire answer rendered again".
	 * Match by entryId first (authoritative), then by a role+content-head
	 * signature for streamed messages that never carried one.
	 */
	const reuseRenderedMessages = useCallback((loaded: ChatMessage[]): ChatMessage[] => {
		const prev = chatStore.getState().messages;
		if (prev.length === 0) return loaded;
		const byEntry = new Map<string, ChatMessage>();
		const bySig = new Map<string, ChatMessage>();
		for (const m of prev) {
			if (m.entryId) byEntry.set(m.entryId, m);
			const sig = messageSignature(m);
			if (!bySig.has(sig)) bySig.set(sig, m);
		}
		const used = new Set<number>();
		return loaded.map((item) => {
			const byIdMatch = item.entryId ? byEntry.get(item.entryId) : undefined;
			if (byIdMatch && !used.has(byIdMatch.id)) {
				used.add(byIdMatch.id);
				return byIdMatch;
			}
			const sig = messageSignature(item);
			const sigMatch = bySig.get(sig);
			if (sigMatch && !used.has(sigMatch.id)) {
				used.add(sigMatch.id);
				return sigMatch;
			}
			return item;
		});
	}, []);

	const loadHistorySeqRef = useRef(0);
	const loadHistory = useCallback(
		async (path: string) => {
			const seq = ++loadHistorySeqRef.current;
			try {
				const parsed = await readSession(path);
				if (seq !== loadHistorySeqRef.current) return;
				const items: ChatMessage[] = [];
				// Tool results in the session file don't carry the tool name, so
				// match them to the tool calls of the preceding assistant message,
				// in order.
				let pendingToolNames: string[] = [];
				for (const p of parsed) {
					const role: ChatMessage["role"] =
						p.role === "user"
							? "user"
							: p.role === "tool" || p.role === "toolResult"
								? "tool"
								: "assistant";
					const blocks: Block[] = [];
					const images: { mimeType: string; data: string }[] = [];
					let resultText = "";
					for (const b of p.blocks) {
						if (b.kind === "image") {
							if (b.image) images.push(b.image);
						} else if (b.kind === "tool") {
							blocks.push({ kind: "tool", name: b.name ?? "tool", args: b.text });
						} else if (b.kind === "thinking") {
							blocks.push({ kind: "thinking", text: b.text });
						} else if (role === "tool") {
							// Result content arrives as plain text blocks; collect it
							// into a single result card below.
							resultText += b.text;
						} else {
							blocks.push({ kind: "text", text: b.text });
						}
					}
					if (role === "tool" && (resultText || images.length > 0)) {
						blocks.push({
							kind: "tool",
							name: pendingToolNames.shift() ?? "tool_result",
							args: resultText,
							result: true,
							...(images.length > 0 ? { images } : {}),
						});
					}
					if (role === "assistant") {
						pendingToolNames = blocks
							.filter((x): x is Extract<Block, { kind: "tool" }> => x.kind === "tool")
							.map((x) => x.name);
					}
					items.push({
						id: nextId++,
						role,
						blocks,
						streaming: false,
						replay: true,
						timestamp: p.timestamp ?? undefined,
						entryId: p.entryId ?? null,
						// Rebuild the same UiError envelope the live stream carried:
						// pi writes stopReason/errorMessage on the session entry, so
						// a failed turn keeps its error card after a reload instead
						// of rendering as a normal (silent) turn.
						...(role === "assistant" &&
						p.stopReason === "error" &&
						!isUserAbortError(p.errorMessage ?? "")
							? { error: buildLlmUiError(p.errorMessage ?? "error", Date.now()) }
							: {}),
						...(role !== "tool" && images.length > 0 ? { images } : {}),
					});
				}
				clearStream();
				clearAllToolOutputs();
				setMessages(reuseRenderedMessages(items));
			} catch {
				if (seq !== loadHistorySeqRef.current) return;
				// A session file that fails to parse (truncated JSONL, IO error)
				// must not read as "this session has no messages" — surface it.
				clearTranscript();
				setError(t.chat.sessionLoadFailed);
			}
		},
		[
			reuseRenderedMessages,
			clearStream,
			clearAllToolOutputs,
			clearTranscript,
			setMessages,
			t.chat.sessionLoadFailed,
		],
	);

	// Attach the UI to an already-running background channel: rebuild the
	// transcript from the session file (streamed events were not applied
	// while the channel was backgrounded) and mirror its live state (queue,
	// extension dialog, working spinner). No process is touched — this is
	// what lets a run continue while another session is displayed.
	const attachChannel = useCallback(
		async (c: string, entry: ChannelEntry, sessionFile: string) => {
			navEpochRef.current += 1;
			chanRef.current = c;
			setActiveChan(c);
			sessionPathRef.current = sessionFile;
			setSelectedSessionPath(sessionFile);
			setPendingSession(null);
			localStorage.setItem(STORAGE_KEYS.lastSession, sessionFile);
			isNewSessionRef.current = false;
			setWorkspace(entry.workspace);
			setConnected(true);
			clearTranscript();
			setStreaming(false);
			setTextStreaming(false);
			setAborting(false);
			setAutoRetry(null);
			setWorking(entry.working);
			// Mirror the channel's parked queue / extension dialog.
			queuedRef.current = entry.queue;
			setQueuedMessages(entry.queue);
			queuePausedRef.current = entry.queuePaused;
			setQueuePaused(entry.queuePaused);
			extensionRequestRef.current = entry.pendingExtension;
			extensionRequestChanRef.current = entry.pendingExtension ? c : null;
			setExtensionRequest(entry.pendingExtension);
			setEditingQueueId(null);
			setStats(null);
			void refreshStats(false);
			await loadHistory(sessionFile).catch(() => {
				/* history is best-effort; the connection is already up */
			});
		},
		[loadHistory, refreshStats, clearTranscript],
	);

	const connect = useCallback(
		async (opts?: ConnectOpts): Promise<boolean> => {
			// Reuse the in-flight attempt instead of killing the pi process the
			// previous connect just spawned (that race wedged the UI on a
			// spurious pi://exit event). Remember the latest requested target so
			// it can be re-run once the in-flight attempt settles — a second
			// click must not be silently dropped.
			if (connectInFlightRef.current) {
				connectPendingRef.current = opts ?? {};
				return connectInFlightRef.current;
			}
			const task = (async () => {
				setBusy(true);
				setError(null);
				// Channel id for this attempt; on failure the (dead) entry is
				// removed so it can never be re-attached later.
				let spawnedChan: string | null = null;
				let attemptedWs: string | null = null;
				let attemptedSession: string | null = opts?.sessionFile ?? null;
				try {
					let ws = opts?.workspace ?? workspace;
					const explicitWs = opts?.workspace ?? null;
					const sessionFile = opts?.sessionFile ?? null;
					// When resuming/opening an existing session, its project dir
					// (from the session header) is the source of truth for the
					// workspace — resolve it BEFORE the folder picker so clicking
					// a history session never pops the dialog. The picker is only
					// a fallback for sessions whose project is unknown.
					if (!ws && !explicitWs && sessionFile) {
						// sameSessionPath: pi's RPC / the persisted lastSession can
						// spell the path differently from the scan list on Windows
						// (drive-letter case, separators) — strict === never matches.
						const known = sessions.find((s) => sameSessionPath(s.path, sessionFile));
						if (known?.project) {
							ws = known.project;
							setWorkspace(ws);
						}
					}
					if (!ws) {
						ws = await openWorkspace();
						if (!ws) return false;
						setWorkspace(ws);
					}
					// An explicitly requested workspace wins (e.g. right after
					// moving a session to a different project); otherwise the
					// session's project overrides a stale workspace so the
					// composer shows the directory pi actually runs in.
					if (sessionFile && !explicitWs) {
						const known = sessions.find((s) => sameSessionPath(s.path, sessionFile));
						if (known?.project && known.project !== ws) {
							ws = known.project;
							setWorkspace(ws);
						}
					}
					attemptedWs = ws;
					attemptedSession = sessionFile;
					// Re-attach: the target session is already running on another
					// channel of this window. Just switch the UI over to it — no
					// spawn, no kill. This is what keeps background runs alive.
					if (sessionFile) {
						const existing = [...channelsRef.current.entries()].find(
							([, e]) => e.sessionFile && sameSessionPath(e.sessionFile, sessionFile),
						);
						if (existing) {
							const [c, entry] = existing;
							if (c === chanRef.current) {
								// Already displayed: nothing to do (re-clicking the
								// current session must NOT restart it — that would
								// kill a run in progress).
								return true;
							}
							await attachChannel(c, entry, entry.sessionFile!);
							return true;
						}
					}
					// Concurrency cap: make room by stopping idle background
					// channels first; refuse before mutating selection/storage
					// so rejecting the switch leaves the current UI state intact.
					const prevChanBeforeCap = chanRef.current;
					if (!(await enforceChannelCapacity(prevChanBeforeCap))) {
						toast(tRef.current.app.concurrentLimit);
						return false;
					}
					if (sessionFile) setPendingSession(null);
					navEpochRef.current += 1;
					const prevSessionPath = sessionPathRef.current;
					sessionPathRef.current = sessionFile;
					setSelectedSessionPath(sessionFile);
					isNewSessionRef.current = !sessionFile;
					if (sessionFile) {
						localStorage.setItem(STORAGE_KEYS.lastSession, sessionFile);
					} else {
						localStorage.removeItem(STORAGE_KEYS.lastSession);
					}
					// Switch-away lifecycle: an idle previous channel is stopped
					// (its transcript lives in the JSONL; nothing to preserve).
					// A working or queued channel keeps running in the background.
					const prevChan = chanRef.current;
					const prevEntry = prevChan ? channelsRef.current.get(prevChan) : null;
					if (prevChan && prevEntry && !prevEntry.working && prevEntry.queue.length === 0) {
						channelsRef.current.delete(prevChan);
						syncWorkingPaths();
						void stop(prevChan).catch(() => {});
					}
					const c = `c${++chanSeqRef.current}`;
					spawnedChan = c;
					chanRef.current = c;
					setActiveChan(c);
					channelsRef.current.set(c, {
						sessionFile,
						workspace: ws,
						working: false,
						queue: [],
						queuePaused: false,
						pendingExtension: null,
					});
					syncWorkingPaths();
					// A fresh pi process starts with no run in flight; reset so a
					// mid-run session switch doesn't leave the working state stuck.
					setStreaming(false);
					setTextStreaming(false);
					setWorking(false);
					setAutoRetry(null);
					setAborting(false);
					setQueueFor([]);
					setQueuePausedFor(false);
					setEditingQueueId(null);
					extensionRequestRef.current = null;
					extensionRequestChanRef.current = null;
					setExtensionRequest(null);
					const startOpts = {
						forkOf: opts?.forkOf ?? null,
						sessionName: opts?.sessionName ?? null,
						systemPrompt: settings.systemPrompt || null,
						appendSystemPrompt: settings.appendSystemPrompt || null,
						tools: settings.customTools.length ? settings.customTools : null,
						excludedTools: settings.excludedTools.length ? settings.excludedTools : null,
						// Scoped model patterns for Ctrl+P cycling (/scoped-models).
						models: settings.scopedModels.length ? settings.scopedModels.join(",") : null,
					};
					// A session file can only be driven by ONE pi process (the
					// backend rejects a second channel opening the same JSONL).
					// Fall back to a fresh session instead so the window is
					// still usable while the other window owns the session.
					let effectiveSession = sessionFile;
					try {
						await start(ws, effectiveSession, startOpts, c);
					} catch (e) {
						if (effectiveSession && String(e).includes("already open in another window")) {
							localStorage.removeItem(STORAGE_KEYS.lastSession);
							navEpochRef.current += 1;
							sessionPathRef.current = null;
							setSelectedSessionPath(null);
							isNewSessionRef.current = true;
							const entry = channelsRef.current.get(c);
							if (entry) entry.sessionFile = null;
							syncWorkingPaths();
							toast(tRef.current.app.sessionBusy);
							effectiveSession = null;
							await start(ws, null, startOpts, c);
						} else {
							throw e;
						}
					}
					// The RPC pipe is live as soon as pi spawns — mark connected
					// before loading history so the composer/model picker are
					// Reconnecting to the SAME session (auto-resume after a pi
					// crash): keep the rendered transcript mounted. Tearing it
					// down here flips ChatArea to the empty path and back,
					// remounting every <Markdown> — which replays the whole
					// conversation's entrance animation (reads as "the entire
					// answer rendered again"). loadHistory reuses the rendered
					// message identities instead (reuseRenderedMessages).
					const sameSessionResume =
						effectiveSession !== null &&
						prevSessionPath !== null &&
						sameSessionPath(effectiveSession, prevSessionPath);
					if (!sameSessionResume) {
						clearTranscript();
					}
					setConnected(true);
					// Context ring: refresh for the session being opened right
					// away. The init effect only reruns when the displayed channel
					// changes — and its own stats fetch trails the slow provider
					// probe, so without this the ring would show the previous
					// session's numbers (or nothing on first entry) until a run
					// settles.
					setStats(null);
					void refreshStats(false);
					autoConnectStateRef.current.failures = 0;
					piLastSpawnAtRef.current = Date.now();
					if (effectiveSession) {
						await loadHistory(effectiveSession).catch(() => {
							/* history is best-effort; the connection is already up */
						});
					}
					return true;
				} catch (e) {
					const msg = String(e);
					// Drop the dead channel entry so it can't be re-attached or
					// counted against the concurrency cap later, and clear active
					// pointers if this attempt is still the current channel.
					if (spawnedChan) {
						channelsRef.current.delete(spawnedChan);
						syncWorkingPaths();
						if (chanRef.current === spawnedChan) {
							chanRef.current = null;
							setActiveChan(null);
							setConnected(false);
							setStreaming(false);
							setTextStreaming(false);
							setWorking(false);
						}
					}
					if (msg.includes("workspace is not a directory:") && attemptedWs) {
						// Persisted workspace (or a stale session's project dir) was
						// deleted on disk — forget it and fall back cleanly instead of
						// showing an error banner and retrying the missing path forever.
						forgetWorkspace(attemptedWs);
						if (
							attemptedSession &&
							sessionPathRef.current &&
							sameSessionPath(sessionPathRef.current, attemptedSession)
						) {
							sessionPathRef.current = null;
							setSelectedSessionPath(null);
						}
						if (attemptedSession) {
							const last = localStorage.getItem(STORAGE_KEYS.lastSession);
							if (last && sameSessionPath(last, attemptedSession)) {
								localStorage.removeItem(STORAGE_KEYS.lastSession);
							}
						}
						autoConnectStateRef.current.failures = 0;
						setError(null);
						return false;
					}
					setError(msg);
					autoConnectStateRef.current.failures += 1;
					return false;
				} finally {
					setBusy(false);
				}
			})();
			connectInFlightRef.current = task;
			try {
				return await task;
			} finally {
				if (connectInFlightRef.current === task) {
					connectInFlightRef.current = null;
					// A connect arrived while this one was in flight: run it now.
					const pending = connectPendingRef.current;
					connectPendingRef.current = null;
					if (pending) {
						void connectRef.current?.(pending);
					}
				}
			}
		},
		[
			workspace,
			loadHistory,
			refreshStats,
			clearTranscript,
			settings.systemPrompt,
			settings.appendSystemPrompt,
			settings.customTools,
			settings.excludedTools,
			settings.scopedModels,
			sessions,
			toast,
			attachChannel,
			enforceChannelCapacity,
			syncWorkingPaths,
			forgetWorkspace,
			setQueueFor,
			setQueuePausedFor,
		],
	);

	connectRef.current = connect;

	// Back/forward: move through the session navigation history (connect
	// directly so the move itself is never recorded as a new entry).
	const navGo = useCallback(
		async (dir: -1 | 1) => {
			const target = stepNav(dir);
			if (!target) return;
			await connect({ sessionFile: target });
		},
		[connect, stepNav],
	);

	const disconnect = useCallback(async () => {
		// pi_stop can reject if the process already exited (crash, external
		// kill). disconnect must never throw — several callers fire-and-forget
		// it — so swallow the stop failure and still reset the local state.
		const c = chanRef.current;
		try {
			await stop(c);
		} catch {
			/* pi already dead; proceed with the local reset */
		}
		if (c) {
			channelsRef.current.delete(c);
			syncWorkingPaths();
		}
		chanRef.current = null;
		setActiveChan(null);
		setConnected(false);
		setStreaming(false);
		setTextStreaming(false);
		setWorking(false);
		setAutoRetry(null);
		setPendingSession(null);
		setAborting(false);
		extensionRequestRef.current = null;
		extensionRequestChanRef.current = null;
		setExtensionRequest(null);
		// The queue belongs to the running session; drop it on disconnect.
		queuedRef.current = [];
		setQueuedMessages([]);
		setEditingQueueId(null);
		setQueuePaused(false);
	}, [syncWorkingPaths]);

	const pickWorkspace = useCallback(async () => {
		const ws = await openWorkspace();
		if (!ws) return;
		setWorkspace(ws);
		if (connected) {
			void (async () => {
				clearTranscript();
				await connect({ sessionFile: null, workspace: ws });
			})();
		} else if (busy) {
			// A connect is already in flight; don't silently drop the pick.
			toast(t.chat.busyToast);
		} else {
			void connect({ sessionFile: null, workspace: ws });
		}
	}, [connected, busy, connect, toast, t, clearTranscript]);

	const selectWorkspace = useCallback(
		(ws: string) => {
			setWorkspace(ws);
			if (connected) {
				// Switching the workspace mid-session restarts into a fresh
				// task in the new workspace, so the session always belongs to
				// the directory shown in the composer picker.
				void (async () => {
					clearTranscript();
					await connect({ sessionFile: null, workspace: ws });
				})();
			} else if (busy) {
				toast(t.chat.busyToast);
			} else {
				void connect({ sessionFile: null, workspace: ws });
			}
		},
		[connected, busy, connect, toast, t, clearTranscript],
	);

	// Workspaces shown in the composer picker: recent picks first, then any
	// project dirs discovered from existing sessions. The no-project directory
	// is excluded — it is a mode, not a project.
	const workspaces = useMemo(
		() => collectProjectWorkspaces(recentWorkspaces, sessions, noProjectDirCached()),
		[recentWorkspaces, sessions],
	);

	const newTask = useCallback(async () => {
		// Already on a fresh task (no session file yet): nothing to reset —
		// clicking again just disconnects and re-runs the workspace dialog.
		// Hint instead of tearing down the blank task.
		if (!sessionPathRef.current && !pendingSession) {
			toast(t.app.alreadyNewTask);
			return;
		}
		await disconnect();
		clearTranscript();
		await connect({ sessionFile: null });
	}, [connect, disconnect, pendingSession, toast, t, clearTranscript]);

	// New task pinned to a specific project dir (sidebar project "+"). Same
	// fresh-task guard as newTask, but only when we're already on a blank
	// task in that same workspace.
	const newTaskInProject = useCallback(
		(ws: string) => {
			if (!sessionPathRef.current && !pendingSession && workspace === ws) {
				toast(t.app.alreadyNewTask);
				return;
			}
			// Expand the group so the pending session row is visible.
			setExpandedProjects((prev) => new Set(prev).add(ws));
			setWorkspace(ws);
			void (async () => {
				await disconnect();
				clearTranscript();
				await connect({ sessionFile: null, workspace: ws });
			})();
		},
		[
			connect,
			disconnect,
			pendingSession,
			workspace,
			toast,
			t,
			clearTranscript,
			setExpandedProjects,
		],
	);

	// "不在项目中工作": a fresh task in the backend-owned scratch directory.
	// The directory is a real cwd (so the whole connect/pi pipeline works
	// unchanged) but it is never treated as a project: it stays out of the
	// recent list, the picker and every project-scoped setting.
	const startNoProject = useCallback(() => {
		void (async () => {
			const dir = noProjectDirCached() ?? (await loadNoProjectDir());
			if (!dir) return;
			if (!sessionPathRef.current && !pendingSession && isNoProjectPath(workspace)) {
				toast(t.app.alreadyNewTask);
				return;
			}
			// The 任务 section starts collapsed; opening a task there expands it.
			setExpandedProjects((prev) => new Set(prev).add(TASKS_KEY));
			// connect() takes the target as an argument but does not publish it as
			// the window's workspace — selectWorkspace/pickWorkspace do that. Set it
			// here too, otherwise the composer chip keeps naming the old project.
			setWorkspace(dir);
			await disconnect();
			clearTranscript();
			await connect({ sessionFile: null, workspace: dir });
		})();
	}, [
		connect,
		disconnect,
		pendingSession,
		workspace,
		toast,
		t,
		clearTranscript,
		setExpandedProjects,
		setWorkspace,
	]);

	// "创建项目": a folder plus an optional display name. The name is a rename
	// overlay on the path (see project-store); creating switches to it, which
	// is what makes it show up as a project in the sidebar.
	const handleCreateProject = useCallback(
		({ path, name }: { path: string; name: string }) => {
			setProjectName(path, name.trim() || null);
			closeCreateProject();
			selectWorkspace(path);
		},
		[closeCreateProject, selectWorkspace],
	);

	const handleRenameProject = useCallback(
		(path: string) => {
			setRenameState({
				title: t.sidebar.renameProject,
				initial: projectDisplayName(path),
				project: path,
			});
		},
		[setRenameState, t],
	);

	const openSession = useCallback(
		async (session: PiSessionInfo) => {
			// An automation session that is still running cannot be attached.
			if (getAutomationBadge(automationBadges, session.path)?.running) {
				toast(t.automations.runningToast);
				return;
			}
			pushNav(session.path);
			await connect({ sessionFile: session.path });
		},
		[connect, pushNav, automationBadges, toast, t],
	);

	// The automations panel only knows the session file path (it may come from
	// a run record of a session this window has never displayed).
	const openSessionByPath = useCallback(
		(path: string) => {
			const badge = getAutomationBadge(automationBadges, path);
			if (badge?.running) {
				toast(t.automations.runningToast);
				return;
			}
			const session = sessions.find((s) => sameSessionPath(s.path, path));
			if (session) {
				void openSession(session);
			} else {
				void connect({ sessionFile: path });
			}
		},
		[automationBadges, sessions, openSession, connect, toast, t],
	);

	// init effect when connected
	const [modelsLoading, setModelsLoading] = useState(false);
	useEffect(() => {
		if (!connected) return;
		let cancelled = false;
		const init = async () => {
			setModelsLoading(true);
			// Model discovery probes every configured provider and can take
			// tens of seconds on a cold start — retry a few times before
			// giving up so the model picker is never stuck empty.
			let list: ModelEntry[] = [];
			for (let attempt = 0; attempt < 3; attempt++) {
				try {
					const resp = await handleResponse({ type: "get_available_models" });
					if (cancelled) return;
					const data = resp.data as
						| {
								models?: (ModelEntry & { thinkingLevels?: string[] })[];
						  }
						| undefined;
					list = (data?.models ?? []).map((m) => ({
						provider: m.provider,
						id: m.id,
						name: m.name,
						thinkingLevels: m.thinkingLevels,
						contextWindow: m.contextWindow,
						maxTokens: m.maxTokens,
						reasoning: m.reasoning,
						input: m.input,
					}));
					break;
				} catch (e) {
					if (attempt === 2) {
						setError(String(e));
						break;
					}
					await new Promise((r) => setTimeout(r, 3000));
				}
			}
			if (cancelled) return;
			setModels(list);
			setModelsLoading(false);
			const isFreshTask = isNewSessionRef.current;
			let stateThinkingLevel: string | undefined;
			let syncedFreshModel = false;
			try {
				const stateResp = await handleResponse({ type: "get_state" });
				if (cancelled) return;
				const stateData = stateResp.data as
					| {
							model?: ModelEntry | null;
							thinkingLevel?: string;
					  }
					| undefined;
				stateThinkingLevel = stateData?.thinkingLevel;
				const current = stateData?.model;
				const currentKey = current ? `${current.provider}/${current.id}` : "";
				const preferredModel = modelRef.current;

				if (
					isFreshTask &&
					preferredModel &&
					list.some((m) => `${m.provider}/${m.id}` === preferredModel)
				) {
					if (currentKey !== preferredModel) {
						const slash = preferredModel.indexOf("/");
						const provider = slash >= 0 ? preferredModel.slice(0, slash) : "";
						const modelId = slash >= 0 ? preferredModel.slice(slash + 1) : preferredModel;
						try {
							await handleResponse({
								type: "set_model",
								provider,
								modelId,
								persist: false,
							});
							if (cancelled) return;
							syncedFreshModel = true;
						} catch {
							if (cancelled) return;
							if (current) setModel(currentKey);
						}
					}
				} else if (current) {
					// pi's actual session model wins over any stale local value.
					setModel(currentKey);
				} else if (list.length > 0) {
					// Fall back to the persisted choice, but only when it still
					// exists in the available models; otherwise pick the first.
					setModel((prev) => {
						if (prev && list.some((m) => `${m.provider}/${m.id}` === prev)) {
							return prev;
						}
						return `${list[0].provider}/${list[0].id}`;
					});
				}
				if (!isFreshTask && stateThinkingLevel) setThinkingLevel(stateThinkingLevel);
				// Push the app's permission gate to every (re)connected channel —
				// a fresh sidecar session always starts at fullAccess.
				void send(
					{ type: "set_permission_mode", mode: permissionModeRef.current },
					undefined,
					chanRef.current,
				).catch(() => {});
			} catch (e) {
				setError(String(e));
			}
			try {
				const thinkingResp = await handleResponse({
					type: "get_available_thinking_levels",
				});
				if (cancelled) return;
				const levels = (thinkingResp.data as { levels?: string[] } | undefined)?.levels ?? [];
				// Always overwrite (even with an empty / off-only list) so levels
				// from a previously displayed channel or model never linger.
				setThinkingLevels(levels);
				if (isFreshTask) {
					const preferredThinking = thinkingLevelRef.current;
					if (levels.length > 0 && preferredThinking && levels.includes(preferredThinking)) {
						if (syncedFreshModel || stateThinkingLevel !== preferredThinking) {
							void send(
								{ type: "set_thinking_level", level: preferredThinking, persist: false },
								undefined,
								chanRef.current,
							).catch(() => {});
						}
					} else if (stateThinkingLevel && (!levels.length || levels.includes(stateThinkingLevel))) {
						setThinkingLevel(stateThinkingLevel);
					} else if (levels.length > 0) {
						setThinkingLevel(levels[0]);
					}
				} else if (levels.length) {
					setThinkingLevel((prev) => (levels.includes(prev) ? prev : levels[0]));
				}
			} catch {
				/* older pi */
			}
			try {
				const statsResp = await handleResponse({ type: "get_session_stats" });
				if (!cancelled) {
					const loaded = statsResp.data as SessionStats;
					const tk = loaded.tokens;
					if (tk) {
						const totalPrompt = tk.input + tk.cacheRead + (tk.cacheWrite ?? 0);
						if (totalPrompt > 0) {
							loaded.perf = {
								...(loaded.perf ?? {}),
								cacheHitRate: (tk.cacheRead / totalPrompt) * 100,
							};
						}
					}
					setStats(loaded);
				}
			} catch {
				/* older pi */
			}
			try {
				// Best-effort auto-retry toggle (transient errors).
				await send(
					{
						type: "set_auto_retry",
						enabled: settingsRef.current.autoRetryOnFailure,
					},
					undefined,
					chanRef.current,
				);
			} catch {
				/* older pi */
			}
			try {
				// Queue delivery modes + auto-compaction (TUI /settings).
				await send(
					{ type: "set_steering_mode", mode: settingsRef.current.steeringMode },
					undefined,
					chanRef.current,
				);
				await send(
					{ type: "set_follow_up_mode", mode: settingsRef.current.followUpMode },
					undefined,
					chanRef.current,
				);
				await send(
					{ type: "set_auto_compaction", enabled: settingsRef.current.autoCompaction },
					undefined,
					chanRef.current,
				);
			} catch {
				/* older pi */
			}
			try {
				// Slash commands (extension commands, prompt templates, skills).
				const cmdResp = await handleResponse({ type: "get_commands" });
				if (!cancelled) {
					setCommands((cmdResp.data as { commands?: PiCommand[] } | undefined)?.commands ?? []);
				}
			} catch {
				/* older pi */
			}
		};
		void init();
		return () => {
			cancelled = true;
		};
		// Re-run per displayed channel: each concurrent session is its own pi
		// process with its own model list, thinking levels, stats and settings.
	}, [connected, activeChan, handleResponse, setModel, setThinkingLevel]);

	// ---- actions ----
	// Re-read the active model's real thinking levels + clamped level from pi.
	// Each model supports a different set (non-reasoning models: off only), and
	// pi clamps the session level on set_model, so this must follow every switch.
	const refreshThinkingState = useCallback(async () => {
		try {
			const [thinkingResp, stateResp] = await Promise.all([
				handleResponse({ type: "get_available_thinking_levels" }),
				handleResponse({ type: "get_state" }),
			]);
			const levels = (thinkingResp.data as { levels?: string[] } | undefined)?.levels ?? [];
			const activeLevel = (stateResp.data as { thinkingLevel?: string } | undefined)
				?.thinkingLevel;
			setThinkingLevels(levels);
			if (activeLevel) {
				setThinkingLevel(activeLevel);
			} else if (levels.length > 0) {
				setThinkingLevel((prev) => (levels.includes(prev) ? prev : levels[0]));
			}
		} catch {
			/* older pi */
		}
	}, [handleResponse, setThinkingLevel]);

	const changeModel = useCallback(
		async (value: string) => {
			const slash = value.indexOf("/");
			const provider = value.slice(0, slash);
			const modelId = value.slice(slash + 1);
			setModel(value);
			try {
				// Wait for the switch to settle before refetching stats: pi can
				// answer a get_session_stats sent after set_model BEFORE the new
				// model is applied, which would leave the context ring showing
				// the old model's window.
				await handleResponse({ type: "set_model", provider, modelId });
				void refreshStats(false);
				void refreshThinkingState();
			} catch (e) {
				setError(String(e));
			}
		},
		[handleResponse, refreshStats, refreshThinkingState, setModel],
	);

	const changeThinkingLevel = useCallback(async (level: string) => {
		setThinkingLevel(level);
		try {
			await send({ type: "set_thinking_level", level }, undefined, chanRef.current);
		} catch (e) {
			setError(String(e));
		}
	}, [setThinkingLevel]);

	// Switch the tool-call permission gate. Persisted app-wide and pushed to
	// the live channel immediately; a (re)connecting channel picks the mode up
	// from the connect effect, so freshly opened sessions start gated too.
	const changePermissionMode = useCallback(
		async (mode: PermissionMode) => {
			setPermissionMode(mode);
			try {
				await send({ type: "set_permission_mode", mode }, undefined, chanRef.current);
			} catch (e) {
				setError(String(e));
			}
		},
		[setPermissionMode],
	);

	// Cycle to the next available model (TUI Ctrl+P). The RPC command only
	// cycles forward; the response carries the new model (or null when there
	// is only one model in scope).
	const cycleModel = useCallback(async () => {
		if (!connected) return;
		try {
			const r = await handleResponse({ type: "cycle_model" });
			const data = r.data as { model?: ModelEntry | null } | undefined;
			if (data?.model) {
				setModel(`${data.model.provider}/${data.model.id}`);
				// cycle_model already resolved, so the new model is applied —
				// safe to refetch the context window right away.
				void refreshStats(false);
				void refreshThinkingState();
			}
		} catch (e) {
			setError(String(e));
		}
	}, [connected, handleResponse, refreshStats, refreshThinkingState, setModel]);

	// Cycle to the next thinking level (TUI Shift+Tab).
	const cycleThinkingLevel = useCallback(async () => {
		if (!connected) return;
		try {
			const r = await handleResponse({ type: "cycle_thinking_level" });
			const data = r.data as { level?: string } | null | undefined;
			if (data?.level) setThinkingLevel(data.level);
		} catch (e) {
			setError(String(e));
		}
	}, [connected, handleResponse, setError, setThinkingLevel]);

	/** Committed transcript + the in-flight message: what the user sees (copy /
	 *  export paths read this, everything else keeps the two apart). */
	const exportSession = useCallback(
		async (format: "markdown" | "jsonl") => {
			const path = sessionPathRef.current;
			if (!path) return;
			const markdown =
				format === "markdown"
					? getTranscript().map(chatMessageToMarkdown).filter(Boolean).join("\n\n")
					: null;
			try {
				const result = await exportChat(path, markdown, format);
				if (result.ok && !result.canceled) {
					toast(t.chat.exportDone);
				} else if (result.error) {
					setError(result.error);
				}
			} catch (e) {
				setError(String(e));
			}
		},
		[getTranscript, t, toast],
	);

	const exportSessionHtml = useCallback(async () => {
		const path = sessionPathRef.current;
		if (!path) return;
		try {
			const result = await exportHtml(path);
			if (result.ok && !result.canceled) {
				toast(t.chat.exportDone);
			} else if (result.error) {
				setError(result.error);
			}
		} catch (e) {
			setError(String(e));
		}
	}, [t, toast]);

	// Direct shell command (TUI `!cmd` / `!!cmd`): executed via the RPC
	// `bash` command; output streams into a chat card and (for `!`) is
	// included in the next prompt's context. `!!` hides it from context.
	const runBash = useCallback(
		async (command: string, excludeFromContext: boolean) => {
			setError(null);
			const c = chanRef.current;
			if (!c) return;
			const id = `gui-bash-${nextId++}`;
			const messageId = nextId++;
			setMessages((prev) => [
				...prev,
				{
					id: messageId,
					role: "tool",
					blocks: [
						{
							kind: "tool",
							name: "bash",
							args: `$ ${command}\n`,
							result: true,
						},
					],
					streaming: true,
				},
			]);
			activeBashRef.current = { id, messageId };
			runEpochRef.current += 1;
			setChanWorking(c, true);
			try {
				const r = await handleResponse(
					{
						type: "bash",
						command,
						excludeFromContext,
					},
					{ id, chan: c },
				);
				// The user may have switched away while the command ran: the
				// result card belongs to the session it was started in.
				if (chanRef.current !== c) return;
				const data = r.data as
					| {
							output?: string;
							exitCode?: number;
							truncated?: boolean;
							cancelled?: boolean;
					  }
					| undefined;
				const output = data?.output ?? "";
				const exitCode = data?.exitCode;
				const suffix = data?.truncated
					? "\n… (output truncated)"
					: exitCode !== undefined && exitCode !== 0
						? `\n[exit ${exitCode}]`
						: "";
				setMessages((prev) =>
					prev.map((m) =>
						m.id === messageId
							? {
									...m,
									streaming: false,
									blocks: [
											{
												kind: "tool",
												name: "bash",
												args: `$ ${command}\n\n${output}${suffix}`,
												result: true,
												// A missing exitCode means the field wasn't in the
												// response (older pi) — not a failure.
												error: exitCode != null && exitCode !== 0 ? true : undefined,
											},
									],
								}
							: m,
					),
				);
			} catch (e) {
				if (chanRef.current !== c) return;
				setMessages((prev) =>
					prev.map((m) =>
						m.id === messageId
							? { ...m, streaming: false, error: buildLlmUiError(String(e), Date.now()) }
							: m,
					),
				);
				setError(String(e));
			} finally {
				if (activeBashRef.current?.messageId === messageId) {
					activeBashRef.current = null;
				}
				setChanWorking(c, false);
			}
		},
		[handleResponse, setChanWorking, setMessages],
	);

	const submit = useCallback(
		async (
			text: string,
			attachments: Attachment[],
			behavior: SendBehavior,
			editingQueueIdArg?: string | null,
		): Promise<boolean> => {
			if (!text.trim() && attachments.length === 0) return false;

			// Editing a queued message: save the draft back into the queue.
			if (editingQueueIdArg) {
				const next = queuedRef.current.map((m) =>
					m.id === editingQueueIdArg ? { ...m, text, attachments } : m,
				);
				setQueueFor(next);
				setEditingQueueId(null);
				setQueuePausedFor(false);
				return true;
			}

			// Allow composing as soon as a workspace is chosen: lazily spin up a
			// fresh session on the first send instead of forcing "New task".
			if (!connected) {
				if (!workspace) return false;
				const ok = await connect({ sessionFile: null });
				if (!ok) return false;
			}
			setError(null);

			const images = attachmentsToImages(attachments);
			const fullText = text + attachmentsToText(attachments);

			// Direct shell commands: `!cmd` runs and sends the output to the
			// model on the next prompt; `!!cmd` runs without sending it. These
			// don't need a provider API key, so they skip the key gate below.
			if (fullText.startsWith("!") && fullText.length > 1) {
				const excludeFromContext = fullText.startsWith("!!");
				const command = fullText.replace(/^!+/, "").trim();
				if (command) {
					await runBash(command, excludeFromContext);
					return true;
				}
			}

			// Provider API-key gate: ask inline before sending when missing.
			if (!(await ensureProviderKey())) return false;

			// While the agent is running, every message is queued locally
			// (editable, reorderable, send-now) and delivered one at a time —
			// steering between tool calls, follow-ups after the turn. A plain
			// "normal" send during a run follows the composer's active
			// send-during-run mode; pi rejects unqueued prompts mid-run, so a
			// direct `prompt` must never go out while the agent is busy.
			if (working) {
				const mode = behavior === "normal" ? sendDuringRun : behavior;
				if (mode === "steer" || mode === "followUp") {
					const item: QueuedChatMessage = {
						id: `queued-${Date.now()}-${Math.random().toString(36).slice(2)}`,
						text,
						attachments,
						mode,
					};
					setQueueFor([...queuedRef.current, item]);
					setQueuePausedFor(false);
					return true;
				}
			}

			const c = chanRef.current;
			if (!c) return false;
			setMessages((prev) => [
				...prev,
				{
					id: nextId++,
					role: "user",
					blocks: [{ kind: "text", text: fullText }],
					streaming: false,
					images: images.map(({ mimeType, data }) => ({ mimeType, data })),
				},
			]);
			runEpochRef.current += 1;
			setChanWorking(c, true);
			turnStartRef.current = Date.now();
			firstTokenRef.current = null;
			msgGenStartRef.current = null;
			totalGenTimeRef.current = 0;
			prevOutputTokensRef.current = statsRef.current?.tokens?.output ?? 0;

			// New task: show it in the sidebar immediately instead of waiting
			// for pi to flush the session file. discoverNewSession() promotes
			// this placeholder to the real entry once the file exists.
			const isNew = isNewSessionRef.current;
			// Capture the navigation epoch before sending: if the user switches
			// sessions while the prompt is in flight (or while discoverNewSession
			// polls), the epoch changes and the poll aborts instead of yanking
			// the selection back to this session.
			const navEpoch = navEpochRef.current;
			const title = text.trim().slice(0, 60) || (attachments[0]?.name ?? "New session");
			if (isNew && !sessionPathRef.current) {
				setPendingSession({
					path: `pending://${nextId++}`,
					name: title,
					project: workspace,
					noProject: isNoProjectPath(workspace),
					title,
					model: null,
					createdAt: Date.now(),
					messageCount: 0,
					mtimeMs: Date.now(),
					size: 0,
					pending: true,
				});
			}

			try {
				await send({ type: "prompt", message: fullText, images }, undefined, c);
				if (isNew) {
					isNewSessionRef.current = false;
					try {
						// The name lands in the file when pi processes this command;
						// the resulting session_info_changed event + the polling in
						// discoverNewSession() refresh the sidebar then. A refresh
						// right here would race ahead of pi and scan an empty dir.
						await send({ type: "set_session_name", name: title }, undefined, c);
					} catch {
						/* ignore */
					}
					void discoverNewSession(c, navEpoch);
				}
			} catch (e) {
				setChanWorking(c, false);
				// The user may have switched away while the prompt was in
				// flight — don't paint this session's failure onto the one
				// now being displayed.
				if (chanRef.current !== c) return true;
				setError(String(e));
				setMessages((prev) => {
					const next = [...prev];
					for (let i = next.length - 1; i >= 0; i--) {
						if (next[i].role === "user") {
							next[i] = { ...next[i], error: buildLlmUiError(String(e), Date.now()) };
							break;
						}
					}
					return next;
				});
				setPendingSession(null);
			}
			return true;
		},
		[
			connected,
			workspace,
			connect,
			discoverNewSession,
			ensureProviderKey,
			working,
			sendDuringRun,
			runBash,
			setQueueFor,
			setQueuePausedFor,
			setChanWorking,
			setMessages,
		],
	);

	const recallMessageRef = useRef<(msg: ChatMessage) => Promise<void>>(null);
	const recallMessage = useCallback(async (msg: ChatMessage) => {
		const fn = recallMessageRef.current;
		if (fn) await fn(msg);
	}, []);

	const abortWatchdogRef = useRef<number>(0);
	useEffect(() => {
		return () => {
			window.clearTimeout(abortWatchdogRef.current);
		};
	}, []);

	const abort = useCallback(async () => {
		const c = chanRef.current;
		if (!c) return;
		// After an interrupt, pause auto-delivery of the queue unless the
		// "continue after interrupt" setting is on.
		setQueuePausedFor(!settingsRef.current.continueQueuedAfterInterrupt);
		setAborting(true);
		// Best-effort: abort the run, any running bash command, and a pending
		// auto-retry delay — any of these can be the thing that's stuck.
		let alive = true;
		try {
			await send({ type: "abort" }, undefined, c);
		} catch {
			alive = false; // pi is already dead — the UI state is stuck
		}
		if (alive) {
			send({ type: "abort_bash" }, undefined, c).catch(() => {});
			send({ type: "abort_retry" }, undefined, c).catch(() => {});
		}
		// Watchdog: if pi hasn't settled shortly after the abort (hung network
		// request, unresponsive provider, unkillable bash), force-kill the
		// process and reconnect to the same session so the UI never stays
		// stuck in "running" with a dead stop button. The epoch guard makes
		// sure a run the user started after aborting is never killed by the
		// leftover watchdog.
		const epoch = runEpochRef.current;
		window.clearTimeout(abortWatchdogRef.current);
		abortWatchdogRef.current = window.setTimeout(() => {
			if (
				runEpochRef.current !== epoch ||
				chanRef.current !== c ||
				(!workingRef.current && !streamingRef.current)
			) {
				return;
			}
			void (async () => {
				const resume = sessionPathRef.current;
				try {
					await disconnect();
					await connect({ sessionFile: resume });
					toast(t.chat.forceStopped);
				} finally {
					setAborting(false);
				}
			})();
		}, 5000);
	}, [disconnect, connect, toast, t, setQueuePausedFor]);

	const compact = useCallback(
		async (customInstructions?: string) => {
			try {
				await send(
					{
						type: "compact",
						...(customInstructions ? { customInstructions } : {}),
					},
					undefined,
					chanRef.current,
				);
				toast(t.chat.compacting);
			} catch (e) {
				setError(String(e));
			}
		},
		[t, toast],
	);

	const copyConversation = useCallback(async (): Promise<boolean> => {
		const md = getTranscript().map(chatMessageToMarkdown).filter(Boolean).join("\n\n");
		if (!md) return false;
		try {
			await navigator.clipboard.writeText(md);
			return true;
		} catch {
			return false;
		}
	}, [getTranscript]);

	const copyMessage = useCallback((text: string) => {
		// The MessageActions button already writes to the clipboard
		// (navigator.clipboard) — this hook exists for telemetry / menu
		// wiring parity so future code (e.g. a toast on success) can plug
		// in without touching the renderer.
		void text;
	}, []);

	const recallMessageImpl = useCallback(
		async (msg: ChatMessage) => {
			// Compose the plain-text form of the recalled user message so we
			// can put it back in the composer — strip attachment metadata,
			// just keep the joined text blocks.
			const text = msg.blocks
				.filter((b): b is Extract<typeof b, { kind: "text" }> => b.kind === "text")
				.map((b) => b.text)
				.join("\n\n")
				.trim();
			// Trim the transcript back to before this user message (inclusive —
			// we drop the recalled message too, since it's no longer "sent").
			// If the agent is mid-run we abort first so it doesn't keep
			// producing output for a message we're throwing away.
			if (working || streaming) {
				try {
					await abort();
				} catch {
					// best effort — even if the abort fails, dropping the
					// local message still gives the user a clean composer.
				}
			}
			setMessages((prev) => {
				const idx = prev.findIndex((m) => m.id === msg.id);
				if (idx < 0) return prev;
				return prev.slice(0, idx);
			});
			if (text) setExternalDraft(text);
		},
		[working, streaming, abort, setMessages],
	);

	useEffect(() => {
		recallMessageRef.current = recallMessageImpl;
	}, [recallMessageImpl]);

	const retryLastUserMessage = useCallback(
		async (msg: ChatMessage) => {
			if (!connected) return;
			// The error card sits on the FAILED message (assistant that errored
			// mid-turn, or the user message whose send failed); the text to
			// resend is the user message that opened the turn.
			const text = retryTextFor(chatStore.getState().messages, msg);
			if (!text) return;
			await submit(text, [], "normal");
		},
		[connected, submit],
	);

	const renameSession = useCallback(
		async (name: string) => {
			if (!connected || !name.trim()) return;
			try {
				await send({ type: "set_session_name", name: name.trim() }, undefined, chanRef.current);
				await refreshSessions();
			} catch (e) {
				setError(String(e));
			}
		},
		[connected, refreshSessions],
	);

	const renameSessionByPath = useCallback(
		async (path: string, name: string) => {
			const trimmed = name.trim();
			if (!trimmed) return;
			let targetChan: string | null = null;
			if (
				connected &&
				sessionPathRef.current != null &&
				sameSessionPath(sessionPathRef.current, path)
			) {
				targetChan = chanRef.current;
			} else {
				for (const [c, entry] of channelsRef.current) {
					if (entry.sessionFile && sameSessionPath(entry.sessionFile, path)) {
						targetChan = c;
						break;
					}
				}
			}
			if (!targetChan) {
				throw new Error("Session is not active");
			}
			try {
				await send({ type: "set_session_name", name: trimmed }, undefined, targetChan);
				await refreshSessions();
			} catch (e) {
				setError(String(e));
				throw e;
			}
		},
		[connected, refreshSessions],
	);


	// ---- session lifecycle actions (archive / delete / purge / move / compact) ----
	// Lifted into useSessionActions: these are pure functions of which sessions
	// exist plus the connect/disconnect/refresh primitives, and were ~340 lines of
	// near-identical confirm-then-act-then-refresh callbacks interleaved with the
	// streaming machinery.
	const stopChannelsForPaths = useCallback(
		async (paths: string[]) => {
			if (paths.length === 0) return;
			const toStop: string[] = [];
			for (const [c, entry] of channelsRef.current.entries()) {
				if (entry.sessionFile && paths.some((p) => sameSessionPath(entry.sessionFile!, p))) {
					toStop.push(c);
				}
			}
			for (const c of toStop) {
				channelsRef.current.delete(c);
				try {
					await stop(c);
				} catch {
					/* already stopped */
				}
			}
			if (toStop.length > 0) syncWorkingPaths();
		},
		[syncWorkingPaths],
	);

	const {
		archiveCurrent,
		archiveSessionByPath,
		deleteCurrent,
		handleRestore,
		handlePurge,
		handlePurgeAll,
		handlePurgeProject,
		handleMoveSession,
		handleCompactImages,
		handleCompactArchived,
		handleDeleteProject,
		handleRevealProject,
		openArchivedPreview,
		exportArchivedPreview,
	} = useSessionActions({
		t,
		workspace,
		sessions,
		archived,
		sessionPathRef,
		stopChannelsForPaths,
		disconnect,
		connect,
		refreshSessions,
		toast,
		setError,
		clearTranscript,
		confirm: (state) => setConfirmState(state),
		archivedPreview,
		setArchivedPreview,
		onForgetWorkspace: forgetWorkspace,
	});

	const togglePinSession = useCallback((path: string) => {
		setPinnedSessions((prev) =>
			prev.includes(path) ? prev.filter((p) => p !== path) : [path, ...prev],
		);
	}, [setPinnedSessions]);

	const toggleProjectPin = useCallback(
		(path: string) => {
			setPinnedProjects((prev) =>
				prev.includes(path) ? prev.filter((p) => p !== path) : [path, ...prev],
			);
		},
		[setPinnedProjects],
	);

	// Deleting a project archives its sessions; drop the pin so the pinned
	// section doesn't keep a stale entry pointing at the removed folder.
	const deleteProjectAndUnpin = useCallback(
		(path: string) => {
			setPinnedProjects((prev) => prev.filter((p) => !sameSessionPath(p, path)));
			handleDeleteProject(path);
		},
		[handleDeleteProject, setPinnedProjects],
	);


	const revealCurrent = useCallback(async () => {
		const path = sessionPathRef.current;
		if (!path) return;
		try {
			await revealSession(path);
		} catch (e) {
			setError(String(e));
		}
	}, []);


	const handleExtensionRespond = useCallback(
		async (id: string, payload: Record<string, unknown>) => {
			// The response must go back to the channel that asked for it —
			// normally the displayed one, but a parked background request
			// answered after switching belongs to its own channel.
			const target = extensionRequestChanRef.current ?? chanRef.current;
			extensionRequestRef.current = null;
			extensionRequestChanRef.current = null;
			setExtensionRequest(null);
			const entry = target ? channelsRef.current.get(target) : null;
			if (entry && entry.pendingExtension?.id === id) entry.pendingExtension = null;
			try {
				await send({ type: "extension_ui_response", id, ...payload }, undefined, target);
			} catch (e) {
				setError(String(e));
			}
		},
		[],
	);

	// Writes an automation the agent proposed, once the user confirms the
	// dialog. Same command as the Automations panel, so validation and the
	// `automation://changed` event stay in one place.
	const createAutomationFromAgent = useCallback(
		async (input: AutomationInput): Promise<Record<string, unknown>> => {
			try {
				const automation = await automationUpsert(input);
				toast(t.automations.agentCreated.replace("{title}", automation.title));
				return { confirmed: true, automationId: automation.id, title: automation.title };
			} catch (e) {
				toast(upsertErrorMessage(String(e), t));
				return { confirmed: false, error: String(e) };
			}
		},
		[toast, t],
	);

	const handleForkFromMessage = useCallback(
		async (entryId: string) => {
			try {
				await handleResponse({ type: "fork", entryId });
				const state = await handleResponse({ type: "get_state" });
				const sessionFile = (state.data as { sessionFile?: string | null } | undefined)
					?.sessionFile;
				clearTranscript();
				setStreaming(false);
				setTextStreaming(false);
				setWorking(false);
				setAutoRetry(null);
				await refreshSessions();
				if (sessionFile) {
					sessionPathRef.current = sessionFile;
					setSelectedSessionPath(sessionFile);
					localStorage.setItem(STORAGE_KEYS.lastSession, sessionFile);
					const forkedChan = chanRef.current ? channelsRef.current.get(chanRef.current) : null;
					if (forkedChan) {
						forkedChan.sessionFile = sessionFile;
						syncWorkingPaths();
					}
					await loadHistory(sessionFile);
				}
				toast(t.chat.forked);
			} catch (e) {
				setError(String(e));
			}
		},
		[handleResponse, refreshSessions, loadHistory, toast, t, clearTranscript, syncWorkingPaths],
	);

	// 消息分叉（轮次末尾 assistant）：pi 的 fork RPC 固定 position:"before"、
	// 只接受 user 条目，对 assistant 条目必报 "Invalid entry ID"。改由宿主侧
	// pi_fork_session 落盘新会话文件（含该条目），再 switch_session 切换。
	const handleForkAtEntry = useCallback(
		async (entryId?: string | null) => {
			const from = sessionPathRef.current;
			if (!from) return;
			try {
				const res = await forkSessionAt(from, entryId);
				await send(
					{ type: "switch_session", sessionPath: res.sessionFile },
					undefined,
					chanRef.current,
				);
				clearTranscript();
				setStreaming(false);
				setTextStreaming(false);
				setWorking(false);
				setAutoRetry(null);
				sessionPathRef.current = res.sessionFile;
				setSelectedSessionPath(res.sessionFile);
				localStorage.setItem(STORAGE_KEYS.lastSession, res.sessionFile);
				// channel 条目的 sessionFile 必须同步：re-attach/并发容量/重复打开
				// 检查都读这里——漏掉会让侧栏点击新会话时误判"无人占用"，试图再开
				// 一个 pi 进程 resume 同一文件而被后端拒绝（表现为点击无反应）。
				const forkedChan = chanRef.current ? channelsRef.current.get(chanRef.current) : null;
				if (forkedChan) {
					forkedChan.sessionFile = res.sessionFile;
					syncWorkingPaths();
				}
				await refreshSessions();
				await loadHistory(res.sessionFile);
				toast(t.chat.forked);
			} catch (e) {
				setError(String(e));
			}
		},
		[refreshSessions, loadHistory, toast, t, clearTranscript, syncWorkingPaths],
	);

	const handleForkMessage = useCallback(() => handleForkAtEntry(null), [handleForkAtEntry]);

	// ---- /tree: build the session tree from the JSONL file and open the
	// navigator. The RPC get_tree is not used: pi serializes the tree as one
	// deeply nested JSON line (thousands of levels for long sessions), which
	// serde_json refuses to parse beyond 128 levels and the webview IPC would
	// choke on anyway. Reading the file directly is fast and immune to the
	// pi process state (the leaf marker falls back to the last entry).
	const openTree = useCallback(async () => {
		const path = sessionPathRef.current;
		if (!path) {
			setError(t.tree.unavailable);
			return;
		}
		try {
			setTreeData((await readTree(path)) as PiTreeData);
			setTreeOpen(true);
		} catch (e) {
			setError(String(e));
		}
	}, [t, setTreeData, setTreeOpen, setError]);

	// ---- /session: fetch details for the info dialog ----
	const openSessionInfo = useCallback(async () => {
		if (!connected) return;
		try {
			const [stateResp, statsResp] = await Promise.all([
				handleResponse({ type: "get_state" }),
				handleResponse({ type: "get_session_stats" }).catch(() => null),
			]);
			setSessionInfoData({
				state: (stateResp.data as Record<string, unknown>) ?? {},
				stats: (statsResp?.data as SessionStats) ?? null,
			});
			setSessionInfoOpen(true);
		} catch (e) {
			setError(String(e));
		}
	}, [connected, handleResponse, setSessionInfoData, setSessionInfoOpen, setError]);

	// ---- /share: upload the session as a private GitHub gist ----
	const share = useCallback(async () => {
		const path = sessionPathRef.current;
		if (!path) return;
		try {
			const url = await shareSession(path);
			setShareUrl(url);
		} catch (e) {
			setError(String(e));
		}
	}, [setShareUrl, setError]);

	// ---- /import: import a JSONL session file ----
	const importSessionCmd = useCallback(async () => {
		try {
			const path = await importSession();
			if (!path) return;
			await refreshSessions();
			toast(t.chat.imported);
			await connect({ sessionFile: path });
		} catch (e) {
			setError(String(e));
		}
	}, [refreshSessions, connect, toast, t]);

	const handleSearchSelect = useCallback(
		async (path: string) => {
			pushNav(path);
			const s = sessions.find((x) => sameSessionPath(x.path, path));
			await connect({ sessionFile: s?.path ?? path });
		},
		[connect, sessions, pushNav],
	);

	// ---- /reload: restart pi so extensions/skills/prompts/themes reload ----
	const reload = useCallback(async () => {
		if (busy) {
			toast(t.chat.busyToast);
			return;
		}
		const resume = sessionPathRef.current;
		await disconnect();
		clearTranscript();
		await connect({ sessionFile: resume });
		toast(t.chat.reloaded);
	}, [busy, disconnect, connect, toast, t, clearTranscript]);

	// Custom providers live in models.json, which pi reads at process start —
	// the running session's model catalog is a snapshot that only a reconnect
	// refreshes. Reload silently when idle; never interrupt a running agent.
	const handleCustomProvidersChanged = useCallback(() => {
		if (!connected) return;
		if (streaming || working) {
			toast(t.settings.providerSavedNeedsReload);
			return;
		}
		void reload();
	}, [connected, streaming, working, reload, toast, t]);

	const handleCheckoutBranch = useCallback(
		async (name: string) => {
			if (!workspace) return;
			try {
				setGitState(await gitCheckoutBranch(workspace, name));
			} catch (e) {
				setError(String(e));
			}
		},
		[workspace],
	);

	const handleCreateBranch = useCallback(
		async (name: string) => {
			if (!workspace) return;
			try {
				setGitState(await gitCreateBranch(workspace, name));
				toast(t.chat.forked);
			} catch (e) {
				setError(String(e));
			}
		},
		[workspace, t, toast],
	);

	const focusComposer = useCallback(() => {
		if (connected) setComposerFocusRequest((n) => n + 1);
	}, [connected]);

	const toggleSidebar = useCallback(() => setSidebarCollapsed((v) => !v), [setSidebarCollapsed]);

	// Native system menu commands (macOS menu bar) forwarded from Rust.
	useEffect(() => {
		const unlisten = listen<string>("menu://command", (e) => {
			switch (e.payload) {
				case "about":
					openSettings("about");
					break;
				case "check-updates":
					openSettings("about");
					void handleCheckUpdates();
					break;
				case "session-info":
					void openSessionInfo();
					break;
				case "tree":
					void openTree();
					break;
				case "toggle-sidebar":
					toggleSidebar();
					break;
			}
		});
		return () => {
			void unlisten.then((f) => f());
		};
	}, [handleCheckUpdates, openSettings, openSessionInfo, openTree, toggleSidebar]);

	// Deep links: "#settings" / "#search" open the matching surface on mount.
	useEffect(() => {
		const hash = window.location.hash;
		if (hash === "#settings") openSettings();
		if (hash === "#search") setSearchOpen(true);
	}, [openSettings, setSearchOpen]);

	// Auto-connect / auto-resume with exponential backoff.
	useEffect(() => {
		if (connected || busy || !workspace) return;
		const st = autoConnectStateRef.current;
		const backoff = st.failures === 0 ? 0 : Math.min(30000, 3000 * 2 ** (st.failures - 1));
		const last = localStorage.getItem(STORAGE_KEYS.lastSession);
		const target = sessionPathRef.current ?? last;
		const timer = setTimeout(() => {
			void connect({ sessionFile: target });
		}, 300 + backoff);
		return () => clearTimeout(timer);
	}, [connected, busy, workspace, connect]);

	const { startResize } = useAppShortcuts({
		anyOverlayOpen,
		connected,
		workingRef,
		abort,
		busy,
		t,
		toast,
		setError,
		toggleSearch,
		toggleSettings,
		newTask,
		navGo,
		focusComposer,
		archiveCurrent,
		cycleModel,
		sidebarWidth,
		setSidebarWidth,
	});

	const openSessionDir = useCallback(async () => {
		try {
			await revealDir(sessionDirRef.current);
		} catch {
			/* ignore */
		}
	}, []);

	// Compute session dir label from the first session's parent, fallback to default.
	const sessionDirRef = useRef("~/.pi/agent/sessions");
	useEffect(() => {
		if (sessions[0]) {
			const p = sessions[0].path.replace(/[\\/][^\\/]+\.jsonl$/, "");
			sessionDirRef.current = p;
		}
	}, [sessions]);

	const selectedSession = useMemo(() => {
		// Local copy: callback bodies (find predicates) lose the narrowing of
		// ref values.
		const current = sessionPathRef.current;
		return (
			sessions.find((s) => sameSessionPath(s.path, selectedSessionPath ?? "")) ??
			(current ? (sessions.find((s) => sameSessionPath(s.path, current)) ?? null) : null)
		);
	}, [sessions, selectedSessionPath]);

	// Merge the optimistic new-task placeholder into the sidebar list, and
	// treat it as the selected session until its real file is discovered.
	const sidebarSessions = useMemo<PiSessionInfo[]>(() => {
		if (!pendingSession) return sessions;
		return [pendingSession, ...sessions];
	}, [sessions, pendingSession]);
	const effectiveSelectedPath = selectedSessionPath ?? pendingSession?.path ?? null;
	// Sidebar spinners: every session with a run in flight — the displayed
	// one (even before pi has flushed its file, hence the pending path) plus
	// any background channels still working.
	const allWorkingPaths = useMemo(() => {
		const paths = new Set(workingPaths);
		if (working && effectiveSelectedPath) paths.add(effectiveSelectedPath);
		return [...paths];
	}, [workingPaths, working, effectiveSelectedPath]);

	const showTurnWait = working && !streaming && connected;

	// ---- stable action handlers for the memoized children ----
	// ChatArea and Sidebar are both memo()'d. An inline arrow in the JSX below
	// hands them a fresh prop identity on EVERY App render — including the
	// once-per-frame re-render a streamed delta causes (App keeps `stream` in
	// state precisely so `messages` stays identity-stable across a run; see the
	// StreamingState notes above). Unstable handlers here defeated that: the
	// whole chat subtree — Composer included — re-rendered per token. Every
	// function prop a memoized child receives is therefore a useCallback, and
	// every array/object prop is a useMemo.
	const extensionStatusList = useMemo(() => Object.values(extensionStatus), [extensionStatus]);
	const settingsProjects = useMemo(
		() =>
			Array.from(new Set(sessions.map((s) => s.project).filter((p): p is string => !!p))).sort(),
		[sessions],
	);
	const toggleProject = useCallback(
		(key: string) => {
			setExpandedProjects((prev) => {
				const next = new Set(prev);
				if (next.has(key)) next.delete(key);
				else next.add(key);
				return next;
			});
		},
		[setExpandedProjects],
	);
	const openCompactDialog = useCallback(() => setCompactOpen(true), [setCompactOpen]);
	const openHotkeysDialog = useCallback(() => setHotkeysOpen(true), [setHotkeysOpen]);
	const openSearchOverlay = useCallback(() => setSearchOpen(true), [setSearchOpen]);
	const openRenameDialog = useCallback(() => {
		setRenameState({ title: t.chat.rename, initial: selectedSession?.title ?? "" });
	}, [t.chat.rename, selectedSession, setRenameState]);
	const cancelQueueEdit = useCallback(() => setEditingQueueId(null), []);
	const consumeExternalDraft = useCallback(() => setExternalDraft(null), []);
	const handleQueueSendNow = useCallback((id: string) => void queueSendNow(id), [queueSendNow]);
	const handleQueueEdit = useCallback(
		(item: QueuedChatMessage) => queueEdit(item.id),
		[queueEdit],
	);
	const handleQueueDelete = useCallback((id: string) => queueDelete(id), [queueDelete]);
	const handleQueueReorder = useCallback(
		(activeId: string, overId: string) => queueReorder(activeId, overId),
		[queueReorder],
	);
	const handleNewTask = useCallback(() => void newTask(), [newTask]);
	const handleNavBack = useCallback(() => void navGo(-1), [navGo]);
	const handleNavForward = useCallback(() => void navGo(1), [navGo]);
	const handleForkMessageClick = useCallback(() => void handleForkMessage(), [handleForkMessage]);
	const handleCompactSession = useCallback(() => void compact(), [compact]);

	const sidebarEl = (
		<AnimatedSidebar
			side="left"
			variant="sidebar"
			collapsible="offcanvas"
			panelClassName="h-full bg-sidebar border-r-0"
		>
			<Sidebar
				t={t}
				lang={settings.language}
				sessions={sidebarSessions}
				selectedPath={effectiveSelectedPath}
				workingPaths={allWorkingPaths}
				expandedProjects={expandedProjects}
				sessionOrder={sessionOrder}
				onReorderSession={setSessionOrder}
				onToggleProject={toggleProject}
				onSetExpandedProjects={setExpandedProjects}
				onSelectSession={openSession}
				onBack={handleNavBack}
				onForward={handleNavForward}
				canGoBack={canGoBack}
				canGoForward={canGoForward}
				pinnedSessions={pinnedSessions}
				pinnedProjects={pinnedProjects}
				onTogglePin={togglePinSession}
				onToggleProjectPin={toggleProjectPin}
				onOpenAutomations={openAutomations}
				automationBadges={automationBadges}
				hasUpdateAvailable={Boolean(updateInfo?.available)}
				onArchiveSession={archiveSessionByPath}
				onNewTask={handleNewTask}
				onNewTaskInProject={newTaskInProject}
				onNewTaskNoProject={startNoProject}
				onCreateProject={openCreateProject}
				onOpenSettings={openSettings}
				onOpenSearch={openSearchOverlay}
				onMoveSession={handleMoveSession}
				onRenameSession={connected ? renameSessionByPath : undefined}
				onRenameProject={handleRenameProject}
				onRevealProject={handleRevealProject}
				onDeleteProject={deleteProjectAndUnpin}
				busy={busy}
				binError={binError}
			/>
		</AnimatedSidebar>
	);

	useLayoutEffect(() => {
		chatStore.setState({
			session: selectedSession,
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
			showContextUsage: settings.showContextUsage,
			modelsLoading,
			commands,
			extensionWidgets,
			extensionStatus: extensionStatusList,
			externalDraft,
			jumpMessageId,
		});
	}, [
		selectedSession,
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
		settings.showContextUsage,
		modelsLoading,
		commands,
		extensionWidgets,
		extensionStatusList,
		externalDraft,
		jumpMessageId,
	]);

	const chatActions = useMemo<ChatWorkspaceActions>(
		() => ({
			onModelChange: changeModel,
			onThinkingLevelChange: changeThinkingLevel,
			onPermissionModeChange: changePermissionMode,
			onSendDuringRunChange: setSendDuringRun,
			onSubmit: submit,
			onAbort: abort,
			onCompact: openCompactDialog,
			onCopy: copyConversation,
			onExport: exportSession,
			onExportHtml: exportSessionHtml,
			onRename: openRenameDialog,
			onArchive: archiveCurrent,
			onDelete: deleteCurrent,
			onCompactImages: handleCompactImages,
			onReveal: revealCurrent,
			onTree: openTree,
			onSessionInfo: openSessionInfo,
			onShare: share,
			onImport: importSessionCmd,
			onHotkeys: openHotkeysDialog,
			onCheckoutBranch: handleCheckoutBranch,
			onCreateBranch: handleCreateBranch,
			onPickWorkspace: pickWorkspace,
			onSelectWorkspace: selectWorkspace,
			onCreateProject: openCreateProject,
			onStartNoProject: startNoProject,
			onQueueSendNow: handleQueueSendNow,
			onQueueEdit: handleQueueEdit,
			onQueueDelete: handleQueueDelete,
			onQueueReorder: handleQueueReorder,
			onQueueCancelEdit: cancelQueueEdit,
			onToggleSidebar: toggleSidebar,
			onNewTask: handleNewTask,
			onBack: handleNavBack,
			onForward: handleNavForward,
			onExternalDraftConsumed: consumeExternalDraft,
			onCycleThinking: cycleThinkingLevel,
			onCopyMessage: copyMessage,
			onRecallMessage: recallMessage,
			onForkMessage: handleForkMessageClick,
			onRetryMessage: retryLastUserMessage,
			onCompactSession: handleCompactSession,
			openSettings,
		}),
		[
			changeModel,
			changeThinkingLevel,
			changePermissionMode,
			setSendDuringRun,
			submit,
			abort,
			openCompactDialog,
			copyConversation,
			exportSession,
			exportSessionHtml,
			openRenameDialog,
			archiveCurrent,
			deleteCurrent,
			handleCompactImages,
			revealCurrent,
			openTree,
			openSessionInfo,
			share,
			importSessionCmd,
			openHotkeysDialog,
			handleCheckoutBranch,
			handleCreateBranch,
			pickWorkspace,
			selectWorkspace,
			openCreateProject,
			startNoProject,
			handleQueueSendNow,
			handleQueueEdit,
			handleQueueDelete,
			handleQueueReorder,
			cancelQueueEdit,
			toggleSidebar,
			handleNewTask,
			handleNavBack,
			handleNavForward,
			consumeExternalDraft,
			cycleThinkingLevel,
			copyMessage,
			recallMessage,
			handleForkMessageClick,
			retryLastUserMessage,
			handleCompactSession,
			openSettings,
		],
	);

	return (
		<TooltipProvider delay={320} skipDelay={250}>
		<div
			className={`app${fullscreen ? " fullscreen" : ""}${fsTransitioning ? " fs-transitioning" : ""}`}
		>
			{isWin && <WindowResizeEdges />}
			<AnimatedSidebarProvider
				open={!sidebarCollapsed}
				onOpenChange={(o) => setSidebarCollapsed(!o)}
				style={{ "--sidebar-width": `${sidebarWidth}px` }}
				className={`shell min-h-0${sidebarCollapsed ? " collapsed" : ""}`}
			>
				{/* The beUI sidebar animates its own width (icon rail while
				    collapsed); the chat area flexes to fill the freed space. */}
				{sidebarEl}
				<div
					className={`sidebar-resizer${sidebarCollapsed ? " hidden" : ""}`}
					onPointerDown={startResize}
				/>

				<div className="chat-area-shell">
					<ChatActionsContext.Provider value={chatActions}>
						<ChatArea
							t={t}
							updateBanner={
								showHomeUpdateBanner && updateInfo ? (
									<UpdateBanner
										t={t}
										updateInfo={updateInfo}
										updateProgress={updateProgress}
										updateInstallResult={updateInstallResult}
										updateError={updateError}
										onInstall={() => void handleInstallUpdate()}
										onCancel={() => void handleCancelUpdate()}
										onDismiss={handleDismissUpdate}
									/>
								) : null
							}
						/>
					</ChatActionsContext.Provider>
				</div>
				{settingsOpen && (
					<Suspense fallback={null}>
						<SettingsPanel
						t={t}
						settings={settings}
						onChange={setSettings}
						sessionDir={sessionDirRef.current}
						initialPage={settingsPage}
						updateInfo={updateInfo}
						checkingUpdates={checkingUpdates}
						updateProgress={updateProgress}
						updateInstallResult={updateInstallResult}
						updateError={updateError}
						onCheckUpdates={() => void handleCheckUpdates()}
						onInstallUpdate={() => void handleInstallUpdate()}
						onCancelUpdate={() => void handleCancelUpdate()}
						archived={archived}
						onRestore={handleRestore}
						onPurge={handlePurge}
						onPurgeAll={handlePurgeAll}
						onPurgeProject={handlePurgeProject}
						onViewArchived={openArchivedPreview}
						onCompactArchived={handleCompactArchived}
						onClose={() => setSettingsOpen(false)}
						onOpenSessionDir={openSessionDir}
						onOpenScopedModels={() => setScopedModelsOpen(true)}
						onReload={reload}
						onOpenLlama={() => setLlamaOpen(true)}
						workspace={workspace}
						noProject={isNoProjectPath(workspace)}
						trustDecision={trustDecision}
						trustDefault={trustDefault}
						onSetProjectTrust={(d) => void setProjectTrust(d)}
						onSetDefaultTrust={(v) => void setDefaultTrust(v)}
						projects={settingsProjects}
						onCustomProvidersChanged={handleCustomProvidersChanged}
						hasChildOverlayOpen={
							scopedModelsOpen ||
							llamaOpen ||
							confirmState !== null ||
							archivedPreview !== null ||
							searchOpen
						}
					/>
					</Suspense>
				)}
			</AnimatedSidebarProvider>

			<Suspense fallback={null}>
				{searchOpen && (
					<SearchOverlay
						t={t}
						open={searchOpen}
						onClose={() => setSearchOpen(false)}
						onSelect={handleSearchSelect}
						sessions={sidebarSessions}
						onNewTask={handleNewTask}
						onOpenSettings={openSettings}
						onToggleSidebar={toggleSidebar}
						onOpenAutomations={openAutomations}
						onOpenArchived={() => openSettings("archived")}
						onOpenWorkspace={() => void pickWorkspace()}
					/>
				)}

				{extensionRequest?.method === "create_automation" && extensionRequest.draft ? (
					<AutomationConfirmDialog
						key={extensionRequest.id}
						id={extensionRequest.id}
						input={extensionRequest.draft}
						onConfirm={createAutomationFromAgent}
						onRespond={handleExtensionRespond}
						t={t}
					/>
				) : extensionRequest ? (
					<ExtensionDialog
						request={extensionRequest}
						onRespond={handleExtensionRespond}
						t={t}
					/>
				) : null}

				{confirmState && (
					<ConfirmDialog state={confirmState} t={t} onClose={() => setConfirmState(null)} />
				)}

				{renameState && (
					<RenameDialog
						state={renameState}
						t={t}
						onClose={() => setRenameState(null)}
						onConfirm={(name) => {
							const project = renameState.project;
							setRenameState(null);
							if (project) setProjectName(project, name);
							else void renameSession(name);
						}}
					/>
				)}

				{createProjectOpen && (
					<CreateProjectDialog
						t={t}
						onClose={closeCreateProject}
						onCreate={handleCreateProject}
					/>
				)}

				{automationsOpen && (
					<AutomationsPanel
						t={t}
						lang={settings.language}
						projects={workspaces}
						models={models}
						onClose={closeAutomations}
						onOpenSession={openSessionByPath}
						confirm={(state) => setConfirmState(state)}
					/>
				)}

				{apiKeyDialog && (
					<ApiKeyDialog
						provider={apiKeyDialog.provider}
						t={t}
						onSave={handleApiKeySave}
						onCancel={handleApiKeyCancel}
					/>
				)}

				{archivedPreview && (
					<ArchivedPreview
						title={archivedPreview.title}
						messages={archivedPreview.messages}
						t={t}
						onClose={() => setArchivedPreview(null)}
						onExport={exportArchivedPreview}
					/>
				)}

				{treeOpen && (
					<TreePanel
						open={treeOpen}
						data={treeData}
						activeEntryIds={
							new Set(
								chatStore
									.getState()
									.messages.map((m) => m.entryId)
									.filter((id): id is string => Boolean(id)),
							)
						}
						t={t}
						onClose={() => setTreeOpen(false)}
						onJump={(entryId) => {
							const hit = chatStore.getState().messages.find((m) => m.entryId === entryId);
							if (!hit) return;
							setTreeOpen(false);
							setJumpMessageId(hit.id);
							window.clearTimeout(jumpTimerRef.current);
							jumpTimerRef.current = window.setTimeout(() => setJumpMessageId(null), 1500);
						}}
						onFork={async (entryId, role) => {
							setTreeOpen(false);
							if (role === "assistant") {
								await handleForkAtEntry(entryId);
							} else {
								await handleForkFromMessage(entryId);
							}
						}}
					/>
				)}

				{sessionInfoOpen && (
					<SessionInfoDialog
						open={sessionInfoOpen}
						data={sessionInfoData}
						t={t}
						onClose={() => setSessionInfoOpen(false)}
					/>
				)}

				{hotkeysOpen && (
					<HotkeysDialog open={hotkeysOpen} t={t} onClose={() => setHotkeysOpen(false)} />
				)}

				{scopedModelsOpen && (
					<ScopedModelsDialog
						open={scopedModelsOpen}
						models={settings.scopedModels}
						t={t}
						onClose={() => setScopedModelsOpen(false)}
						onSave={(patterns) => setSettings((prev) => ({ ...prev, scopedModels: patterns }))}
					/>
				)}

				{compactOpen && (
					<CompactDialog
						open={compactOpen}
						t={t}
						onClose={() => setCompactOpen(false)}
						onConfirm={(instructions) => {
							setCompactOpen(false);
							void compact(instructions || undefined);
						}}
					/>
				)}

				{shareUrl && (
					<ShareDialog url={shareUrl} t={t} onClose={() => setShareUrl(null)} />
				)}

				{llamaOpen && (
					<LlamaDialog
						open={llamaOpen}
						url={settings.llamaServerUrl}
						t={t}
						onClose={() => setLlamaOpen(false)}
					/>
				)}
			</Suspense>

			{/* aria-live so a toast is announced rather than only shown: these
			    carry the app's failure and limit messages. beui's stack renders
			    the live region itself, with slide/drag dismissal. */}
			<AnimatedToastStack
				toasts={toasts}
				onDismiss={dismiss}
				position="bottom-center"
				fixed
				className="z-[130]"
			/>
		</div>
		</TooltipProvider>
	);
}
