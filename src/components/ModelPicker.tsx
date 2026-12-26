import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import { ArrowLeft, Brain, Check, ChevronDown, ChevronRight, Eye, Search, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { MessageCatalog } from "../i18n";
import { Button } from "./motion/button";
import { Loader } from "./motion/loader";
import { MorphPopover, MorphPopoverContent, MorphPopoverTrigger } from "./motion/popover-morph";
import { SPRING_SWAP } from "@/lib/ease";
import { cn } from "@/lib/utils";

export interface ModelEntry {
	provider: string;
	id: string;
	name?: string;
	thinkingLevels?: string[];
	contextWindow?: number;
	maxTokens?: number;
	reasoning?: boolean;
	input?: string[];
}

/** Deterministic subtle accent dot per provider family so providers stay
 *  visually scannable at a glance without neon clutter. */
function providerDotClass(provider: string): string {
	const key = provider.toLowerCase();
	if (key.includes("anthropic") || key.includes("claude")) return "bg-amber-500/85";
	if (key.includes("openai") || key.includes("codex")) return "bg-emerald-500/85";
	if (key.includes("deepseek")) return "bg-sky-500/85";
	if (key.includes("kimi") || key.includes("moonshot")) return "bg-indigo-400/90";
	if (key.includes("google") || key.includes("gemini")) return "bg-blue-500/85";
	if (key.includes("xiaomi") || key.includes("mimo")) return "bg-orange-500/85";
	if (key.includes("qwen") || key.includes("alibaba") || key.includes("dashscope")) {
		return "bg-violet-400/85";
	}
	if (key.includes("xai") || key.includes("grok")) return "bg-zinc-400/90";
	return "bg-primary/80";
}

function formatProviderName(provider: string): string {
	const key = provider.toLowerCase();
	if (key === "openai") return "OpenAI";
	if (key === "deepseek") return "DeepSeek";
	if (key === "anthropic") return "Anthropic";
	if (key === "google") return "Google";
	if (key === "xai") return "xAI";
	return provider
		.split(/[-_\s]+/)
		.filter(Boolean)
		.map((part) => part.charAt(0).toUpperCase() + part.slice(1))
		.join(" ");
}

function formatContextWindow(tokens?: number): string | null {
	if (!tokens || !Number.isFinite(tokens) || tokens <= 0) return null;
	// Normalize binary power-of-two context sizes (1048576 → 1M, 262144 → 256K, 131072 → 128K).
	if (tokens % 1024 === 0 && tokens >= 32 * 1024) {
		const kib = tokens / 1024;
		if (kib >= 1024 && kib % 1024 === 0) return `${kib / 1024}M`;
		if (kib >= 1024) {
			const m = (kib / 1024).toFixed(1).replace(/\.0$/, "");
			return `${m}M`;
		}
		return `${kib}K`;
	}
	if (tokens >= 1_000_000) {
		const m = (tokens / 1_000_000).toFixed(1).replace(/\.0$/, "");
		return `${m}M`;
	}
	if (tokens >= 1_000) {
		return `${Math.round(tokens / 1_000)}K`;
	}
	return String(tokens);
}

type EffortTier = "off" | "low" | "medium" | "high";

function effortTier(level: string, index: number, count: number): EffortTier {
	const key = level.toLowerCase();
	if (key === "off" || key === "none") return "off";
	if (key === "minimal" || key === "low") return "low";
	if (key === "medium") return "medium";
	if (key === "high" || key === "xhigh" || key === "max") return "high";
	// Unknown ids: bucket by relative position.
	const frac = count > 1 ? index / (count - 1) : 1;
	return frac < 0.34 ? "low" : frac < 0.67 ? "medium" : "high";
}

const TIER_TEXT: Record<EffortTier, string> = {
	off: "text-muted-foreground",
	low: "text-sky-600 dark:text-sky-400",
	medium: "text-indigo-600 dark:text-indigo-400",
	high: "text-violet-600 dark:text-violet-400",
};

const TIER_FILL: Record<EffortTier, string> = {
	off: "rgb(128 128 128 / 0.28)",
	low: "linear-gradient(90deg, #0284c7 0%, #3b82f6 100%)",
	medium: "linear-gradient(90deg, #2563eb 0%, #6366f1 55%, #818cf8 100%)",
	high: "linear-gradient(90deg, #2563eb 0%, #6366f1 42%, #9333ea 78%, #c084fc 100%)",
};

// Tiny starlight dots scattered across the luminous fill (percent x / y, px size).
const SPARKLES: Array<[number, number, number]> = [
	[8, 30, 1.5],
	[17, 68, 1],
	[26, 42, 2],
	[36, 24, 1],
	[45, 72, 1.5],
	[55, 38, 1],
	[64, 62, 2],
	[73, 28, 1.5],
	[82, 70, 1],
	[90, 44, 1.5],
];

/** ChatGPT-style stepped pill slider: luminous fill + white thumb. */
function EffortSlider({
	levels,
	value,
	onChange,
	label,
	tier,
	ariaLabel,
}: {
	levels: string[];
	value: string;
	onChange: (level: string) => void;
	label: string;
	tier: EffortTier;
	ariaLabel: string;
}) {
	const trackRef = useRef<HTMLDivElement>(null);
	const draggingRef = useRef(false);
	const maxIdx = Math.max(0, levels.length - 1);
	const activeIdx = Math.max(0, levels.indexOf(value));
	const frac = maxIdx > 0 ? activeIdx / maxIdx : 1;

	const pick = useCallback(
		(clientX: number) => {
			const el = trackRef.current;
			if (!el || levels.length === 0) return;
			const rect = el.getBoundingClientRect();
			const usable = Math.max(1, rect.width - 28);
			const ratio = Math.min(1, Math.max(0, (clientX - rect.left - 14) / usable));
			const idx = Math.round(ratio * maxIdx);
			const next = levels[idx];
			if (next && next !== value) onChange(next);
		},
		[levels, maxIdx, onChange, value],
	);

	const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
		draggingRef.current = true;
		e.currentTarget.setPointerCapture(e.pointerId);
		pick(e.clientX);
	};
	const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
		if (draggingRef.current) pick(e.clientX);
	};
	const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
		draggingRef.current = false;
		if (e.currentTarget.hasPointerCapture(e.pointerId)) {
			e.currentTarget.releasePointerCapture(e.pointerId);
		}
	};
	const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
		let next: number;
		if (e.key === "ArrowLeft" || e.key === "ArrowDown") next = Math.max(0, activeIdx - 1);
		else if (e.key === "ArrowRight" || e.key === "ArrowUp") next = Math.min(maxIdx, activeIdx + 1);
		else if (e.key === "Home") next = 0;
		else if (e.key === "End") next = maxIdx;
		else return;
		e.preventDefault();
		e.stopPropagation();
		if (levels[next]) onChange(levels[next]);
	};

	const leftExpr = `calc((100% - 28px) * ${frac})`;
	const fillWidth = `calc((100% - 28px) * ${frac} + 28px)`;

	return (
		<div
			ref={trackRef}
			role="slider"
			tabIndex={0}
			aria-label={ariaLabel}
			aria-valuemin={0}
			aria-valuemax={maxIdx}
			aria-valuenow={activeIdx}
			aria-valuetext={label}
			onPointerDown={onPointerDown}
			onPointerMove={onPointerMove}
			onPointerUp={onPointerUp}
			onPointerCancel={onPointerUp}
			onKeyDown={onKeyDown}
			className="relative mt-3.5 h-7 w-full cursor-pointer touch-none select-none overflow-hidden rounded-full bg-foreground/[0.1] outline-none focus-visible:ring-2 focus-visible:ring-ring"
		>
			{/* Step ticks: how many discrete levels this model really supports */}
			{levels.map((lvl, i) => (
				<span
					key={lvl}
					aria-hidden="true"
					className="pointer-events-none absolute top-1/2 size-[3px] -translate-x-1/2 -translate-y-1/2 rounded-full bg-foreground/25"
					style={{ left: `calc(14px + (100% - 28px) * ${maxIdx > 0 ? i / maxIdx : 0})` }}
				/>
			))}

			<div
				aria-hidden="true"
				className="pointer-events-none absolute inset-y-0 left-0 overflow-hidden rounded-full transition-[width] duration-200 ease-out motion-reduce:transition-none"
				style={{ width: fillWidth, background: TIER_FILL[tier] }}
			>
				{tier !== "off"
					? SPARKLES.map(([x, y, size]) => (
							<span
								key={`${x}-${y}`}
								className="absolute rounded-full bg-white/80"
								style={{ left: `${x}%`, top: `${y}%`, width: size, height: size }}
							/>
						))
					: null}
			</div>

			<span
				aria-hidden="true"
				className="pointer-events-none absolute top-0.5 size-6 rounded-full bg-white shadow-[0_1px_4px_rgba(0,0,0,0.32)] ring-1 ring-black/10 transition-[left] duration-200 ease-out motion-reduce:transition-none"
				style={{ left: `calc(2px + ${leftExpr})` }}
			/>
		</div>
	);
}

