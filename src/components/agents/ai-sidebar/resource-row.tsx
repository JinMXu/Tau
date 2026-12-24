"use client";

import {
  ArrowDown,
  ArrowUp,
  Bookmark,
  FileText,
  Folder,
  FolderInput,
  FolderOpen,
  MoreHorizontal,
  Pencil,
  Undo2,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  type ComponentProps,
  type DragEvent,
  type KeyboardEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  MorphPopover,
  MorphPopoverContent,
  MorphPopoverTrigger,
} from "@/components/motion/popover-morph";
import { Tooltip } from "@/components/motion/tooltip";
import { SPRING_LAYOUT } from "@/lib/ease";
import { useTouchCapable } from "@/lib/hooks/use-touch-capable";
import { cn } from "@/lib/utils";
import { MarqueeLabel } from "./marquee-label";
import type { Translate } from "./messages";
import { ResourceMenuAction } from "./resource-menu-action";
import { canContain } from "./tree";
import type {
  AISidebarProps,
  DropTarget,
  FlatResource,
  SidebarResource,
  SidebarResourceMoveCommands,
} from "./types";

function defaultIcon(item: SidebarResource, expanded: boolean) {
  const Icon =
    item.kind === "folder" || item.kind === "project"
      ? expanded
        ? FolderOpen
        : Folder
      : item.kind === "bookmark"
        ? Bookmark
        : FileText;
  return <Icon className="size-4" />;
}

interface ResourceRowProps {
  row: FlatResource;
  active: boolean;
  expanded: boolean;
  focused: boolean;
  draggingId: string | null;
  dropTarget: DropTarget | null;
  menuOpen: boolean;
  moves: SidebarResourceMoveCommands;
  renaming: boolean;
  animateLayout: boolean;
  onDragEnd: () => void;
  onDragOver: (event: DragEvent<HTMLDivElement>, row: FlatResource) => void;
  onDragStart: (event: DragEvent<HTMLDivElement>, id: string) => void;
  onDrop: (event: DragEvent<HTMLDivElement>) => void;
  onFocus: () => void;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  onMenuOpenChange: (open: boolean) => void;
  onRenameCancel: () => void;
  onRenameCommit: (label: string) => void;
  onRenameStart: () => void;
  onSelect: () => void;
  onToggle: () => void;
  renderIcon?: (item: SidebarResource, expanded: boolean) => ReactNode;
  renderMeta?: (item: SidebarResource) => ReactNode;
  renderQuickAction?: AISidebarProps["renderQuickAction"];
  renderMenu?: AISidebarProps["renderMenu"];
  rowClassName?: string;
  menuClassName?: string;
  setRef: (node: HTMLDivElement | null) => void;
  t: Translate;
}

