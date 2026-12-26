"use client";

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
	cloneElement,
	createContext,
	isValidElement,
	type ReactElement,
	type ReactNode,
	type Ref,
	useCallback,
	useContext,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
} from "react";
import { createPortal } from "react-dom";
import {
	clamp,
	placeVertical,
	VIEWPORT_PADDING,
} from "@/components/motion/dropdown-menu/placement";
import { usePopoverPortalPosition } from "@/components/motion/popover-position";
import { EASE_OUT, SPRING_PANEL } from "@/lib/ease";
import { cn } from "@/lib/utils";

type Side = "top" | "bottom";
type Align = "start" | "end";

type MorphContextValue = {
	open: boolean;
	setOpen: (open: boolean) => void;
	toggle: () => void;
	triggerId: string;
	contentId: string;
	/** The element the panel measures against — see `registerTrigger`. */
	triggerRef: React.MutableRefObject<HTMLElement | null>;
	registerTrigger: (node: HTMLElement | null) => void;
	contentRef: React.MutableRefObject<HTMLDivElement | null>;
};

const MorphContext = createContext<MorphContextValue | null>(null);

function useMorphContext(component: string) {
	const ctx = useContext(MorphContext);
	if (!ctx) throw new Error(`${component} must be used within <MorphPopover>`);
	return ctx;
}

export interface MorphPopoverProps {
	children: ReactNode;
	/** Controlled open state. */
	open?: boolean;
	/** Uncontrolled initial open state. */
	defaultOpen?: boolean;
	onOpenChange?: (open: boolean) => void;
	className?: string;
}

/**
 * A popover whose panel morphs open from the trigger corner: it's laid out at
 * full size but clipped to the corner nearest the trigger, then unclips as one
 * piece. Closes on outside pointer / Escape. Controlled or uncontrolled.
 */
export function MorphPopover({
	children,
	open: controlledOpen,
	defaultOpen = false,
	onOpenChange,
	className,
}: MorphPopoverProps) {
	const baseId = useId();
	const [root, setRoot] = useState<HTMLDivElement | null>(null);
	const [trigger, setTrigger] = useState<HTMLElement | null>(null);
	const contentRef = useRef<HTMLDivElement | null>(null);
	const [internalOpen, setInternalOpen] = useState(defaultOpen);
	const controlled = controlledOpen !== undefined;
	const open = controlled ? controlledOpen : internalOpen;

	const setOpen = useCallback(
		(next: boolean) => {
			if (!controlled) setInternalOpen(next);
			onOpenChange?.(next);
		},
		[controlled, onOpenChange],
	);
	const toggle = useCallback(() => setOpen(!open), [setOpen, open]);

	// A trigger normally registers itself through MorphPopoverTrigger. It can't
	// when something else already clones the element — a Tooltip wrapping the
	// button, say — and an unregistered trigger leaves the panel with nothing to
	// measure against, so it renders permanently invisible. The root boxes the
	// trigger exactly (the content portals out of it), so it stands in until a
	// real trigger registers, and stands in again if that one unmounts. Both are
	// state, so a trigger arriving while the panel is open re-anchors it.
	const anchorRef = useMemo<React.MutableRefObject<HTMLElement | null>>(
		() => ({ current: trigger ?? root }),
		[root, trigger],
	);

	// The panel is a `role="dialog"` and goes inert the moment it closes, so
	// focus cannot be left sitting inside it: a dismissal hands it back to the
	// trigger, the way the ARIA dialog pattern asks. A pointer dismissal takes
	// the focus onward itself when it lands on something focusable — this only
	// catches the case where it would otherwise be stranded. When no trigger has
	// registered, the root anchor stands in only if it can actually hold focus;
	// there is nowhere better than where the keyboard already is, so leave it.
	const close = useCallback(() => {
		setOpen(false);
		const focused = document.activeElement;
		const inPanel = focused instanceof HTMLElement && contentRef.current?.contains(focused);
		if (!inPanel) return;
		const restore = trigger ?? (root && root.tabIndex >= 0 ? root : null);
		restore?.focus();
	}, [root, setOpen, trigger]);

	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => e.key === "Escape" && close();
		const onPointer = (e: PointerEvent) => {
			const target = e.target as Node;
			if (root && !root.contains(target) && !contentRef.current?.contains(target)) close();
		};
		window.addEventListener("keydown", onKey);
		window.addEventListener("pointerdown", onPointer);
		return () => {
			window.removeEventListener("keydown", onKey);
			window.removeEventListener("pointerdown", onPointer);
		};
	}, [open, root, close]);

	const ctx = useMemo<MorphContextValue>(
		() => ({
			open,
			setOpen,
			toggle,
			triggerId: `${baseId}-trigger`,
			contentId: `${baseId}-content`,
			triggerRef: anchorRef,
			registerTrigger: setTrigger,
			contentRef,
		}),
		[open, setOpen, toggle, baseId, anchorRef],
	);

	return (
		<MorphContext.Provider value={ctx}>
			<div ref={setRoot} className={cn("relative inline-flex", className)}>
				{children}
			</div>
		</MorphContext.Provider>
	);
}

