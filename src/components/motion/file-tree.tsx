"use client";
// beui.dev/components/motion/file-tree

import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { ChevronRight, File, Folder, FolderOpen } from "lucide-react";
import {
  Children,
  Fragment,
  isValidElement,
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { SharedLayoutBg } from "@/components/motion/shared-layout-bg";
import { EASE_OUT, SPRING_LAYOUT, SPRING_SWAP } from "@/lib/ease";
import { useMessages } from "@/lib/i18n";
import { cn } from "@/lib/utils";

type FileTreeItem = {
  value: string;
  name: string;
  type: "file" | "folder";
  children?: FileTreeItem[];
  icon?: ReactNode;
  meta?: ReactNode;
  title?: string;
  disabled?: boolean;
  className?: string;
};

export interface FileTreeFolderProps {
  /** Unique id, used for selection and in `expandedIds`. */
  value: string;
  /** Text shown on the row. */
  name: string;
  /** Replaces the default folder icon. */
  icon?: ReactNode;
  /** Optional trailing metadata rendered at the right edge of the row. */
  meta?: ReactNode;
  /** Native tooltip title on the row button. */
  title?: string;
  /** Blocks selecting and expanding the folder. */
  disabled?: boolean;
  children?: ReactNode;
  /** Classes merged onto the folder's row. */
  className?: string;
}

export interface FileTreeFileProps {
  /** Unique id, passed to `onValueChange` when the file is selected. */
  value: string;
  /** Text shown on the row. */
  name: string;
  /** Replaces the default file icon. */
  icon?: ReactNode;
  /** Optional trailing metadata rendered at the right edge of the row (e.g. diff stats). */
  meta?: ReactNode;
  /** Native tooltip title on the row button. */
  title?: string;
  /** Blocks selecting the file. */
  disabled?: boolean;
  /** Classes merged onto the file's row. */
  className?: string;
}

export type FileTreeClassNames = {
  /** The tree root element. */
  tree?: string;
  /** Each file or folder row. */
  item?: string;
  /** The file or folder icon in a row. */
  icon?: string;
  /** The name text in a row. */
  label?: string;
  /** The shared hover pill inside SharedLayoutBg. */
  pill?: string;
  /** Positioning wrapper for the hover pill inside each row. */
  pillContainer?: string;
};

/** English defaults. Override per instance with `labels`, or app-wide with `LocaleProvider`. */
export const fileTreeMessages = {
  label: "Files",
};

export type FileTreeMessages = typeof fileTreeMessages;

export interface FileTreeProps {
  children: ReactNode;
  /** The selected row's value, for controlled use. */
  value?: string | null;
  /** The initially selected row's value when uncontrolled. Default: null */
  defaultValue?: string | null;
  /** Called with the row's value when a file or folder is selected. */
  onValueChange?: (value: string) => void;
  /** Values of the open folders, for controlled use. */
  expandedIds?: string[];
  /** Values of the folders open at first when uncontrolled. Default: [] */
  defaultExpandedIds?: string[];
  /** Called with every open folder's value when a folder opens or closes. */
  onExpandedChange?: (expandedIds: string[]) => void;
  /** Accessible name for the tree. Default: "Files" */
  ariaLabel?: string;
  /** Override any built-in string. */
  labels?: Partial<FileTreeMessages>;
  /** Extra left padding per nesting level, in pixels. Default: 18 */
  indent?: number;
  /** Classes merged onto the root element. */
  className?: string;
  /** Classes for the tree, each row, its icon, label, and hover pill. */
  classNames?: FileTreeClassNames;
}

type FlatFileTreeItem = {
  item: FileTreeItem;
  depth: number;
  parentId: string | null;
  position: number;
  setSize: number;
};

// These declarative parts are read by FileTree and turned into one flattened,
// keyboard-navigable collection. They intentionally render nothing alone.
export function FileTreeFolder(_props: FileTreeFolderProps) {
  void _props;
  return null;
}

export function FileTreeFile(_props: FileTreeFileProps) {
  void _props;
  return null;
}

const ROW_ENTER = { duration: 0.2, ease: EASE_OUT } as const;
const BRANCH_DRAW = { duration: 0.26, ease: EASE_OUT } as const;
/** Above this visible row count, skip per-row layout projection to keep large folders snappy. */
const LAYOUT_PROJECTION_LIMIT = 80;

function flattenItems(
  items: FileTreeItem[],
  expanded: ReadonlySet<string>,
  depth = 0,
  parentId: string | null = null,
): FlatFileTreeItem[] {
  return items.flatMap((item, index) => {
    const row = {
      item,
      depth,
      parentId,
      position: index + 1,
      setSize: items.length,
    };

    if (
      item.type !== "folder" ||
      !expanded.has(item.value) ||
      !item.children?.length
    ) {
      return [row];
    }

    return [
      row,
      ...flattenItems(item.children, expanded, depth + 1, item.value),
    ];
  });
}

function itemsFromChildren(children: ReactNode): FileTreeItem[] {
  const items: FileTreeItem[] = [];

  Children.forEach(children, (child) => {
    if (!isValidElement(child)) return;

    if (child.type === Fragment) {
      const props = child.props as { children?: ReactNode };
      items.push(...itemsFromChildren(props.children));
      return;
    }

    if (child.type === FileTreeFolder) {
      const props = child.props as FileTreeFolderProps;
      items.push({
        value: props.value,
        name: props.name,
        type: "folder",
        icon: props.icon,
        meta: props.meta,
        title: props.title,
        disabled: props.disabled,
        className: props.className,
        children: itemsFromChildren(props.children),
      });
      return;
    }

    if (child.type === FileTreeFile) {
      const props = child.props as FileTreeFileProps;
      items.push({
        value: props.value,
        name: props.name,
        type: "file",
        icon: props.icon,
        meta: props.meta,
        title: props.title,
        disabled: props.disabled,
        className: props.className,
      });
    }
  });

  return items;
}

function DefaultIcon({
  item,
  open,
  reduce,
}: {
  item: FileTreeItem;
  open: boolean;
  reduce: boolean;
}) {
  if (item.type === "file") return <File className="size-full" />;
  if (reduce) {
    return open ? (
      <FolderOpen className="size-full" />
    ) : (
      <Folder className="size-full" />
    );
  }

  return (
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span
        key={open ? "open" : "closed"}
        initial={{ opacity: 0, scale: 0.75, rotate: open ? -8 : 8 }}
        animate={{ opacity: 1, scale: 1, rotate: 0 }}
        exit={{ opacity: 0, scale: 0.75, rotate: open ? 8 : -8 }}
        transition={SPRING_SWAP}
        className="absolute inset-0 grid place-items-center"
      >
        {open ? (
          <FolderOpen className="size-full" />
        ) : (
          <Folder className="size-full" />
        )}
      </motion.span>
    </AnimatePresence>
  );
}

export function FileTree({
  children,
  value,
  defaultValue = null,
  onValueChange,
  expandedIds,
  defaultExpandedIds = [],
  onExpandedChange,
  ariaLabel,
  labels,
  indent = 18,
  className,
  classNames,
}: FileTreeProps) {
  const reduce = useReducedMotion() ?? false;
  const t = useMessages("fileTree", fileTreeMessages, labels);
  const [internalValue, setInternalValue] = useState(defaultValue);
  const [internalExpandedIds, setInternalExpandedIds] = useState(
    defaultExpandedIds,
  );
  const [focusedId, setFocusedId] = useState<string | null>(
    value ?? defaultValue,
  );
  const rowRefs = useRef(new Map<string, HTMLButtonElement>());
  const selectedId = value === undefined ? internalValue : value;
  const currentExpandedIds = expandedIds ?? internalExpandedIds;
  const expanded = useMemo(
    () => new Set(currentExpandedIds),
    [currentExpandedIds],
  );
  const items = useMemo(() => itemsFromChildren(children), [children]);
  const rows = useMemo(() => flattenItems(items, expanded), [expanded, items]);
  const animateLayout = !reduce && rows.length <= LAYOUT_PROJECTION_LIMIT;

  // Keep a real row tabbable on mount and after a collapse hides the previously focused descendant.
  const focusedRow =
    focusedId !== null && rows.some(({ item }) => item.value === focusedId)
      ? focusedId
      : (rows[0]?.item.value ?? null);

  const focusRow = useCallback((id: string) => {
    setFocusedId(id);
    const row = rowRefs.current.get(id);
    if (row) row.focus();
    else requestAnimationFrame(() => rowRefs.current.get(id)?.focus());
  }, []);

  const selectItem = useCallback(
    (item: FileTreeItem) => {
      if (item.disabled) return;
      if (value === undefined) setInternalValue(item.value);
      onValueChange?.(item.value);
    },
    [onValueChange, value],
  );

  const setExpanded = useCallback(
    (next: string[]) => {
      if (expandedIds === undefined) setInternalExpandedIds(next);
      onExpandedChange?.(next);
    },
    [expandedIds, onExpandedChange],
  );

  const toggleFolder = useCallback(
    (id: string) => {
      const next = new Set(currentExpandedIds);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      setExpanded(Array.from(next));
    },
    [currentExpandedIds, setExpanded],
  );

  const handleKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>, row: FlatFileTreeItem) => {
      const index = rows.findIndex(({ item }) => item.value === row.item.value);
      const previous = rows[index - 1];
      const next = rows[index + 1];
      const isFolder = row.item.type === "folder";
      const isOpen = expanded.has(row.item.value);

      if (event.key === "ArrowDown" && next) {
        event.preventDefault();
        focusRow(next.item.value);
      } else if (event.key === "ArrowUp" && previous) {
        event.preventDefault();
        focusRow(previous.item.value);
      } else if (event.key === "Home" && rows[0]) {
        event.preventDefault();
        focusRow(rows[0].item.value);
      } else if (event.key === "End" && rows.at(-1)) {
        event.preventDefault();
        focusRow(rows.at(-1)?.item.value ?? row.item.value);
      } else if (event.key === "ArrowRight" && isFolder) {
        event.preventDefault();
        if (!isOpen && !row.item.disabled) toggleFolder(row.item.value);
        else if (next?.parentId === row.item.value) focusRow(next.item.value);
      } else if (event.key === "ArrowLeft") {
        event.preventDefault();
        if (isFolder && isOpen && !row.item.disabled)
          toggleFolder(row.item.value);
        else if (row.parentId) focusRow(row.parentId);
      } else if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        if (row.item.disabled) return;
        selectItem(row.item);
        if (isFolder) toggleFolder(row.item.value);
      }
    },
    [expanded, focusRow, rows, selectItem, toggleFolder],
  );

  return (
    <SharedLayoutBg
      role="tree"
      aria-label={ariaLabel ?? t("label")}
      aria-multiselectable="false"
      inset={0}
      pillClassName={cn("rounded-full bg-muted", classNames?.pill)}
      pillContainerClassName={cn(
        "inset-y-auto top-0 h-9",
        classNames?.pillContainer,
      )}
      className={cn("min-w-0", className, classNames?.tree)}
    >
      {rows.map((row) => {
        const isFolder = row.item.type === "folder";
        const isOpen = isFolder && expanded.has(row.item.value);
        const isSelected = selectedId === row.item.value;

        return (
          <motion.div
            layout={animateLayout ? "position" : false}
            key={row.item.value}
            initial={reduce ? false : { opacity: 0, y: -4 }}
            animate={{
              opacity: row.item.disabled ? 0.42 : 1,
              y: 0,
              transition: reduce
                ? { duration: 0 }
                : {
                    ...ROW_ENTER,
                    delay: Math.min(row.position * 0.015, 0.08),
                  },
            }}
            transition={reduce ? { duration: 0 } : SPRING_LAYOUT}
          >
            <button
              ref={(node) => {
                if (node) rowRefs.current.set(row.item.value, node);
                else rowRefs.current.delete(row.item.value);
              }}
              type="button"
              role="treeitem"
              title={row.item.title}
              aria-level={row.depth + 1}
              aria-posinset={row.position}
              aria-setsize={row.setSize}
              aria-selected={isSelected}
              aria-expanded={isFolder ? isOpen : undefined}
              aria-disabled={row.item.disabled || undefined}
              tabIndex={focusedRow === row.item.value ? 0 : -1}
              onFocus={() => setFocusedId(row.item.value)}
              onKeyDown={(event) => handleKeyDown(event, row)}
              onClick={() => {
                if (row.item.disabled) return;
                selectItem(row.item);
                if (isFolder) toggleFolder(row.item.value);
              }}
              className={cn(
                "group/file-tree relative flex h-9 w-full items-center gap-2 overflow-hidden rounded-full pr-3 text-left text-sm text-muted-foreground outline-none",
                "transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                "aria-disabled:cursor-not-allowed",
                isSelected && "bg-muted font-medium text-foreground",
                classNames?.item,
                row.item.className,
              )}
              style={{ paddingLeft: 12 + row.depth * indent }}
            >
              {row.depth > 0 ? (
                <motion.span
                  aria-hidden="true"
                  initial={reduce ? false : { opacity: 0, scaleY: 0 }}
                  animate={{ opacity: 1, scaleY: 1 }}
                  transition={reduce ? { duration: 0 } : BRANCH_DRAW}
                  className="absolute top-0 bottom-0 w-px origin-top bg-border/70"
                  style={{ left: 20 + (row.depth - 1) * indent }}
                />
              ) : null}

              <motion.span
                aria-hidden="true"
                animate={{ rotate: isOpen ? 90 : 0 }}
                transition={reduce ? { duration: 0 } : SPRING_SWAP}
                className={cn(
                  "relative z-10 grid size-4 shrink-0 place-items-center",
                  !isFolder && "opacity-0",
                )}
              >
                <ChevronRight className="size-3.5" />
              </motion.span>

              <span
                aria-hidden="true"
                className={cn(
                  "relative z-10 grid size-4 shrink-0 place-items-center text-muted-foreground transition-colors group-hover/file-tree:text-foreground",
                  isFolder && isOpen && "text-foreground",
                  classNames?.icon,
                )}
              >
                {row.item.icon ?? (
                  <DefaultIcon item={row.item} open={isOpen} reduce={reduce} />
                )}
              </span>

              <span
                className={cn(
                  "relative z-10 min-w-0 flex-1 truncate",
                  classNames?.label,
                )}
              >
                {row.item.name}
              </span>

              {row.item.meta ? (
                <span className="relative z-10 shrink-0">{row.item.meta}</span>
              ) : null}
            </button>
          </motion.div>
        );
      })}
    </SharedLayoutBg>
  );
}
