import { memo, useId, useMemo, useState } from "react";
import {
	ChevronDown,
	FilePenLine,
	FileText,
	FolderSearch,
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
import { SPRING_SWAP } from "@/lib/ease";

/**
 * Tool call / thinking rendering, shared by the message rows and the folded
 * meta groups. The card is beui's ToolResult: a status pill (running spinner
 * / success check / error cross) with an ActionSwapRoll on the title and a
 * collapsible body whose output renders through AgentCode (shiki), plus a
 * built-in copy action. The card always renders collapsed (defaultOpen=false)
 * and stays that way: beui's auto-open/auto-collapse transitions only fire on
 * a status CHANGE while mounted, but the card mounts with its status already
 * set (running or done), so they never trigger.
 *
 * summarizeArgs stays the Percho port: command → filePath/path/file → url,
 * with regex fallback while args stream in as partial JSON.
 */

export type ToolBlockT = Extract<Block, { kind: "tool" }>;

/** Percho summarizeArgs verbatim: command → filePath/path/file → url; while
 * args stream in as partial JSON, fall back to priority regex extraction. */
function summarizeArgs(args: string): string {
	if (!args || args === "{}") return "";
	try {
		const parsed = JSON.parse(args) as Record<string, unknown>;
		const command = parsed.command ?? parsed.cmd;
		if (typeof command === "string") return command;
		const filePath = parsed.filePath ?? parsed.path ?? parsed.file;
		if (typeof filePath === "string") return filePath;
		const url = parsed.url;
		return typeof url === "string" ? url : "";
	} catch {
		// 流式中的不完整 JSON：按优先级正则抽取字段值（值允许未闭合，随流式增长原地更新）
		for (const key of ["command", "cmd", "filePath", "path", "file", "url"]) {
			const value = args.match(new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.)*)`))?.[1];
			if (value) return value;
		}
	}
	const trimmed = args.slice(0, 120);
	return trimmed.length < args.length ? `${trimmed}…` : trimmed;
}

const displayName = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

function toolIcon(name: string) {
	const key = name.toLowerCase();
	if (key === "read") return <FileText className="size-3.5" />;
	if (key === "edit" || key === "write" || key.includes("apply") || key.includes("patch")) {
		return <FilePenLine className="size-3.5" />;
	}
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
	t,
}: {
	block: ToolBlockT;
	/** The call's output — attached from the following tool-result message,
	 * or the block itself when this card renders an orphan result. */
	result?: ToolBlockT | null;
	running: boolean;
	/** Supplies the card's user-facing strings (status pill, copy/retry,
	 * section labels) in the active language. */
	t?: MessageCatalog;
}) {
	const summary = summarizeArgs(block.args);
	const error = block.error || result?.error;
	// orphan result（无配对调用的纯结果消息）：args 本身就是输出文本
	const callArgs = block.result ? "" : block.args;
	const output = (block.result ? block.args : (result?.args ?? "")).replace(/\n+$/, "");
	const labels = t
		? {
				running: t.chat.toolRunning,
				success: t.chat.toolCompleted,
				error: t.chat.toolFailed,
				cancelled: t.chat.toolCancelled,
				copy: t.chat.copyResult,
				copied: t.chat.copied,
				retry: t.chat.toolRetry,
			}
		: undefined;

	return (
		<ToolResult
			tool={displayName(block.name)}
			title={summary}
			icon={toolIcon(block.name)}
			status={running ? "running" : error ? "error" : "success"}
			kind={/bash|command|exec|shell/i.test(block.name) ? "terminal" : "custom"}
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
		</ToolResult>
	);
});

export const ThinkingBlock = memo(function ThinkingBlock({
	text,
	streaming = false,
	nested = false,
	t,
}: {
	text: string;
	streaming?: boolean;
	/** When rendered inside a mixed MetaGroup's AgentActivity, use lightweight
	 *  AgentDisclosure instead of nesting a second AgentActivity viewport. */
	nested?: boolean;
	t: MessageCatalog;
}) {
	const [open, setOpen] = useState(false);
	const reduce = useReducedMotion() ?? false;
	const baseId = useId();
	const items = useMemo<AgentActivityItem[]>(() => {
		if (nested) return [];
		const paragraphs = text
			.split(/\n{2,}/)
			.map((p) => p.trim())
			.filter(Boolean);
		if (paragraphs.length === 0) {
			return [{ id: "thinking-0", type: "text", content: text }];
		}
		return paragraphs.map((content, index) => ({
			id: `thinking-${index}`,
			type: "text" as const,
			content: <span className="whitespace-pre-wrap text-xs leading-relaxed">{content}</span>,
		}));
	}, [nested, text]);

	if (nested) {
		const triggerId = `${baseId}-trigger`;
		const contentId = `${baseId}-content`;
		return (
			<div className="think-row">
				<button
					id={triggerId}
					type="button"
					aria-expanded={open}
					aria-controls={contentId}
					onClick={() => setOpen((v) => !v)}
					className="group flex items-center gap-1.5 py-0.5 text-xs text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
				>
					<span>{t.chat.thinking}</span>
					<motion.span
						aria-hidden="true"
						animate={{ rotate: open ? 180 : 0 }}
						transition={reduce ? { duration: 0 } : SPRING_SWAP}
						className="flex text-muted-foreground/55 transition-colors group-hover:text-muted-foreground"
					>
						<ChevronDown className="size-3" />
					</motion.span>
				</button>
				<AgentDisclosure id={contentId} role="region" aria-labelledby={triggerId} open={open}>
					<div className="mt-1 border-l-2 border-border/70 pl-2.5 text-xs leading-relaxed whitespace-pre-wrap text-muted-foreground">
						{text}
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
				status={streaming ? "working" : "complete"}
				activeLabel={t.chat.metaThinking}
				summary={t.chat.thinking}
				defaultOpen={false}
				collapseOnComplete
				maxHeight={180}
				className="text-xs"
				contentClassName="border-l-2 border-border/70 pl-2.5 py-1"
			/>
		</div>
	);
});
