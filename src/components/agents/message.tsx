"use client";
// beui.dev/components/agents/chat-app

import { motion, useReducedMotion } from "motion/react";
import {
  type ComponentPropsWithRef,
  createContext,
  type ReactNode,
  useContext,
} from "react";
import { MessageSideContext } from "@/components/agents/message-context";
import { useMessages } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export {
  MessageBubble,
  MessageBubbleCollapsible,
  MessageBubbleContent,
  MessageBubbleGroup,
} from "@/components/agents/message-bubble";
export type { MessageScrollerProps } from "@/components/agents/message-scroller";
export { MessageScroller } from "@/components/agents/message-scroller";

export type MessageFrom = "user" | "assistant";

export const messageMessages = {
  user: "user message",
  assistant: "assistant message",
  typing: "Responding",
};

export type MessageMessages = typeof messageMessages;

interface MessageContextValue {
  from: MessageFrom;
}

const MessageContext = createContext<MessageContextValue>({
  from: "assistant",
});

export interface MessageProps
  extends Omit<ComponentPropsWithRef<typeof motion.article>, "children"> {
  /** Who sent it; "user" rows align to the end, "assistant" rows to the start. */
  from: MessageFrom;
  /** Plays a trailing-edge pop-up once when this message row mounts. */
  animateIn?: boolean;
  children: ReactNode;
  /** Override any built-in string. */
  labels?: Partial<MessageMessages>;
}

export interface MessageGroupProps extends ComponentPropsWithRef<"div"> {
  /** Gap between messages: 6 px for "compact", 16 px for "default". Default: "compact" */
  spacing?: "compact" | "default";
}

export type MessageContentProps = ComponentPropsWithRef<"div">;
export type MessageFooterProps = ComponentPropsWithRef<"div">;

// A sent row should rise from the live edge without changing measured layout.
const MESSAGE_POP_UP = {
  type: "spring",
  stiffness: 480,
  damping: 32,
  mass: 0.62,
} as const;

export function Message({
  from,
  animateIn = false,
  children,
  className,
  initial,
  animate,
  transition,
  exit,
  style,
  labels,
  ...props
}: MessageProps) {
  const reduce = useReducedMotion() ?? false;
  const t = useMessages("message", messageMessages, labels);
  const needsMotion =
    animateIn || initial !== undefined || animate !== undefined || exit !== undefined;
  const classes = cn(
    "group/message flex w-full items-start gap-2",
    from === "user" ? "flex-row-reverse" : "flex-row",
    className,
  );

  return (
    <MessageSideContext.Provider value={from === "user" ? "end" : "start"}>
      <MessageContext.Provider value={{ from }}>
        {needsMotion ? (
          <motion.article
            data-slot="message"
            data-from={from}
            aria-label={props["aria-label"] ?? t(from)}
            initial={
              initial ??
              (animateIn && !reduce
                ? {
                    opacity: 0,
                    transform: "translateY(8px) scale(0.95)",
                  }
                : false)
            }
            animate={
              animate ??
              (animateIn && !reduce
                ? {
                    opacity: 1,
                    transform: "translateY(0px) scale(1)",
                  }
                : { opacity: 1 })
            }
            exit={
              exit ??
              (reduce
                ? { opacity: 0 }
                : {
                    opacity: 0,
                    transform: "translateY(-3px) scale(0.99)",
                  })
            }
            transition={
              transition ?? (reduce ? { duration: 0.12 } : MESSAGE_POP_UP)
            }
            style={{
              transformOrigin: from === "user" ? "100% 100%" : "0% 100%",
              ...style,
            }}
            className={classes}
            {...props}
          >
            {children}
          </motion.article>
        ) : (
          <article
            data-slot="message"
            data-from={from}
            aria-label={props["aria-label"] ?? t(from)}
            style={style as React.CSSProperties | undefined}
            className={classes}
            {...(props as ComponentPropsWithRef<"article">)}
          >
            {children}
          </article>
        )}
      </MessageContext.Provider>
    </MessageSideContext.Provider>
  );
}

export function MessageGroup({
  spacing = "compact",
  className,
  ...props
}: MessageGroupProps) {
  return (
    <div
      data-slot="message-group"
      className={cn(
        "flex w-full flex-col",
        spacing === "compact" ? "gap-1.5" : "gap-4",
        // A message that follows one from the same speaker tightens its
        // bubble's top corner on that side, so the run reads as one turn.
        "[&>[data-from=user]+[data-from=user]_[data-slot=message-bubble-content]]:rounded-se-md",
        "[&>[data-from=assistant]+[data-from=assistant]_[data-slot=message-bubble-content]]:rounded-ss-md",
        className,
      )}
      {...props}
    />
  );
}

export function MessageContent({ className, ...props }: MessageContentProps) {
  const { from } = useContext(MessageContext);

  return (
    <div
      data-slot="message-content"
      className={cn(
        "flex min-w-0 flex-1 flex-col gap-1.5",
        from === "user" ? "items-end" : "items-start",
        className,
      )}
      {...props}
    />
  );
}

export function MessageFooter({ className, ...props }: MessageFooterProps) {
  const { from } = useContext(MessageContext);

  return (
    <div
      data-slot="message-footer"
      className={cn(
        "flex min-h-5 items-center gap-1 text-[11px] text-muted-foreground",
        from === "user" ? "justify-end" : "justify-start",
        className,
      )}
      {...props}
    />
  );
}
