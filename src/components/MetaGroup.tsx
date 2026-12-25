import { memo, useEffect, useId, useMemo, useState } from "react";
import { ChevronDown, FileText } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { MessageCatalog } from "../i18n";
import { ToolCard, ThinkingBlock, summarizeToolArgs } from "./ToolCard";
import { AgentActivity, type AgentActivityItem } from "./agents/agent-activity";
import { AgentDisclosure } from "./agents/agent-disclosure";
import { ThinkingShimmer } from "./agents/loading-states/thinking-shimmer";
import { ActionSwapRollText } from "./motion/action-swap-roll";
import { Loader } from "./motion/loader";
import { SPRING_SWAP } from "@/lib/ease";
import { cn } from "@/lib/utils";
import {
	summarizeCategories,
	type GroupEntry,
	type ToolCategory,
	type TurnChanges,
} from "./chat-rows";
import { formatDuration } from "../format";
import {
	formatRelativePath,
	groupTimelineSteps,
	normalizeThoughtText,
	toolVerb,
} from "./timeline-utils";

/**
 * MetaGroup — renders a group of thinking + tool blocks powered strictly by
 * beUI's <AgentActivity>, <AgentDisclosure>, <ThinkingShimmer>, and <Loader>.
 */

const pluralUnit = (n: number, one: string, many: string) => (n === 1 ? one : many);

const fmt = (s: string, params: Record<string, string | number>): string =>
	s.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? ""));

const MAX_BATCH_CHIPS = 4;

/** One category segment's label ("读取 3 个文件" / "Bash ×2"). */
function summaryLabel(
	t: MessageCatalog,
	seg: { category: ToolCategory; name?: string; count: number },
): string {
	const n = seg.count;
	switch (seg.category) {
		case "read":
			return fmt(t.chat.summaryRead, { n, unit: pluralUnit(n, "file", "files") });
		case "edit":
			return fmt(t.chat.summaryEdit, { n, unit: pluralUnit(n, "file", "files") });
		case "explore":
			return fmt(t.chat.summaryExplore, { n, unit: pluralUnit(n, "time", "times") });
		case "search":
			return fmt(t.chat.summarySearch, { n, unit: pluralUnit(n, "time", "times") });
		case "bash":
			return fmt(t.chat.summaryBash, { n, unit: pluralUnit(n, "command", "commands") });
		case "subagent":
			return fmt(t.chat.summarySubagents, { n, unit: pluralUnit(n, "subagent", "subagents") });
		default: {
			const name = (seg.name ?? "")
				.split("_")
				.map((s) => (s ? s[0].toUpperCase() + s.slice(1) : ""))
				.join(" ");
			return `${name} ×${n}`;
		}
	}
}

/** One-line activity preview strictly for an actively running entry. */
function liveStepPreview(
	entry: GroupEntry | undefined,
	workspace: string | null | undefined,
	t: MessageCatalog,
): string {
	if (!entry || !entry.running) return "";
	if (entry.kind === "thinking") {
		const normalized = normalizeThoughtText(entry.text ?? "").trimEnd();
		if (!normalized) return "";
		const nl = normalized.lastIndexOf("\n");
		return (nl === -1 ? normalized : normalized.slice(nl + 1)).trim();
	}
	const block = entry.block!;
	const verb = toolVerb(block.name, true, t);
	const raw = summarizeToolArgs(block.args);
	if (!raw) return verb;
	const lower = block.name.toLowerCase();
	const display =
		lower === "read" ||
		lower === "edit" ||
		lower === "write" ||
		lower.includes("apply") ||
		lower.includes("patch")
			? formatRelativePath(raw, workspace).display
			: raw;
	return `${verb} ${display}`;
}

