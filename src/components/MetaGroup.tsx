import { memo, useEffect, useId, useMemo, useReducer, useState } from "react";
import { ChevronDown } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { MessageCatalog } from "../i18n";
import { ToolCard, ThinkingBlock } from "./ToolCard";
import { formatDuration } from "../format";
import { AgentActivity, type AgentActivityItem } from "./agents/agent-activity";
import { AgentDisclosure } from "./agents/agent-disclosure";
import { ThinkingShimmer } from "./agents/loading-states/thinking-shimmer";
import { SPRING_SWAP } from "@/lib/ease";
import {
	summarizeCategories,
	type GroupEntry,
	type ToolCategory,
	type TurnChanges,
} from "./chat-rows";

/**
 * MetaGroup — the folded work group rendered through beUI's AgentActivity +
 * ThinkingShimmer. While the agent works, the header shows a pure beUI
 * ThinkingShimmer status line alongside the latest tool/thinking preview; once
 * settled it folds under a category-summary line ("读取 1 个文件 · 编辑 2 个文件").
 */

/** en plural units (zh templates ignore the {unit} param). */
const pluralUnit = (n: number, one: string, many: string) => (n === 1 ? one : many);

const fmt = (s: string, params: Record<string, string | number>): string =>
	s.replace(/\{(\w+)\}/g, (_, k: string) => String(params[k] ?? ""));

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
				.map((s) => s[0]?.toUpperCase() + s.slice(1))
				.join(" ");
			return `${name} ×${n}`;
		}
	}
}

/** One-line activity preview for the running group's latest entry. */
function previewOf(entry: GroupEntry | undefined): {
	kind: "thinking" | "tool";
	name?: string;
	text: string;
} {
	if (!entry) return { kind: "thinking", text: "" };
	if (entry.kind === "thinking") {
		const trimmed = entry.text?.trimEnd() ?? "";
		const nl = trimmed.lastIndexOf("\n");
		return { kind: "thinking", text: nl === -1 ? trimmed : trimmed.slice(nl + 1) };
	}
	const block = entry.block!;
	let text = "";
	try {
		const parsed = JSON.parse(block.args) as Record<string, unknown>;
		const command = parsed.command ?? parsed.cmd;
		if (typeof command === "string") text = command;
		else if (typeof parsed.path === "string") text = parsed.path;
		else if (typeof parsed.query === "string") text = parsed.query;
		else if (typeof parsed.pattern === "string") text = parsed.pattern;
		else if (typeof parsed.url === "string") text = parsed.url;
	} catch {
		/* partial args */
	}
	const name = block.name
		.split("_")
		.map((s) => s[0]?.toUpperCase() + s.slice(1))
		.join(" ");
	return { kind: "tool", name, text };
}

