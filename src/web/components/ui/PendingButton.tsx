import type { ButtonHTMLAttributes, ReactNode } from "react";

export type ButtonVariant = "primary" | "secondary" | "accent" | "subtle" | "danger";

export interface PendingButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  /** In flight: sets aria-busy, disables the button and swaps to pendingLabel. */
  pending?: boolean;
  /** Shown while pending. Defaults to the normal label, so the pill keeps its width. */
  pendingLabel?: ReactNode;
  variant?: ButtonVariant;
  size?: "md" | "sm" | "lg";
  block?: boolean;
}

/**
 * A .btn whose label cross-fades to the pending label. Both labels share one
 * grid cell, so the button never changes width. The hidden label is aria-hidden.
 */
export function PendingButton({
  pending = false,
  pendingLabel,
  variant = "primary",
  size = "md",
  block = false,
  type = "button",
  className,
  disabled,
  children,
  ...rest
}: PendingButtonProps) {
  const classes = ["btn", `btn-${variant}`, size !== "md" && `btn-${size}`, block && "btn-block", "btn-swap", className]
    .filter(Boolean)
    .join(" ");
  return (
    <button {...rest} type={type} className={classes} disabled={disabled || pending} aria-busy={pending || undefined}>
      <span aria-hidden={pending || undefined}>{children}</span>
      <span aria-hidden={pending ? undefined : true}>{pendingLabel ?? children}</span>
    </button>
  );
}
