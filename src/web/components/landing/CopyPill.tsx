import { Check, Copy } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export const INSTALL_COMMAND = "npm i @115jon/kova-react";

/**
 * The hero "form": a cream pill holding a command and a Copy button. The
 * button's label swaps to "Copied" for 1.6s; both labels share one cell so the
 * pill never changes width.
 */
export function CopyPill({ command = INSTALL_COMMAND }: { command?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(timer.current), []);

  async function copy() {
    try {
      await navigator.clipboard.writeText(command);
    } catch {
      // Clipboard can be blocked (insecure origin, denied permission). The
      // command is selectable text, so there is nothing else to do.
      return;
    }
    setCopied(true);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  }

  return (
    <div className="home-copy">
      <code className="home-copy-text"><span className="home-copy-prompt" aria-hidden="true">$ </span>{command}</code>
      <button type="button" className="btn btn-primary btn-swap home-copy-btn" onClick={copy}>
        <span aria-hidden={copied || undefined}><Copy aria-hidden="true" />Copy</span>
        <span aria-hidden={copied ? undefined : true}><Check aria-hidden="true" />Copied</span>
      </button>
      <span className="sr-only" role="status">{copied ? "Copied to clipboard" : ""}</span>
    </div>
  );
}
