"use client";
// beui.dev/components/agents/chat-app

import { ArrowDown } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
	type ComponentPropsWithRef,
	type Ref,
	useCallback,
	useEffect,
	useLayoutEffect,
	useRef,
	useState,
} from "react";
import { PreviewRail, type PreviewRailItem } from "@/components/motion/preview-rail";
import { Tooltip } from "@/components/motion/tooltip";
import { EASE_OUT } from "@/lib/ease";
import { useMessages } from "@/lib/i18n";
import { cn } from "@/lib/utils";

// The jump button rises in from the bottom edge and drops back out, faster.
const JUMP_IN = { duration: 0.2, ease: EASE_OUT } as const;
const JUMP_OUT = { duration: 0.14, ease: EASE_OUT } as const;

export const messageScrollerMessages = {
	label: "Conversation",
	jumpToLatest: "Jump to latest",
	jumpToLatestLive: "Streaming · Jump to latest",
	navigationLabel: "Message navigation",
	preview: "Message",
	goToUser: "Go to user message {index} of {total}",
	goToAssistant: "Go to assistant message {index} of {total}",
	goToMessage: "Go to conversation message {index} of {total}",
};

export type MessageScrollerMessages = typeof messageScrollerMessages;

const PREVIEW_TITLE_LENGTH = 56;
const PREVIEW_DESCRIPTION_LENGTH = 88;

function truncateMessageText(text: string, limit: number) {
	if (text.length <= limit) return text;
	const excerpt = text.slice(0, limit);
	const boundary = excerpt.lastIndexOf(" ");
	return `${excerpt.slice(0, boundary > limit * 0.65 ? boundary : limit).trim()}…`;
}

function getMessageText(message: HTMLElement) {
	const surface =
		message.querySelector<HTMLElement>('[data-slot="message-bubble-content"]') ??
		message.querySelector<HTMLElement>('[data-slot="message-content"]') ??
		message;
	return (surface.textContent ?? "").replace(/\s+/g, " ").trim();
}

function getMessagePreview(
	message: HTMLElement,
	emptyLabel: string,
	assistantResponse?: HTMLElement,
) {
	const text = getMessageText(message);
	if (!text) {
		return { label: emptyLabel, description: undefined };
	}

	if (text.length <= PREVIEW_TITLE_LENGTH) {
		const responseText = assistantResponse ? getMessageText(assistantResponse) : "";
		return {
			label: text,
			description: responseText
				? truncateMessageText(responseText, PREVIEW_DESCRIPTION_LENGTH)
				: undefined,
		};
	}

	const titleExcerpt = text.slice(0, PREVIEW_TITLE_LENGTH);
	const titleBoundary = titleExcerpt.lastIndexOf(" ");
	const titleEnd =
		titleBoundary > PREVIEW_TITLE_LENGTH * 0.65 ? titleBoundary : PREVIEW_TITLE_LENGTH;
	const label = `${text.slice(0, titleEnd).trim()}…`;
	const responseText = assistantResponse
		? getMessageText(assistantResponse)
		: text.slice(titleEnd).trim();
	return {
		label,
		description: responseText
			? truncateMessageText(responseText, PREVIEW_DESCRIPTION_LENGTH)
			: undefined,
	};
}

/** Whether a non-collapsed text selection currently resides inside `viewport`. */
function hasActiveSelectionInViewport(viewport: HTMLElement | null): boolean {
	if (!viewport || typeof window === "undefined") return false;
	const sel = window.getSelection();
	if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false;
	return Boolean(
		(sel.anchorNode && viewport.contains(sel.anchorNode)) ||
		(sel.focusNode && viewport.contains(sel.focusNode)),
	);
}

/** Whether a wheel/touch interaction over `target` will actually scroll the
 *  transcript viewport rather than a nested scrollable (code block / tool output). */
function willScrollViewport(target: EventTarget | null, viewport: HTMLElement | null): boolean {
	if (!viewport) return true;
	let node = target instanceof Element ? target : null;
	while (node && node !== viewport) {
		const style = getComputedStyle(node);
		if (/(auto|scroll|overlay)/.test(style.overflowY) && node.scrollHeight > node.clientHeight) {
			return false;
		}
		node = node.parentElement;
	}
	return true;
}

