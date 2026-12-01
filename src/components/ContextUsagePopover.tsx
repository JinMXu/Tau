import { memo, useMemo } from "react";
import type { SessionStats } from "../chat-types";
import type { MessageCatalog } from "../i18n";
import { ContextMeter, type ContextSegment } from "./agents/context-meter";

/** Format token counts while normalizing binary power-of-two window sizes (1048576 → 1M, 262144 → 256K). */
function formatContextTokens(n: number): string {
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
	const cacheHitRate = stats.perf?.cacheHitRate;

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
		/>
	);
});
