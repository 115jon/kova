import { Check, Copy, KeyRound, Laptop, Plus, Smartphone } from "lucide-react";
import { useEffect, useState, type CSSProperties } from "react";
import { prefersReducedMotion } from "../../lib/motion";
import { useInViewOnce } from "./use-phases";

/**
 * The small product pictures on the landing page. Each one is fixed sample
 * content built from the dashboard's own classes, hidden from assistive tech
 * (the claim is in the copy beside it) and tagged "Example" by its card.
 * Children ordered with --i play once when the card's Reveal scope fires.
 */

const order = (i: number): CSSProperties => ({ "--i": i }) as CSSProperties;

// ── Passkeys ─────────────────────────────────────────────────────────────────

const PASSKEYS = [
  { icon: Laptop, name: "Dana's laptop", meta: "Added 3 Nov, used today", pill: "This device", tone: "badge-info" },
  { icon: Smartphone, name: "Dana's phone", meta: "Added 12 Oct, used last week", pill: "Synced", tone: "badge-neutral" },
  { icon: KeyRound, name: "Security key", meta: "Added 2 Sep, used in October", pill: "Hardware", tone: "badge-neutral" },
] as const;

export function PasskeysMock() {
  return (
    <div className="tile home-mock" aria-hidden="true">
      <div className="home-mock-head">
        <p className="home-mock-title">Passkeys</p>
        <span className="tag">Example</span>
      </div>
      {PASSKEYS.map(({ icon: Icon, name, meta, pill, tone }, i) => (
        <div className="home-row reveal-fade" key={name} style={order(i)}>
          <span className="home-well"><Icon /></span>
          <div className="home-row-main">
            <p className="home-row-title">{name}</p>
            <p className="home-row-meta">{meta}</p>
          </div>
          <span className={`badge ${tone}`}>{pill}</span>
        </div>
      ))}
      <div className="home-mock-foot reveal-fade" style={order(3)}>
        <span className="btn btn-secondary btn-sm"><Plus />Add a passkey</span>
        <span className="home-row-meta">No password on this account</span>
      </div>
    </div>
  );
}

// ── Device code ──────────────────────────────────────────────────────────────

export function DeviceCodeMock() {
  return (
    <div className="home-stack" aria-hidden="true">
      <div className="home-term home-term-mini home-ink">
        <pre className="home-term-body">
          <span className="tok-dim">$ </span>ledger login{"\n"}
          <span className="tok-dim">Enter this code at </span><span className="tok-accent">ledger.auth.example.com/device</span>{"\n\n"}
          <span className="home-term-code">WDJB-MJHT</span>
        </pre>
      </div>
      <div className="tile home-mock">
        <div className="home-meter">
          <span className="home-meter-track"><span className="home-meter-fill reveal-grow-x" /></span>
          <span className="home-meter-count tabular">9:42</span>
        </div>
        <p className="home-row-meta">The code is good for 10 minutes. The CLI asks again every 5 seconds.</p>
      </div>
    </div>
  );
}

// ── Organizations and roles ──────────────────────────────────────────────────

const MEMBERS = [
  { name: "Dana Okafor", email: "dana@example.com", role: "Owner", tone: "badge-info" },
  { name: "Imani Reyes", email: "imani@example.com", role: "Admin", tone: "badge-neutral" },
  { name: "Noor Haddad", email: "noor@example.com", role: "Member", tone: "badge-neutral" },
  { name: "Kai Lindqvist", email: "kai@example.com", role: "Invited", tone: "badge-warning" },
] as const;

export function MembersMock() {
  return (
    <div className="tile home-mock" aria-hidden="true">
      <div className="home-mock-head">
        <span className="avatar avatar-square home-avatar">L</span>
        <p className="home-mock-title">Ledger Inc</p>
        <span className="tag">Example</span>
      </div>
      {MEMBERS.map(({ name, email, role, tone }, i) => (
        <div className="home-row reveal-fade" key={email} style={order(i)}>
          <span className="avatar home-avatar">{name.charAt(0)}</span>
          <div className="home-row-main">
            <p className="home-row-title">{name}</p>
            <p className="home-row-meta">{email}</p>
          </div>
          <span className={`badge ${tone}`}>{role}</span>
        </div>
      ))}
    </div>
  );
}

// ── Webhook deliveries ───────────────────────────────────────────────────────

const DELIVERIES = [
  { event: "user.signUp", time: "14:02:11", attempt: "1 of 3", code: "200", ok: true },
  { event: "session.revokeAll", time: "14:01:47", attempt: "2 of 3", code: "200", ok: true },
  { event: "session.revokeAll", time: "14:01:46", attempt: "1 of 3", code: "503", ok: false },
  { event: "user.signIn", time: "13:58:03", attempt: "1 of 3", code: "200", ok: true },
] as const;

export function WebhooksMock() {
  return (
    <div className="tile home-mock" aria-hidden="true">
      <div className="home-mock-head">
        <span className="live-dot" data-tone="success" />
        <p className="home-mock-title home-mono">api.example.com/hooks/kova</p>
        <span className="tag">Example</span>
      </div>
      {DELIVERIES.map(({ event, time, attempt, code, ok }, i) => (
        <div className="home-row home-delivery reveal-fade" key={`${event}-${time}`} style={order(i)}>
          <span className="home-mono home-row-title">{event}</span>
          <span className="home-row-meta tabular">{time}</span>
          <span className="home-row-meta home-delivery-attempt">Try {attempt}</span>
          <span className={ok ? "badge badge-success" : "badge badge-warning"}>{ok ? <Check /> : null}{code}</span>
        </div>
      ))}
      <div className="home-meter reveal-fade" style={order(4)}>
        <span className="home-meter-track"><span className="home-meter-fill is-success reveal-grow-x" /></span>
        <span className="home-meter-count">3 of 3 delivered</span>
      </div>
      <p className="home-mono home-row-meta home-signature reveal-fade" style={order(5)}>X-Webhook-Signature: sha256=7d0c…e41a</p>
    </div>
  );
}

