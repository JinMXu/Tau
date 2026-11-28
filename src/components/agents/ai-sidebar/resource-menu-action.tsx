"use client";

import type { ComponentType, ReactNode } from "react";
import { cn } from "@/lib/utils";

type IconComponent = ComponentType<{ className?: string; size?: number; "aria-hidden"?: boolean | "true" | "false" }>;

export function ResourceMenuAction({
  icon: Icon,
  onSelect,
  destructive = false,
  children,
}: {
  icon: IconComponent;
  onSelect: () => void;
  destructive?: boolean;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
      // The same row shape as every library menu: rounded-lg inside the
      // panel's p-2 (16 - 8), and a foreground tint for hover and focus.
      className={cn(
        "flex h-8 w-full items-center gap-2 rounded-lg px-2.5 text-left text-xs outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring",
        destructive
          ? "text-destructive hover:bg-destructive/10 focus-visible:bg-destructive/10"
          : "text-foreground hover:bg-foreground/[0.07] focus-visible:bg-foreground/[0.07]",
      )}
    >
      <Icon aria-hidden="true" className="size-3.5 shrink-0" size={14} />
      <span className="min-w-0 truncate">{children}</span>
    </button>
  );
}
