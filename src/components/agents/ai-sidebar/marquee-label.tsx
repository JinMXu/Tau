"use client";

import { motion, useReducedMotion } from "motion/react";
import { useEffect, useRef, useState } from "react";

/** A row label that truncates cleanly at rest and scrolls on hover when overflowing. */
export function MarqueeLabel({ active, children }: { active: boolean; children: string }) {
  const reduce = useReducedMotion() ?? false;
  const viewportRef = useRef<HTMLSpanElement>(null);
  const labelRef = useRef<HTMLSpanElement>(null);
  const [distance, setDistance] = useState(0);

  useEffect(() => {
    const measure = () => {
      const viewport = viewportRef.current;
      const label = labelRef.current;
      if (!viewport || !label) return;
      const next = label.scrollWidth > viewport.clientWidth ? label.scrollWidth + 24 : 0;
      setDistance((prev) => (prev === next ? prev : next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    if (viewportRef.current) observer.observe(viewportRef.current);
    if (labelRef.current) observer.observe(labelRef.current);
    return () => observer.disconnect();
  }, [children]);

  const running = active && distance > 0 && !reduce;

  return (
    <span ref={viewportRef} className="block min-w-0 flex-1 overflow-hidden">
      {running ? (
        <motion.span
          className="flex w-max items-center gap-6 whitespace-nowrap"
          animate={{ x: [0, -distance] }}
          transition={{
            duration: Math.max(2.4, distance / 34),
            ease: "linear",
            repeat: Number.POSITIVE_INFINITY,
            repeatDelay: 2,
          }}
        >
          <span ref={labelRef}>{children}</span>
          <span aria-hidden="true">{children}</span>
        </motion.span>
      ) : (
        <span ref={labelRef} className="block truncate">
          {children}
        </span>
      )}
    </span>
  );
}
