import type { ReactNode } from "react";
import { ProgressBar } from "./ProgressBar";

export type StepStatus = "todo" | "active" | "done" | "error";

export interface Step {
  id: string;
  label: ReactNode;
  detail?: ReactNode;
  status: StepStatus;
}

export interface StepIndicatorProps {
  steps: readonly Step[];
  /** Accessible name for the list and the bar. Default "Progress". */
  label?: string;
  className?: string;
}

/** The CSS keys its tile colours on data-state: done, failed, current. */
const STATE: Record<StepStatus, string> = { todo: "todo", active: "current", done: "done", error: "failed" };
const SR_PREFIX: Partial<Record<StepStatus, string>> = { done: "Completed: ", error: "Failed: " };

function Tile({ status }: { status: StepStatus }) {
  if (status !== "done" && status !== "error") return <span className="step-tile" aria-hidden="true" />;
  return (
    <span className="step-tile" aria-hidden="true">
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
        <path pathLength={1} d={status === "done" ? "M5 12.5l4.5 4.5L19 7.5" : "M6 6l12 12M18 6L6 18"} />
      </svg>
    </span>
  );
}

/** A counter, a thin bar and a checklist. A failed step does not count as done. */
export function StepIndicator({ steps, label = "Progress", className }: StepIndicatorProps) {
  const done = steps.filter((step) => step.status === "done").length;
  return (
    <div className={["steps", className].filter(Boolean).join(" ")}>
      <div className="steps-head">
        <span className="steps-count">{done} of {steps.length}</span>
        <ProgressBar value={done} max={Math.max(1, steps.length)} size="sm" label={label} valueText={`${done} of ${steps.length} steps done`} style={{ flex: 1 }} />
      </div>
      <ol className="steps-list" aria-label={label}>
        {steps.map((step) => (
          <li key={step.id} className="step" data-state={STATE[step.status]} aria-current={step.status === "active" ? "step" : undefined}>
            <Tile status={step.status} />
            <span className="step-text">
              <span className="step-label">
                {SR_PREFIX[step.status] && <span className="sr-only">{SR_PREFIX[step.status]}</span>}
                {step.label}
              </span>
              {step.detail && <span className="step-detail">{step.detail}</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}
