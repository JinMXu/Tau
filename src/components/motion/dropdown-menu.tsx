"use client";
// beui.dev/components/motion/dropdown-menu

import { Check } from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import {
  cloneElement,
  createContext,
  isValidElement,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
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
import { SPRING_PANEL } from "@/lib/ease";
import { type DismissReason, useDismiss } from "@/lib/hooks/use-dismiss";
import { PresenceGate } from "@/lib/presence-gate";
import { assignRef } from "@/lib/merge-refs";
import { cn } from "@/lib/utils";
import { type FocusTarget, RootContext, type RootContextValue, useRoot } from "./dropdown-menu/context";
import { type DropdownMenuItemProps, ItemBase } from "./dropdown-menu/item-base";
import { MenuPanel } from "./dropdown-menu/menu-panel";
import type { Align } from "./dropdown-menu/placement";

export type { DropdownMenuItemProps } from "./dropdown-menu/item-base";

type TriggerElementProps = React.HTMLAttributes<HTMLElement> & {
  ref?: Ref<HTMLElement>;
  "data-state"?: "open" | "closed";
};

/* -------------------------------------------------------------------------- */
/* Root                                                                       */
/* -------------------------------------------------------------------------- */

export interface DropdownMenuProps {
  children: ReactNode;
  /** Whether the menu is open, for controlled use. */
  open?: boolean;
  /** Whether the menu starts open when uncontrolled. Default: false */
  defaultOpen?: boolean;
  /** Called with the new open state when the menu opens or closes. */
  onOpenChange?: (open: boolean) => void;
}

export function DropdownMenu({
  children,
  open: controlledOpen,
  defaultOpen = false,
  onOpenChange,
}: DropdownMenuProps) {
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const [focusTarget, setFocusTarget] = useState<FocusTarget>("first");
  const [instant, setInstant] = useState(false);
  const [mounted, setMounted] = useState(false);
  const controlled = controlledOpen !== undefined;
  const open = controlled ? controlledOpen : internalOpen;
  const triggerRef = useRef<HTMLElement | null>(null);
  const menuId = useId();
  const triggerId = useId();
  const reduce = useReducedMotion() ?? false;

  useEffect(() => setMounted(true), []);

  const setOpen = useCallback(
    (next: boolean, focus: FocusTarget = "first", now = false) => {
      if (next !== open) {
        setInstant(now);
      }
      if (next) setFocusTarget(focus);
      if (!controlled) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [controlled, onOpenChange, open],
  );

  // Focus goes back to the trigger when the menu closes from inside it, or
  // with nothing focused. A click elsewhere keeps the focus it landed on.
  const wasOpen = useRef(open);
  useEffect(() => {
    if (wasOpen.current === open) return;
    wasOpen.current = open;
    if (open) return;
    const active = document.activeElement;
    if (
      !active ||
      active === document.body ||
      active.closest(`[data-menu-root="${CSS.escape(menuId)}"]`)
    ) {
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, [open, menuId]);

  const value = useMemo<RootContextValue>(
    () => ({
      open,
      setOpen,
      focusTarget,
      instant,
      menuId,
      triggerId,
      triggerRef,
      reduce,
      mounted,
    }),
    [open, setOpen, focusTarget, instant, menuId, triggerId, reduce, mounted],
  );

  return <RootContext.Provider value={value}>{children}</RootContext.Provider>;
}

/* -------------------------------------------------------------------------- */
/* Trigger                                                                    */
/* -------------------------------------------------------------------------- */

export interface DropdownMenuTriggerProps {
  /** A single focusable element, usually a button. */
  children: ReactElement<TriggerElementProps>;
  /** Stops clicks and arrow keys from opening the menu. Default: false */
  disabled?: boolean;
}

export function DropdownMenuTrigger({ children, disabled = false }: DropdownMenuTriggerProps) {
  const root = useRoot("DropdownMenuTrigger");
  if (!isValidElement(children)) {
    throw new Error("<DropdownMenuTrigger> requires a single React element");
  }
  const childProps = children.props;
  const childRef = children.props.ref;

  return cloneElement(children, {
    ref: (node: HTMLElement | null) => {
      root.triggerRef.current = node;
      assignRef(childRef, node);
    },
    id: childProps.id ?? root.triggerId,
    "aria-haspopup": "menu",
    "aria-expanded": root.open,
    "aria-controls": root.open ? root.menuId : undefined,
    "data-state": root.open ? "open" : "closed",
    onClick: (event: ReactMouseEvent<HTMLElement>) => {
      childProps.onClick?.(event);
      if (event.defaultPrevented || disabled) return;
      // `detail` is 0 for a click the keyboard synthesized from Enter or Space:
      // that opener wants the first row and no animation, a pointer wants no
      // row picked yet and the menu to grow out of the trigger.
      const keyboard = event.detail === 0;
      root.setOpen(!root.open, keyboard ? "first" : "panel", keyboard);
    },
    onKeyDown: (event: ReactKeyboardEvent<HTMLElement>) => {
      childProps.onKeyDown?.(event);
      if (event.defaultPrevented || disabled) return;
      if (event.key === "ArrowDown" || event.key === "ArrowUp") {
        event.preventDefault();
        root.setOpen(true, event.key === "ArrowDown" ? "first" : "last", true);
      }
    },
  });
}

/* -------------------------------------------------------------------------- */
/* Content                                                                    */
/* -------------------------------------------------------------------------- */

export interface DropdownMenuContentProps {
  children: ReactNode;
  /** Classes merged onto the menu panel. */
  className?: string;
  /** Preferred side. Flips when the viewport has no room. Default "bottom". */
  side?: "top" | "bottom";
  /** Default "start". */
  align?: Align;
  /** Gap between trigger and menu in px. Default 6. */
  sideOffset?: number;
}

export function DropdownMenuContent({
  children,
  className,
  side = "bottom",
  align = "start",
  sideOffset = 6,
}: DropdownMenuContentProps) {
  const root = useRoot("DropdownMenuContent");
  const panelRef = useRef<HTMLDivElement | null>(null);

  const { setOpen, triggerRef, menuId } = root;
  // Escape and Tab are keys, so the menu goes at once; a press outside lets it fold away.
  const dismiss = useCallback(
    (reason: DismissReason) => setOpen(false, "first", reason === "escape"),
    [setOpen],
  );
  const closeFromKey = useCallback(() => setOpen(false, "first", true), [setOpen]);
  const ignore = useCallback(
    (target: Element) =>
      Boolean(triggerRef.current?.contains(target)) ||
      Boolean(target.closest(`[data-menu-root="${CSS.escape(menuId)}"]`)),
    [triggerRef, menuId],
  );
  useDismiss(root.open, dismiss, null, { ignore });

  if (!root.mounted) return null;

  return (
    <AnimatePresence custom={root.instant}>
      {root.open && (
        <PresenceGate>
          {({ isPresent, gate }) => (
            <MenuPanel
              id={root.menuId}
              anchorRef={root.triggerRef}
              panelRef={panelRef}
              side={side}
              align={align}
              sideOffset={sideOffset}
              focus={root.focusTarget}
              instant={root.instant}
              present={isPresent}
              gate={gate}
              labelledBy={root.triggerRef.current?.id ?? root.triggerId}
              onClose={closeFromKey}
              className={className}
            >
              {children}
            </MenuPanel>
          )}
        </PresenceGate>
      )}
    </AnimatePresence>
  );
}

/* -------------------------------------------------------------------------- */
/* Items                                                                      */
/* -------------------------------------------------------------------------- */

export function DropdownMenuItem(props: DropdownMenuItemProps) {
  return <ItemBase {...props} />;
}

interface RadioGroupContextValue {
  value: string;
  onValueChange?: (value: string) => void;
}

const RadioGroupContext = createContext<RadioGroupContextValue | null>(null);

export interface DropdownMenuRadioGroupProps {
  /** The `value` of the checked radio row. */
  value: string;
  /** Called with the picked row's value when a radio row is selected. */
  onValueChange?: (value: string) => void;
  children: ReactNode;
  /** Classes merged onto the group wrapper. */
  className?: string;
}

export function DropdownMenuRadioGroup({ value, onValueChange, children, className }: DropdownMenuRadioGroupProps) {
  const context = useMemo(() => ({ value, onValueChange }), [value, onValueChange]);
  return (
    <RadioGroupContext.Provider value={context}>
      <div className={className}>{children}</div>
    </RadioGroupContext.Provider>
  );
}

export interface DropdownMenuRadioItemProps extends Omit<DropdownMenuItemProps, "onSelect" | "tone" | "inset"> {
  /** The row's value. Checked when it matches the group's `value`. */
  value: string;
}

/** Stays open after a pick by default, so the check can be seen moving. */
export function DropdownMenuRadioItem({ value, closeOnSelect = false, children, ...props }: DropdownMenuRadioItemProps) {
  const root = useRoot("DropdownMenuRadioItem");
  const group = useContext(RadioGroupContext);
  if (!group) throw new Error("DropdownMenuRadioItem must be used within <DropdownMenuRadioGroup>");
  const checked = group.value === value;
  return (
    <ItemBase
      {...props}
      role="menuitemradio"
      checked={checked}
      closeOnSelect={closeOnSelect}
      onSelect={() => {
        group.onValueChange?.(value);
      }}
    >
      {children}
      {/* The mark sits at the end of the row, never before the label. */}
      <span aria-hidden="true" className="ml-auto flex size-4 shrink-0 items-center justify-center">
        <motion.span
          initial={false}
          animate={root.reduce ? { opacity: checked ? 1 : 0 } : { opacity: checked ? 1 : 0, scale: checked ? 1 : 0.6 }}
          transition={root.reduce ? { duration: 0.1 } : SPRING_PANEL}
          className="flex"
        >
          <Check className="size-3.5 text-foreground" strokeWidth={2.4} />
        </motion.span>
      </span>
    </ItemBase>
  );
}

export interface DropdownMenuSeparatorProps {
  /** Classes merged onto the separator line. */
  className?: string;
}

export function DropdownMenuSeparator({ className }: DropdownMenuSeparatorProps) {
  return <hr className={cn("-mx-2 my-1 h-px border-0 bg-border", className)} />;
}
