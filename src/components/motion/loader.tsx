"use client";
// beui.dev/components/motion/loader

import { motion, useReducedMotion } from "motion/react";
import { memo, useEffect, useState } from "react";
import { EASE_IN_OUT } from "@/lib/ease";
import { useMessages } from "@/lib/i18n";
import { cn } from "@/lib/utils";

export type LoaderVariant = "spinner" | "ascii-line";

const ASCII_LINE_FRAMES = ["|", "/", "-", "\\"];

/** English defaults. Override per instance with `labels`, or app-wide with `LocaleProvider`. */
export const loaderMessages = {
  label: "Loading",
};

export type LoaderMessages = typeof loaderMessages;

export interface LoaderProps {
  /** Which animation to render. */
  variant?: LoaderVariant;
  /** Base square size in px. Everything scales from this. */
  size?: number;
  /** Seconds per animation cycle. */
  speed?: number;
  /** Accessible label announced to screen readers. */
  label?: string;
  /** Override any built-in string. */
  labels?: Partial<LoaderMessages>;
  /** Classes merged onto the root element. */
  className?: string;
}

const REDUCED = {
  animate: { opacity: [1, 0.4, 1] },
  transition: { duration: 1.4, ease: EASE_IN_OUT, repeat: Infinity },
};

export const Loader = memo(function Loader({
  variant = "spinner",
  size = 32,
  speed = 1,
  label: labelProp,
  labels,
  className,
}: LoaderProps) {
  const t = useMessages("loader", loaderMessages, labels);
  const label = labelProp ?? t("label");
  const reduce = useReducedMotion() ?? false;

  return (
    <span
      role="status"
      aria-label={label}
      className={cn(
        "inline-flex items-center justify-center text-foreground",
        className,
      )}
    >
      {variant === "spinner" ? (
        <Spinner size={size} speed={speed} reduce={reduce} />
      ) : (
        <Ascii frames={ASCII_LINE_FRAMES} size={size} speed={speed} reduce={reduce} />
      )}
      <span className="sr-only">{label}</span>
    </span>
  );
});

interface PartProps {
  size: number;
  speed: number;
  reduce: boolean;
}

function Spinner({ size, speed, reduce }: PartProps) {
  const stroke = Math.max(2, size * 0.09);
  const r = (size - stroke) / 2;
  const ring = (
    <>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        strokeOpacity={0.2}
        strokeWidth={stroke}
      />
      <path
        d={`M ${size / 2} ${size / 2 - r} A ${r} ${r} 0 0 1 ${size / 2 + r} ${size / 2}`}
        fill="none"
        stroke="currentColor"
        strokeWidth={stroke}
        strokeLinecap="round"
      />
    </>
  );

  if (reduce) {
    return (
      <motion.svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        animate={REDUCED.animate}
        transition={REDUCED.transition}
      >
        {ring}
      </motion.svg>
    );
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="beui-spin"
      style={{ animationDuration: `${speed}s` }}
    >
      {ring}
    </svg>
  );
}

function Ascii({
  frames,
  size,
  speed,
  reduce,
}: PartProps & { frames: string[] }) {
  const [frame, setFrame] = useState(0);
  useEffect(() => {
    const step = ((reduce ? speed * 2.5 : speed) / frames.length) * 1000;
    const id = setInterval(
      () => setFrame((f) => (f + 1) % frames.length),
      step,
    );
    return () => clearInterval(id);
  }, [frames.length, speed, reduce]);

  return (
    <span
      className="font-mono leading-none tabular-nums"
      style={{ fontSize: size, lineHeight: 1 }}
    >
      {frames[frame % frames.length]}
    </span>
  );
}
