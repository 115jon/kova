import { useRouterState } from "@tanstack/react-router";
import { useEffect, useRef, useState, type CSSProperties } from "react";

/** Navigations faster than this never show the bar. */
export const ROUTE_PROGRESS_DELAY_MS = 120;
/** Finish fill (200ms) and fade (160ms delay + 300ms), with a little slack. */
const DONE_MS = 520;

type Phase = "idle" | "running" | "done";

/** The x scale of a computed transform ("matrix(a, ...)" or "none"). */
export function scaleXFromTransform(transform: string): number {
  const match = /^matrix\(\s*(-?[\d.e+-]+)/.exec(transform);
  const scale = match ? Number(match[1]) : 0;
  return Number.isFinite(scale) ? Math.min(1, Math.max(0, scale)) : 0;
}

/**
 * The 2px bar at the top of the window while the router is loading. Mount it
 * once, in the root route. Quiet on server render and for fast navigations.
 */
export function RouteProgress() {
  const pending = useRouterState({ select: (s) => s.status === "pending" || s.isLoading });
  const [phase, setPhase] = useState<Phase>("idle");
  const [from, setFrom] = useState(0.85);
  const phaseRef = useRef<Phase>("idle");
  const barRef = useRef<HTMLDivElement>(null);
  phaseRef.current = phase;

  useEffect(() => {
    if (pending) {
      const timer = setTimeout(() => setPhase("running"), ROUTE_PROGRESS_DELAY_MS);
      return () => clearTimeout(timer);
    }
    if (phaseRef.current === "idle") return;
    if (phaseRef.current === "running") {
      // Hand the trickle's current position to the finish animation, then let it fade out.
      if (barRef.current) setFrom(scaleXFromTransform(getComputedStyle(barRef.current).transform));
      setPhase("done");
    }
    const timer = setTimeout(() => setPhase("idle"), DONE_MS);
    return () => clearTimeout(timer);
  }, [pending]);

  if (phase === "idle") return null;
  return (
    <div
      className="route-progress"
      data-state={phase}
      aria-hidden="true"
      style={phase === "done" ? ({ "--route-from": from } as CSSProperties) : undefined}
    >
      <div ref={barRef} className="route-progress-bar" />
    </div>
  );
}
