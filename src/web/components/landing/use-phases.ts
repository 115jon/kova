import { useEffect, useRef, useState, type RefObject } from "react";
import { prefersReducedMotion } from "../../lib/motion";

/**
 * True from the first time the element is on screen. Without
 * IntersectionObserver it is true straight away.
 */
export function useInViewOnce<T extends Element = HTMLDivElement>(threshold = 0.3): [RefObject<T | null>, boolean] {
  const ref = useRef<T | null>(null);
  const [seen, setSeen] = useState(false);
  useEffect(() => {
    const element = ref.current;
    if (!element || seen) return;
    if (typeof IntersectionObserver === "undefined") {
      setSeen(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        setSeen(true);
        observer.disconnect();
      },
      { threshold },
    );
    observer.observe(element);
    return () => observer.disconnect();
  }, [seen, threshold]);
  return [ref, seen];
}

/**
 * A one-shot timeline for a mock. Phase 0 is the resting picture (what shows
 * without script). Once the element is in view the phase steps forward, waiting
 * delays[n] ms before phase n + 1, and stops at the last one. With reduced
 * motion it goes straight to the end state.
 */
export function usePhases<T extends Element = HTMLDivElement>(delays: readonly number[]): [RefObject<T | null>, number] {
  const [ref, seen] = useInViewOnce<T>();
  const [phase, setPhase] = useState(0);
  const last = delays.length;
  useEffect(() => {
    if (!seen || phase >= last) return;
    if (prefersReducedMotion()) {
      setPhase(last);
      return;
    }
    const timer = window.setTimeout(() => setPhase((current) => current + 1), delays[phase]);
    return () => window.clearTimeout(timer);
  }, [seen, phase, last, delays]);
  return [ref, phase];
}