export interface MorphPopoverTriggerProps {
	children: ReactElement;
}

function mergeRefs<T>(...refs: Array<Ref<T> | undefined>) {
	return (node: T | null) => {
		for (const ref of refs) {
			if (typeof ref === "function") ref(node);
			else if (ref && typeof ref === "object")
				(ref as React.MutableRefObject<T | null>).current = node;
		}
	};
}

/** Wraps a single element, toggling the popover on click. */
export function MorphPopoverTrigger({ children }: MorphPopoverTriggerProps) {
	const ctx = useMorphContext("MorphPopoverTrigger");
	if (!isValidElement(children)) return children;

	const child = children as ReactElement<Record<string, unknown>>;
	const childOnClick = child.props.onClick as ((e: unknown) => void) | undefined;
	const childRef = (child.props as { ref?: Ref<HTMLElement> }).ref;

	return cloneElement(child, {
		id: ctx.triggerId,
		ref: mergeRefs(childRef, ctx.registerTrigger),
		onClick: (e: unknown) => {
			childOnClick?.(e);
			ctx.toggle();
		},
		"aria-haspopup": "dialog",
		"aria-expanded": ctx.open,
		"aria-controls": ctx.open ? ctx.contentId : undefined,
	});
}

const originFor = (side: Side, align: Align) =>
	`${side === "bottom" ? "top" : "bottom"} ${align === "end" ? "right" : "left"}`;

// A clip that hides everything but the corner nearest the trigger, so the
// panel appears to grow out of it. inset(top right bottom left).
function clipHidden(side: Side, align: Align, radius: number) {
	const top = side === "bottom" ? "0%" : "92%";
	const bottom = side === "bottom" ? "92%" : "0%";
	const right = align === "end" ? "0%" : "92%";
	const left = align === "end" ? "92%" : "0%";
	return `inset(${top} ${right} ${bottom} ${left} round ${radius}px)`;
}
const clipShown = (radius: number) => `inset(0% 0% 0% 0% round ${radius}px)`;

// Preserve the original spring character on the wrapper, but tween the complex
// clip-path so it cannot snap when the spring resolves its final distance.
const MORPH_CLIP_TRANSITION = { duration: 0.32, ease: EASE_OUT } as const;

export interface MorphPopoverContentProps {
	children: ReactNode;
	side?: Side;
	align?: Align;
	/** Gap between trigger and panel, in px. Default 8. */
	sideOffset?: number;
	/** Panel corner radius, in px. Default 16. */
	radius?: number;
	className?: string;
}

