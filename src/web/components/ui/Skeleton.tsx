import type { CSSProperties, ReactNode } from "react";

export type SkeletonVariant = "text" | "line" | "avatar" | "row" | "card";

export interface SkeletonProps {
  variant?: SkeletonVariant;
  /** Lines in a "text" or "card" skeleton. The last one runs short. Default 3 (card: 2). */
  lines?: number;
  /** Width of a "line" or "avatar" shape. Numbers are px. */
  width?: number | string;
  /** Height of a "line" shape. Numbers are px. */
  height?: number | string;
  className?: string;
  style?: CSSProperties;
}

const cx = (...parts: (string | false | undefined)[]) => parts.filter(Boolean).join(" ");

function Lines({ count, shape }: { count: number; shape: "skeleton-text" | "skeleton-line" }) {
  return (
    <span className="skeleton-lines">
      {Array.from({ length: Math.max(1, count) }, (_, i) => <span key={i} className={`skeleton ${shape}`} />)}
    </span>
  );
}

/**
 * One loading shape. Shapes are decorative (aria-hidden); put them inside
 * <SkeletonGroup> (or SkeletonList / SkeletonDetail) so the region announces
 * "Loading" once.
 */
export function Skeleton({ variant = "line", lines, width, height, className, style }: SkeletonProps) {
  const sized: CSSProperties | undefined = width !== undefined || height !== undefined ? { width, height, ...style } : style;
  switch (variant) {
    case "text":
      return (
        <span aria-hidden="true" className={cx("skeleton-lines", className)} style={style}>
          {Array.from({ length: Math.max(1, lines ?? 3) }, (_, i) => <span key={i} className="skeleton skeleton-text" />)}
        </span>
      );
    case "avatar":
      return <span aria-hidden="true" className={cx("skeleton skeleton-avatar", className)} style={width !== undefined ? { width, height: width, ...style } : style} />;
    case "row":
      return (
        <div aria-hidden="true" className={cx("skeleton-row", className)} style={style}>
          <span className="skeleton skeleton-avatar" />
          <Lines count={2} shape="skeleton-line" />
          <span className="skeleton skeleton-pill" />
        </div>
      );
    case "card":
      return (
        <div aria-hidden="true" className={cx("skeleton-card", className)} style={style}>
          <span className="skeleton skeleton-title" />
          <Lines count={lines ?? 2} shape="skeleton-text" />
        </div>
      );
    default:
      return <span aria-hidden="true" className={cx("skeleton skeleton-line", className)} style={sized} />;
  }
}

export interface SkeletonGroupProps {
  /** Announced to assistive tech. Default "Loading". */
  label?: string;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

/** The busy region: children rise into place, and it announces once. */
export function SkeletonGroup({ label = "Loading", className, style, children }: SkeletonGroupProps) {
  return (
    <div role="status" aria-busy="true" className={cx("skeleton-group", className)} style={style}>
      {children}
      <span className="sr-only">{label}</span>
    </div>
  );
}

export interface SkeletonListProps {
  rows?: number;
  label?: string;
  className?: string;
}

/** Stand-in for a list of .list-row rows inside a card. */
export function SkeletonList({ rows = 5, label, className }: SkeletonListProps) {
  return (
    <SkeletonGroup label={label} className={className}>
      {Array.from({ length: Math.max(1, rows) }, (_, i) => <Skeleton key={i} variant="row" />)}
    </SkeletonGroup>
  );
}

export interface SkeletonDetailProps {
  label?: string;
  className?: string;
}

/** Stand-in for a detail page: a title, a line of meta, then two cards. */
export function SkeletonDetail({ label, className }: SkeletonDetailProps) {
  return (
    <SkeletonGroup label={label} className={className} style={{ display: "flex", flexDirection: "column", gap: "var(--space-6)" }}>
      <div aria-hidden="true" style={{ display: "flex", flexDirection: "column", gap: "var(--space-3)" }}>
        <Skeleton variant="line" width={220} height={28} />
        <Skeleton variant="line" width={320} />
      </div>
      <Skeleton variant="card" lines={3} />
      <Skeleton variant="card" lines={2} />
    </SkeletonGroup>
  );
}
