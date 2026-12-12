import { Check, Fingerprint, RotateCcw, Search } from "lucide-react";
import { useState, type CSSProperties, type KeyboardEvent, type ReactNode } from "react";
import { Reveal } from "../../lib/motion";
import { GitHubIcon } from "../BrandIcons";
import { KovaLogo } from "../KovaLogo";
import { StepIndicator, type Step, type StepStatus } from "../ui";
import { usePhases } from "./use-phases";

/** Step n of a mock timeline: done before the phase, active on it, queued after. */
function statusAt(index: number, phase: number): StepStatus {
  if (phase > index) return "done";
  return phase === index ? "active" : "todo";
}

const stagger = (i: number): CSSProperties => ({ "--i": i }) as CSSProperties;

// ── Sign in: the hosted page and the device's passkey prompt ────────────────

const PASSKEY_DELAYS = [1100, 1500, 900] as const;

function SignInPanel() {
  const [ref, phase] = usePhases(PASSKEY_DELAYS);
  const done = phase >= PASSKEY_DELAYS.length;
  const steps: Step[] = [
    { id: "device", label: "Device check", detail: "The browser finds a passkey for this site", status: statusAt(0, phase) },
    { id: "confirm", label: "Confirm it is you", detail: "Fingerprint, face or screen lock", status: statusAt(1, phase) },
    { id: "session", label: "Session issued", detail: "Stored by Kova, so it can be revoked", status: statusAt(2, phase) },
  ];
  return (
    <div
      ref={ref}
      className="home-signin"
      role="img"
      aria-label="The hosted sign-in page for an app called Ledger. A passkey prompt checks the device, confirms the person and issues a session."
    >
      <div className="home-signin-page" aria-hidden="true">
        <KovaLogo size={30} />
        <p className="home-mock-title">Sign in to Ledger</p>
        <span className="btn btn-accent btn-block" aria-busy={done ? undefined : true}>
          <Fingerprint />{done ? "Signed in with a passkey" : "Waiting for your passkey"}
        </span>
        <span className="btn btn-secondary btn-block"><GitHubIcon size={16} />Continue with GitHub</span>
        <span className="home-or">or</span>
        <span className="form-label">Email address</span>
        <span className="input home-field">dana@example.com</span>
        <span className="btn btn-primary btn-block">Continue</span>
      </div>
      <div className="home-passkey" aria-hidden="true">
        <div className="home-passkey-head">
          <span className="home-well home-well-accent"><Fingerprint /></span>
          <div className="min-w-0">
            <p className="home-row-title">Use your passkey</p>
            <p className="home-row-meta">ledger.auth.example.com</p>
          </div>
        </div>
        <div className="home-passkey-account">
          <span className="avatar home-avatar">D</span>
          <div className="min-w-0">
            <p className="home-row-title">Dana Okafor</p>
            <p className="home-row-meta">dana@example.com</p>
          </div>
        </div>
        <StepIndicator steps={steps} label="Passkey sign-in" />
        <p className="home-status-line">
          {done
            ? <span className="badge badge-success home-a-fade"><Check />Signed in, no password sent</span>
            : <><span className="live-dot" />Waiting for the device</>}
        </p>
      </div>
    </div>
  );
}

// ── Device code: a terminal asks, a browser approves ─────────────────────────

const DEVICE_DELAYS = [1300, 1500, 1200] as const;
const USER_CODE = "WDJB-MJHT";

