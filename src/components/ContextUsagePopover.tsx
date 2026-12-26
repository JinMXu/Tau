import { memo, useMemo } from "react";
import type { SessionStats } from "../chat-types";
import type { MessageCatalog } from "../i18n";
import { ContextMeter, type ContextSegment } from "./agents/context-meter";

/** Format token counts while normalizing binary power-of-two window sizes (1048576 → 1M, 262144 → 256K). */
export function formatContextTokens(n: number): string {
	if (!Number.isFinite(n) || n <= 0) return "0";
	if (n % 1024 === 0 && n >= 32 * 1024) {
		const kib = n / 1024;
		if (kib >= 1024 && kib % 1024 === 0) return `${kib / 1024}M`;
		if (kib >= 1024) {
			const m = (kib / 1024).toFixed(1).replace(/\.0$/, "");
			return `${m}M`;
		}
		return `${kib}K`;
	}
	if (n >= 1_000_000) {
		const m = n / 1_000_000;
		return `${m >= 10 || Number.isInteger(m) ? m.toFixed(m >= 10 ? 1 : 0) : m.toFixed(1)}M`;
	}
	if (n >= 1_000) {
		const k = n / 1_000;
		return `${k >= 100 || Number.isInteger(k) ? Math.round(k) : k.toFixed(1)}K`;
	}
	return String(Math.round(n));
}

function formatLatencyMs(ms: number | undefined): string {
	if (ms == null || !Number.isFinite(ms) || ms <= 0) return "—";
	if (ms < 1000) return `${Math.round(ms)} ms`;
	return `${(ms / 1000).toFixed(ms >= 10_000 ? 1 : 2)} s`;
}

function formatRate(tps: number | undefined): string {
	if (tps == null || !Number.isFinite(tps) || tps <= 0) return "—";
	return `${tps >= 100 ? Math.round(tps) : tps.toFixed(1)} tok/s`;
}

function formatPercent(pct: number | undefined): string {
	if (pct == null || !Number.isFinite(pct) || pct < 0) return "—";
	if (pct === 0) return "0%";
	if (pct >= 99.95) return "100%";
	return `${pct >= 10 ? pct.toFixed(1).replace(/\.0$/, "") : pct.toFixed(1)}%`;
}

const CONTEXT_METER_LABELS_ZH = {
	trigger: "上下文窗口：已用 {percent}%（{used} / {limit}）",
	tokens: "/ {limit} tokens",
	free: "剩余空间",
	warning: "接近上下文上限，建议压缩以释放空间。",
	danger: "上下文即将耗尽，较早消息可能被裁剪。",
	compact: "压缩上下文",
	compacting: "正在压缩",
	warningReached: "上下文窗口已使用 {percent}%",
} as const;

