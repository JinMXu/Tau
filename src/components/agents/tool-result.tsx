"use client";
// beui.dev/components/agents/tool-result

import {
  Ban,
  Braces,
  Check,
  ChevronDown,
  CircleCheck,
  CircleX,
  Copy,
  LoaderCircle,
  RotateCcw,
  SquareTerminal,
  Wrench,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  AgentCode,
  type AgentCodeLanguage,
} from "@/components/agents/agent-code";
import { IconSwap } from "@/components/agents/icon-swap";
import { ActionSwapRollText } from "@/components/motion/action-swap-roll";
import { Loader } from "@/components/motion/loader";
import { AgentDisclosure } from "@/components/agents/agent-disclosure";
import { SPRING_PRESS, SPRING_SWAP } from "@/lib/ease";
import { cn } from "@/lib/utils";

export type ToolResultStatus = "running" | "success" | "error" | "cancelled";
export type ToolResultKind = "terminal" | "request" | "custom";

/** All user-facing strings the card renders. i18n hosts pass these in; the
 *  defaults keep the vendored component working standalone. */
export interface ToolResultLabels {
  running: string;
  success: string;
  error: string;
  cancelled: string;
  copy: string;
  copied: string;
  retry: string;
}

const DEFAULT_LABELS: ToolResultLabels = {
  running: "Running",
  success: "Completed",
  error: "Failed",
  cancelled: "Cancelled",
  copy: "Copy result",
  copied: "Copied",
  retry: "Run again",
};

export interface ToolResultProps {
  tool: ReactNode;
  title: ReactNode;
  children: ReactNode;
  status?: ToolResultStatus;
  kind?: ToolResultKind;
  meta?: ReactNode;
  icon?: ReactNode;
  open?: boolean;
  defaultOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
  collapseOnComplete?: boolean;
  /** When false, status changes (running ↔ done) never hijack the user's open/closed state. */
  autoToggleOnRun?: boolean;
  /** Codex-style compact timeline row: action label + target, quiet on success, highlighted only while running or on error. */
  compact?: boolean;
  maxHeight?: number;
  copyText?: string;
  onCopy?: () => void | Promise<void>;
  onRetry?: () => void;
  labels?: Partial<ToolResultLabels>;
  className?: string;
  contentClassName?: string;
}

export interface ToolResultOutputProps {
  children: string;
  language?: AgentCodeLanguage;
  className?: string;
  /** Forwarded to AgentCode so a growing block renders plain text instead of
   *  re-highlighting every streamed prefix. */
  streaming?: boolean;
}

function getStatusLabel(status: ToolResultStatus, labels: ToolResultLabels) {
  return labels[status];
}

function getSwapKey(value: ReactNode, fallback: string) {
  return typeof value === "string" || typeof value === "number"
    ? String(value)
    : fallback;
}

function getStatusClass(status: ToolResultStatus) {
  if (status === "running") {
    return "text-primary";
  }
  if (status === "success") {
    return "text-success";
  }
  if (status === "error") {
    return "text-destructive";
  }
  return "text-muted-foreground";
}

function KindIcon({ kind }: { kind: ToolResultKind }) {
  if (kind === "terminal") return <SquareTerminal className="size-4" />;
  if (kind === "request") return <Braces className="size-4" />;
  return <Wrench className="size-4" />;
}

function StatusIcon({
  status,
  reduce,
}: {
  status: ToolResultStatus;
  reduce: boolean;
}) {
  if (status === "running") {
    return <LoaderCircle className={cn("size-3", !reduce && "animate-spin")} />;
  }
  if (status === "success") return <CircleCheck className="size-3" />;
  if (status === "error") return <CircleX className="size-3" />;
  return <Ban className="size-3" />;
}

function ToolResultAction({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: ReactNode;
}) {
  const reduce = useReducedMotion() ?? false;

  return (
    <motion.button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      whileTap={reduce ? undefined : { scale: 0.9 }}
      transition={SPRING_PRESS}
      className="grid size-7 place-items-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      {children}
    </motion.button>
  );
}