/** Collapsed consecutive-read batch row expandable into individual ToolCards via beUI AgentDisclosure. */
const ReadBatchRow = memo(function ReadBatchRow({
	entries,
	workspace,
	t,
}: {
	entries: GroupEntry[];
	workspace?: string | null;
	t: MessageCatalog;
}) {
	const [open, setOpen] = useState(false);
	const reduce = useReducedMotion() ?? false;
	const baseId = useId();
	const triggerId = `${baseId}-trigger`;
	const contentId = `${baseId}-content`;

	const label = summaryLabel(t, { category: "read", count: entries.length });
	const files = useMemo(
		() =>
			entries.map((e) => {
				const raw = summarizeToolArgs(e.block?.args ?? "");
				return formatRelativePath(raw, workspace);
			}),
		[entries, workspace],
	);
	const shown = files.slice(0, MAX_BATCH_CHIPS);
	const remaining = files.length - shown.length;

	return (
		<div className="meta-read-batch w-full text-xs">
			<button
				id={triggerId}
				type="button"
				aria-expanded={open}
				aria-controls={contentId}
				onClick={() => setOpen((v) => !v)}
				className="group flex min-h-7 w-full items-center gap-2 rounded-md px-1.5 py-0.5 text-left text-xs text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background"
			>
				<span
					aria-hidden="true"
					className="grid size-4 shrink-0 place-items-center text-muted-foreground/75"
				>
					<FileText className="size-3.5" />
				</span>
				<span className="shrink-0 font-medium text-foreground/90">{label}</span>
				<span className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden">
					{shown.map((rel, idx) => (
						<span
							key={`${rel.full}:${idx}`}
							title={rel.full}
							className="max-w-[140px] truncate rounded-full bg-muted/75 px-2 py-0.5 font-mono text-[11.5px] leading-4 text-muted-foreground"
						>
							{rel.base || rel.display}
						</span>
					))}
					{remaining > 0 ? (
						<span className="shrink-0 rounded-full bg-muted/75 px-1.5 py-0.5 text-[11px] leading-4 tabular-nums text-muted-foreground/80">
							+{remaining}
						</span>
					) : null}
				</span>
				<motion.span
					aria-hidden="true"
					animate={{ rotate: open ? 180 : 0 }}
					transition={reduce ? { duration: 0 } : SPRING_SWAP}
					className={cn(
						"shrink-0 text-muted-foreground/50 transition-opacity transition-colors group-hover:text-muted-foreground",
						!open && "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
					)}
				>
					<ChevronDown className="size-3" />
				</motion.span>
			</button>
			<AgentDisclosure id={contentId} role="region" aria-labelledby={triggerId} open={open}>
				<div className="meta-read-batch-items space-y-0.5 pl-6 pt-1 pb-1">
					{entries.map((entry) => (
						<ToolCard
							key={`${entry.msgId}:${entry.blockIndex}`}
							block={entry.block!}
							result={entry.result}
							running={false}
							workspace={workspace}
							t={t}
						/>
					))}
				</div>
			</AgentDisclosure>
		</div>
	);
});

