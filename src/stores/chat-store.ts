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
import { createStore, useStore } from "../lib/create-store";
import type { GitBranchState, PiCommand, PiSessionInfo, SubagentRun } from "../pi";
import type { AgentToolName } from "../settings";

export interface ChatWorkspaceState {
	session: PiSessionInfo | null;
	messages: ChatMessage[];
	stream: ChatMessage | null;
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
	customTools: AgentToolName[];
	showContextUsage: boolean;
	modelsLoading: boolean;
	commands: PiCommand[];
	extensionWidgets: Record<string, { lines: string[]; placement: "aboveEditor" | "belowEditor" }>;
	extensionStatus: string[];
	externalDraft: string | null;
}

export const chatStore = createStore<ChatWorkspaceState>({
	session: null,
	messages: [],
	stream: null,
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
	customTools: [],
	showContextUsage: true,
	modelsLoading: false,
	commands: [],
	extensionWidgets: {},
	extensionStatus: [],
	externalDraft: null,
});

export function useChatStore<S>(selector: (state: ChatWorkspaceState) => S): S {
	return useStore(chatStore, selector);
}

export interface ChatWorkspaceActions {
	onModelChange: (model: string) => void;
	onThinkingLevelChange: (level: string) => void;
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
	onQueueSendNow: (id: string) => void;
	onQueueEdit: (item: QueuedChatMessage) => void;
	onQueueDelete: (id: string) => void;
	onQueueReorder: (activeId: string, overId: string) => void;
	onQueueCancelEdit: () => void;
	onToggleSidebar: () => void;
	onNewTask: () => void;
	onBack: () => void;
	onForward: () => void;
	onCustomToolsChange: (tools: AgentToolName[]) => void;
	onExternalDraftConsumed: () => void;
	onCycleThinking: () => void;
	onCopyMessage: (text: string) => void;
	onRecallMessage: (msg: ChatMessage) => void;
	onForkMessage: (msg: ChatMessage) => void;
	onRetryMessage: (msg: ChatMessage) => void;
	onCompactSession: () => void;
	openSettings: () => void;
}

export const ChatActionsContext = createContext<ChatWorkspaceActions | null>(null);

export function useChatActions(): ChatWorkspaceActions {
	const ctx = useContext(ChatActionsContext);
	if (!ctx) throw new Error("useChatActions must be used inside ChatActionsContext.Provider");
	return ctx;
}
