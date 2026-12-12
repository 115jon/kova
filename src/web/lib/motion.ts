import { createElement, useLayoutEffect, useRef, type CSSProperties, type ElementType, type HTMLAttributes, type ReactNode, type RefObject } from "react";

/**
 * Scroll reveal, the script half of the REVEAL block in styles.css.
 *
 * Server markup carries no data-reveal, so nothing starts hidden: without
 * script, with reduced motion, or for content already on screen, it simply
 * shows. After hydration an element that starts below the fold is armed
 * (data-reveal="armed", which the CSS hides), then switched to "shown" the
 * first time it scrolls into view. It plays once and the observer is released.
 *
 * Nothing here touches window or document at module scope.
 */

export type RevealState = "armed" | "shown";

export interface RevealOptions {
  /** Share of the element that must be visible to play. Default 0.15. */
  threshold?: number;
  /** Shrinks the viewport so the reveal waits until the element is clear of the edge. */
  rootMargin?: string;
}

function setState(element: Element, state: RevealState): void {
  element.setAttribute("data-reveal", state);
}

export function prefersReducedMotion(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * Arms an element and plays it once on entry. Returns a cleanup that releases
 * the observer. Reveals immediately (never arms) when there is nothing to wait
 * for: reduced motion, no IntersectionObserver, or the element is already at or
 * above the fold.
 */
export function armReveal(element: Element, options: RevealOptions = {}): () => void {
  const { threshold = 0.15, rootMargin = "0px 0px -8% 0px" } = options;
  if (typeof window === "undefined" || typeof IntersectionObserver === "undefined" || prefersReducedMotion()) {
    setState(element, "shown");
    return () => {};
  }
  if (element.getBoundingClientRect().top < window.innerHeight) {
    setState(element, "shown");
    return () => {};
  }
  setState(element, "armed");
  const observer = new IntersectionObserver(
    (entries) => {
      if (!entries.some((entry) => entry.isIntersecting)) return;
      setState(element, "shown");
      observer.disconnect();
    },
    { threshold, rootMargin },
  );
  observer.observe(element);
  return () => observer.disconnect();
}

/** Attach the returned ref to the element (or group wrapper) that should play once on scroll. */
export function useReveal<T extends Element = HTMLElement>(options: RevealOptions = {}): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  const { threshold, rootMargin } = options;
  useLayoutEffect(() => {
    const element = ref.current;
    if (!element) return;
    return armReveal(element, { threshold, rootMargin });
  }, [threshold, rootMargin]);
  return ref;
}

/**
 * fade, up and pop animate the element itself. "scope" adds no class: it only
 * arms and plays its subtree, for descendants that carry reveal-grow-x,
 * reveal-grow-y or reveal-draw (the CSS only matches those below an armed
 * ancestor).
 */
export type RevealVariant = "fade" | "up" | "pop" | "scope";

export type RevealTag = "div" | "section" | "article" | "header" | "footer" | "aside" | "figure" | "ul" | "ol" | "li" | "p" | "span" | "h1" | "h2" | "h3";

export interface RevealProps extends Omit<HTMLAttributes<HTMLElement>, "children"> {
  as?: RevealTag;
  variant?: RevealVariant;
  /** Extra wait in ms once it is in view, on top of any --i stagger. */
  delay?: number;
  threshold?: number;
  rootMargin?: string;
  children?: ReactNode;
}

export function Reveal({ as = "div", variant = "up", delay, threshold, rootMargin, className, style, children, ...rest }: RevealProps) {
  const ref = useReveal<HTMLElement>({ threshold, rootMargin });
  const classes = [variant === "scope" ? "" : `reveal-${variant}`, className ?? ""].filter(Boolean).join(" ");
  const merged: CSSProperties | undefined = delay ? { transitionDelay: `${delay}ms`, ...style } : style;
  const tag: ElementType = as;
  return createElement(tag, { ...rest, ref, className: classes || undefined, style: merged }, children);
}
