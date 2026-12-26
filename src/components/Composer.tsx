import {
	memo,
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
	type ChangeEvent,
	type ClipboardEvent,
	type DragEvent,
} from "react";
import { ArrowUp, ExternalLink, FileCode2, Paperclip, Plus, Square } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import type { Attachment, SendBehavior } from "../chat-types";
import type { MessageCatalog } from "../i18n";
import type { GitBranchState, PiCommand } from "../pi";
import { externalEdit, projectFiles } from "../pi";
import { Button } from "./motion/button";
import { PermissionModePicker } from "./PermissionModePicker";
import type { PermissionMode } from "../stores/chat-store";
import { isNoProjectPath } from "../lib/no-project";
import {
	DropdownMenu,
	DropdownMenuContent,
	DropdownMenuItem,
	DropdownMenuTrigger,
} from "./motion/dropdown-menu";
import { Tabs, TabsList, TabsTrigger } from "./motion/tabs";
import { Tooltip } from "./motion/tooltip";
import { EASE_OUT, SPRING_SWAP } from "@/lib/ease";
import { cn } from "@/lib/utils";
import { BoltIcon } from "../icons";
import type { QueuedChatMessage, SessionStats } from "../chat-types";
import { ContextUsagePopover } from "./ContextUsagePopover";
import { GitGraphDialog } from "./GitGraphDialog";
import { ModelPicker, type ModelEntry } from "./ModelPicker";
import { AutocompletePopovers } from "./composer/AutocompletePopovers";
import { ContextChips } from "./composer/ContextChips";
import { QueueBar } from "./composer/QueueBar";
import {
	AttachmentChip,
	MAX_ATTACHMENT_BYTES,
	MAX_TEXT_ATTACHMENT_BYTES,
	readFileAsDataUrl,
} from "./composer/composer-utils";
export type { ModelEntry };

/**
 * The composer is memoized: ChatArea re-renders on every streamed delta
 * (App keeps the in-flight message in state), and without this the whole
 * toolbar — model menu, branch/workspace menus, queue rows, `@`/slash
 * completion — re-rendered per token even though none of its inputs changed.
 * Callers must therefore pass stable handler identities (see App.tsx's
 * "stable action handlers" block).
 */