// ── Audit log: a stack that takes a new event every few seconds ──────────────

const EVENTS = [
  { action: "user.signIn", who: "dana@example.com", detail: "Signed in with a passkey" },
  { action: "app.signIn", who: "imani@example.com", detail: "Signed in to Ledger" },
  { action: "session.revoked", who: "dana@example.com", detail: "Ended a session on another device" },
  { action: "app.consentGranted", who: "imani@example.com", detail: "Allowed Ledger CLI to sign in" },
  { action: "security.signInAlertSent", who: "noor@example.com", detail: "Alert sent for a new device" },
  { action: "org.updated", who: "dana@example.com", detail: "Renamed to Ledger Inc" },
] as const;
const AGES = ["Just now", "2 min ago", "9 min ago", "14 min ago"] as const;
const AUDIT_INTERVAL_MS = 3200;

export function AuditMock() {
  const [ref, seen] = useInViewOnce<HTMLDivElement>(0.4);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!seen || prefersReducedMotion()) return;
    const timer = window.setInterval(() => {
      if (!document.hidden) setTick((count) => count + 1);
    }, AUDIT_INTERVAL_MS);
    return () => window.clearInterval(timer);
  }, [seen]);

  // Newest first. Four are rendered; the frame shows three, so the oldest
  // slides out under the edge as a new one drops in.
  const rows = AGES.map((age, slot) => {
    const index = (((tick - slot) % EVENTS.length) + EVENTS.length) % EVENTS.length;
    return { ...(EVENTS[index] ?? EVENTS[0]), age };
  });

  return (
    <div ref={ref} className="home-audit" aria-hidden="true">
      <div className={tick > 0 ? "home-audit-stack is-dropping" : "home-audit-stack"} key={tick}>
        {rows.map(({ action, who, detail, age }) => (
          <div className="tile home-audit-card" key={action}>
            <div className="home-row-main">
              <p className="home-row-title home-mono">{action}</p>
              <p className="home-row-meta">{detail}</p>
              <p className="home-row-meta">{who}</p>
            </div>
            <span className="home-row-meta home-audit-age">{age}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

// ── Publishable keys ─────────────────────────────────────────────────────────

export function KeysMock() {
  return (
    <div className="tile tile-flush home-mock home-keys" aria-hidden="true">
      <div className="home-mock-head home-keys-head">
        <span className="avatar avatar-square home-avatar">L</span>
        <p className="home-mock-title">Ledger</p>
        <span className="badge badge-success">Production</span>
        <span className="tag">Example</span>
      </div>
      <div className="home-key reveal-fade" style={order(0)}>
        <span className="home-row-meta">Publishable key</span>
        <span className="home-key-value">
          <span className="home-mono">pk_live_9f2c41d7b3a8</span>
          <span className="btn btn-secondary btn-sm"><Copy />Copy</span>
        </span>
      </div>
      <div className="home-key reveal-fade" style={order(1)}>
        <span className="home-row-meta">Secret key</span>
        <span className="home-key-value">
          <span className="home-mono">sk_live_••••••••••••</span>
          <span className="tag">Shown once</span>
        </span>
      </div>
      <div className="home-key reveal-fade" style={order(2)}>
        <span className="home-row-meta">Allowed origin</span>
        <span className="home-key-value"><span className="home-mono">https://ledger.example.com</span></span>
      </div>
      <div className="home-key reveal-fade" style={order(3)}>
        <span className="home-row-meta">Sign-in methods</span>
        <span className="home-key-value home-key-methods">
          <span className="badge badge-neutral">Passkey</span>
          <span className="badge badge-neutral">Magic link</span>
          <span className="badge badge-neutral">GitHub</span>
        </span>
      </div>
    </div>
  );
}

// ── SDK code ─────────────────────────────────────────────────────────────────

export function SdkCode() {
  return (
    <div className="home-code home-ink">
      <p className="home-term-bar" aria-hidden="true">App.tsx</p>
      <pre className="home-code-body" tabIndex={0} aria-label="React code that adds Kova sign-in to an app">
        <span className="tok-dim">import</span> {"{ KovaAuthProvider, SignIn, useUser }"} <span className="tok-dim">from</span> <span className="tok-accent">"@115jon/kova-react"</span>;{"\n\n"}
        <span className="tok-dim">export function</span> App() {"{\n"}
        {"  "}<span className="tok-dim">return</span> ({"\n"}
        {"    "}&lt;KovaAuthProvider publishableKey=<span className="tok-accent">"pk_live_9f2c41d7b3a8"</span> authUrl=<span className="tok-accent">"https://auth.example.com"</span>&gt;{"\n"}
        {"      "}&lt;Account /&gt;{"\n"}
        {"    "}&lt;/KovaAuthProvider&gt;{"\n"}
        {"  "});{"\n"}
        {"}\n\n"}
        <span className="tok-dim">function</span> Account() {"{\n"}
        {"  "}<span className="tok-dim">const</span> {"{ user, isSignedIn }"} = useUser();{"\n"}
        {"  "}<span className="tok-dim">if</span> (!isSignedIn) <span className="tok-dim">return</span> &lt;SignIn afterSignInUrl=<span className="tok-accent">"/dashboard"</span> /&gt;;{"\n"}
        {"  "}<span className="tok-dim">return</span> &lt;p&gt;Signed in as {"{user.email}"}&lt;/p&gt;;{"\n"}
        {"}"}
      </pre>
    </div>
  );
}
