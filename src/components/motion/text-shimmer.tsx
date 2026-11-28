import { cn } from "@/lib/utils";
import type { ElementType, ReactNode } from "react";
import {
  TEXT_SHIMMER_CLASS_NAME,
  textShimmerStyle,
} from "@/lib/text-shimmer";

export interface TextShimmerProps {
  children: ReactNode;
  as?: ElementType;
  duration?: number;
  className?: string;
}

export function TextShimmer({ children, as: Comp = "span", duration = 2.5, className }: TextShimmerProps) {
  return (
    <Comp
      style={textShimmerStyle(duration)}
      className={cn(
        "inline-block",
        TEXT_SHIMMER_CLASS_NAME,
        className,
      )}
    >
      {children}
    </Comp>
  );
}