export const Composer = memo(function Composer({
	connected,
	streaming,
	working,
	busy,
	models,
	model,
	onModelChange,
	thinkingLevel,
	thinkingLevels,
	onThinkingLevelChange,
	permissionMode,
	onPermissionModeChange,
	sendDuringRun,
	onSendDuringRunChange,
	onSubmit,
	onAbort,
	aborting,
	composerFocusRequest,
	gitState,
	onCheckoutBranch,
	onCreateBranch,
	workspace,
	workspaces,
	onPickWorkspace,
	onSelectWorkspace,
	onCreateProject,
	onStartNoProject,
	queuedMessages,
	queuePaused,
	editingQueueId,
	onQueueSendNow,
	onQueueEdit,
	onQueueDelete,
	onQueueReorder,
	onQueueCancelEdit,
	modelsLoading,
	commands,
	showContextUsage,
	stats,
	onCompact,
	workspacePath,
	externalDraft,
	onExternalDraftConsumed,
	onCycleThinking,
	onOpenProviders,
	t,
}: {
	connected: boolean;
	streaming: boolean;
	working: boolean;
	busy: boolean;
	models: ModelEntry[];
	model: string;
	onModelChange: (value: string) => void;
	thinkingLevel: string;
	thinkingLevels: string[];
	onThinkingLevelChange: (value: string) => void;
	permissionMode: PermissionMode;
	onPermissionModeChange: (mode: PermissionMode) => void;
	sendDuringRun: "steer" | "followUp";
	onSendDuringRunChange: (value: "steer" | "followUp") => void;
	onSubmit: (
		text: string,
		attachments: Attachment[],
		behavior: SendBehavior,
		editingQueueId?: string | null,
	) => Promise<boolean>;
	onAbort: () => void;
	aborting: boolean;
	composerFocusRequest: number;
	gitState: GitBranchState | null;
	onCheckoutBranch: (name: string) => void;
	onCreateBranch: (name: string) => void;
	workspace: string | null;
	workspaces: string[];
	onPickWorkspace: () => void;
	onSelectWorkspace: (path: string) => void;
	/** Opens the "create project" dialog (folder + optional name). */
	onCreateProject: () => void;
	/** Starts a fresh task in the no-project scratch directory. */
	onStartNoProject: () => void;
	queuedMessages: QueuedChatMessage[];
	queuePaused: boolean;
	editingQueueId: string | null;
	onQueueSendNow: (id: string) => void;
	onQueueEdit: (item: QueuedChatMessage) => void;
	onQueueDelete: (id: string) => void;
	onQueueReorder: (activeId: string, overId: string) => void;
	onQueueCancelEdit: () => void;
	modelsLoading: boolean;
	commands: PiCommand[];
	showContextUsage: boolean;
	stats: SessionStats | null;
	onCompact?: () => void;
	workspacePath: string | null;
	externalDraft: string | null;
	onExternalDraftConsumed: () => void;
	onCycleThinking: () => void;
	onOpenProviders?: () => void;
	t: MessageCatalog;
}) {
	const reduce = useReducedMotion() ?? false;
	const baseId = useId();
	const [text, setText] = useState("");
	const [attachments, setAttachments] = useState<Attachment[]>([]);
	const [addMenuOpen, setAddMenuOpen] = useState(false);
	const [modelMenuOpen, setModelMenuOpen] = useState(false);
	const [isComposing, setIsComposing] = useState(false);
	const [gitGraphOpen, setGitGraphOpen] = useState(false);
	const [slashIndex, setSlashIndex] = useState(0);
	const [slashDismissed, setSlashDismissed] = useState(false);
	const [slashGlide, setSlashGlide] = useState(false);
	// ---- `@` file reference + prompt history ----
	const [projectFileCache, setProjectFileCache] = useState<string[]>([]);
	const [atIndex, setAtIndex] = useState(0);
	const [atGlide, setAtGlide] = useState(false);
	const caretRef = useRef(0);
	// Bumped whenever the caret moves (click/select/keyup) so the `@` menu
	// re-evaluates against the new caret position.
	const [caretTick, setCaretTick] = useState(0);
	const [history, setHistory] = useState<string[]>(() => {
		try {
			const raw = localStorage.getItem("pi-gui.promptHistory.v1");
			return raw ? (JSON.parse(raw) as string[]) : [];
		} catch {
			return [];
		}
	});
	const historyRef = useRef(history);
	const historyIndexRef = useRef(-1);
	const [extError, setExtError] = useState<string | null>(null);
	const [attachError, setAttachError] = useState<string | null>(null);
	const textareaRef = useRef<HTMLTextAreaElement>(null);
	const fileInputRef = useRef<HTMLInputElement>(null);

	useEffect(() => {
		if (composerFocusRequest > 0 && connected) {
			textareaRef.current?.focus();
		}
	}, [composerFocusRequest, connected]);

	// Extension `set_editor_text`: prefill the draft and focus the composer.
	useEffect(() => {
		if (externalDraft == null) return;
		setText(externalDraft);
		onExternalDraftConsumed();
		textareaRef.current?.focus();
	}, [externalDraft, onExternalDraftConsumed]);

	// Keep the prompt history ref in sync; persist on change.
	useEffect(() => {
		historyRef.current = history;
		try {
			localStorage.setItem("pi-gui.promptHistory.v1", JSON.stringify(history.slice(0, 100)));
		} catch {
			/* ignore */
		}
	}, [history]);

	// Cache the project file list for `@` completion (once per workspace).
	useEffect(() => {
		let cancelled = false;
		if (!workspacePath || isNoProjectPath(workspacePath)) {
			setProjectFileCache([]);
			return;
		}
		void projectFiles(workspacePath)
			.then((files) => {
				if (!cancelled) setProjectFileCache(files);
			})
			.catch(() => {
				if (!cancelled) setProjectFileCache([]);
			});
		return () => {
			cancelled = true;
		};
	}, [workspacePath]);

	const autoSize = useCallback(() => {
		const el = textareaRef.current;
		if (!el) return;
		el.style.height = "auto";
		el.style.height = `${Math.min(el.scrollHeight, 180)}px`;
	}, []);

	useEffect(() => {
		autoSize();
	}, [text, autoSize]);

	const submittingRef = useRef(false);
	const submit = useCallback(
		async (behavior?: SendBehavior) => {
			const trimmed = text.trim();
			// While the agent is streaming, Enter sends via the active
			// send-during-run mode (steer/followUp); App queues it and
			// delivers it when pi is ready (pi rejects a plain `prompt`
			// mid-stream, so the message must never go out unqueued).
			if ((!trimmed && attachments.length === 0) || (!editingQueueId && !connected && !workspace))
				return;
			// Re-entry guard: submit awaits several long steps (connect,
			// API-key dialog, `!cmd` runs up to 10 minutes) before clearing the
			// draft — without this, a second Enter during those awaits sends
			// the same prompt twice.
			if (submittingRef.current) return;
			submittingRef.current = true;
			try {
				// App.submit resolves `false` when it rejects the send (no
				// workspace, connect canceled, API-key dialog canceled) — keep the
				// draft so the user's text is never silently destroyed.
				const accepted = await onSubmit(
					trimmed,
					attachments,
					behavior ?? "normal",
					editingQueueId,
				).catch(() => false);
				if (!accepted) return;
				// Prompt history: remember what was actually sent.
				if (trimmed) {
					setHistory((prev) => [trimmed, ...prev.filter((h) => h !== trimmed)].slice(0, 100));
				}
				historyIndexRef.current = -1;
				setText("");
				setAttachments([]);
				requestAnimationFrame(autoSize);
				textareaRef.current?.focus();
			} finally {
				submittingRef.current = false;
			}
		},
		[text, attachments, connected, workspace, onSubmit, autoSize, editingQueueId],
	);

	const startQueueEdit = useCallback(
		(item: QueuedChatMessage) => {
			onQueueEdit(item);
			setText(item.text);
			setAttachments(item.attachments);
			requestAnimationFrame(() => {
				const el = textareaRef.current;
				if (!el) return;
				el.focus();
				el.setSelectionRange(el.value.length, el.value.length);
			});
		},
		[onQueueEdit],
	);

	const cancelQueueEdit = useCallback(() => {
		onQueueCancelEdit();
		textareaRef.current?.focus();
	}, [onQueueCancelEdit]);

	const addFiles = useCallback(
		async (files: File[]) => {
			for (const file of files) {
				if (file.size > MAX_ATTACHMENT_BYTES) {
					// Don't silently drop it — tell the user which file was skipped.
					setAttachError(t.chat.attachTooLarge.replace("{name}", file.name));
					continue;
				}
				const isImage = file.type.startsWith("image/");
				try {
					let attachment: Attachment;
					if (isImage) {
						attachment = {
							id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
							name: file.name,
							kind: "image",
							dataUrl: await readFileAsDataUrl(file),
							size: file.size,
						};
					} else if (file.size <= MAX_TEXT_ATTACHMENT_BYTES) {
						const textContent = await file.text();
						attachment = {
							id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
							name: file.name,
							kind: "file",
							text: textContent,
							size: file.size,
						};
					} else {
						attachment = {
							id: `${Date.now()}-${Math.random().toString(36).slice(2)}`,
							name: file.name,
							kind: "file",
							size: file.size,
						};
					}
					setAttachments((prev) => [...prev, attachment]);
				} catch {
					// A FileReader/text() failure must not reject the whole batch
					// (callers fire-and-forget it); surface it instead.
					setAttachError(t.chat.attachFailed.replace("{name}", file.name));
				}
			}
		},
		[t],
	);

	const handlePaste = useCallback(
		async (e: ClipboardEvent<HTMLTextAreaElement>) => {
			const items = Array.from(e.clipboardData.items);
			const images = items.filter((i) => i.type.startsWith("image/"));
			if (images.length === 0) return;
			// Mixed image + text clipboard (e.g. a screenshot copied alongside a
			// caption): prefer the text — hijacking the paste to attach the
			// image used to silently drop it.
			const plain = e.clipboardData.getData("text/plain");
			if (plain && plain.trim()) return;
			e.preventDefault();
			const files = images.map((i) => i.getAsFile()).filter((f): f is File => f !== null);
			if (files.length) await addFiles(files);
		},
		[addFiles],
	);

	const handleDrop = useCallback(
		(e: DragEvent) => {
			e.preventDefault();
			const files = Array.from(e.dataTransfer.files);
			if (files.length) void addFiles(files);
		},
		[addFiles],
	);

	const selectedModel = useMemo(
		() => models.find((m) => `${m.provider}/${m.id}` === model),
		[models, model],
	);
	const availableThinkingLevels = useMemo(() => {
		// Non-reasoning models expose nothing adjustable — hide the control
		// immediately instead of waiting for pi to confirm the new level set.
		if (selectedModel && selectedModel.reasoning === false) return [];
		const raw =
			(selectedModel?.thinkingLevels?.length ? selectedModel.thinkingLevels : thinkingLevels) ?? [];
		if (raw.length === 0 || (raw.length === 1 && raw[0] === "off")) return [];
		return raw;
	}, [selectedModel, thinkingLevels]);

	const hasDraft = Boolean(text.trim()) || attachments.length > 0;

	// "Running" = a run is in flight (working spans the whole run, from
	// submit until agent_settled) even between messages, when streaming is
	// briefly false. Streaming alone would make the stop button / busy
	// placeholder flicker on every message boundary (text → tool → result).
	const running = working || streaming;

	// ---- slash commands ----
	// The menu is active while the draft is exactly a `/` prefix (no spaces),
	// so typing arguments after picking a command closes it.
	const slashMatch = text.match(/^\/(\S*)$/);
	const slashQuery = slashMatch?.[1]?.toLowerCase() ?? "";
	const slashOpen = Boolean(slashMatch) && commands.length > 0 && !slashDismissed;
	const slashFiltered = useMemo(
		() =>
			slashOpen
				? slashQuery
					? commands.filter(
							(c) =>
								c.name.toLowerCase().includes(slashQuery) ||
								c.description?.toLowerCase().includes(slashQuery),
						)
					: commands
				: [],
		[slashOpen, slashQuery, commands],
	);
	const activeSlash = slashFiltered[Math.min(slashIndex, slashFiltered.length - 1)] ?? null;

	// Reset the selection when the query changes; re-open after dismissal
	// once the draft no longer starts with `/`. `slashMatch` is a fresh array
	// on every render (String.match allocates), so key the effect on the
	// derived boolean — otherwise the effect re-runs on every render.
	const slashActive = Boolean(slashMatch);
	useEffect(() => {
		setSlashIndex(0);
	}, [slashQuery]);
	useEffect(() => {
		if (!slashActive) setSlashDismissed(false);
	}, [slashActive]);

	// Keep the highlighted command visible while navigating with ↑/↓.
	const slashListRef = useRef<HTMLDivElement>(null);
	const atListRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		const list = slashListRef.current;
		const active = list?.querySelector('[data-active="true"]') as HTMLElement | null;
		if (!list || !active) return;
		const itemTop = active.offsetTop;
		const itemBottom = itemTop + active.offsetHeight;
		if (itemTop < list.scrollTop) {
			list.scrollTop = itemTop;
		} else if (itemBottom > list.scrollTop + list.clientHeight) {
			list.scrollTop = itemBottom - list.clientHeight;
		}
	}, [slashIndex, slashFiltered.length]);

	const openExternalEditor = useCallback(() => {
		void (async () => {
			try {
				const edited = await externalEdit(text);
				setText(edited);
				caretRef.current = edited.length;
				requestAnimationFrame(() => {
					const el = textareaRef.current;
					if (el) {
						el.focus();
						el.setSelectionRange(edited.length, edited.length);
					}
				});
			} catch (err) {
				setExtError(String(err));
			}
		})();
	}, [text]);

	const triggerAtMention = useCallback(() => {
		const el = textareaRef.current;
		const pos = el ? el.selectionStart : text.length;
		const before = text.slice(0, pos);
		const after = text.slice(pos);
		const prefix = before.length > 0 && !/\s$/.test(before) ? " @" : "@";
		const next = `${before}${prefix}${after}`;
		const nextPos = pos + prefix.length;
		setText(next);
		caretRef.current = nextPos;
		setCaretTick((n) => n + 1);
		requestAnimationFrame(() => {
			const input = textareaRef.current;
			if (!input) return;
			input.focus();
			input.setSelectionRange(nextPos, nextPos);
		});
	}, [text]);

	const insertSlashCommand = useCallback((command: PiCommand) => {
		setText(`/${command.name} `);
		setSlashIndex(0);
		requestAnimationFrame(() => {
			const el = textareaRef.current;
			if (!el) return;
			el.focus();
			const pos = el.value.length;
			el.setSelectionRange(pos, pos);
		});
	}, []);

	const slashSourceLabel = useCallback(
		(source: PiCommand["source"]): string => {
			if (source === "extension") return t.chat.slashSourceExtension;
			if (source === "prompt") return t.chat.slashSourcePrompt;
			return t.chat.slashSourceSkill;
		},
		[t],
	);

	// ---- `@` file reference menu ----
	// The menu is active while the text immediately before the caret matches
	// `@query` at a word boundary. Query chars are limited to path characters.
	const atMatch = useMemo(() => {
		const before = text.slice(0, caretRef.current);
		const m = before.match(/(?:^|[\s(])(@[^\s@]*)$/);
		if (!m) return null;
		const token = m[1];
		const query = token.slice(1).toLowerCase();
		return { token, query };
		// caretRef is a ref; caretTick forces re-evaluation on caret moves.
		// eslint-disable-next-line react-hooks/exhaustive-deps
	}, [text, caretTick]);
	const atOpen = atMatch !== null && projectFileCache.length > 0;
	const atFiltered = useMemo(() => {
		if (!atMatch) return [];
		const q = atMatch.query;
		if (!q) return projectFileCache.slice(0, 60);
		// Match against the full path AND the trailing name part.
		const scored = projectFileCache
			.filter((f) => f.toLowerCase().includes(q))
			.map((f) => {
				const lower = f.toLowerCase();
				const idx = lower.lastIndexOf(q);
				// Prefer matches near the file name, then shorter paths.
				return { f, score: idx + f.length / 1000 };
			})
			.sort((a, b) => a.score - b.score)
			.slice(0, 60)
			.map((x) => x.f);
		return scored;
	}, [atMatch, projectFileCache]);
	const activeAt = atFiltered[Math.min(atIndex, atFiltered.length - 1)] ?? null;

	useEffect(() => {
		setAtIndex(0);
	}, [atMatch?.query]);

	useEffect(() => {
		const list = atListRef.current;
		const active = list?.querySelector('[data-active="true"]') as HTMLElement | null;
		if (!list || !active) return;
		const itemTop = active.offsetTop;
		const itemBottom = itemTop + active.offsetHeight;
		if (itemTop < list.scrollTop) {
			list.scrollTop = itemTop;
		} else if (itemBottom > list.scrollTop + list.clientHeight) {
			list.scrollTop = itemBottom - list.clientHeight;
		}
	}, [atIndex, atFiltered.length]);

	const insertAtReference = useCallback(
		(path: string) => {
			if (!atMatch) return;
			const before = text.slice(0, caretRef.current);
			const after = text.slice(caretRef.current);
			const start = before.lastIndexOf(atMatch.token);
			const replacement = path;
			setText(before.slice(0, start) + replacement + after);
			setAtIndex(0);
			requestAnimationFrame(() => {
				const el = textareaRef.current;
				if (!el) return;
				el.focus();
				const pos = start + replacement.length;
				el.setSelectionRange(pos, pos);
				caretRef.current = pos;
			});
		},
		[text, atMatch],
	);

	// ---- prompt history navigation ----
	const historyPrev = useCallback(() => {
		const list = historyRef.current;
		if (list.length === 0) return;
		const next =
			historyIndexRef.current < 0 ? 0 : Math.min(historyIndexRef.current + 1, list.length - 1);
		historyIndexRef.current = next;
		setText(list[next] ?? "");
		setAttachments([]);
		requestAnimationFrame(() => {
			const el = textareaRef.current;
			if (el) el.setSelectionRange(el.value.length, el.value.length);
		});
	}, []);
	const historyNext = useCallback(() => {
		if (historyIndexRef.current < 0) return;
		const next = historyIndexRef.current - 1;
		historyIndexRef.current = next;
		setText(next < 0 ? "" : (historyRef.current[next] ?? ""));
		setAttachments([]);
	}, []);

	// Highlight layer for the textarea: known `/command` words get a subtle
	// tinted background rendered *under* the transparent textarea, so typed
	// text itself stays untouched.
	const highlightRef = useRef<HTMLDivElement>(null);
	const slashHighlight = useMemo(() => {
		const known = new Set(commands.map((c) => c.name));
		const out: React.ReactNode[] = [];
		const re = /(\/\S+)/g;
		let last = 0;
		let m: RegExpExecArray | null;
		let key = 0;
		while ((m = re.exec(text))) {
			if (m.index > last) out.push(text.slice(last, m.index));
			const word = m[1];
			// Command name = first token of the word (params follow a space).
			const name = word.slice(1).split(/[^\w:-]/)[0];
			out.push(
				known.has(name) ? (
					<mark key={key++} className="slash-highlight">
						{word}
					</mark>
				) : (
					word
				),
			);
			last = m.index + word.length;
		}
		if (last < text.length) out.push(text.slice(last));
		// Trailing zero-width space keeps the last (empty) line tall so the
		// highlight stays aligned with the textarea when it wraps.
		out.push("\u200b");
		return out;
	}, [text, commands]);

	const syncHighlightScroll = useCallback(() => {
		const el = textareaRef.current;
		const hl = highlightRef.current;
		if (el && hl) hl.scrollTop = el.scrollTop;
	}, []);

	return (
		<div className="composer-wrap" onDragOver={(e) => e.preventDefault()} onDrop={handleDrop}>
			<QueueBar
				queuedMessages={queuedMessages}
				queuePaused={queuePaused}
				editingQueueId={editingQueueId}
				onQueueSendNow={onQueueSendNow}
				onQueueDelete={onQueueDelete}
				onQueueReorder={onQueueReorder}
				onStartEdit={startQueueEdit}
				t={t}
			/>
			<ContextChips
				workspace={workspace}
				workspaces={workspaces}
				gitState={gitState}
				onPickWorkspace={onPickWorkspace}
				onSelectWorkspace={onSelectWorkspace}
				onCreateProject={onCreateProject}
				onStartNoProject={onStartNoProject}
				onCheckoutBranch={onCheckoutBranch}
				onCreateBranch={onCreateBranch}
				onOpenGitGraph={() => setGitGraphOpen(true)}
				t={t}
			/>
			<div className="composer">
				<AutocompletePopovers
					baseId={baseId}
					reduce={reduce}
					atOpen={atOpen}
					atFiltered={atFiltered}
					atIndex={atIndex}
					atGlide={atGlide}
					atListRef={atListRef}
					onAtHover={(idx) => {
						setAtGlide(true);
						setAtIndex(idx);
					}}
					onAtSelect={insertAtReference}
					slashOpen={slashOpen}
					slashFiltered={slashFiltered}
					slashIndex={slashIndex}
					slashGlide={slashGlide}
					slashListRef={slashListRef}
					onSlashHover={(idx) => {
						setSlashGlide(true);
						setSlashIndex(idx);
					}}
					onSlashSelect={insertSlashCommand}
					slashSourceLabel={slashSourceLabel}
					t={t}
				/>
				{editingQueueId && (
					<div className="queue-editing-hint">
						<span>{t.chat.queueEditing}</span>
						<button className="link-btn" onClick={cancelQueueEdit}>
							{t.chat.queueCancelEdit}
						</button>
					</div>
				)}
				{extError && (
					<div className="ext-editor-error">
						<span>{extError}</span>
						<button className="link-btn" onClick={() => setExtError(null)}>
							{t.app.close}
						</button>
					</div>
				)}
				{attachError && (
					<div className="ext-editor-error">
						<span>{attachError}</span>
						<button className="link-btn" onClick={() => setAttachError(null)}>
							{t.app.close}
						</button>
					</div>
				)}
				{attachments.length > 0 && (
					<div className="attachment-strip">
						{attachments.map((a) => (
							<AttachmentChip
								key={a.id}
								attachment={a}
								onRemove={() => setAttachments((prev) => prev.filter((x) => x.id !== a.id))}
							/>
						))}
					</div>
				)}
				<div className={`composer-input-wrap${isComposing ? " composing" : ""}`}>
					<textarea
						ref={textareaRef}
						rows={2}
						value={text}
						disabled={!connected && !workspace}
						placeholder={
							!workspace
								? t.chat.noWorkspace
								: running
									? t.chat.placeholderBusy
									: t.chat.placeholder
						}
						onChange={(e: ChangeEvent<HTMLTextAreaElement>) => {
							caretRef.current = e.target.selectionStart;
							setText(e.target.value);
						}}
						onSelect={(e) => {
							caretRef.current = (e.target as HTMLTextAreaElement).selectionStart;
							setCaretTick((n) => n + 1);
						}}
						onClick={(e) => {
							caretRef.current = (e.target as HTMLTextAreaElement).selectionStart;
							setCaretTick((n) => n + 1);
						}}
						onKeyUp={(e) => {
							caretRef.current = (e.target as HTMLTextAreaElement).selectionStart;
							setCaretTick((n) => n + 1);
						}}
						onScroll={syncHighlightScroll}
						onPaste={handlePaste}
						onKeyDown={(e) => {
							// IME composition in flight (Enter confirms a candidate,
							// arrows flip candidate pages, Escape cancels the
							// composition): never let the menus, history nav or
							// send logic intercept those keys — the default
							// language is zh, so this is the common case, and the
							// history branch would even overwrite the draft.
							if (isComposing || e.nativeEvent.isComposing) return;
							// `@` file-reference menu navigation (takes priority).
							if (atOpen) {
								if (e.key === "ArrowDown") {
									e.preventDefault();
									setAtGlide(false);
									setAtIndex((i) => Math.min(i + 1, atFiltered.length - 1));
									return;
								}
								if (e.key === "ArrowUp") {
									e.preventDefault();
									setAtGlide(false);
									setAtIndex((i) => Math.max(i - 1, 0));
									return;
								}
								if (e.key === "Tab" && activeAt) {
									e.preventDefault();
									insertAtReference(activeAt);
									return;
								}
								if (e.key === "Escape") {
									e.preventDefault();
									// Replace the `@query` token with a plain `@` and close.
									setText((cur) => {
										const before = cur.slice(0, caretRef.current);
										const start = atMatch ? before.lastIndexOf(atMatch.token) : -1;
										if (start < 0) return cur;
										return cur.slice(0, start) + "@" + cur.slice(caretRef.current);
									});
									return;
								}
								if (e.key === "Enter" && !e.shiftKey && activeAt) {
									e.preventDefault();
									insertAtReference(activeAt);
									return;
								}
							}
							// Slash-command menu navigation (takes priority over send).
							if (slashOpen) {
								if (e.key === "ArrowDown") {
									e.preventDefault();
									setSlashGlide(false);
									setSlashIndex((i) => Math.min(i + 1, slashFiltered.length - 1));
									return;
								}
								if (e.key === "ArrowUp") {
									e.preventDefault();
									setSlashGlide(false);
									setSlashIndex((i) => Math.max(i - 1, 0));
									return;
								}
								if (e.key === "Tab" && activeSlash) {
									e.preventDefault();
									insertSlashCommand(activeSlash);
									return;
								}
								if (e.key === "Escape") {
									e.preventDefault();
									setSlashDismissed(true);
									setSlashIndex(0);
									return;
								}
								if (
									e.key === "Enter" &&
									!e.shiftKey &&
									!isComposing &&
									!e.nativeEvent.isComposing &&
									activeSlash
								) {
									e.preventDefault();
									insertSlashCommand(activeSlash);
									return;
								}
							}
							if (e.key === "Enter" && !e.shiftKey) {
								if (isComposing || e.nativeEvent.isComposing) return;
								e.preventDefault();
								submit(editingQueueId ? "normal" : running ? sendDuringRun : "normal");
								return;
							}
							// Prompt history: ↑ on the first line / empty draft goes
							// back; ↓ returns to newer entries (TUI historyPrevious/Next).
							if (e.key === "ArrowUp") {
								const caret = caretRef.current;
								const atLineStart = caret === 0 || text.slice(0, caret).lastIndexOf("\n") === -1;
								if (!e.shiftKey && atLineStart && historyRef.current.length > 0) {
									e.preventDefault();
									historyPrev();
									return;
								}
							}
							if (e.key === "ArrowDown") {
								const caret = caretRef.current;
								const atLineEnd = caret === text.length || text.slice(caret).indexOf("\n") === -1;
								if (!e.shiftKey && atLineEnd && historyIndexRef.current >= 0) {
									e.preventDefault();
									historyNext();
									return;
								}
							}
							// Shift+Tab cycles the thinking level (TUI shift+tab) when no
							// completion menu is open.
							if (e.shiftKey && e.key === "Tab" && !slashOpen && !atOpen) {
								e.preventDefault();
								onCycleThinking();
								return;
							}
							// Ctrl+G: edit the draft in the system editor (TUI ctrl+g).
							if (e.ctrlKey && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "g") {
								e.preventDefault();
								openExternalEditor();
								return;
							}
						}}
						onCompositionStart={() => setIsComposing(true)}
						onCompositionEnd={() => setIsComposing(false)}
					/>
					<div className="composer-highlight" ref={highlightRef} aria-hidden>
						{slashHighlight}
					</div>
				</div>
				<div className="composer-toolbar">
					<div className="composer-left">
						<DropdownMenu open={addMenuOpen} onOpenChange={setAddMenuOpen}>
							<Tooltip content={addMenuOpen ? null : t.chat.attach} side="top">
								<DropdownMenuTrigger disabled={!connected && !workspace}>
									<Button
										type="button"
										variant="ghost"
										size="icon"
										className="size-8 rounded-full data-[state=open]:bg-foreground/[0.06] data-[state=open]:text-foreground"
										aria-label={t.chat.attach}
										disabled={!connected && !workspace}
									>
										<motion.span
											aria-hidden="true"
											animate={{ rotate: addMenuOpen ? 45 : 0 }}
											transition={reduce ? { duration: 0 } : SPRING_SWAP}
											className="flex"
										>
											<Plus className="size-4" />
										</motion.span>
									</Button>
								</DropdownMenuTrigger>
							</Tooltip>
							<DropdownMenuContent side="top" align="start" sideOffset={8} className="w-60">
								<DropdownMenuItem onSelect={() => fileInputRef.current?.click()}>
									<Paperclip className="size-4 shrink-0 text-muted-foreground" />
									<span className="truncate">{t.chat.attach}</span>
								</DropdownMenuItem>
								<DropdownMenuItem
									disabled={!workspacePath || projectFileCache.length === 0}
									onSelect={triggerAtMention}
								>
									<FileCode2 className="size-4 shrink-0 text-muted-foreground" />
									<span className="truncate">{t.chat.referenceFile}</span>
									<span className="ml-auto font-mono text-[11px] text-muted-foreground">@</span>
								</DropdownMenuItem>
								<DropdownMenuItem onSelect={openExternalEditor}>
									<ExternalLink className="size-4 shrink-0 text-muted-foreground" />
									<span className="truncate">{t.hotkeys.externalEditor}</span>
									<span className="ml-auto font-mono text-[11px] text-muted-foreground">^G</span>
								</DropdownMenuItem>
							</DropdownMenuContent>
						</DropdownMenu>
						<input
							ref={fileInputRef}
							type="file"
							multiple
							className="hidden-input"
							onChange={(e) => {
								const files = Array.from(e.target.files ?? []);
								e.target.value = "";
								void addFiles(files);
							}}
						/>

						<PermissionModePicker
							mode={permissionMode}
							onModeChange={onPermissionModeChange}
							t={t}
						/>
						{running && hasDraft && (
							<Tabs
								value={sendDuringRun}
								onValueChange={(v) => onSendDuringRunChange(v as "steer" | "followUp")}
								variant="segment"
							>
								<TabsList className="border border-border bg-secondary/60 p-0.5">
									<TabsTrigger
										value="steer"
										className="gap-1 px-2 py-0.5 text-[11px]"
										title={t.chat.steer}
									>
										<BoltIcon size={12} />
										<span>{t.chat.steer}</span>
									</TabsTrigger>
									<TabsTrigger
										value="followUp"
										className="px-2 py-0.5 text-[11px]"
										title={t.chat.followUp}
									>
										<span>{t.chat.followUp}</span>
									</TabsTrigger>
								</TabsList>
							</Tabs>
						)}
					</div>

					<div className="composer-right">
						{showContextUsage && stats && (
							<ContextUsagePopover
								stats={stats}
								connected={connected}
								streaming={streaming}
								onCompact={onCompact}
								t={t}
							/>
						)}
						<ModelPicker
							open={modelMenuOpen}
							onOpenChange={setModelMenuOpen}
							connected={connected}
							models={models}
							model={model}
							modelsLoading={modelsLoading}
							onModelChange={onModelChange}
							thinkingLevel={thinkingLevel}
							thinkingLevels={availableThinkingLevels}
							onThinkingLevelChange={onThinkingLevelChange}
							onOpenProviders={onOpenProviders}
							t={t}
						/>

						{/* When a run is active AND the user typed a steer/followUp draft,
						    keep a dedicated send button beside the orbiting stop button. */}
						{running && hasDraft ? (
							<Tooltip content={t.chat.send} side="top">
								<Button
									type="button"
									size="icon"
									className="size-8 rounded-full"
									disabled={busy || (!connected && !workspace)}
									onClick={() => submit(editingQueueId ? "normal" : sendDuringRun)}
									aria-label={t.chat.send}
								>
									<ArrowUp className="size-4" />
								</Button>
							</Tooltip>
						) : null}

						<span className="relative flex">
							<Tooltip content={running ? t.chat.abort : t.chat.send} side="top">
								<Button
									type="button"
									size="icon"
									disabled={running ? aborting : busy || !hasDraft || (!connected && !workspace)}
									onClick={running ? onAbort : () => submit("normal")}
									aria-label={running ? t.chat.abort : t.chat.send}
									className={cn(
										"size-8 rounded-full",
										!running &&
											(!hasDraft || (!connected && !workspace)) &&
											"bg-foreground/[0.06] text-muted-foreground disabled:opacity-100",
									)}
								>
									<AnimatePresence initial={false} mode="popLayout">
										<motion.span
											key={running ? "stop" : "send"}
											initial={
												reduce
													? { opacity: 1 }
													: { opacity: 0, y: 3, scale: 0.8, filter: "blur(2px)" }
											}
											animate={{ opacity: 1, y: 0, scale: 1, filter: "blur(0px)" }}
											exit={
												reduce
													? { opacity: 0 }
													: { opacity: 0, y: -3, scale: 0.8, filter: "blur(2px)" }
											}
											transition={reduce ? { duration: 0 } : SPRING_SWAP}
											className="grid place-items-center"
										>
											{running ? (
												<Square className="size-3 fill-current" />
											) : (
												<ArrowUp className="size-4" />
											)}
										</motion.span>
									</AnimatePresence>
								</Button>
							</Tooltip>
							<AnimatePresence>
								{running ? (
									<motion.svg
										key="working"
										aria-hidden="true"
										viewBox="0 0 40 40"
										initial={{ opacity: 0, scale: reduce ? 1 : 0.9 }}
										animate={{ opacity: 1, scale: 1, rotate: reduce ? 0 : 360 }}
										exit={{ opacity: 0, transition: { duration: 0.15, ease: EASE_OUT } }}
										transition={{
											opacity: { duration: 0.2, ease: EASE_OUT },
											scale: { duration: 0.2, ease: EASE_OUT },
											rotate: {
												duration: 1,
												ease: "linear",
												repeat: Number.POSITIVE_INFINITY,
											},
										}}
										className="pointer-events-none absolute -inset-1 size-10 text-primary"
									>
										<circle
											cx="20"
											cy="20"
											r="19"
											fill="none"
											stroke="currentColor"
											strokeOpacity={0.15}
											strokeWidth="1.5"
										/>
										<circle
											cx="20"
											cy="20"
											r="19"
											fill="none"
											stroke="currentColor"
											strokeWidth="1.5"
											strokeLinecap="round"
											strokeDasharray="30 90"
										/>
									</motion.svg>
								) : null}
							</AnimatePresence>
						</span>
					</div>
				</div>
			</div>
			<GitGraphDialog
				open={gitGraphOpen}
				onClose={() => setGitGraphOpen(false)}
				project={workspacePath}
				t={t}
			/>
		</div>
	);
});