export interface MessageScrollerProps extends ComponentPropsWithRef<"div"> {
	/** Keep streamed output pinned while the reader remains near the end. */
	followOutput?: boolean;
	/** Distance from the end that still counts as following the output. */
	followThreshold?: number;
	/** Smoothly follow growing content (jump & rail navigation still respect this). */
	smooth?: boolean;
	/** Reports when the reader leaves or returns to the live edge. */
	onFollowChange?: (following: boolean) => void;
	/** Accessible label for the scrollable transcript. */
	label?: string;
	/** Marks the transcript as waiting for more streamed content. */
	busy?: boolean;
	/** Changing this key (e.g. switching sessions) resets follow-to-bottom and jumps to the latest message. */
	resetKey?: string | number | null;
	/** Adds a compact rail for navigating between rendered Message rows. */
	navigation?: "rail";
	/** Data-driven rail items (used when the transcript is virtualized so PreviewRail
	 *  never scans DOM or drops offscreen items). Bypasses DOM observation when set. */
	externalRailItems?: PreviewRailItem[];
	/** Active item id for data-driven rail mode. */
	externalActiveRailId?: string;
	/** Selection handler for data-driven rail mode. */
	onExternalRailSelect?: (item: PreviewRailItem) => void;
	/** Shows a button back to the latest message once the reader scrolls up. Default true. */
	jumpButton?: boolean;
	/** Accessible label for the optional message navigation rail. */
	navigationLabel?: string;
	/** Classes merged onto the scrolling viewport. */
	viewportClassName?: string;
	/** Classes merged onto the log element that wraps the messages. */
	contentClassName?: string;
	/** Classes merged onto the navigation rail, used with `navigation="rail"`. */
	railClassName?: string;
	/** Ref to the scrolling viewport element. */
	viewportRef?: Ref<HTMLElement>;
	/** Extra props for the scrolling viewport. Its event handlers still run. */
	viewportProps?: Omit<ComponentPropsWithRef<"section">, "children" | "className" | "ref">;
	/** Extra props for the log element that wraps the messages. */
	contentProps?: Omit<ComponentPropsWithRef<"div">, "children" | "className" | "ref">;
	/** Override any built-in string. */
	labels?: Partial<MessageScrollerMessages>;
}

