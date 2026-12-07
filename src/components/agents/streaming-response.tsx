"use client";
// beui.dev/components/agents/chat-app

import {
  Check,
  Copy,
  RotateCcw,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { type ReactNode, useState } from "react";
import { IconSwap as ActionIcon } from "@/components/agents/icon-swap";
import { Tooltip } from "@/components/motion/tooltip";
import { EASE_OUT, SPRING_PRESS } from "@/lib/ease";
import { useCopy } from "@/lib/hooks/use-copy";
import { useMessages } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type StreamingResponseStatus = "streaming" | "complete" | "error";
export type StreamingResponseFeedback = "up" | "down" | null;

/** English defaults. Override per instance with `labels`, or app-wide with `LocaleProvider`. */
export const streamingResponseMessages = {
  copy: "Copy response",
  copied: "Copied",
  retry: "Retry response",
  helpful: "Helpful",
  notHelpful: "Not helpful",
};

export type StreamingResponseMessages = typeof streamingResponseMessages;

export interface StreamingResponseProps {
  /** Rendered response content. Pass plain text or the output of a Markdown renderer. */
  children: ReactNode;
  /** Stream state; actions appear once it leaves "streaming". Default: "streaming" */
  status?: StreamingResponseStatus;
  /** Plain-text value copied by the built-in copy action. */
  copyText?: string;
  /** Overrides the built-in clipboard action. */
  onCopy?: () => void | Promise<void>;
  /** Called when the retry action is pressed. The action shows only when set. */
  onRetry?: () => void;
  /** The thumbs up or down rating, for controlled use. */
  feedback?: StreamingResponseFeedback;
  /** The initial rating when uncontrolled. Default: null */
  defaultFeedback?: StreamingResponseFeedback;
  /** Called with the new rating, or `null` when it is toggled off. */
  onFeedbackChange?: (feedback: StreamingResponseFeedback) => void;
  /** Whether to show thumbs-up / thumbs-down feedback controls. Default: true */
  showFeedback?: boolean;
  /** Extra action buttons rendered inside the completion actions row. */
  extraActions?: ReactNode;
  /** Set false when a surrounding conversation log announces streamed text. */
  announce?: boolean;
  /** Hides the built-in completion actions without changing response status. */
  showActions?: boolean;
  /** Override any built-in string. `{count}` fills `source` (one) and `sources` (many). */
  labels?: Partial<StreamingResponseMessages>;
  /** Classes merged onto the root element. */
  className?: string;
  /** Classes merged onto the wrapper around the response content. */
  contentClassName?: string;
  /** Classes merged onto the row of completion actions. */
  actionsClassName?: string;
}

export function ResponseAction({
  label,
  active,
  onClick,
  className,
  children,
}: {
  label: string;
  /** Set for toggle actions; exposed as `aria-pressed`. */
  active?: boolean;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  const reduce = useReducedMotion() ?? false;

  return (
    <Tooltip content={label} side="top">
      <motion.button
        type="button"
        aria-label={label}
        aria-pressed={active}
        onClick={onClick}
        whileTap={reduce ? undefined : { scale: 0.95 }}
        transition={SPRING_PRESS}
        className={cn(
          // A foreground tint, not bg-muted: muted is the bubble colour, so a
          // muted hover would vanish inside a soft bubble.
          "message-action grid size-7 place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
          active && "bg-foreground/[0.06] text-foreground",
          className,
        )}
      >
        {children}
      </motion.button>
    </Tooltip>
  );
}

export function StreamingResponse({
  children,
  status = "streaming",
  copyText,
  onCopy,
  onRetry,
  feedback,
  defaultFeedback = null,
  onFeedbackChange,
  showFeedback = true,
  extraActions,
  announce = true,
  showActions = true,
  labels,
  className,
  contentClassName,
  actionsClassName,
}: StreamingResponseProps) {
  const t = useMessages("streamingResponse", streamingResponseMessages, labels);
  const reduce = useReducedMotion() ?? false;
  const { copied, copy: handleCopy } = useCopy({ text: copyText, onCopy });
  const [internalFeedback, setInternalFeedback] =
    useState<StreamingResponseFeedback>(defaultFeedback);
  const currentFeedback = feedback ?? internalFeedback;
  const streaming = status === "streaming";
  const complete = status === "complete";
  const canCopy = Boolean(copyText || onCopy);
  const hasFeedback = showFeedback && complete;
  const hasExtra = Boolean(extraActions);
  const shouldShowActions =
    showActions &&
    !streaming &&
    (canCopy || Boolean(onRetry) || hasFeedback || hasExtra);

  const setFeedback = (next: Exclude<StreamingResponseFeedback, null>) => {
    const value = currentFeedback === next ? null : next;
    if (feedback === undefined) setInternalFeedback(value);
    onFeedbackChange?.(value);
  };

  return (
    <div
      data-state={status}
      aria-busy={streaming}
      className={cn("w-full", className)}
    >
      <div
        aria-live={announce ? "polite" : "off"}
        className={cn("w-full", contentClassName)}
      >
        {children}
      </div>

      <AnimatePresence initial={false}>
        {shouldShowActions ? (
          <motion.div
            initial={reduce ? { opacity: 0 } : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: reduce ? 0.12 : 0.22, ease: EASE_OUT }}
            className="mt-2"
          >
            <div className={cn("flex items-center gap-0.5", actionsClassName)}>
              {canCopy ? (
                <ResponseAction
                  label={copied ? t("copied") : t("copy")}
                  onClick={handleCopy}
                >
                  <ActionIcon id={copied ? "copied" : "copy"}>
                    {copied ? (
                      <Check className="size-3.5" />
                    ) : (
                      <Copy className="size-3.5" />
                    )}
                  </ActionIcon>
                </ResponseAction>
              ) : null}
              {extraActions}
              {onRetry ? (
                <ResponseAction label={t("retry")} onClick={onRetry}>
                  <RotateCcw className="size-3.5" />
                </ResponseAction>
              ) : null}
              {hasFeedback ? (
                <>
                  <ResponseAction
                    label={t("helpful")}
                    active={currentFeedback === "up"}
                    onClick={() => setFeedback("up")}
                  >
                    <ActionIcon id={currentFeedback === "up" ? "up-on" : "up"}>
                      <ThumbsUp
                        className={cn("size-3.5", currentFeedback === "up" && "fill-current")}
                      />
                    </ActionIcon>
                  </ResponseAction>
                  <ResponseAction
                    label={t("notHelpful")}
                    active={currentFeedback === "down"}
                    onClick={() => setFeedback("down")}
                  >
                    <ActionIcon id={currentFeedback === "down" ? "down-on" : "down"}>
                      <ThumbsDown
                        className={cn("size-3.5", currentFeedback === "down" && "fill-current")}
                      />
                    </ActionIcon>
                  </ResponseAction>
                </>
              ) : null}
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </div>
  );
}