export const ModelPicker = memo(function ModelPicker({
	open,
	onOpenChange,
	connected,
	models,
	model,
	modelsLoading,
	onModelChange,
	thinkingLevel,
	thinkingLevels,
	onThinkingLevelChange,
	onOpenProviders,
	t,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	connected: boolean;
	models: ModelEntry[];
	model: string;
	modelsLoading: boolean;
	onModelChange: (value: string) => void;
	thinkingLevel: string;
	thinkingLevels: string[];
	onThinkingLevelChange: (value: string) => void;
	onOpenProviders?: () => void;
	t: MessageCatalog;
}) {
	const reduce = useReducedMotion() ?? false;
	const isZh = t.app.close === "关闭";
	const [view, setView] = useState<"effort" | "models">("models");
	const [query, setQuery] = useState("");
	const [highlightIndex, setHighlightIndex] = useState(0);
	const searchRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);

	const hasEffort = connected && thinkingLevels.length > 0;
	// If the model changed under an open "effort" view and lost its levels, fall back.
	const activeView = view === "effort" && !hasEffort ? "models" : view;

	const selectedModel = useMemo(
		() => models.find((m) => `${m.provider}/${m.id}` === model),
		[models, model],
	);

	const thinkingLabel = useCallback(
		(level: string): string => (t.chat.thinkingLevels as Record<string, string>)[level] ?? level,
		[t.chat.thinkingLevels],
	);

	const effectiveThinkingLevel = thinkingLevels.includes(thinkingLevel)
		? thinkingLevel
		: (thinkingLevels[0] ?? thinkingLevel);
	const effectiveIdx = Math.max(0, thinkingLevels.indexOf(effectiveThinkingLevel));
	const tier = effortTier(effectiveThinkingLevel, effectiveIdx, thinkingLevels.length);

	const normalizedQuery = query.trim().toLowerCase();

	const filteredModels = useMemo(() => {
		if (!normalizedQuery) return models;
		return models.filter((m) =>
			`${m.provider} ${m.id} ${m.name ?? ""}`.toLowerCase().includes(normalizedQuery),
		);
	}, [models, normalizedQuery]);

	const grouped = useMemo(() => {
		const order: string[] = [];
		const map = new Map<string, ModelEntry[]>();
		for (const m of filteredModels) {
			let bucket = map.get(m.provider);
			if (!bucket) {
				bucket = [];
				map.set(m.provider, bucket);
				order.push(m.provider);
			}
			bucket.push(m);
		}
		return order.map((provider) => ({ provider, items: map.get(provider)! }));
	}, [filteredModels]);

	const flatItems = useMemo(() => grouped.flatMap((g) => g.items), [grouped]);

	const handleOpenChange = useCallback(
		(next: boolean) => {
			onOpenChange(next);
			if (next) {
				setQuery("");
				setView(hasEffort ? "effort" : "models");
			}
		},
		[onOpenChange, hasEffort],
	);

	// Reset highlight to the currently selected model when opening or changing filters.
	useEffect(() => {
		if (!open) return;
		const activeIdx = flatItems.findIndex((m) => `${m.provider}/${m.id}` === model);
		setHighlightIndex(activeIdx >= 0 ? activeIdx : 0);
	}, [open, flatItems, model]);

	// Focus search input and scroll active row into view when the model list is shown.
	useEffect(() => {
		if (!open || activeView !== "models") return;
		const frame = requestAnimationFrame(() => {
			searchRef.current?.focus();
			const activeEl = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
			activeEl?.scrollIntoView({ block: "nearest" });
		});
		return () => cancelAnimationFrame(frame);
	}, [open, activeView]);

	// Keep highlighted option visible during keyboard navigation.
	useEffect(() => {
		if (!open || activeView !== "models") return;
		const el = listRef.current?.querySelector<HTMLElement>('[data-highlighted="true"]');
		el?.scrollIntoView({ block: "nearest" });
	}, [open, activeView, highlightIndex]);

	const selectModel = useCallback(
		(m: ModelEntry) => {
			onModelChange(`${m.provider}/${m.id}`);
			handleOpenChange(false);
		},
		[handleOpenChange, onModelChange],
	);

	const triggerDotClass = selectedModel
		? providerDotClass(selectedModel.provider)
		: "bg-muted-foreground/50";
	const modelName = selectedModel?.name?.trim() || selectedModel?.id || model || t.app.model;

	let flatCursor = 0;

	return (
		<MorphPopover open={open} onOpenChange={handleOpenChange}>
			<MorphPopoverTrigger>
				<Button
					variant="ghost"
					size="sm"
					className="h-8 max-w-[270px] gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
				>
					<span
						aria-hidden="true"
						className={cn("size-1.5 shrink-0 rounded-full", triggerDotClass)}
					/>
					<span className="composer-model-name font-medium text-foreground/90">
						{modelsLoading ? t.settings.loading : modelName}
					</span>
					{!modelsLoading && thinkingLevels.length > 0 ? (
						<span className={cn("shrink-0 text-[11.5px] font-medium", TIER_TEXT[tier])}>
							{thinkingLabel(effectiveThinkingLevel)}
						</span>
					) : null}
					{modelsLoading ? (
						<Loader variant="spinner" size={12} label={t.settings.loading} />
					) : (
						<motion.span
							aria-hidden="true"
							animate={{ rotate: open ? 180 : 0 }}
							transition={reduce ? { duration: 0 } : SPRING_SWAP}
							className="flex shrink-0 text-muted-foreground/70"
						>
							<ChevronDown className="size-3.5" />
						</motion.span>
					)}
				</Button>
			</MorphPopoverTrigger>

			<MorphPopoverContent
				side="top"
				align="end"
				sideOffset={8}
				radius={18}
				className={cn(
					"border-border bg-popover p-0 text-popover-foreground",
					activeView === "effort" ? "w-[286px]" : "w-[min(340px,calc(100vw-32px))]",
				)}
			>
				{activeView === "effort" ? (
					<div className="px-3.5 pt-3 pb-3.5">
						<div className="flex flex-col items-center">
							<span
								className={cn(
									"text-[15px] leading-tight font-semibold tracking-tight",
									TIER_TEXT[tier],
								)}
							>
								{thinkingLabel(effectiveThinkingLevel)}
							</span>
							<button
								type="button"
								onClick={() => setView("models")}
								className="mt-0.5 inline-flex max-w-[190px] items-center gap-0.5 rounded-md px-1.5 py-0.5 text-xs text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
							>
								<span className="truncate">
									{modelName}
									{selectedModel ? ` · ${formatProviderName(selectedModel.provider)}` : ""}
								</span>
								<ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
							</button>
						</div>

						<EffortSlider
							levels={thinkingLevels}
							value={effectiveThinkingLevel}
							onChange={onThinkingLevelChange}
							label={thinkingLabel(effectiveThinkingLevel)}
							tier={tier}
							ariaLabel={t.app.thinking}
						/>
					</div>
				) : (
					<>
						<div className="flex items-center gap-1.5 px-3 pt-2.5 pb-1">
							{hasEffort ? (
								<button
									type="button"
									aria-label={t.app.thinking}
									onClick={() => setView("effort")}
									className="grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.07] hover:text-foreground"
								>
									<ArrowLeft className="size-3.5" aria-hidden="true" />
								</button>
							) : null}
							<span className="text-xs font-medium text-muted-foreground">
								{isZh ? "选择模型" : "Select model"}
							</span>
						</div>

						{/* Search */}
						<div className="flex items-center gap-2 border-b border-border/70 px-3 pt-1 pb-2">
							<Search className="size-3.5 shrink-0 text-muted-foreground/75" aria-hidden="true" />
							<input
								ref={searchRef}
								value={query}
								placeholder={t.chat.searchModels}
								onChange={(e) => {
									setQuery(e.target.value);
									setHighlightIndex(0);
								}}
								onKeyDown={(e) => {
									e.stopPropagation();
									if (e.key === "Escape") {
										if (query) setQuery("");
										else if (hasEffort) setView("effort");
										else handleOpenChange(false);
										return;
									}
									if (flatItems.length === 0) return;
									if (e.key === "ArrowDown") {
										e.preventDefault();
										setHighlightIndex((i) => (i + 1) % flatItems.length);
									} else if (e.key === "ArrowUp") {
										e.preventDefault();
										setHighlightIndex((i) => (i - 1 + flatItems.length) % flatItems.length);
									} else if (e.key === "Enter") {
										e.preventDefault();
										const target = flatItems[highlightIndex] ?? flatItems[0];
										if (target) selectModel(target);
									}
								}}
								className="min-w-0 flex-1 bg-transparent text-[13px] text-foreground placeholder:text-muted-foreground/65 outline-none"
							/>
							{query ? (
								<button
									type="button"
									aria-label={t.app.close}
									onClick={() => {
										setQuery("");
										searchRef.current?.focus();
									}}
									className="grid size-5 shrink-0 place-items-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.08] hover:text-foreground"
								>
									<X className="size-3" />
								</button>
							) : connected && models.length > 0 ? (
								<span className="shrink-0 font-mono text-[10.5px] tabular-nums text-muted-foreground/65">
									{filteredModels.length}
								</span>
							) : null}
						</div>

						{/* Model list */}
						<div
							ref={listRef}
							role="listbox"
							aria-label={t.app.model}
							className="max-h-[320px] overflow-y-auto p-1.5"
						>
							{!connected ? (
								<div className="px-3 py-8 text-center text-xs text-muted-foreground">
									{t.chat.connectToPickModel}
								</div>
							) : grouped.length === 0 ? (
								<div className="flex flex-col items-center gap-2 px-3 py-7 text-center text-xs text-muted-foreground">
									<span>{t.chat.noModels}</span>
									{onOpenProviders && (
										<button
											type="button"
											onClick={() => {
												onOpenChange(false);
												onOpenProviders();
											}}
											className="rounded-lg border border-border bg-card px-2.5 py-1 text-[11.5px] font-medium text-foreground transition-colors hover:bg-foreground/[0.05]"
										>
											{t.settings.manageProvidersShortcut}
										</button>
									)}
								</div>
							) : (
								grouped.map((group, groupIdx) => (
									<div
										key={group.provider}
										role="group"
										aria-label={group.provider}
										className={groupIdx > 0 ? "mt-2" : undefined}
									>
										<div className="flex items-center justify-between px-2.5 pt-1 pb-1">
											<span className="inline-flex items-center gap-1.5 text-[10.5px] font-semibold tracking-wider text-muted-foreground/75 uppercase">
												<span
													aria-hidden="true"
													className={cn("size-1.5 rounded-full", providerDotClass(group.provider))}
												/>
												{formatProviderName(group.provider)}
											</span>
											<span className="font-mono text-[10px] tabular-nums text-muted-foreground/50">
												{group.items.length}
											</span>
										</div>
										<div className="space-y-0.5">
											{group.items.map((m) => {
												const itemIdx = flatCursor++;
												const value = `${m.provider}/${m.id}`;
												const active = value === model;
												const highlighted = itemIdx === highlightIndex;
												const displayLabel = m.name?.trim() || m.id;
												const showSubId = displayLabel.toLowerCase() !== m.id.toLowerCase();
												const ctxBadge = formatContextWindow(m.contextWindow);
												const hasReasoning =
													Boolean(m.reasoning) ||
													Boolean(m.thinkingLevels && m.thinkingLevels.some((l) => l !== "off"));
												const hasVision = Boolean(m.input?.includes("image"));

												return (
													<button
														key={value}
														type="button"
														role="option"
														aria-selected={active}
														data-highlighted={highlighted || undefined}
														onMouseEnter={() => setHighlightIndex(itemIdx)}
														onClick={() => selectModel(m)}
														className={cn(
															"group flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors outline-none",
															active
																? "bg-foreground/[0.09] text-foreground"
																: highlighted
																	? "bg-foreground/[0.06] text-foreground"
																	: "text-foreground/90 hover:bg-foreground/[0.05]",
														)}
													>
														<div className="min-w-0 flex-1">
															<div
																className={cn(
																	"truncate text-[13px] leading-snug",
																	active ? "font-semibold text-foreground" : "font-medium",
																)}
															>
																{displayLabel}
															</div>
															{showSubId ? (
																<div className="mt-0.5 truncate font-mono text-[11px] leading-tight text-muted-foreground/70">
																	{m.id}
																</div>
															) : null}
														</div>

														<div className="flex shrink-0 items-center gap-1.5">
															{hasReasoning ? (
																<span
																	title={isZh ? "支持深度思考" : "Supports reasoning"}
																	className="grid size-5 place-items-center rounded-md bg-foreground/[0.04] text-muted-foreground/80"
																>
																	<Brain className="size-3" aria-hidden="true" />
																</span>
															) : null}
															{hasVision ? (
																<span
																	title={isZh ? "支持图片理解" : "Supports vision"}
																	className="grid size-5 place-items-center rounded-md bg-foreground/[0.04] text-muted-foreground/80"
																>
																	<Eye className="size-3" aria-hidden="true" />
																</span>
															) : null}
															{ctxBadge ? (
																<span className="rounded-md bg-foreground/[0.05] px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-muted-foreground">
																	{ctxBadge}
																</span>
															) : null}
															<span className="grid size-4 place-items-center">
																{active ? (
																	<Check className="size-3.5 text-foreground" strokeWidth={2.4} />
																) : null}
															</span>
														</div>
													</button>
												);
											})}
										</div>
									</div>
								))
							)}
						</div>

						{(connected && flatItems.length > 0) || onOpenProviders ? (
							<div className="flex items-center justify-between border-t border-border/60 px-3 py-1.5 text-[10.5px] text-muted-foreground/65">
								<span aria-hidden="true">
									{connected && flatItems.length > 0
										? isZh
											? "↑↓ 切换 · ↵ 确认 · Esc 返回"
											: "↑↓ Navigate · ↵ Select · Esc Back"
										: ""}
								</span>
								{onOpenProviders ? (
									<button
										type="button"
										onClick={() => {
											onOpenChange(false);
											onOpenProviders();
										}}
										className="font-medium text-muted-foreground transition-colors hover:text-foreground"
									>
										{t.settings.manageProvidersShortcut}
									</button>
								) : null}
							</div>
						) : null}
					</>
				)}
			</MorphPopoverContent>
		</MorphPopover>
	);
});