export function MessageScroller({
	followOutput = true,
	followThreshold = 100,
	smooth = true,
	onFollowChange,
	label,
	busy,
	resetKey,
	navigation,
	externalRailItems,
	externalActiveRailId,
	onExternalRailSelect,
	jumpButton = true,
	navigationLabel,
	viewportClassName,
	contentClassName,
	railClassName,
	viewportRef: externalViewportRef,
	viewportProps,
	contentProps,
	className,
	children,
	labels,
	...props
}: MessageScrollerProps) {
	const reduce = useReducedMotion() ?? false;
	const t = useMessages("messageScroller", messageScrollerMessages, labels);
	// Read by the stable rail sync so inline `labels` don't rebuild it each render.
	const tRef = useRef(t);
	const viewportRef = useRef<HTMLElement>(null);
	const contentRef = useRef<HTMLDivElement>(null);
	const followingRef = useRef(followOutput);
	const pointerSelectingRef = useRef(false);
	const touchStartYRef = useRef<number | null>(null);
	const touchStartTargetRef = useRef<EventTarget | null>(null);
	const programmaticScrollRef = useRef(false);
	const scrollTimerRef = useRef<number | undefined>(undefined);
	const scrollCleanupRef = useRef<(() => void) | null>(null);
	const frameRef = useRef<number | undefined>(undefined);
	const railFrameRef = useRef<number | undefined>(undefined);
	const railIdRef = useRef(new WeakMap<HTMLElement, string>());
	const railIdCounterRef = useRef(0);
	const railTargetsRef = useRef(new Map<string, HTMLElement>());
	const [railItems, setRailItems] = useState<PreviewRailItem[]>([]);
	const [activeRailId, setActiveRailId] = useState("");
	const [railOverflowing, setRailOverflowing] = useState(false);
	const [railItemSize, setRailItemSize] = useState(15);
	// Mirrors followingRef for rendering: the jump button shows while false.
	const [atLiveEdge, setAtLiveEdge] = useState(true);
	const {
		onScroll: onViewportScroll,
		onWheel: onViewportWheel,
		onTouchStart: onViewportTouchStart,
		onTouchMove: onViewportTouchMove,
		onPointerDown: onViewportPointerDown,
		onKeyDown: onViewportKeyDown,
		...restViewportProps
	} = viewportProps ?? {};

	useEffect(() => {
		const clearSelecting = () => {
			pointerSelectingRef.current = false;
		};
		window.addEventListener("pointerup", clearSelecting, { passive: true });
		window.addEventListener("pointercancel", clearSelecting, { passive: true });
		return () => {
			window.removeEventListener("pointerup", clearSelecting);
			window.removeEventListener("pointercancel", clearSelecting);
		};
	}, []);

	const setViewportRef = useCallback(
		(node: HTMLElement | null) => {
			viewportRef.current = node;
			if (typeof externalViewportRef === "function") {
				externalViewportRef(node);
			} else if (externalViewportRef) {
				externalViewportRef.current = node;
			}
		},
		[externalViewportRef],
	);

	const setFollowing = useCallback(
		(next: boolean) => {
			if (followingRef.current === next) return;
			followingRef.current = next;
			setAtLiveEdge(next);
			onFollowChange?.(next);
		},
		[onFollowChange],
	);

	const hasExternalRail = externalRailItems !== undefined;
	const updateActiveRailItem = useCallback(() => {
		if (navigation !== "rail" || hasExternalRail) return;
		const viewport = viewportRef.current;
		const targets = [...railTargetsRef.current.entries()];
		if (!viewport || targets.length === 0) return;

		const viewportRect = viewport.getBoundingClientRect();
		if (viewport.scrollTop <= followThreshold) {
			const firstId = targets[0]?.[0] ?? "";
			setActiveRailId((current) => (current === firstId ? current : firstId));
			return;
		}

		const distanceFromEnd = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
		if (distanceFromEnd <= followThreshold) {
			const lastId = targets.at(-1)?.[0] ?? "";
			setActiveRailId((current) => (current === lastId ? current : lastId));
			return;
		}

		const viewportCenter = viewportRect.top + viewportRect.height / 2;
		let nearestId = targets[0]?.[0] ?? "";
		let nearestDistance = Number.POSITIVE_INFINITY;

		for (const [id, element] of targets) {
			const rect = element.getBoundingClientRect();
			const messageCenter = rect.top + rect.height / 2;
			const distance = Math.abs(messageCenter - viewportCenter);
			if (distance < nearestDistance) {
				nearestDistance = distance;
				nearestId = id;
			}
		}

		setActiveRailId((current) => (current === nearestId ? current : nearestId));
	}, [followThreshold, hasExternalRail, navigation]);

	const syncRailItems = useCallback(() => {
		if (navigation !== "rail" || hasExternalRail) return;
		const content = contentRef.current;
		const viewport = viewportRef.current;
		if (!content || !viewport) return;

		// Show user turns in the rail (paired with the following assistant reply
		// preview) when there are multiple user turns; for single-turn long
		// transcripts, fall back to all messages so the rail still navigates cleanly.
		const allMessages = Array.from(content.querySelectorAll<HTMLElement>('[data-slot="message"]'));
		const userMessages = allMessages.filter((m) => m.dataset.from === "user");
		const railSources = userMessages.length >= 2 ? userMessages : allMessages;
		// Precompute each node's following assistant message in a single O(M) reverse pass.
		const nextAssistantByEl = new Map<HTMLElement, HTMLElement>();
		let nextAssistant: HTMLElement | undefined;
		for (let i = allMessages.length - 1; i >= 0; i--) {
			const el = allMessages[i];
			if (el.dataset.from === "user") {
				if (nextAssistant) nextAssistantByEl.set(el, nextAssistant);
			} else if (el.dataset.from === "assistant") {
				nextAssistant = el;
			}
		}
		const targets = new Map<string, HTMLElement>();
		const nextItems = railSources.map((message, index) => {
			let id = railIdRef.current.get(message);
			if (!id) {
				railIdCounterRef.current += 1;
				id = `message-rail-${railIdCounterRef.current}`;
				railIdRef.current.set(message, id);
			}
			targets.set(id, message);
			const sender = message.dataset.from ?? "conversation";
			const assistantResponse = sender === "user" ? nextAssistantByEl.get(message) : undefined;
			const preview = getMessagePreview(message, tRef.current("preview"), assistantResponse);

			return {
				id,
				label: preview.label,
				description: preview.description,
				ariaLabel: tRef.current(
					sender === "user" ? "goToUser" : sender === "assistant" ? "goToAssistant" : "goToMessage",
					{ index: index + 1, total: railSources.length },
				),
			};
		});

		railTargetsRef.current = targets;
		setRailItems((current) => {
			const unchanged =
				current.length === nextItems.length &&
				current.every(
					(item, index) =>
						item.id === nextItems[index]?.id &&
						item.label === nextItems[index]?.label &&
						item.description === nextItems[index]?.description &&
						item.ariaLabel === nextItems[index]?.ariaLabel,
				);
			return unchanged ? current : nextItems;
		});
		const availableHeight = Math.max(120, viewport.clientHeight - 48);
		const computedSize = Math.max(
			8,
			Math.min(16, Math.floor(availableHeight / Math.max(1, railSources.length))),
		);
		setRailItemSize((current) => (current === computedSize ? current : computedSize));
		setRailOverflowing(viewport.scrollHeight > viewport.clientHeight + 1 && railSources.length > 1);
	}, [hasExternalRail, navigation]);

	const scheduleRailSync = useCallback(() => {
		if (navigation !== "rail" || hasExternalRail) return;
		if (railFrameRef.current) cancelAnimationFrame(railFrameRef.current);
		railFrameRef.current = requestAnimationFrame(() => {
			syncRailItems();
			updateActiveRailItem();
		});
	}, [hasExternalRail, navigation, syncRailItems, updateActiveRailItem]);

	useLayoutEffect(() => {
		tRef.current = t;
		if (!busy) scheduleRailSync();
	}, [busy, t, scheduleRailSync]);

	const releaseAfterScroll = useCallback((viewport: HTMLElement, behavior: ScrollBehavior) => {
		scrollCleanupRef.current?.();
		const release = () => {
			programmaticScrollRef.current = false;
			viewport.removeEventListener("scrollend", release);
			if (scrollTimerRef.current !== undefined) {
				window.clearTimeout(scrollTimerRef.current);
				scrollTimerRef.current = undefined;
			}
			if (scrollCleanupRef.current === cleanup) {
				scrollCleanupRef.current = null;
			}
		};
		const cleanup = () => {
			viewport.removeEventListener("scrollend", release);
			if (scrollTimerRef.current !== undefined) {
				window.clearTimeout(scrollTimerRef.current);
				scrollTimerRef.current = undefined;
			}
		};
		scrollCleanupRef.current = cleanup;
		if (behavior !== "smooth") {
			scrollTimerRef.current = window.setTimeout(release, 0);
			return;
		}
		const hasScrollEnd = "onscrollend" in window;
		if (hasScrollEnd) viewport.addEventListener("scrollend", release);
		scrollTimerRef.current = window.setTimeout(release, hasScrollEnd ? 1200 : 320);
	}, []);

	useEffect(() => () => scrollCleanupRef.current?.(), []);

	const scrollToEnd = useCallback(
		(behavior: ScrollBehavior) => {
			const viewport = viewportRef.current;
			if (!viewport) return;

			programmaticScrollRef.current = true;
			if (behavior === "smooth" && typeof viewport.scrollTo === "function") {
				viewport.scrollTo({ top: viewport.scrollHeight, behavior });
			} else {
				viewport.scrollTop = viewport.scrollHeight;
			}
			releaseAfterScroll(viewport, behavior);
		},
		[releaseAfterScroll],
	);

	const handleScroll = useCallback(() => {
		const viewport = viewportRef.current;
		if (!viewport || programmaticScrollRef.current) return;

		const distance = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight;
		setFollowing(distance <= followThreshold);
		if (!busy) updateActiveRailItem();
	}, [busy, followThreshold, setFollowing, updateActiveRailItem]);

	const leaveLiveEdge = useCallback(() => {
		programmaticScrollRef.current = false;
	}, []);

	// Reset follow state and snap to bottom whenever the session changes.
	useLayoutEffect(() => {
		followingRef.current = followOutput;
		setAtLiveEdge(true);
		if (!followOutput) return;

		frameRef.current = requestAnimationFrame(() => {
			scrollToEnd("auto");
			scheduleRailSync();
		});
		return () => {
			if (frameRef.current) cancelAnimationFrame(frameRef.current);
		};
	}, [followOutput, resetKey, scheduleRailSync, scrollToEnd]);

	useEffect(() => {
		const content = contentRef.current;
		if (!content || typeof ResizeObserver === "undefined") return;

		let raf = 0;
		const observer = new ResizeObserver(() => {
			if (!busy) scheduleRailSync();
			if (!followOutput || !followingRef.current) return;
			const vp = viewportRef.current;
			if (pointerSelectingRef.current || hasActiveSelectionInViewport(vp)) {
				if (vp && vp.scrollHeight - vp.scrollTop - vp.clientHeight > followThreshold) {
					setFollowing(false);
				}
				return;
			}
			if (raf) return;
			raf = requestAnimationFrame(() => {
				raf = 0;
				const curVp = viewportRef.current;
				if (pointerSelectingRef.current || hasActiveSelectionInViewport(curVp)) {
					if (
						curVp &&
						curVp.scrollHeight - curVp.scrollTop - curVp.clientHeight > followThreshold
					) {
						setFollowing(false);
					}
					return;
				}
				// Pin immediately during active streaming so smooth scroll never lags
				// behind high-frequency token growth.
				scrollToEnd(reduce || !smooth || busy ? "auto" : "smooth");
			});
		});
		observer.observe(content);

		return () => {
			if (raf) cancelAnimationFrame(raf);
			observer.disconnect();
		};
	}, [
		busy,
		followOutput,
		followThreshold,
		reduce,
		scheduleRailSync,
		scrollToEnd,
		setFollowing,
		smooth,
	]);

	useEffect(() => {
		if (navigation !== "rail" || hasExternalRail) {
			if (navigation !== "rail") {
				railTargetsRef.current.clear();
				setRailItems([]);
				setRailOverflowing(false);
			}
			return;
		}

		// Pause PreviewRail DOM scanning during active token streaming so we never
		// trigger per-token querySelectorAll/getBoundingClientRect layout thrash.
		if (busy) return;

		const content = contentRef.current;
		const viewport = viewportRef.current;
		if (!content || !viewport) return;

		scheduleRailSync();
		// Observe only direct message list additions/removals (not subtree text deltas).
		const listRoot = content.querySelector('[data-slot="message-group"]') ?? content;
		const mutationObserver =
			typeof MutationObserver === "undefined" ? null : new MutationObserver(scheduleRailSync);
		mutationObserver?.observe(listRoot, { childList: true });

		const resizeObserver =
			typeof ResizeObserver === "undefined" ? null : new ResizeObserver(scheduleRailSync);
		resizeObserver?.observe(viewport);

		return () => {
			mutationObserver?.disconnect();
			resizeObserver?.disconnect();
		};
	}, [busy, hasExternalRail, navigation, resetKey, scheduleRailSync]);

	useEffect(
		() => () => {
			if (scrollTimerRef.current) window.clearTimeout(scrollTimerRef.current);
			if (frameRef.current) cancelAnimationFrame(frameRef.current);
			if (railFrameRef.current) cancelAnimationFrame(railFrameRef.current);
		},
		[],
	);

	const scrollToRailItem = useCallback(
		(item: PreviewRailItem) => {
			const viewport = viewportRef.current;
			const target = railTargetsRef.current.get(item.id);
			if (!viewport || !target) return;

			const isLast = railItems.at(-1)?.id === item.id;
			setActiveRailId(item.id);
			if (isLast) {
				setFollowing(true);
				scrollToEnd(reduce || !smooth ? "auto" : "smooth");
				return;
			}

			setFollowing(false);
			programmaticScrollRef.current = true;
			const viewportRect = viewport.getBoundingClientRect();
			const targetRect = target.getBoundingClientRect();
			const top = Math.max(0, viewport.scrollTop + targetRect.top - viewportRect.top - 24);
			const behavior = reduce || !smooth ? "auto" : "smooth";

			if (typeof viewport.scrollTo === "function") {
				viewport.scrollTo({ top, behavior });
			} else {
				viewport.scrollTop = top;
			}
			releaseAfterScroll(viewport, behavior);
		},
		[railItems, reduce, releaseAfterScroll, scrollToEnd, setFollowing, smooth],
	);

	const effectiveRailItems = hasExternalRail ? externalRailItems : railItems;
	const effectiveRailOverflowing = hasExternalRail ? externalRailItems.length > 1 : railOverflowing;
	const effectiveActiveRailId = hasExternalRail
		? (externalActiveRailId ?? externalRailItems.at(-1)?.id ?? "")
		: activeRailId;
	const effectiveRailItemSize = hasExternalRail
		? Math.max(
				8,
				Math.min(
					16,
					Math.floor(
						Math.max(120, (viewportRef.current?.clientHeight ?? 600) - 48) /
							Math.max(1, externalRailItems.length),
					),
				),
			)
		: railItemSize;

	const viewport = (
		<section
			ref={setViewportRef}
			aria-label={label ?? t("label")}
			{...restViewportProps}
			onScroll={(event) => {
				handleScroll();
				onViewportScroll?.(event);
			}}
			onWheel={(event) => {
				if (event.deltaY < 0 && willScrollViewport(event.target, viewportRef.current)) {
					leaveLiveEdge();
					setFollowing(false);
				}
				onViewportWheel?.(event);
			}}
			onTouchStart={(event) => {
				touchStartYRef.current = event.touches[0]?.clientY ?? null;
				touchStartTargetRef.current = event.touches[0]?.target ?? null;
				if (willScrollViewport(event.target, viewportRef.current)) {
					leaveLiveEdge();
				}
				onViewportTouchStart?.(event);
			}}
			onTouchMove={(event) => {
				const vp = viewportRef.current;
				const y = event.touches[0]?.clientY;
				if (
					touchStartYRef.current !== null &&
					y !== undefined &&
					y - touchStartYRef.current > 4 &&
					vp &&
					vp.scrollTop > 0 &&
					willScrollViewport(touchStartTargetRef.current, vp)
				) {
					leaveLiveEdge();
					setFollowing(false);
				}
				onViewportTouchMove?.(event);
			}}
			onPointerDown={(event) => {
				const vp = viewportRef.current;
				if (event.button === 0 && vp) {
					const rect = vp.getBoundingClientRect();
					if (vp.scrollTop > 0 && event.clientX >= rect.right - 14) {
						leaveLiveEdge();
						setFollowing(false);
					} else if (!(
						event.target instanceof Element &&
						event.target.closest("button, a, input, textarea, select")
					)) {
						pointerSelectingRef.current = true;
					}
				}
				onViewportPointerDown?.(event);
			}}
			onKeyDown={(event) => {
				if (["ArrowUp", "PageUp", "Home"].includes(event.key)) {
					leaveLiveEdge();
					setFollowing(false);
				}
				onViewportKeyDown?.(event);
			}}
			className={cn(
				"chat-scroll h-full overflow-y-auto overscroll-contain outline-none [overflow-anchor:none] focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
				navigation === "rail" && effectiveRailOverflowing
					? "[-ms-overflow-style:none] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden pr-10"
					: "[scrollbar-gutter:stable]",
				viewportClassName,
			)}
		>
			<div ref={contentRef} aria-busy={busy} className={contentClassName} {...contentProps}>
				{children}
			</div>
		</section>
	);

	const jumpToLatest = () => {
		pointerSelectingRef.current = false;
		setFollowing(true);
		scrollToEnd(reduce || !smooth ? "auto" : "smooth");
	};
	const showJump = jumpButton && followOutput && !atLiveEdge;
	const jumpLabel = busy ? t("jumpToLatestLive") : t("jumpToLatest");

	return (
		<div
			data-slot="message-scroller"
			className={cn("relative min-h-0 flex-1", className)}
			{...props}
		>
			{navigation === "rail" ? (
				<PreviewRail
					items={effectiveRailOverflowing ? effectiveRailItems : []}
					label={navigationLabel ?? t("navigationLabel")}
					activeId={effectiveActiveRailId}
					onItemSelect={onExternalRailSelect ?? scrollToRailItem}
					previewSide="before"
					highlightActive
					itemSize={effectiveRailItemSize}
					className="h-full min-h-0 overflow-hidden"
					previewContainerClassName="right-11 left-3"
					previewClassName="mr-1 w-68 max-w-full [&_[data-slot=preview-rail-card]]:max-h-24 [&_[data-slot=preview-rail-card]]:overflow-hidden [&_[data-slot=preview-rail-card]]:rounded-xl [&_[data-slot=preview-rail-card]]:border-border/90 [&_[data-slot=preview-rail-card]]:bg-popover/95 [&_[data-slot=preview-rail-card]]:p-3 [&_[data-slot=preview-rail-card]]:shadow-lg [&_[data-slot=preview-rail-card]]:backdrop-blur-md [&_[data-slot=preview-rail-title]]:line-clamp-1 [&_[data-slot=preview-rail-title]]:text-xs [&_[data-slot=preview-rail-title]]:font-medium [&_[data-slot=preview-rail-title]]:leading-4 [&_[data-slot=preview-rail-description]]:line-clamp-2 [&_[data-slot=preview-rail-description]]:text-[11.5px] [&_[data-slot=preview-rail-description]]:leading-4"
					railClassName={cn(
						"absolute inset-y-4 right-2 w-8 content-center py-1 transition-opacity duration-200 [&_[data-slot=preview-rail-item]]:w-8 [&_[data-slot=preview-rail-item]]:justify-end [&_[data-slot=preview-rail-item]]:pr-0.5 [&_[data-slot=preview-rail-tick]]:h-[2px] [&_[data-slot=preview-rail-tick]]:w-5 [&_[data-slot=preview-rail-tick]]:origin-right [&_[data-slot=preview-rail-tick]]:rounded-full [&_[data-slot=preview-rail-item][aria-current=location]_[data-slot=preview-rail-tick]]:text-primary",
						effectiveRailOverflowing
							? "pointer-events-auto opacity-100"
							: "pointer-events-none opacity-0",
						railClassName,
					)}
				>
					{viewport}
				</PreviewRail>
			) : (
				viewport
			)}
			{/* Back to the live edge, once the reader has scrolled away from it. */}
			<AnimatePresence>
				{showJump ? (
					<motion.div
						key="jump"
						initial={reduce ? { opacity: 0 } : { opacity: 0, y: 8, scale: 0.95 }}
						animate={{ opacity: 1, y: 0, scale: 1, transition: JUMP_IN }}
						exit={
							reduce
								? { opacity: 0, transition: JUMP_OUT }
								: { opacity: 0, y: 8, scale: 0.95, transition: JUMP_OUT }
						}
						className="pointer-events-none absolute inset-x-0 bottom-3 z-10 flex justify-center"
					>
						<Tooltip content={jumpLabel} side="top">
							<button
								type="button"
								onClick={jumpToLatest}
								aria-label={jumpLabel}
								className="pointer-events-auto inline-flex h-8 items-center gap-1.5 rounded-full border border-(--color-border-strong) bg-card/95 px-3 text-xs font-medium text-muted-foreground shadow-[0_8px_24px_-8px_rgb(0_0_0/0.22)] backdrop-blur-md outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]"
							>
								{busy ? (
									<span
										aria-hidden="true"
										className="size-1.5 animate-pulse rounded-full bg-primary"
									/>
								) : null}
								<span>{jumpLabel}</span>
								<ArrowDown aria-hidden="true" className="size-3.5" />
							</button>
						</Tooltip>
					</motion.div>
				) : null}
			</AnimatePresence>
		</div>
	);
}