export function ResourceRow({
  row,
  active,
  expanded,
  focused,
  draggingId,
  dropTarget,
  menuOpen,
  moves,
  renaming,
  animateLayout,
  onDragEnd,
  onDragOver,
  onDragStart,
  onDrop,
  onFocus,
  onKeyDown,
  onMenuOpenChange,
  onRenameCancel,
  onRenameCommit,
  onRenameStart,
  onSelect,
  onToggle,
  renderIcon,
  renderMeta,
  renderQuickAction,
  renderMenu,
  rowClassName,
  menuClassName,
  setRef,
  t,
}: ResourceRowProps) {
  const reduce = useReducedMotion() ?? false;
  const canTouch = useTouchCapable();
  const [hovered, setHovered] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const skipRenameBlurRef = useRef(false);
  const draggedRef = useRef(false);
  const [draft, setDraft] = useState(row.item.label);
  const acceptsChildren = canContain(row.item);
  const isDragging = draggingId === row.item.id;
  const dropPosition = dropTarget?.id === row.item.id ? dropTarget.position : null;
  const canDrag = row.item.draggable !== false && !row.item.disabled && !renaming;
  const canRename = row.item.renamable !== false && !row.item.disabled;

  useEffect(() => {
    if (!renaming) return;
    skipRenameBlurRef.current = false;
    setDraft(row.item.label);
    requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  }, [renaming, row.item.label]);

  const runFromMenu = (action: () => void) => () => {
    onMenuOpenChange(false);
    action();
  };

  const customMenu = renderMenu
    ? renderMenu(row.item, {
        close: () => onMenuOpenChange(false),
        rename: () => {
          onMenuOpenChange(false);
          onRenameStart();
        },
        moves,
      })
    : undefined;

  const menu =
    renderMenu !== undefined ? (
      customMenu
    ) : (
      <>
        {canRename ? (
          <ResourceMenuAction icon={Pencil} onSelect={runFromMenu(onRenameStart)}>
            {t("rename")}
          </ResourceMenuAction>
        ) : null}
        {canRename && (moves.up || moves.down || moves.into || moves.out) ? (
          <div aria-hidden="true" className="my-1 h-px bg-border" />
        ) : null}
        {moves.up ? (
          <ResourceMenuAction icon={ArrowUp} onSelect={runFromMenu(moves.up)}>
            {t("moveUp")}
          </ResourceMenuAction>
        ) : null}
        {moves.down ? (
          <ResourceMenuAction icon={ArrowDown} onSelect={runFromMenu(moves.down)}>
            {t("moveDown")}
          </ResourceMenuAction>
        ) : null}
        {moves.into ? (
          <ResourceMenuAction
            icon={FolderInput}
            onSelect={runFromMenu(moves.into.run)}
          >
            {t("moveInto", { target: moves.into.label })}
          </ResourceMenuAction>
        ) : null}
        {moves.out ? (
          <ResourceMenuAction icon={Undo2} onSelect={runFromMenu(moves.out)}>
            {t("moveOut")}
          </ResourceMenuAction>
        ) : null}
      </>
    );

  const hasMenu = menu !== null && menu !== undefined && menu !== false;
  const quickAction = !renaming && !row.item.disabled ? renderQuickAction?.(row.item) : null;
  const hasQuickAction =
    quickAction !== null && quickAction !== undefined && quickAction !== false;
  const hasTrailingActions = hasMenu || hasQuickAction;
  const meta = !renaming ? renderMeta?.(row.item) : null;

  return (
    <motion.div
      ref={setRef}
      layout={animateLayout ? "position" : false}
      transition={animateLayout ? (reduce ? { duration: 0 } : SPRING_LAYOUT) : undefined}
      role="treeitem"
      aria-level={row.depth + 1}
      aria-selected={acceptsChildren ? undefined : active}
      aria-expanded={acceptsChildren ? expanded : undefined}
      aria-disabled={row.item.disabled || undefined}
      tabIndex={focused ? 0 : -1}
      draggable={canDrag}
      title={row.item.title}
      data-kind={row.item.kind}
      data-active={(!acceptsChildren && active) || undefined}
      data-menu-open={menuOpen || undefined}
      data-drop={dropPosition ?? undefined}
      data-dragging={isDragging || undefined}
      onFocus={onFocus}
      onKeyDown={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return;
        onKeyDown(event);
      }}
      onClick={(event) => {
        // React synthetic events bubble from portaled popovers back up the
        // component tree to this row; ignore anything outside the row's DOM.
        if (
          !event.currentTarget.contains(event.target as Node) ||
          event.defaultPrevented ||
          draggedRef.current ||
          renaming ||
          row.item.disabled
        )
          return;
        if (acceptsChildren) onToggle();
        else onSelect();
      }}
      onDoubleClick={(event) => {
        if (!event.currentTarget.contains(event.target as Node)) return;
        if (acceptsChildren || !canRename) return;
        event.preventDefault();
        onRenameStart();
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onDragStartCapture={(event) => {
        if (!canDrag) {
          event.preventDefault();
          return;
        }
        draggedRef.current = true;
        onDragStart(event, row.item.id);
      }}
      onDragEndCapture={() => {
        onDragEnd();
        requestAnimationFrame(() => {
          draggedRef.current = false;
        });
      }}
      onDragOver={(event) => onDragOver(event, row)}
      onDrop={onDrop}
      className={cn(
        "group/resource relative flex min-h-8 min-w-0 cursor-pointer items-center gap-2 rounded-[10px] border border-transparent pr-2.5 text-[13px] outline-none",
        "text-sidebar-muted transition-colors hover:bg-sidebar-hover hover:text-sidebar-foreground",
        "focus-visible:bg-sidebar-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        "data-[menu-open=true]:bg-sidebar-hover data-[menu-open=true]:text-sidebar-foreground",
        "data-[dragging=true]:opacity-40",
        "data-[drop=inside]:bg-sidebar-hover data-[drop=inside]:ring-1 data-[drop=inside]:ring-primary/50",
        "data-[drop=before]:before:absolute data-[drop=before]:before:-top-0.5 data-[drop=before]:before:right-2 data-[drop=before]:before:left-2 data-[drop=before]:before:h-0.5 data-[drop=before]:before:rounded-full data-[drop=before]:before:bg-primary",
        "data-[drop=after]:after:absolute data-[drop=after]:after:-bottom-0.5 data-[drop=after]:after:right-2 data-[drop=after]:after:left-2 data-[drop=after]:after:h-0.5 data-[drop=after]:after:rounded-full data-[drop=after]:after:bg-primary",
        !acceptsChildren &&
          active &&
          "bg-sidebar-active text-sidebar-foreground border-sidebar-border shadow-[var(--sidebar-active-shadow)]",
        row.item.disabled && "cursor-not-allowed opacity-45",
        rowClassName,
        row.item.className,
      )}
      style={{ paddingLeft: `${9 + row.depth * 14}px` }}
    >
      {!acceptsChildren && active ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute top-2 bottom-2 left-[3px] w-[2.5px] rounded-full bg-primary"
        />
      ) : null}

      <span aria-hidden="true" className="grid size-4 shrink-0 place-items-center">
        {renderIcon?.(row.item, expanded) ?? defaultIcon(row.item, expanded)}
      </span>

      {renaming ? (
        <input
          ref={inputRef}
          value={draft}
          aria-label={t("renameItem", { item: row.item.label })}
          onChange={(event) => setDraft(event.target.value)}
          draggable={false}
          onClick={(event) => event.stopPropagation()}
          onDoubleClick={(event) => event.stopPropagation()}
          onBlur={() => {
            if (!skipRenameBlurRef.current) onRenameCommit(draft);
          }}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === "Enter") {
              skipRenameBlurRef.current = true;
              onRenameCommit(draft);
            }
            if (event.key === "Escape") {
              skipRenameBlurRef.current = true;
              onRenameCancel();
            }
          }}
          className="h-6 min-w-0 flex-1 rounded-md border border-border bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
        />
      ) : (
        <MarqueeLabel active={hovered || menuOpen}>{row.item.label}</MarqueeLabel>
      )}

      {meta ? (
        <span
          className={cn(
            "flex shrink-0 items-center gap-1.5 transition-opacity",
            hasTrailingActions &&
              !canTouch &&
              "group-hover/resource:opacity-0 group-focus-within/resource:opacity-0 group-data-[menu-open=true]/resource:opacity-0",
          )}
        >
          {meta}
        </span>
      ) : null}

      {!renaming && !row.item.disabled && hasTrailingActions ? (
        <div
          className={cn(
            canTouch
              ? "flex shrink-0 items-center gap-0.5"
              : "pointer-events-none absolute top-1/2 right-1.5 flex -translate-y-1/2 items-center gap-0.5 rounded-md pl-1 opacity-0 transition-opacity group-hover/resource:pointer-events-auto group-hover/resource:opacity-100 group-focus-within/resource:pointer-events-auto group-focus-within/resource:opacity-100 group-data-[menu-open=true]/resource:pointer-events-auto group-data-[menu-open=true]/resource:opacity-100",
            !canTouch && (!acceptsChildren && active ? "bg-sidebar-active" : "bg-sidebar-hover"),
          )}
        >
          {hasQuickAction ? quickAction : null}
          {hasMenu ? (
            <MorphPopover open={menuOpen} onOpenChange={onMenuOpenChange}>
              <Tooltip content={menuOpen ? null : t("actions", { item: row.item.label })} side="top">
                <ActionsTrigger
                  aria-label={t("actions", { item: row.item.label })}
                  className="pointer-events-auto"
                />
              </Tooltip>
              <MorphPopoverContent
                side="bottom"
                align="end"
                sideOffset={6}
                className={cn("w-44 p-1.5", menuClassName)}
              >
                <div
                  data-sidebar-resource-menu={row.item.id}
                  onClick={(event) => event.stopPropagation()}
                  onDoubleClick={(event) => event.stopPropagation()}
                  onKeyDown={(event) => event.stopPropagation()}
                >
                  {menu}
                </div>
              </MorphPopoverContent>
            </MorphPopover>
          ) : null}
        </div>
      ) : null}
    </motion.div>
  );
}

/**
 * The row's "..." button. Its own component so the tooltip around it and the
 * popover trigger inside both reach the button.
 */
function ActionsTrigger({ className, ...props }: ComponentProps<"button">) {
  return (
    <MorphPopoverTrigger>
      <button
        type="button"
        draggable={false}
        tabIndex={-1}
        {...props}
        onClick={(event) => {
          props.onClick?.(event);
          event.stopPropagation();
        }}
        className={cn(
          "grid size-6 shrink-0 place-items-center rounded-md text-sidebar-muted outline-none transition-opacity hover:bg-foreground/10 hover:text-sidebar-foreground focus-visible:pointer-events-auto focus-visible:opacity-100 focus-visible:ring-2 focus-visible:ring-ring",
          className,
        )}
      >
        <MoreHorizontal aria-hidden="true" className="size-3.5" />
      </button>
    </MorphPopoverTrigger>
  );
}