export const MetaGroup = memo(
	function MetaGroup({
		entries,
		live,
		workspace,
		t,
	}: {
		entries: GroupEntry[];
		live: boolean;
		workspace?: string | null;
		t: MessageCatalog;
	}) {
		const [userInteracted, setUserInteracted] = useState(false);

		const handleGroupClickCapture = (e: React.MouseEvent<HTMLDivElement>) => {
			if (!live) return;
			const target = e.target;
			if (target instanceof Element && target.closest('button, [role="button"], summary')) {
				setUserInteracted(true);
			}
		};

		const summary = useMemo(() => summarizeCategories(entries), [entries]);
		const errorCount = useMemo(
			() =>
				entries.reduce(
					(acc, e) => (e.kind === "tool" && (e.block?.error || e.result?.error) ? acc + 1 : acc),
					0,
				),
			[entries],
		);

		const activeEntry = useMemo(() => {
			for (let i = entries.length - 1; i >= 0; i--) {
				if (entries[i].running) return entries[i];
			}
			return undefined;
		}, [entries]);

		const stepPreview = useMemo(
			() => liveStepPreview(activeEntry, workspace, t),
			[activeEntry, workspace, t],
		);

		const thinkingOnly = entries.length > 0 && entries.every((e) => e.kind === "thinking");
		const isThinkingWait = !activeEntry || activeEntry.kind === "thinking" || thinkingOnly;
		const label = isThinkingWait && live ? t.chat.metaThinking : t.chat.metaWorking;

		const mergedThinkingText = useMemo(
			() =>
				thinkingOnly
					? normalizeThoughtText(entries.map((e) => e.text ?? "").join("\n\n")).trim()
					: "",
			[entries, thinkingOnly],
		);

		const timelineNodes = useMemo(
			() => (thinkingOnly ? [] : groupTimelineSteps(entries)),
			[entries, thinkingOnly],
		);

		const activityItems = useMemo<AgentActivityItem[]>(() => {
			if (thinkingOnly) {
				const paragraphs = mergedThinkingText
					.split(/\n{2,}/)
					.map((p) => p.trim())
					.filter(Boolean);
				if (paragraphs.length === 0) {
					return [
						{
							id: "thinking-empty",
							type: "text",
							content: (
								<span className="text-xs leading-relaxed text-muted-foreground">
									{t.chat.metaThinking}
								</span>
							),
						},
					];
				}
				return paragraphs.map((p, idx) => ({
					id: `think-p-${idx}`,
					type: "text" as const,
					content: <span className="whitespace-pre-wrap text-xs leading-relaxed">{p}</span>,
				}));
			}

			return timelineNodes.map((node): AgentActivityItem => {
				if (node.kind === "thinking") {
					if (live && node.entry.running) {
						const content =
							normalizeThoughtText(node.entry.text ?? "").trim() || t.chat.metaThinking;
						return {
							id: node.id,
							type: "step",
							status: "active",
							label: (
								<span className="whitespace-pre-wrap text-xs leading-relaxed text-muted-foreground">
									{content}
								</span>
							),
						};
					}
					return {
						id: node.id,
						type: "text",
						content: (
							<ThinkingBlock text={node.entry.text ?? ""} summary={node.summary} nested t={t} />
						),
					};
				}

				if (node.kind === "read-batch") {
					return {
						id: node.id,
						type: "text",
						content: <ReadBatchRow entries={node.entries} workspace={workspace} t={t} />,
					};
				}

				return {
					id: node.id,
					type: "text",
					content: (
						<ToolCard
							block={node.entry.block!}
							result={node.entry.result}
							running={live && node.entry.running}
							workspace={workspace}
							t={t}
						/>
					),
				};
			});
		}, [thinkingOnly, mergedThinkingText, timelineNodes, live, workspace, t]);

		// Single settled entry renders without group chrome — skip empty whitespace-only thoughts.
		if (entries.length === 1 && !live) {
			const e = entries[0];
			if (e.kind === "thinking" && !normalizeThoughtText(e.text ?? "").trim()) {
				return null;
			}
			return (
				<div className="meta-bare">
					{e.kind === "thinking" ? (
						<ThinkingBlock text={e.text ?? ""} t={t} />
					) : (
						<ToolCard
							block={e.block!}
							result={e.result}
							running={false}
							workspace={workspace}
							t={t}
						/>
					)}
				</div>
			);
		}

		const liveDetailText = !thinkingOnly ? stepPreview : "";
		const activeStepKey = activeEntry
			? `${activeEntry.msgId}:${activeEntry.blockIndex}:${activeEntry.kind}`
			: "idle";
		const thoughtDoneLabel = (t.chat as { thoughtDone?: string }).thoughtDone ?? t.chat.thinking;
		const settledSummary = thinkingOnly ? (
			<span>{thoughtDoneLabel}</span>
		) : (
			<span className="meta-summary-line">
				{summary.map((seg, i) => (
					<span key={i} className="meta-seg">
						{summaryLabel(t, seg)}
					</span>
				))}
				{errorCount > 0 ? (
					<span className="meta-seg text-destructive">
						{errorCount} {t.chat.toolFailed}
					</span>
				) : null}
			</span>
		);

		return (
			<div className={cn("meta-group", live && "live")} onClickCapture={handleGroupClickCapture}>
				<AgentActivity
					items={activityItems}
					contentType={thinkingOnly ? "text" : "mixed"}
					status={live ? "working" : "complete"}
					collapseOnComplete={!userInteracted}
					onOpenChange={(open) => {
						if (!open) setUserInteracted(false);
					}}
					maxHeight={live && !userInteracted ? 220 : null}
					contentClassName={
						thinkingOnly ? "border-l border-border/75 pl-3 py-1" : "space-y-0.5 py-1"
					}
					renderWorkingStatus={() => (
						<span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
							<Loader
								variant="spinner"
								size={12}
								speed={1.1}
								className="shrink-0 text-muted-foreground/80"
							/>
							<ThinkingShimmer className="shrink-0 text-[13px]">{label}</ThinkingShimmer>
							{liveDetailText ? (
								<ActionSwapRollText
									value={activeStepKey}
									className="min-w-0 max-w-full overflow-hidden text-xs text-muted-foreground/75"
								>
									{liveDetailText}
								</ActionSwapRollText>
							) : null}
						</span>
					)}
					renderCompletedStatus={() => settledSummary}
				/>
			</div>
		);
	},
	(prev, next) => {
		if (
			prev.live !== next.live ||
			prev.t !== next.t ||
			prev.workspace !== next.workspace ||
			prev.entries.length !== next.entries.length
		) {
			return false;
		}
		for (let i = 0; i < prev.entries.length; i++) {
			const a = prev.entries[i];
			const b = next.entries[i];
			if (a.kind !== b.kind || a.msgId !== b.msgId || a.blockIndex !== b.blockIndex) return false;
			if (a.running !== b.running) return false;
			if (a.kind === "thinking" && a.text !== b.text) return false;
			if (a.kind === "tool") {
				if (
					a.block !== b.block ||
					a.result !== b.result ||
					a.resultStreaming !== b.resultStreaming
				) {
					return false;
				}
			}
		}
		return true;
	},
);

