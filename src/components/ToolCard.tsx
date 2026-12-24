import { memo, useEffect, useId, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
	Brain,
	ChevronDown,
	FilePenLine,
	FileText,
	FolderSearch,
	ListTodo,
	Search,
	SquareTerminal,
	Wrench,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { Block } from "../chat-types";
import type { MessageCatalog } from "../i18n";
import { AgentActivity, type AgentActivityItem } from "./agents/agent-activity";
import { AgentDisclosure } from "./agents/agent-disclosure";
import { ToolResult, ToolResultOutput } from "./agents/tool-result";
import {
	extractThoughtSummary,
	extractToolEditDiffCounts,
	formatRelativePath,
	normalizeThoughtText,
	toolVerb,
} from "./timeline-utils";
import { SPRING_SWAP } from "@/lib/ease";
import { cn } from "@/lib/utils";

/**
 * Tool call / thinking rendering, shared by message rows and timeline meta groups.
 */

export type ToolBlockT = Extract<Block, { kind: "tool" }>;

function singleLine(value: string, maxLen?: number): string {
	const clean = value.replace(/\s+/g, " ").trim();
	if (!maxLen || clean.length <= maxLen) return clean;
	return `${clean.slice(0, Math.max(1, maxLen - 1)).trimEnd()}…`;
}

/** Summarize args in priority order: command → path → url → pattern/query → todos → description/task/prompt, with partial JSON regex fallback. */
export function summarizeToolArgs(args: string): string {
	if (!args || args === "{}") return "";
	try {
		const parsed = JSON.parse(args) as Record<string, unknown>;
		const command = parsed.command ?? parsed.cmd;
		if (typeof command === "string") return singleLine(command);
		const filePath = parsed.filePath ?? parsed.path ?? parsed.file;
		if (typeof filePath === "string") return filePath.trim();
		const url = parsed.url;
		if (typeof url === "string") return url.trim();
		const query = parsed.pattern ?? parsed.query;
		if (typeof query === "string") return singleLine(query);
		if (Array.isArray(parsed.todos)) {
			const total = parsed.todos.length;
			if (total === 0) return "";
			let done = 0;
			let activeContent = "";
			for (const item of parsed.todos) {
				if (!item || typeof item !== "object") continue;
				const rec = item as Record<string, unknown>;
				if (rec.status === "completed") done += 1;
				else if (rec.status === "in_progress" && !activeContent && typeof rec.content === "string") {
					activeContent = singleLine(rec.content, 50);
				}
			}
			return activeContent ? `${done}/${total} · ${activeContent}` : `${done}/${total}`;
		}
		const detail = parsed.description ?? parsed.task ?? parsed.prompt;
		return typeof detail === "string" ? singleLine(detail, 80) : "";
	} catch {
		for (const key of [
			"command",
			"cmd",
			"filePath",
			"path",
			"file",
			"url",
			"pattern",
			"query",
			"description",
			"task",
		]) {
			const value = args.match(new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`))?.[1];
			if (value) return singleLine(value);
		}
	}
	const trimmed = args.slice(0, 120);
	return trimmed.length < args.length ? `${trimmed}…` : trimmed;
}

function isFilePathTool(name: string): boolean {
	const key = name.toLowerCase();
	return (
		key === "read" ||
		key === "edit" ||
		key === "write" ||
		key.includes("apply") ||
		key.includes("patch") ||
		key.startsWith("ls") ||
		key.startsWith("tree") ||
		key.startsWith("find") ||
		key.startsWith("glob")
	);
}

function toolIcon(name: string) {
	const key = name.toLowerCase();
	if (key === "read") return <FileText className="size-3.5" />;
	if (key === "edit" || key === "write" || key.includes("apply") || key.includes("patch")) {
		return <FilePenLine className="size-3.5" />;
	}
	if (/^todo(?:_?write)?$|^update_?todos?$/.test(key)) return <ListTodo className="size-3.5" />;
	if (key.startsWith("grep") || key.startsWith("search")) return <Search className="size-3.5" />;
	if (
		key.startsWith("ls") ||
		key.startsWith("glob") ||
		key.startsWith("find") ||
		key.startsWith("tree")
	) {
		return <FolderSearch className="size-3.5" />;
	}
	if (/bash|command|exec|shell|^cmd$/i.test(key)) return <SquareTerminal className="size-3.5" />;
	return <Wrench className="size-3.5" />;
}

export const ToolCard = memo(function ToolCard({
	block,
	result,
	running,
	workspace,
	t,
}: {
	block: ToolBlockT;
	/** The call's output — attached from the following tool-result message,
	 * or the block itself when this card renders an orphan result. */
	result?: ToolBlockT | null;
	running: boolean;
	workspace?: string | null;
	/** Supplies the card's user-facing strings in the active language. */
	t?: MessageCatalog;
}) {
	const rawSummary = useMemo(() => summarizeToolArgs(block.args), [block.args]);
	const icon = useMemo(() => toolIcon(block.name), [block.name]);
	const error = block.error || result?.error;
	const callArgs = block.result ? "" : block.args;
	const output = (block.result ? block.args : (result?.args ?? "")).replace(/\n+$/, "");
	const resultImages = useMemo(
		() => ((block.result ? block.images : result?.images) ?? []).filter((img) => img.data.length > 0),
		[block.result, block.images, result?.images],
	);
	const [preview, setPreview] = useState<number | null>(null);
	useEffect(() => {
		if (preview === null) return;
		const onKey = (e: KeyboardEvent) => {
			e.stopPropagation();
			if (e.key === "Escape") {
				setPreview(null);
			} else if (e.key === "ArrowRight") {
				setPreview((v) => (v === null ? v : (v + 1) % resultImages.length));
			} else if (e.key === "ArrowLeft") {
				setPreview((v) =>
					v === null ? v : (v - 1 + resultImages.length) % resultImages.length,
				);
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, [preview, resultImages.length]);
	const verb = useMemo(() => toolVerb(block.name, running, t), [block.name, running, t]);
	const isPath = isFilePathTool(block.name);

	const titleNode = useMemo(() => {
		if (!rawSummary) return "";
		if (!isPath) return <span title={rawSummary}>{rawSummary}</span>;
		const rel = formatRelativePath(rawSummary, workspace);
		return (
			<span title={rel.full}>
				{rel.dir ? <span className="text-muted-foreground/55">{rel.dir}</span> : null}
				<span className="font-medium text-foreground/85">{rel.base}</span>
			</span>
		);
	}, [rawSummary, isPath, workspace]);

	const diffCounts = useMemo(
		() => extractToolEditDiffCounts(block.name, block.args),
		[block.name, block.args],
	);

	const metaNode = useMemo(() => {
		if (!diffCounts) return undefined;
		return (
			<span className="inline-flex items-center gap-1 font-mono text-[11px] tabular-nums">
				{diffCounts.added > 0 ? (
					<span className="text-[var(--diff-add)]">+{diffCounts.added}</span>
				) : null}
				{diffCounts.removed > 0 ? (
					<span className="text-[var(--diff-del)]">−{diffCounts.removed}</span>
				) : null}
			</span>
		);
	}, [diffCounts]);

	const labels = useMemo(
		() =>
			t
				? {
						running: t.chat.toolRunning,
						success: t.chat.toolCompleted,
						error: t.chat.toolFailed,
						cancelled: t.chat.toolCancelled,
						copy: t.chat.copyResult,
						copied: t.chat.copied,
						retry: t.chat.toolRetry,
					}
				: undefined,
		[t],
	);

	return (
		<ToolResult
			tool={verb}
			title={titleNode}
			meta={metaNode}
			icon={icon}
			status={running ? "running" : error ? "error" : "success"}
			kind={/bash|command|exec|shell|^cmd$/i.test(block.name) ? "terminal" : "custom"}
			compact
			autoToggleOnRun={false}
			defaultOpen={false}
			maxHeight={260}
			copyText={output || undefined}
			labels={labels}
		>
			{callArgs ? (
				<div className="mb-2">
					<div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
						{t?.chat.toolArgs ?? "args"}
					</div>
					<ToolResultOutput language="json" streaming={running}>
						{callArgs}
					</ToolResultOutput>
				</div>
			) : null}
			{output ? (
				<div>
					<div className="mb-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/60">
						{t?.chat.toolOutput ?? "output"}
					</div>
					<ToolResultOutput language="bash" streaming={running}>
						{output}
					</ToolResultOutput>
				</div>
			) : null}
			{resultImages.length > 0 ? (
				<div className="mt-2 flex flex-wrap gap-2">
					{resultImages.map((img, i) => (
						<button
							key={i}
							type="button"
							className="msg-img-btn"
							aria-label={(t?.chat.imageIndex ?? "Image {n} of {total}")
								.replace("{n}", String(i + 1))
								.replace("{total}", String(resultImages.length))}
							onClick={() => setPreview(i)}
						>
							<img
								src={`data:${img.mimeType};base64,${img.data}`}
								alt=""
								className="max-h-40 max-w-full rounded-md border border-border/60 object-contain"
							/>
						</button>
					))}
				</div>
			) : null}
			{preview !== null && resultImages[preview] && typeof document !== "undefined"
				? createPortal(
						<div
							className="img-overlay"
							role="dialog"
							aria-modal="true"
							aria-label={t?.chat.imagePreview ?? "Image preview"}
							onClick={() => setPreview(null)}
						>
							<img
								src={`data:${resultImages[preview].mimeType};base64,${resultImages[preview].data}`}
								alt=""
								onClick={(e) => e.stopPropagation()}
							/>
							{resultImages.length > 1 ? (
								<span className="img-overlay-count">
									{preview + 1} / {resultImages.length}
								</span>
							) : null}
						</div>,
						document.body,
					)
				: null}
		</ToolResult>
	);
});

export const ThinkingBlock = memo(function ThinkingBlock({
	text,
	summary,
	running = false,
	streaming = false,
	nested = false,
	t,
}: {
	text: string;
	summary?: string;
	running?: boolean;
	streaming?: boolean;
	/** When rendered inside a MetaGroup timeline, use a sleek rail-aligned beat
	 *  instead of nesting a second AgentActivity viewport. */
	nested?: boolean;
	t: MessageCatalog;
}) {
	const [open, setOpen] = useState(false);
	const reduce = useReducedMotion() ?? false;
	const baseId = useId();
	const normalized = useMemo(() => normalizeThoughtText(text), [text]);
	const trimmed = normalized.trim();
	const activeRunning = running || streaming;
	const items = useMemo<AgentActivityItem[]>(() => {
		if (nested) return [];
		const paragraphs = normalized
			.split(/\n{2,}/)
			.map((p) => p.trim())
			.filter(Boolean);
		if (paragraphs.length === 0) {
			return [{ id: "thinking-0", type: "text", content: normalized }];
		}
		return paragraphs.map((content, index) => ({
			id: `thinking-${index}`,
			type: "text" as const,
			content: <span className="whitespace-pre-wrap text-xs leading-relaxed">{content}</span>,
		}));
	}, [nested, normalized]);

	if (!trimmed && !activeRunning) {
		return null;
	}

	if (nested) {
		const triggerId = `${baseId}-trigger`;
		const contentId = `${baseId}-content`;
		const previewLine = summary || extractThoughtSummary(trimmed) || t.chat.thinking;
		return (
			<div className="meta-think-row">
				<button
					id={triggerId}
					type="button"
					aria-expanded={open}
					aria-controls={contentId}
					onClick={() => setOpen((v) => !v)}
					className="group flex min-h-7 w-full items-center gap-2 rounded-md px-1.5 py-0.5 text-left text-xs text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.04] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
				>
					<span
						aria-hidden="true"
						className="grid size-4 shrink-0 place-items-center text-muted-foreground/70"
					>
						<Brain className="size-3.5" />
					</span>
					<span className="min-w-0 flex-1 truncate text-xs leading-5 text-muted-foreground/85 transition-colors group-hover:text-foreground/90">
						{previewLine}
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
					<div className="pl-6 pt-1 pb-1.5">
						<div className="border-l border-border/75 pl-3 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground/90">
							{trimmed || t.chat.metaThinking}
						</div>
					</div>
				</AgentDisclosure>
			</div>
		);
	}

	return (
		<div className="think-row">
			<AgentActivity
				items={items}
				contentType="text"
				status={activeRunning ? "working" : "complete"}
				activeLabel={t.chat.metaThinking}
				summary={(t.chat as { thoughtDone?: string }).thoughtDone ?? t.chat.thinking}
				defaultOpen={false}
				collapseOnComplete
				maxHeight={180}
				className="text-xs"
				contentClassName="border-l border-border/75 pl-3 py-1"
			/>
		</div>
	);
});
