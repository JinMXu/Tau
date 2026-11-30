import { memo, useCallback, useEffect, useRef, useState } from "react";
import { Archive, Gauge, Sparkles, Timer } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { SessionStats } from "../chat-types";
import type { MessageCatalog } from "../i18n";
import {
	MorphPopover,
	MorphPopoverContent,
	MorphPopoverTrigger,
} from "./motion/popover-morph";
import { EASE_OUT } from "@/lib/ease";
import { cn } from "@/lib/utils";

function formatCompactTokens(n: number): string {
	if (n >= 1_000_000) {
		const m = n / 1_000_000;
		return `${m >= 10 || Number.isInteger(m) ? m.toFixed(m >= 10 ? 1 : 0) : m.toFixed(2)}M`;
	}
	if (n >= 1_000) {
		const k = n / 1_000;
		return `${k >= 100 || Number.isInteger(k) ? Math.round(k) : k.toFixed(1)}K`;
	}
	return String(n);
}

function formatTTFT(ms: number): string {
	return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

export const ContextUsagePopover = memo(function ContextUsagePopover({
	stats,
	connected,
	streaming,
	onCompact,
	t,
}: {
	stats: SessionStats;
	connected: boolean;
	streaming: boolean;
	onCompact?: () => void;
	t: MessageCatalog;
}) {
	const usage = stats.contextUsage;
	const reduce = useReducedMotion() ?? false;
	const [open, setOpen] = useState(false);
	const pinnedRef = useRef(false);
	const closeTimerRef = useRef<number | null>(null);

	const clearCloseTimer = useCallback(() => {
		if (closeTimerRef.current !== null) {
			window.clearTimeout(closeTimerRef.current);
			closeTimerRef.current = null;
		}
	}, []);

	useEffect(() => () => clearCloseTimer(), [clearCloseTimer]);

	if (!usage) return null;

	const isZh = t.app.close === "关闭";
	const pct = Math.round(Math.max(0, Math.min(100, usage.percent)));
	const R = 14.5;
	const C = 2 * Math.PI * R;
	const tone = pct >= 80 ? "danger" : pct >= 55 ? "warn" : "ok";
	const remaining = Math.max(0, usage.contextWindow - usage.tokens);
	const perf = stats.perf;
	const hasPerf = Boolean(
		perf &&
			(perf.cacheHitRate != null || perf.avgTTFT != null || perf.tokensPerSec != null),
	);

	const toneBadgeLabel =
		tone === "danger"
			? isZh
				? "接近上限"
				: "Near limit"
			: tone === "warn"
				? isZh
					? "偏高"
					: "Elevated"
				: isZh
					? "充裕"
					: "Healthy";

	const toneTextCls =
		tone === "danger"
			? "text-destructive"
			: tone === "warn"
				? "text-warning"
				: "text-success";

	const toneBarCls =
		tone === "danger"
			? "bg-destructive"
			: tone === "warn"
				? "bg-warning"
				: "bg-success";

	const toneBadgeCls =
		tone === "danger"
			? "bg-destructive/12 text-destructive"
			: tone === "warn"
				? "bg-warning/14 text-warning"
				: "bg-success/12 text-success";

	const strokeColor =
		tone === "danger"
			? "var(--status-err)"
			: tone === "warn"
				? "var(--status-warn)"
				: "var(--status-ok)";

	const handlePointerEnter = () => {
		clearCloseTimer();
		if (!open) setOpen(true);
	};

	const handlePointerLeave = () => {
		if (pinnedRef.current) return;
		clearCloseTimer();
		closeTimerRef.current = window.setTimeout(() => {
			setOpen(false);
		}, 140);
	};

	const handleOpenChange = (next: boolean) => {
		clearCloseTimer();
		if (!next) pinnedRef.current = false;
		setOpen(next);
	};

	const exact = (n: number) => n.toLocaleString();

	return (
		<MorphPopover open={open} onOpenChange={handleOpenChange}>
			<MorphPopoverTrigger>
				<button
					type="button"
					onPointerEnter={handlePointerEnter}
					onPointerLeave={handlePointerLeave}
					onClick={() => {
						// MorphPopoverTrigger calls ctx.toggle() right after this handler;
						// pin when opening via click so moving the mouse away keeps it open.
						pinnedRef.current = !open;
					}}
					aria-label={`${t.chat.contextUsage}: ${pct}%`}
					className={cn(
						"group inline-flex h-7 items-center gap-1 rounded-full px-1.5 text-muted-foreground transition-colors outline-none hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
						open && "bg-foreground/[0.07] text-foreground",
					)}
				>
					<svg
						viewBox="0 0 36 36"
						width="16"
						height="16"
						aria-hidden="true"
						className="block shrink-0"
					>
						<circle
							cx="18"
							cy="18"
							r={R}
							fill="none"
							stroke="currentColor"
							strokeOpacity={0.18}
							strokeWidth="3.2"
						/>
						<circle
							cx="18"
							cy="18"
							r={R}
							fill="none"
							stroke={strokeColor}
							strokeWidth="3.2"
							strokeLinecap="round"
							strokeDasharray={`${C} ${C}`}
							strokeDashoffset={C - (C * Math.max(pct, 2)) / 100}
							transform="rotate(-90 18 18)"
						/>
					</svg>
					<span className="font-mono text-[11px] font-medium tabular-nums text-muted-foreground group-hover:text-foreground">
						{pct}%
					</span>
				</button>
			</MorphPopoverTrigger>

			<MorphPopoverContent
				side="top"
				align="end"
				sideOffset={8}
				radius={16}
				className="w-[292px] border-border bg-popover p-0 text-popover-foreground"
			>
				<div
					onPointerEnter={handlePointerEnter}
					onPointerLeave={handlePointerLeave}
					className="p-3.5"
				>
					{/* Header: label + tone status pill + bold tabular percentage */}
					<div className="flex items-center justify-between gap-2">
						<div className="flex items-center gap-2">
							<span className="text-[13px] font-semibold tracking-tight text-foreground">
								{t.chat.contextUsage}
							</span>
							<span
								className={cn(
									"rounded-full px-1.5 py-0.5 text-[10px] font-medium leading-none",
									toneBadgeCls,
								)}
							>
								{toneBadgeLabel}
							</span>
						</div>
						<span className={cn("font-mono text-base font-bold tabular-nums leading-none", toneTextCls)}>
							{pct}%
						</span>
					</div>

					{/* Animated tone-colored progress bar */}
					<div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.08]">
						<motion.div
							initial={false}
							animate={{ width: `${Math.max(pct, 1.5)}%` }}
							transition={{ duration: reduce ? 0 : 0.35, ease: EASE_OUT }}
							className={cn("h-full rounded-full", toneBarCls)}
						/>
					</div>

					{/* Used / Window + Remaining readout */}
					<div className="mt-2 flex items-baseline justify-between gap-2 text-[11.5px]">
						<span
							className="font-mono tabular-nums text-foreground/90"
							title={`${exact(usage.tokens)} / ${exact(usage.contextWindow)}`}
						>
							<strong className="font-semibold">{formatCompactTokens(usage.tokens)}</strong>
							<span className="text-muted-foreground/70">
								{" "}
								/ {formatCompactTokens(usage.contextWindow)}
							</span>
						</span>
						<span
							className="font-mono text-[11px] tabular-nums text-muted-foreground/80"
							title={`${t.chat.remaining}: ${exact(remaining)}`}
						>
							{t.chat.remaining} {formatCompactTokens(remaining)}
						</span>
					</div>

					{/* Token breakdown strip: single divided surface, no nested cards */}
					{stats.tokens ? (
						<div className="mt-3 grid grid-cols-3 divide-x divide-border/70 rounded-xl bg-foreground/[0.035] py-2">
							<div className="px-2.5" title={`${t.chat.tokensIn}: ${exact(stats.tokens.input)}`}>
								<div className="text-[10px] text-muted-foreground/75">{t.chat.tokensIn}</div>
								<div className="mt-0.5 font-mono text-[12px] font-medium tabular-nums text-foreground">
									{formatCompactTokens(stats.tokens.input)}
								</div>
							</div>
							<div className="px-2.5" title={`${t.chat.tokensOut}: ${exact(stats.tokens.output)}`}>
								<div className="text-[10px] text-muted-foreground/75">{t.chat.tokensOut}</div>
								<div className="mt-0.5 font-mono text-[12px] font-medium tabular-nums text-foreground">
									{formatCompactTokens(stats.tokens.output)}
								</div>
							</div>
							<div
								className="px-2.5"
								title={`${t.chat.tokensCache}: ${exact(stats.tokens.cacheRead)}`}
							>
								<div className="truncate text-[10px] text-muted-foreground/75">
									{t.chat.tokensCache}
								</div>
								<div className="mt-0.5 font-mono text-[12px] font-medium tabular-nums text-foreground">
									{formatCompactTokens(stats.tokens.cacheRead)}
								</div>
							</div>
						</div>
					) : null}

					{/* Performance telemetry row */}
					{hasPerf && perf ? (
						<div className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 border-t border-border/65 pt-2.5 text-[11px]">
							{perf.cacheHitRate != null ? (
								<span className="inline-flex items-center gap-1 text-muted-foreground">
									<Sparkles className="size-3 text-success/85" aria-hidden="true" />
									<span>{t.chat.cacheHitRate}</span>
									<span
										className={cn(
											"font-mono font-semibold tabular-nums",
											perf.cacheHitRate >= 70
												? "text-success"
												: "text-foreground/90",
										)}
									>
										{perf.cacheHitRate.toFixed(1)}%
									</span>
								</span>
							) : null}
							{perf.avgTTFT != null ? (
								<span className="inline-flex items-center gap-1 text-muted-foreground">
									<Timer className="size-3 text-muted-foreground/70" aria-hidden="true" />
									<span className="font-mono tabular-nums text-foreground/85">
										{formatTTFT(perf.avgTTFT)}
									</span>
								</span>
							) : null}
							{perf.tokensPerSec != null ? (
								<span className="inline-flex items-center gap-1 text-muted-foreground">
									<Gauge className="size-3 text-muted-foreground/70" aria-hidden="true" />
									<span className="font-mono tabular-nums text-foreground/85">
										{perf.tokensPerSec.toFixed(1)} t/s
									</span>
								</span>
							) : null}
						</div>
					) : null}

					{/* One-click context compaction footer */}
					{onCompact && usage.tokens > 0 ? (
						<div className="mt-3 border-t border-border/65 pt-2.5">
							<button
								type="button"
								disabled={!connected || streaming}
								onClick={() => {
									handleOpenChange(false);
									onCompact();
								}}
								className={cn(
									"flex h-8 w-full items-center justify-center gap-1.5 rounded-lg text-xs font-medium transition-colors outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-45",
									pct >= 65
										? "bg-primary/14 text-primary hover:bg-primary/22"
										: "bg-foreground/[0.05] text-foreground/85 hover:bg-foreground/[0.09] hover:text-foreground",
								)}
							>
								<Archive className="size-3.5" aria-hidden="true" />
								<span>{t.chat.compact}</span>
							</button>
						</div>
					) : null}
				</div>
			</MorphPopoverContent>
		</MorphPopover>
	);
});
