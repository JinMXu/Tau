import { createContext, useContext } from "react";
import type {
	Attachment,
	AutoRetryState,
	ChatMessage,
	QueuedChatMessage,
	SendBehavior,
	SessionStats,
} from "../chat-types";
import type { ModelEntry } from "../components/Composer";
import type { SettingsPage } from "../components/SettingsPanel";
import { createStore, useStore } from "../lib/create-store";
import type { GitBranchState, PiCommand, PiSessionInfo, SubagentRun } from "../pi";

/** Session permission modes enforced by the sidecar's tool-call gate. */
export type PermissionMode = "fullAccess" | "confirmChanges" | "readOnly";

export const PERMISSION_MODES: PermissionMode[] = ["fullAccess", "confirmChanges", "readOnly"];

export interface ChatWorkspaceState {
	session: PiSessionInfo | null;
	messages: ChatMessage[];
	stream: ChatMessage | null;
	/** Live `tool_execution_update` outputs keyed by toolCallId (or toolName fallback),
	 *  updated via rAF batching without mutating `messages`. */
	liveToolOutputs: Record<string, string>;
	streaming: boolean;
	textStreaming: boolean;
	working: boolean;
	autoRetry: AutoRetryState | null;
	subagentRuns: SubagentRun[];
	connected: boolean;
	busy: boolean;
	error: string | null;
	models: ModelEntry[];
	model: string;
	thinkingLevel: string;
	thinkingLevels: string[];
	permissionMode: PermissionMode;
	sendDuringRun: "steer" | "followUp";
	aborting: boolean;
	composerFocusRequest: number;
	showTurnWait: boolean;
	gitState: GitBranchState | null;
	stats: SessionStats | null;
	workspace: string | null;
	workspaces: string[];
	queuedMessages: QueuedChatMessage[];
	queuePaused: boolean;
	editingQueueId: string | null;
	sidebarCollapsed: boolean;
	canGoBack: boolean;
	canGoForward: boolean;
	showContextUsage: boolean;
	modelsLoading: boolean;
	commands: PiCommand[];
	extensionWidgets: Record<string, { lines: string[]; placement: "aboveEditor" | "belowEditor" }>;
	extensionStatus: string[];
	externalDraft: string | null;
	jumpMessageId: number | null;
}

export const chatStore = createStore<ChatWorkspaceState>({
	session: null,
	messages: [],
	stream: null,
	liveToolOutputs: {},
	streaming: false,
	textStreaming: false,
	working: false,
	autoRetry: null,
	subagentRuns: [],
	connected: false,
	busy: false,
	error: null,
	models: [],
	model: "",
	thinkingLevel: "",
	thinkingLevels: [],
	permissionMode: "fullAccess",
	sendDuringRun: "steer",
	aborting: false,
	composerFocusRequest: 0,
	showTurnWait: false,
	gitState: null,
	stats: null,
	workspace: null,
	workspaces: [],
	queuedMessages: [],
	queuePaused: false,
	editingQueueId: null,
	sidebarCollapsed: false,
	canGoBack: false,
	canGoForward: false,
	showContextUsage: true,
	modelsLoading: false,
	commands: [],
	extensionWidgets: {},
	extensionStatus: [],
	externalDraft: null,
	jumpMessageId: null,
});

export function useChatStore<S>(selector: (state: ChatWorkspaceState) => S): S {
	return useStore(chatStore, selector);
}

export interface ChatWorkspaceActions {
	onModelChange: (model: string) => void;
	onThinkingLevelChange: (level: string) => void;
	onPermissionModeChange: (mode: PermissionMode) => void;
	onSendDuringRunChange: (mode: "steer" | "followUp") => void;
	onSubmit: (
		text: string,
		attachments: Attachment[],
		behavior: SendBehavior,
		editingQueueId?: string | null,
	) => Promise<boolean>;
	onAbort: () => void;
	onCompact: () => void;
	onCopy: () => Promise<boolean>;
	onExport: (format: "markdown" | "jsonl") => void;
	onExportHtml: () => void;
	onRename: () => void;
	onArchive: () => void;
	onDelete: () => void;
	onCompactImages: () => void;
	onReveal: () => void;
	onTree: () => void;
	onSessionInfo: () => void;
	onShare: () => void;
	onImport: () => void;
	onHotkeys: () => void;
	onCheckoutBranch: (name: string) => void;
	onCreateBranch: (name: string) => void;
	onPickWorkspace: () => void;
	onSelectWorkspace: (path: string) => void;
	/** Opens the "create project" dialog (folder + optional display name). */
	onCreateProject: () => void;
	/** Starts a fresh task in the no-project scratch directory. */
	onStartNoProject: () => void;
	onQueueSendNow: (id: string) => void;
	onQueueEdit: (item: QueuedChatMessage) => void;
	onQueueDelete: (id: string) => void;
	onQueueReorder: (activeId: string, overId: string) => void;
	onQueueCancelEdit: () => void;
	onToggleSidebar: () => void;
	onNewTask: () => void;
	onBack: () => void;
	onForward: () => void;
	onExternalDraftConsumed: () => void;
	onCycleThinking: () => void;
	onCopyMessage: (text: string) => void;
	onRecallMessage: (msg: ChatMessage) => void;
	onForkMessage: (msg: ChatMessage) => void;
	onRetryMessage: (msg: ChatMessage) => void;
	onCompactSession: () => void;
	openSettings: (page?: SettingsPage | null) => void;
}

export const ChatActionsContext = createContext<ChatWorkspaceActions | null>(null);

export function useChatActions(): ChatWorkspaceActions {
	const ctx = useContext(ChatActionsContext);
	if (!ctx) throw new Error("useChatActions must be used inside ChatActionsContext.Provider");
	return ctx;
}