export function MorphPopoverContent({
	children,
	side = "bottom",
	align = "end",
	sideOffset = 8,
	radius = 16,
	className,
}: MorphPopoverContentProps) {
	const ctx = useMorphContext("MorphPopoverContent");
	const reduce = useReducedMotion() ?? false;
	const [portalReady, setPortalReady] = useState(false);
	const layout = usePopoverPortalPosition(ctx.triggerRef, ctx.contentRef, portalReady && ctx.open);

	useEffect(() => setPortalReady(true), []);

	// Resolve viewport-aware placement (auto-flipping bottom <-> top when the
	// preferred side lacks room, and clamping horizontally inside the viewport).
	// Before the first layout measurement arrives, estimate the side from the
	// trigger rect so the initial clip-path corner already matches the flipped side.
	const estimatedSide: Side = (() => {
		if (layout) {
			return placeVertical(layout.trigger, layout.content, side, align, sideOffset).side as Side;
		}
		const triggerEl = ctx.triggerRef.current;
		if (!triggerEl || typeof window === "undefined") return side;
		const r = triggerEl.getBoundingClientRect();
		return placeVertical(
			{ left: r.left, top: r.top, width: r.width, height: r.height },
			{ width: 180, height: 180 },
			side,
			align,
			sideOffset,
		).side as Side;
	})();

	const placement = layout
		? placeVertical(layout.trigger, layout.content, side, align, sideOffset)
		: null;
	const effectiveSide = (placement?.side as Side | undefined) ?? estimatedSide;
	const left = placement
		? placement.left
		: layout
			? clamp(
					align === "end"
						? layout.trigger.left + layout.trigger.width - layout.content.width
						: layout.trigger.left,
					VIEWPORT_PADDING,
					document.documentElement.clientWidth - layout.content.width - VIEWPORT_PADDING,
				)
			: 0;
	const top = placement ? placement.top : 0;
	const needsScrollClamp =
		Boolean(layout && placement) &&
		(layout?.content.height ?? 0) > (placement?.maxHeight ?? Infinity) &&
		(placement?.maxHeight ?? 0) > 64;

	// Both directions travel between the exact same hidden/show states. Exit
	// targets "hidden" directly instead of introducing separate choreography.
	const wrap = reduce
		? undefined
		: {
				hidden: { opacity: 0, scale: 0.96, transition: SPRING_PANEL },
				show: { opacity: 1, scale: 1, transition: SPRING_PANEL },
			};
	const clip = reduce
		? undefined
		: {
				hidden: (resolvedSide: Side) => ({
					clipPath: clipHidden(resolvedSide, align, radius),
					transition: MORPH_CLIP_TRANSITION,
				}),
				show: {
					clipPath: clipShown(radius),
					transition: MORPH_CLIP_TRANSITION,
				},
			};

	// Keep the server and first client render identical, then mount the portal.
	if (!portalReady) return null;

	return createPortal(
		<AnimatePresence custom={effectiveSide}>
			{ctx.open ? (
				<motion.div
					data-morph-popover-portal=""
					data-side={effectiveSide}
					// Wrapper carries the shadow as a drop-shadow filter, which hugs the
					// clipped shape below (box-shadow would just get clipped away).
					variants={wrap}
					initial={reduce ? { opacity: 0 } : "hidden"}
					animate={reduce ? { opacity: 1 } : "show"}
					exit={reduce ? { opacity: 0 } : "hidden"}
					transition={reduce ? { duration: 0.12 } : undefined}
					style={{
						left,
						top,
						visibility: layout ? "visible" : "hidden",
						transformOrigin: placement?.origin ?? originFor(effectiveSide, align),
					}}
					className="fixed z-[9999] [filter:drop-shadow(0_10px_24px_rgba(0,0,0,0.22))] dark:[filter:drop-shadow(0_12px_28px_rgba(0,0,0,0.6))]"
				>
					<motion.div
						ref={ctx.contentRef}
						id={ctx.contentId}
						role="dialog"
						aria-labelledby={ctx.triggerId}
						custom={effectiveSide}
						variants={clip}
						style={{
							borderRadius: radius,
							...(needsScrollClamp
								? { maxHeight: placement?.maxHeight, overflowY: "auto" }
								: undefined),
						}}
						className={cn(
							"overflow-hidden border border-border-strong/75 bg-popover text-popover-foreground",
							className,
						)}
					>
						{children}
					</motion.div>
				</motion.div>
			) : null}
		</AnimatePresence>,
		document.body,
	);
}