/** Quiet ticking wall-clock timer: never renders a second spinner/verb so it
 *  never competes with GapLiveChip or MetaGroup's ThinkingShimmer above it. */
function TurnTimer({
	startedAt,
	endedAt,
	live,
	liveStart,
}: {
	startedAt: number | null;
	endedAt: number | null;
	live: boolean;
	liveStart: number | null;
}) {
	const [, tick] = useState(0);
	useEffect(() => {
		if (!live) return;
		const id = window.setInterval(() => tick((n) => n + 1), 1000);
		return () => window.clearInterval(id);
	}, [live]);
	const elapsed = live
		? Math.max(0, Date.now() - (startedAt ?? liveStart ?? Date.now()))
		: startedAt !== null && endedAt !== null
			? Math.max(0, endedAt - startedAt)
			: null;
	if (elapsed === null || (!live && elapsed < 1000)) return null;
	return (
		<span role="timer" className={`turn-diff-timer${live ? " turn-diff-timer-live" : ""}`}>
			<svg
				width="12"
				height="12"
				viewBox="0 0 24 24"
				fill="none"
				stroke="currentColor"
				strokeWidth="2"
				strokeLinecap="round"
				aria-hidden="true"
			>
				<circle cx="12" cy="12" r="9" />
				<path d="M12 7v5l3 3" />
			</svg>
			<span className="turn-diff-timer-num">{formatDuration(elapsed)}</span>
		</span>
	);
}

/**
 * Turn footer row: timer first (every turn), file-change chip when the turn
 * touched files. Expanding uses beUI's AgentDisclosure; clicking a file opens
 * the diff sidebar.
 */
export const TurnDiffRow = memo(function TurnDiffRow({
	changes,
	startedAt,
	endedAt,
	live,
	liveStart,
	entering,
	onOpenDiff,
	t,
}: {
	changes: TurnChanges | null;
	startedAt: number | null;
	endedAt: number | null;
	live: boolean;
	liveStart: number | null;
	entering?: boolean;
	onOpenDiff?: () => void;
	t: MessageCatalog;
}) {
	const [open, setOpen] = useState(false);
	const reduce = useReducedMotion() ?? false;
	const baseId = useId();
	const triggerId = `${baseId}-trigger`;
	const contentId = `${baseId}-content`;
	const enterCls = entering ? " turn-diff-enter" : "";
	const timer = (
		<TurnTimer startedAt={startedAt} endedAt={endedAt} live={live} liveStart={liveStart} />
	);
	if (!changes) {
		return <div className={`turn-diff-plain${live ? " live" : ""}${enterCls}`}>{timer}</div>;
	}
	const fileCount = changes.files.length;
	return (
		<div className={`turn-diff${live ? " live" : ""}${enterCls}`}>
			<button
				id={triggerId}
				type="button"
				className="turn-diff-head"
				aria-expanded={open}
				aria-controls={contentId}
				onClick={() => setOpen((v) => !v)}
			>
				{timer}
				<span className="turn-diff-sep" aria-hidden="true">
					·
				</span>
				<span className="turn-diff-title">
					{fmt(t.diff.filesChanged, {
						count: fileCount,
						unit: pluralUnit(fileCount, "file", "files"),
					})}
				</span>
				<span className="turn-diff-stat turn-diff-added">+{changes.totalAdded}</span>
				<span className="turn-diff-stat turn-diff-removed">−{changes.totalRemoved}</span>
				<motion.span
					aria-hidden="true"
					animate={{ rotate: open ? 180 : 0 }}
					transition={reduce ? { duration: 0 } : SPRING_SWAP}
					className="flex shrink-0 text-muted-foreground/60"
				>
					<ChevronDown className="size-3" />
				</motion.span>
			</button>
			<AgentDisclosure id={contentId} role="region" aria-labelledby={triggerId} open={open}>
				<div className="turn-diff-files">
					{changes.files.map((f) => (
						<button
							key={f.path}
							type="button"
							className="turn-diff-file"
							title={f.path}
							onClick={() => {
								setOpen(false);
								onOpenDiff?.();
							}}
						>
							<span className="turn-diff-path">{`\u200e${f.path}`}</span>
							<span className="turn-diff-stat">
								<span className="turn-diff-added">+{f.added}</span>{" "}
								<span className="turn-diff-removed">−{f.removed}</span>
							</span>
						</button>
					))}
				</div>
			</AgentDisclosure>
		</div>
	);
});
