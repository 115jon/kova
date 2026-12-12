import type { CSSProperties } from "react";

export type ProgressTone = "success" | "accent" | "neutral" | "warning" | "danger";

export interface ProgressBarProps {
  /** Omit for an indeterminate bar. */
  value?: number;
  max?: number;
  /** Accessible name. Default "Progress". */
  label?: string;
  /** Overrides the announced value, e.g. "3 of 12 keys rotated". */
  valueText?: string;
  tone?: ProgressTone;
  size?: "md" | "sm";
  /** Shows "42%" beside a determinate bar. */
  showCounter?: boolean;
  className?: string;
  style?: CSSProperties;
}

/** Percent of max, clamped to 0..100. Non-finite input counts as 0. */
export function progressPercent(value: number, max: number): number {
  if (!Number.isFinite(value) || !Number.isFinite(max) || max <= 0) return 0;
  return Math.min(100, Math.max(0, (value / max) * 100));
}

export function ProgressBar({
  value,
  max = 100,
  label = "Progress",
  valueText,
  tone = "success",
  size = "md",
  showCounter = false,
  className,
  style,
}: ProgressBarProps) {
  const indeterminate = value === undefined;
  const percent = indeterminate ? 0 : progressPercent(value, max);
  const fill = indeterminate ? undefined : ({ "--progress": `${percent}%` } as CSSProperties);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={indeterminate ? undefined : Math.min(Math.max(value, 0), max)}
      aria-valuetext={indeterminate ? undefined : valueText}
      className={["progress", className].filter(Boolean).join(" ")}
      data-tone={tone}
      data-size={size}
      data-indeterminate={indeterminate ? "" : undefined}
      style={style}
    >
      <div className="progress-track">
        <div className="progress-fill" style={fill} />
      </div>
      {showCounter && !indeterminate && (
        <span className="progress-counter" aria-hidden="true">{Math.round(percent)}%</span>
      )}
    </div>
  );
}
