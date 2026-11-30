import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Brain, Check, ChevronDown, Eye, Search, X } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import type { MessageCatalog } from "../i18n";
import { Button } from "./motion/button";
import { Loader } from "./motion/loader";
import {
	MorphPopover,
	MorphPopoverContent,
	MorphPopoverTrigger,
} from "./motion/popover-morph";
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

export const ModelPicker = memo(function ModelPicker({
	open,
	onOpenChange,
	connected,
	models,
	model,
	modelsLoading,
	onModelChange,
	t,
}: {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	connected: boolean;
	models: ModelEntry[];
	model: string;
	modelsLoading: boolean;
	onModelChange: (value: string) => void;
	t: MessageCatalog;
}) {
	const reduce = useReducedMotion() ?? false;
	const isZh = t.app.close === "关闭";
	const [query, setQuery] = useState("");
	const [highlightIndex, setHighlightIndex] = useState(0);
	const searchRef = useRef<HTMLInputElement>(null);
	const listRef = useRef<HTMLDivElement>(null);

	const selectedModel = useMemo(
		() => models.find((m) => `${m.provider}/${m.id}` === model),
		[models, model],
	);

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
			if (next) setQuery("");
		},
		[onOpenChange],
	);

	// Reset highlight to the currently selected model when opening or changing filters.
	useEffect(() => {
		if (!open) return;
		const activeIdx = flatItems.findIndex((m) => `${m.provider}/${m.id}` === model);
		setHighlightIndex(activeIdx >= 0 ? activeIdx : 0);
	}, [open, flatItems, model]);

	// Focus search input and scroll active row into view when opening.
	useEffect(() => {
		if (!open) return;
		const frame = requestAnimationFrame(() => {
			searchRef.current?.focus();
			const activeEl = listRef.current?.querySelector<HTMLElement>('[aria-selected="true"]');
			activeEl?.scrollIntoView({ block: "nearest" });
		});
		return () => cancelAnimationFrame(frame);
	}, [open]);

	// Keep highlighted option visible during keyboard navigation.
	useEffect(() => {
		if (!open) return;
		const el = listRef.current?.querySelector<HTMLElement>('[data-highlighted="true"]');
		el?.scrollIntoView({ block: "nearest" });
	}, [open, highlightIndex]);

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

	let flatCursor = 0;

	return (
		<MorphPopover open={open} onOpenChange={handleOpenChange}>
			<MorphPopoverTrigger>
				<Button
					variant="ghost"
					size="sm"
					className="h-8 max-w-[210px] gap-1.5 rounded-full px-2.5 text-xs text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground"
				>
					<span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", triggerDotClass)} />
					<span className="composer-model-name">
						{modelsLoading
							? t.settings.loading
							: (selectedModel?.name ?? selectedModel?.id ?? (model || t.app.model))}
					</span>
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
				radius={16}
				className="w-[min(368px,calc(100vw-32px))] border-border bg-popover p-0 text-popover-foreground"
			>
				{/* Seamless command-palette search header */}
				<div className="flex items-center gap-2 border-b border-border/80 px-3 py-2.5">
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
					className="max-h-[360px] overflow-y-auto p-1.5"
				>
					{!connected ? (
						<div className="px-3 py-8 text-center text-xs text-muted-foreground">
							{t.chat.connectToPickModel}
						</div>
					) : grouped.length === 0 ? (
						<div className="px-3 py-8 text-center text-xs text-muted-foreground">
							{t.chat.noModels}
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
													"group flex w-full items-center gap-2.5 rounded-lg px-2.5 py-2 text-left transition-colors outline-none",
													active
														? "bg-primary/[0.1] text-foreground"
														: highlighted
															? "bg-foreground/[0.06] text-foreground"
															: "text-foreground/90 hover:bg-foreground/[0.05]",
												)}
											>
												<div className="min-w-0 flex-1">
													<div className="flex items-center gap-1.5">
														<span
															className={cn(
																"truncate text-[13px] leading-snug",
																active ? "font-semibold text-foreground" : "font-medium",
															)}
														>
															{displayLabel}
														</span>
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
															<Check className="size-3.5 text-primary" strokeWidth={2.4} />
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

				{/* Quiet keyboard hint bar */}
				{connected && flatItems.length > 0 ? (
					<div
						aria-hidden="true"
						className="flex items-center justify-between border-t border-border/60 px-3 py-1.5 text-[10.5px] text-muted-foreground/65"
					>
						<span>{isZh ? "↑↓ 切换 · ↵ 确认 · Esc 关闭" : "↑↓ Navigate · ↵ Select · Esc Close"}</span>
						{selectedModel ? (
							<span className="max-w-[140px] truncate font-mono text-[10px] text-muted-foreground/75">
								{formatProviderName(selectedModel.provider)}
							</span>
						) : null}
					</div>
				) : null}
			</MorphPopoverContent>
		</MorphPopover>
	);
});