function DevicePanel() {
  const [ref, phase] = usePhases(DEVICE_DELAYS);
  const done = phase >= DEVICE_DELAYS.length;
  const steps: Step[] = [
    { id: "code", label: "Code matches the terminal", status: statusAt(0, phase) },
    { id: "approve", label: "Dana approves in the browser", status: statusAt(1, phase) },
    { id: "session", label: "The CLI receives its own session", status: statusAt(2, phase) },
  ];
  return (
    <div
      ref={ref}
      className="home-device"
      role="img"
      aria-label={`A terminal runs ledger login and shows the code ${USER_CODE.split("").join(" ")}. A browser approves the code and the terminal is signed in.`}
    >
      <div className="home-term home-ink" aria-hidden="true">
        <p className="home-term-bar">Terminal</p>
        <pre className="home-term-body">
          <span className="home-a-fade" style={stagger(0)}><span className="tok-dim">$ </span>ledger login{"\n\n"}</span>
          <span className="home-a-fade" style={stagger(4)}>Open <span className="tok-accent">ledger.auth.example.com/device</span>{"\n"}and enter this code:{"\n\n"}</span>
          <span className="home-term-code home-a-fade" style={stagger(8)}>{USER_CODE}</span>{"\n\n"}
          <span className="home-term-status home-a-fade" style={stagger(11)}>
            {done
              ? <span className="home-a-fade"><span className="tok-ok">Signed in</span> as dana@example.com</span>
              : <><span className="live-dot" /><span className="tok-dim">Waiting for approval. Polling every 5 s.</span></>}
          </span>
        </pre>
      </div>
      <div className="home-approve" aria-hidden="true">
        <p className="home-mock-title">Sign in to Ledger CLI?</p>
        <p className="home-row-meta">A device is asking to sign in as dana@example.com.</p>
        <p className="home-approve-code">{USER_CODE}</p>
        <StepIndicator steps={steps} label="Device approval" />
        <div className="home-approve-actions">
          {done ? (
            <span className="badge badge-success home-a-fade"><Check />Approved. You can close this tab.</span>
          ) : (
            <>
              <span className="btn btn-accent" aria-busy={phase >= 2 ? true : undefined}>{phase >= 2 ? "Approving" : "Approve sign-in"}</span>
              <span className="btn btn-subtle">Deny</span>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

// ── Dashboard: the users list, loading then loaded ───────────────────────────

const USERS = [
  { name: "Dana Okafor", email: "dana@example.com", method: "Passkey", status: "Active", seen: "2 min ago" },
  { name: "Imani Reyes", email: "imani@example.com", method: "GitHub", status: "Active", seen: "1 hour ago" },
  { name: "Kai Lindqvist", email: "kai@example.com", method: "Magic link", status: "Invited", seen: "Not yet" },
  { name: "Noor Haddad", email: "noor@example.com", method: "Passkey", status: "Active", seen: "Yesterday" },
  { name: "Tomas Vega", email: "tomas@example.com", method: "Google", status: "Active", seen: "3 days ago" },
] as const;

function UsersPanel() {
  return (
    <div
      className="home-users"
      role="img"
      aria-label="The users list in the Kova dashboard. Placeholder rows load, then five users appear with their sign-in method and status."
    >
      <div aria-hidden="true">
        <span className="home-loadbar" />
        <div className="home-users-bar">
          <p className="home-mock-title">Users</p>
          <span className="tag">5</span>
          <span className="home-users-search"><Search />Search by name or email</span>
        </div>
        <div className="home-users-head">
          <span>User</span><span>Sign-in</span><span>Status</span><span>Last seen</span>
        </div>
        <div className="home-resolve">
          <div className="home-resolve-skel">
            {USERS.map(({ email }) => (
              <div className="home-user" key={email}>
                <span className="home-user-id">
                  <span className="skeleton skeleton-avatar" />
                  <span className="skeleton-lines"><span className="skeleton skeleton-line" /><span className="skeleton skeleton-text" /></span>
                </span>
                <span><span className="skeleton skeleton-pill" /></span>
                <span><span className="skeleton skeleton-pill" /></span>
                <span><span className="skeleton skeleton-text home-skel-short" /></span>
              </div>
            ))}
          </div>
          <div className="home-resolve-data">
            {USERS.map(({ name, email, method, status, seen }, i) => (
              <div className="home-user" key={email} style={stagger(i)}>
                <span className="home-user-id">
                  <span className="avatar home-avatar">{name.charAt(0)}</span>
                  <span className="min-w-0">
                    <span className="home-row-title">{name}</span>
                    <span className="home-row-meta">{email}</span>
                  </span>
                </span>
                <span><span className="badge badge-neutral">{method}</span></span>
                <span><span className={status === "Active" ? "badge badge-success" : "badge badge-warning"}>{status}</span></span>
                <span className="home-row-meta">{seen}</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ── The wash, the tab notch and the panel ────────────────────────────────────

const TABS = [
  { id: "signin", label: "Sign in", address: "ledger.auth.example.com/sign-in", panel: SignInPanel },
  { id: "device", label: "Device code", address: "ledger.auth.example.com/device", panel: DevicePanel },
  { id: "dashboard", label: "Dashboard", address: "Kova dashboard", panel: UsersPanel },
] as const satisfies readonly { id: string; label: string; address: string; panel: () => ReactNode }[];

type TabId = (typeof TABS)[number]["id"];

export function Showcase() {
  const [tab, setTab] = useState<TabId>("signin");
  const [run, setRun] = useState(0);
  const active = TABS.find(({ id }) => id === tab) ?? TABS[0];
  const Panel = active.panel;

  function select(id: TabId) {
    setTab(id);
    setRun((count) => count + 1);
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    event.preventDefault();
    const index = TABS.findIndex(({ id }) => id === tab);
    const next = TABS[(index + (event.key === "ArrowRight" ? 1 : TABS.length - 1)) % TABS.length] ?? TABS[0];
    select(next.id);
    document.getElementById(`home-tab-${next.id}`)?.focus();
  }

  return (
    <section className="home-showcase wash" aria-label="Kova in three screens">
      <div className="home-notch">
        <div className="home-tabs" role="tablist" aria-label="Product screens" onKeyDown={onKeyDown}>
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              id={`home-tab-${id}`}
              type="button"
              role="tab"
              className="home-tab"
              aria-selected={id === tab}
              aria-controls="home-showcase-panel"
              tabIndex={id === tab ? 0 : -1}
              onClick={() => select(id)}
            >
              {label}
            </button>
          ))}
        </div>
      </div>
      <Reveal
        variant="scope"
        className="home-panel tile tile-flush tile-panel"
        id="home-showcase-panel"
        role="tabpanel"
        aria-labelledby={`home-tab-${tab}`}
      >
        <div className="home-panel-head">
          <KovaLogo size={18} />
          <span className="home-panel-title">{active.address}</span>
          <span className="tag">Example</span>
          <button type="button" className="btn btn-subtle btn-sm home-replay" onClick={() => setRun((count) => count + 1)}>
            <RotateCcw aria-hidden="true" />Replay
          </button>
        </div>
        <div className="home-panel-body" key={`${tab}-${run}`}>
          <Panel />
        </div>
      </Reveal>
    </section>
  );
}