export function ToolResultOutput({
  children,
  language = "bash",
  className,
  streaming = false,
}: ToolResultOutputProps) {
  return (
    <AgentCode
      code={children}
      language={language}
      className={cn(
        "whitespace-pre-wrap break-words text-foreground/80",
        className,
      )}
      streaming={streaming}
    />
  );
}

export function ToolResult({
  tool,
  title,
  children,
  status = "running",
  kind = "custom",
  meta,
  icon,
  open,
  defaultOpen = true,
  onOpenChange,
  collapseOnComplete = true,
  autoToggleOnRun = true,
  compact = false,
  maxHeight = 220,
  copyText,
  onCopy,
  onRetry,
  labels,
  className,
  contentClassName,
}: ToolResultProps) {
  const reduce = useReducedMotion() ?? false;
  const t = { ...DEFAULT_LABELS, ...labels };
  const baseId = useId();
  const triggerId = `${baseId}-trigger`;
  const contentId = `${baseId}-content`;
  const viewportRef = useRef<HTMLDivElement>(null);
  const previousStatus = useRef(status);
  const copyTimer = useRef<number | undefined>(undefined);
  const [copied, setCopied] = useState(false);
  const [internalOpen, setInternalOpen] = useState(defaultOpen);
  const currentOpen = open ?? internalOpen;
  const running = status === "running";
  const canCopy = Boolean(copyText || onCopy);
  const titleKey = getSwapKey(title, status);
  const metaKey = getSwapKey(meta, `${status}-meta`);
  const toolKey = getSwapKey(tool, `${status}-tool`);
  const statusLabel = getStatusLabel(status, t);

  const setOpen = useCallback(
    (next: boolean) => {
      if (open === undefined) setInternalOpen(next);
      onOpenChange?.(next);
    },
    [onOpenChange, open],
  );

  useEffect(() => {
    if (!autoToggleOnRun) {
      previousStatus.current = status;
      return;
    }
    if (previousStatus.current !== "running" && status === "running") {
      setOpen(true);
    }
    if (
      previousStatus.current === "running" &&
      status !== "running" &&
      collapseOnComplete
    ) {
      setOpen(false);
    }
    previousStatus.current = status;
  }, [autoToggleOnRun, collapseOnComplete, setOpen, status]);

  useEffect(
    () => () => {
      if (copyTimer.current) window.clearTimeout(copyTimer.current);
    },
    [],
  );

  useLayoutEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !currentOpen || !running) return;

    const frame = requestAnimationFrame(() => {
      if (typeof viewport.scrollTo === "function") {
        viewport.scrollTo({
          top: viewport.scrollHeight,
          behavior: reduce ? "auto" : "smooth",
        });
      } else {
        viewport.scrollTop = viewport.scrollHeight;
      }
    });
    return () => cancelAnimationFrame(frame);
  });

  const handleCopy = useCallback(async () => {
    if (onCopy) await onCopy();
    else if (copyText) await navigator.clipboard?.writeText(copyText);

    setCopied(true);
    if (copyTimer.current) window.clearTimeout(copyTimer.current);
    copyTimer.current = window.setTimeout(() => setCopied(false), 1600);
  }, [copyText, onCopy]);

  return (
    <div
      data-state={status}
      aria-busy={running}
      className={cn("w-full", compact ? "text-xs" : "text-sm", className)}
    >
      <button
        id={triggerId}
        type="button"
        aria-expanded={currentOpen}
        aria-controls={contentId}
        onClick={() => setOpen(!currentOpen)}
        className={cn(
          "group flex w-full items-center gap-2 rounded-md text-left outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background",
          compact
            ? "min-h-7 px-1.5 py-0.5 hover:bg-foreground/[0.04]"
            : "min-h-9 py-1",
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            "grid size-4 shrink-0 place-items-center",
            running
              ? "text-primary"
              : status === "error"
                ? "text-destructive"
                : "text-muted-foreground/75",
          )}
        >
          <IconSwap id={compact && running ? "running" : status}>
            {compact && running ? (
              <Loader variant="spinner" size={13} speed={1.1} className="text-primary" />
            ) : (
              (icon ?? <KindIcon kind={kind} />)
            )}
          </IconSwap>
        </span>
        {compact ? (
          <span className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden">
            <span className="shrink-0 font-medium text-foreground/90">
              {tool}
            </span>
            {title ? (
              <span className="min-w-0 flex-1 truncate rounded-full bg-muted/75 px-2.5 py-0.5 font-mono text-[11.5px] leading-4 text-muted-foreground">
                {title}
              </span>
            ) : null}
            {meta ? (
              <span className="shrink-0 text-[11px] text-muted-foreground/70">
                {meta}
              </span>
            ) : null}
          </span>
        ) : (
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className="min-w-0 truncate font-medium text-foreground/90">
              <ActionSwapRollText value={titleKey}>
                {title}
              </ActionSwapRollText>
            </span>
            {meta ? (
              <span className="shrink-0 text-xs text-muted-foreground/60">
                <ActionSwapRollText value={metaKey}>
                  {meta}
                </ActionSwapRollText>
              </span>
            ) : null}
            <span className="shrink-0 font-mono text-[11px] text-muted-foreground/55">
              <ActionSwapRollText value={toolKey}>
                {tool}
              </ActionSwapRollText>
            </span>
          </span>
        )}
        {(!compact || status === "error" || status === "cancelled") ? (
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1 text-[11px] font-medium",
              getStatusClass(status),
            )}
          >
            <StatusIcon status={status} reduce={reduce} />
            {compact ? (
              <span>{statusLabel}</span>
            ) : (
              <ActionSwapRollText value={status}>{statusLabel}</ActionSwapRollText>
            )}
          </span>
        ) : null}
        <motion.span
          aria-hidden="true"
          animate={{ rotate: currentOpen ? 180 : 0 }}
          transition={reduce ? { duration: 0 } : SPRING_SWAP}
          className={cn(
            "shrink-0 text-muted-foreground/50 transition-opacity transition-colors group-hover:text-muted-foreground",
            compact && !currentOpen && "opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100",
          )}
        >
          <ChevronDown className={compact ? "size-3" : "size-3.5"} />
        </motion.span>
      </button>

      <AgentDisclosure
        id={contentId}
        role="region"
        aria-labelledby={triggerId}
        open={currentOpen}
      >
        <div className={compact ? "pl-6 pt-1 pb-1.5" : "pl-6 pt-1.5"}>
          <div className="overflow-hidden rounded-xl border border-border/75 bg-[var(--tool-bg)]">
          <div
            ref={viewportRef}
            role={currentOpen && running ? "log" : undefined}
            aria-live={currentOpen && running ? "polite" : undefined}
            className="scrollbar-hide overflow-y-auto"
            style={{ maxHeight }}
          >
            <div className={cn("p-3", contentClassName)}>{children}</div>
          </div>

            {canCopy || onRetry ? (
              <div className="flex items-center gap-0.5 px-2 pb-1.5">
              {canCopy ? (
                <ToolResultAction
                  label={copied ? t.copied : t.copy}
                  onClick={handleCopy}
                >
                  {copied ? (
                    <Check className="size-3.5" />
                  ) : (
                    <Copy className="size-3.5" />
                  )}
                </ToolResultAction>
              ) : null}
              {onRetry ? (
                <ToolResultAction label={t.retry} onClick={onRetry}>
                  <RotateCcw className="size-3.5" />
                </ToolResultAction>
              ) : null}
              <span className="ml-auto text-[11px] text-muted-foreground/55">
                <ActionSwapRollText value={status}>
                  {statusLabel}
                </ActionSwapRollText>
              </span>
              </div>
            ) : null}
          </div>
        </div>
      </AgentDisclosure>
    </div>
  );
}