export const MetaGroup = memo(
	function MetaGroup({
		entries,
		live,
		t,
	}: {
		entries: GroupEntry[];
		live: boolean;
		t: MessageCatalog;
	}) {
		const summary = useMemo(() => summarizeCategories(entries), [entries]);
		const errorCount = useMemo(
			() =>
				entries.reduce(
					(acc, e) => (e.kind === "tool" && (e.block?.error || e.result?.error) ? acc + 1 : acc),
					0,
				),
			[entries],
		);
		const lastEntry = entries[entries.length - 1];
		const preview = useMemo(() => previewOf(lastEntry), [lastEntry]);
		const label = preview.kind === "thinking" && live ? t.chat.metaThinking : t.chat.metaWorking;

		// Pure thinking group: stream paragraphs directly into AgentActivity's
		// native `text` mode (capped viewport + top mask + auto-collapse) with
		// no nested disclosure chrome.
		const thinkingOnly = entries.length > 0 && entries.every((e) => e.kind === "thinking");
		const thinkingItems = useMemo<AgentActivityItem[]>(() => {
			if (!thinkingOnly) return [];
			const merged = entries
				.map((e) => e.text ?? "")
				.join("\n\n")
				.split(/\n{2,}/)
				.map((p) => p.trim())
				.filter(Boolean);
			if (merged.length === 0) return [];
			return merged.map((content, index) => ({
				id: `think-${index}`,
				type: "text" as const,
				content: <span className="whitespace-pre-wrap text-xs leading-relaxed">{content}</span>,
			}));
		}, [entries, thinkingOnly]);

		// Activity items: one per entry, content = the existing full renderer
		// (ThinkingBlock / ToolCard) so expansion keeps the complete args +
		// output. The beUI shell contributes the shimmer, disclosure, and summary.
		const items = useMemo<AgentActivityItem[]>(
			() =>
				thinkingOnly
					? thinkingItems
					: entries.map((e) => ({
							id: `${e.msgId}:${e.blockIndex}`,
							type: "text" as const,
							content:
								e.kind === "thinking" ? (
									<ThinkingBlock text={e.text ?? ""} nested t={t} />
								) : (
									<ToolCard
										block={e.block!}
										result={e.result}
										running={live && e.running}
										t={t}
									/>
								),
						})),
			[entries, live, t, thinkingItems, thinkingOnly],
		);

		const summaryLine = thinkingOnly ? (
			<span>{t.chat.thinking}</span>
		) : (
			<span className="meta-summary-line">
				{summary.map((seg, i) => (
					<span key={i} className="meta-seg">
						{summaryLabel(t, seg)}
					</span>
				))}
				{errorCount > 0 ? (
					<span className="meta-seg text-rose-600 dark:text-rose-400">
						{errorCount} {t.chat.toolFailed}
					</span>
				) : null}
			</span>
		);

		// Single settled entry renders cleanly without redundant group chrome.
		if (entries.length === 1 && !live) {
			const e = entries[0];
			return (
				<div className="meta-bare">
					{e.kind === "thinking" ? (
						<ThinkingBlock text={e.text ?? ""} t={t} />
					) : (
						<ToolCard block={e.block!} result={e.result} running={false} t={t} />
					)}
				</div>
			);
		}

		return (
			<div className={`meta-group${live ? " live" : ""}`}>
				<AgentActivity
					items={items}
					contentType={thinkingOnly ? "text" : "mixed"}
					status={live ? "working" : "complete"}
					activeLabel={label}
					summary={summaryLine}
					collapseOnComplete
					// Keep live multi-step bursts inside a calm rolling viewport (220px)
					// and leave settled groups uncapped (null) so expanding any step
					// never hits a nested scroll trap.
					maxHeight={thinkingOnly ? 180 : live ? 220 : null}
					renderWorkingStatus={() => (
						<div className="flex min-w-0 items-center gap-2 text-xs">
							<ThinkingShimmer className="shrink-0 text-xs">{label}</ThinkingShimmer>
							{!thinkingOnly && summary.length > 0 ? (
								<span className="min-w-0 truncate text-[11px] text-muted-foreground/75">
									{summary.map((seg) => summaryLabel(t, seg)).join(" · ")}
								</span>
							) : !thinkingOnly && preview.text ? (
								<span className="min-w-0 truncate font-mono text-[11px] text-muted-foreground/75">
									{preview.name ? `${preview.name}: ` : ""}
									{preview.text}
								</span>
							) : null}
						</div>
					)}
					contentClassName={thinkingOnly ? "border-l-2 border-border/70 pl-2.5 py-1" : "meta-body"}
				/>
			</div>
		);
	},
	(prev, next) => {
		// Cheap equality: same live flag, same length, same per-entry identity.
		if (prev.live !== next.live || prev.t !== next.t || prev.entries.length !== next.entries.length)
			return false;
		for (let i = 0; i < prev.entries.length; i++) {
			const a = prev.entries[i];
			const b = next.entries[i];
			if (a.kind !== b.kind || a.msgId !== b.msgId || a.blockIndex !== b.blockIndex) return false;
			if (a.running !== b.running) return false;
			if (a.kind === "thinking" && a.text !== b.text) return false;
			if (a.kind === "tool") {
				if (a.block !== b.block || a.result !== b.result || a.resultStreaming !== b.resultStreaming)
					return false;
			}
		}
		return true;
	},
);

/** Quiet ticking wall-clock timer: never renders a second spinner/verb so it
 *  never competes with ReasoningText or MetaGroup's ThinkingShimmer above it. */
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
	const [, tick] = useReducer((n: number) => n + 1, 0);
	useEffect(() => {
		if (!live) return;
		const id = window.setInterval(tick, 1000);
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
export function TurnDiffRow({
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
		<TurnTimer
			startedAt={startedAt}
			endedAt={endedAt}
			live={live}
			liveStart={liveStart}
		/>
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
}