const CONTEXT_METER_LABELS_EN = {
	trigger: "Context window: {percent}% used, {used} of {limit} tokens",
	tokens: "/ {limit} tokens",
	free: "Free",
	warning: "Nearing the limit. Compact to free up space.",
	danger: "Almost full. Older messages may be dropped.",
	compact: "Compact",
	compacting: "Compacting",
	warningReached: "Context window {percent}% full",
} as const;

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
	const isZh = t.app.close === "关闭";
	const perf = stats.perf;
	const tokens = stats.tokens;

	// Compute cache hit rate directly from cumulative prompt tokens if perf.cacheHitRate
	// was not pre-populated yet.
	const cacheHitRate = useMemo(() => {
		if (perf?.cacheHitRate != null && Number.isFinite(perf.cacheHitRate)) {
			return perf.cacheHitRate;
		}
		if (!tokens) return undefined;
		const totalPrompt = tokens.input + tokens.cacheRead + (tokens.cacheWrite ?? 0);
		return totalPrompt > 0 ? (tokens.cacheRead / totalPrompt) * 100 : undefined;
	}, [perf?.cacheHitRate, tokens]);

	const segments = useMemo<ContextSegment[]>(() => {
		if (!usage) return [];
		const used = Math.max(0, usage.tokens);
		if (used > 0 && cacheHitRate != null && cacheHitRate > 0) {
			const cached = Math.round(used * Math.min(1, Math.max(0, cacheHitRate / 100)));
			const active = Math.max(0, used - cached);
			const out: ContextSegment[] = [];
			if (cached > 0) {
				out.push({
					key: "cached",
					label: isZh ? "缓存上下文" : "Cached context",
					tokens: cached,
				});
			}
			if (active > 0 || out.length === 0) {
				out.push({
					key: "active",
					label: isZh ? "活跃上下文" : "Active context",
					tokens: active,
				});
			}
			return out;
		}
		return [
			{
				key: "context",
				label: isZh ? "当前上下文" : "Active context",
				tokens: used,
			},
		];
	}, [usage, cacheHitRate, isZh]);

	if (!usage) return null;

	const displayTTFT = perf?.lastTTFT ?? perf?.avgTTFT;
	const ttftTooltip =
		perf?.lastTTFT != null && perf?.avgTTFT != null
			? isZh
				? `最近一轮：${formatLatencyMs(perf.lastTTFT)} · 会话均值：${formatLatencyMs(perf.avgTTFT)}`
				: `Latest: ${formatLatencyMs(perf.lastTTFT)} · Session avg: ${formatLatencyMs(perf.avgTTFT)}`
			: undefined;

	const hasTokens =
		tokens != null &&
		(tokens.input > 0 ||
			tokens.output > 0 ||
			tokens.cacheRead > 0 ||
			(tokens.cacheWrite ?? 0) > 0 ||
			tokens.total > 0);
	const turns = stats.userMessages ?? 0;
	const tools = stats.toolCalls ?? 0;

	const telemetryFooter = (
		<div className="border-t border-border/75 bg-foreground/[0.02]">
			{/* 3-column performance & cache telemetry strip */}
			<div className="grid grid-cols-3 divide-x divide-border/70 px-1 py-2.5 text-center">
				<div className="flex min-w-0 flex-col gap-0.5 px-1.5">
					<span className="truncate text-[10.5px] text-muted-foreground">
						{t.chat.cacheHitRate}
					</span>
					<span className="truncate font-mono text-xs font-semibold text-foreground tabular-nums">
						{formatPercent(cacheHitRate)}
					</span>
				</div>
				<div className="flex min-w-0 flex-col gap-0.5 px-1.5" title={ttftTooltip}>
					<span className="truncate text-[10.5px] text-muted-foreground">TTFT</span>
					<span className="truncate font-mono text-xs font-semibold text-foreground tabular-nums">
						{formatLatencyMs(displayTTFT)}
					</span>
				</div>
				<div className="flex min-w-0 flex-col gap-0.5 px-1.5">
					<span className="truncate text-[10.5px] text-muted-foreground">
						{t.chat.tokensPerSec}
					</span>
					<span className="truncate font-mono text-xs font-semibold text-foreground tabular-nums">
						{formatRate(perf?.tokensPerSec)}
					</span>
				</div>
			</div>

			{/* Cumulative session token & activity breakdown */}
			{(hasTokens || turns > 0 || tools > 0) && (
				<div className="space-y-1 border-t border-border/70 px-3 py-2.5 text-[11.5px]">
					<div className="mb-1 flex items-center justify-between text-[10.5px] font-medium text-muted-foreground">
						<span>{isZh ? "会话累计消耗" : "Session cumulative"}</span>
						{tokens && tokens.total > 0 ? (
							<span className="font-mono tabular-nums">
								{formatContextTokens(tokens.total)} tokens
							</span>
						) : null}
					</div>
					{tokens && (
						<>
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground">
									{isZh ? "未缓存输入" : "Uncached input"}
								</span>
								<span className="font-mono text-foreground tabular-nums">
									{formatContextTokens(tokens.input)}
									{(tokens.cacheWrite ?? 0) > 0
										? isZh
											? ` (+${formatContextTokens(tokens.cacheWrite)} 写入)`
											: ` (+${formatContextTokens(tokens.cacheWrite)} write)`
										: ""}
								</span>
							</div>
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground">{t.chat.tokensCache}</span>
								<span className="font-mono text-foreground tabular-nums">
									{formatContextTokens(tokens.cacheRead)}
								</span>
							</div>
							<div className="flex items-center justify-between gap-2">
								<span className="text-muted-foreground">
									{isZh ? "累计生成输出" : "Total output"}
								</span>
								<span className="font-mono text-foreground tabular-nums">
									{formatContextTokens(tokens.output)}
								</span>
							</div>
						</>
					)}
					{(turns > 0 || tools > 0) && (
						<div className="flex items-center justify-between gap-2 pt-0.5">
							<span className="text-muted-foreground">
								{isZh ? "交互轮次 / 工具" : "Turns / Tool calls"}
							</span>
							<span className="font-mono text-foreground tabular-nums">
								{isZh ? `${turns} 轮 · ${tools} 次` : `${turns} · ${tools}`}
							</span>
						</div>
					)}
				</div>
			)}
		</div>
	);

	return (
		<ContextMeter
			segments={segments}
			limit={usage.contextWindow}
			warnAt={0.75}
			dangerAt={0.9}
			side="top"
			align="end"
			formatTokens={formatContextTokens}
			onCompact={onCompact && connected && usage.tokens > 0 ? onCompact : undefined}
			compacting={streaming}
			labels={isZh ? CONTEXT_METER_LABELS_ZH : CONTEXT_METER_LABELS_EN}
			footer={telemetryFooter}
		/>
	);
});
