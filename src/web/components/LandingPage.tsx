import { ArrowRight, ArrowUpRight, Check, Cookie, Fingerprint, Menu, ShieldCheck, Terminal, Webhook, X } from "lucide-react";
import { useState, type CSSProperties, type ReactNode } from "react";
import { Reveal } from "../lib/motion";
import { KovaLogo } from "./KovaLogo";
import { AuditMock, DeviceCodeMock, KeysMock, MembersMock, PasskeysMock, SdkCode, WebhooksMock } from "./landing/BentoMocks";
import { CopyPill } from "./landing/CopyPill";
import { Faq, type FaqItem } from "./landing/Faq";
import { FlowExplorer } from "./landing/FlowExplorer";
import { Showcase } from "./landing/Showcase";

const SOURCE_URL = "https://github.com/115jon/kova";
const DOCS_URL = `${SOURCE_URL}#readme`;

const NAV = [
  { href: "#features", label: "Features" },
  { href: "#steps", label: "How it works" },
  { href: "#flows", label: "Flows" },
  { href: "#self-host", label: "Self-host" },
  { href: "#faq", label: "FAQ" },
] as const;

const STANDARDS = [
  { icon: Fingerprint, label: "WebAuthn passkeys" },
  { icon: Terminal, label: "OAuth 2.0 device grant (RFC 8628)" },
  { icon: ShieldCheck, label: "OpenID Connect" },
  { icon: Webhook, label: "HMAC-SHA256 signed webhooks" },
  { icon: Cookie, label: "Revocable stored sessions" },
] as const;

// Each figure is a default in the worker, not a measurement.
const FIGURES = [
  {
    figure: "10 min",
    body: "How long a device code stays valid before the CLI has to ask for a new one.",
    scope: "Device login",
    source: "RFC 8628",
  },
  {
    figure: "30 days",
    body: "How long an app session lasts, renewed while in use. Sessions are stored, not just signed, so you can revoke one.",
    scope: "Sessions",
    source: "Stored in D1",
  },
  {
    figure: "3 tries",
    body: "How many times Kova attempts a webhook delivery. Every body is signed before it leaves.",
    scope: "Webhooks",
    source: "HMAC-SHA256",
  },
] as const;

const STEPS: readonly { title: string; body: ReactNode }[] = [
  {
    title: "Create an application.",
    body: "The dashboard gives it a publishable key and an allowlist of origins and redirect URIs.",
  },
  {
    title: "Wrap your app in the provider.",
    body: <>Pass the key and your Kova URL (<code>authUrl</code>) to <code>KovaAuthProvider</code> from <code>@115jon/kova-react</code>.</>,
  },
  {
    title: "People sign in on the hosted page.",
    body: <>Your components read the session with <code>useUser</code> and <code>useAuth</code>.</>,
  },
];

const SDK_PARTS = ["<SignIn>", "<SignUp>", "<UserButton>", "<OrgSwitcher>", "<Protect>", "useAuth()", "useUser()", "useSession()", "useOrganization()", "useDeviceApproval()"] as const;

const FACTS = [
  { title: "Sessions you can revoke.", body: "Every session is a row in your database. End one from the dashboard and it stops working." },
  { title: "Keys that are safe in a browser.", body: "A publishable key only names the app. Origins and redirect URIs are checked against its allowlist." },
  { title: "Every change is on record.", body: "Sign-ins and sign-outs, profile updates, password set, organization updates, device approvals, consent and revoked sessions go to the audit log with who and when." },
  { title: "Webhooks are signed.", body: "Each delivery carries an HMAC-SHA256 signature, so your backend can verify the body before parsing it." },
  { title: "Roles per organization.", body: "Owner, admin and member, with invitations by email. People switch between the organizations they belong to." },
  { title: "It runs in your account.", body: "One Worker with D1, KV, Queues and a Durable Object on Cloudflare. No auth vendor sits in the request path." },
] as const;

const COMPARE = [
  {
    group: "Data",
    rows: [
      { label: "Where users live", hosted: "The vendor's database", diy: "Your database", kova: "Your D1 database" },
    ],
  },
  {
    group: "Sign-in",
    rows: [
      { label: "Passkeys", hosted: "Depends on the vendor", diy: "You build WebAuthn", kova: "Included" },
      { label: "Device-code login", hosted: "Depends on the vendor", diy: "You implement RFC 8628", kova: "Included" },
      { label: "Hosted sign-in page", hosted: "Included", diy: "You design and host it", kova: "Included, themed per app" },
    ],
  },
  {
    group: "Operations",
    rows: [
      { label: "Audit log", hosted: "Depends on the vendor", diy: "You build it", kova: "Included" },
      { label: "Webhooks", hosted: "Depends on the vendor", diy: "You build delivery and retries", kova: "Signed, three attempts" },
      { label: "Organizations and roles", hosted: "Depends on the vendor", diy: "You model them", kova: "Included" },
    ],
  },
  {
    group: "Cost and control",
    rows: [
      { label: "Who runs it", hosted: "The vendor", diy: "You", kova: "You, as one Worker" },
      { label: "What you pay", hosted: "The vendor's price", diy: "Your time", kova: "Your Cloudflare usage" },
    ],
  },
] as const;

const REQUIREMENTS = [
  { label: "Runtime", value: "Cloudflare Workers" },
  { label: "Storage", value: "D1, KV, Queues and a Durable Object" },
  { label: "Email", value: "A Resend API key" },
  { label: "Sign-in", value: "A Google OAuth client" },
  { label: "Domain", value: "One you control, with wildcard DNS and certificate for app hosts" },
] as const;

const INCLUDED = [
  "Hosted sign-in and sign-up pages",
  "A dashboard for apps, users, organizations and keys",
  "The React SDK, @115jon/kova-react",
  "Passkeys, magic links, social sign-in and two-factor",
  "Device-code login for CLIs and desktop apps",
  "An audit log and signed webhooks",
] as const;

const FAQ: readonly FaqItem[] = [
  {
    question: "Where is my user data?",
    answer: "In a D1 database inside your own Cloudflare account. Kova is one Worker you deploy there, and no third-party auth service sees your users.",
  },
  {
    question: "Do people need a password?",
    answer: "No. They can sign in with a passkey, a magic link sent by email, or Google, GitHub, Discord, Microsoft, Facebook or Apple. Passwords and two-factor codes are there for people who want them.",
  },
  {
    question: "How does a CLI sign in?",
    answer: "With the OAuth device flow (RFC 8628). The CLI shows an 8-character code, the person approves it in a browser where they are already signed in, and the CLI receives a session of its own. An unused code expires after 10 minutes.",
  },
  {
    question: "Can I theme the hosted page?",
    answer: "Yes. Each application has its own logo and colour, and the hosted sign-in page for that app uses them.",
  },
  {
    question: "How do I verify a session on my server?",
    answer: "Send the session token as a Bearer header with X-Publishable-Key to get-session from your backend and read the user it returns. Because sessions are stored, a revoked one fails that check.",
  },
  {
    question: "How do I move off Kova?",
    answer: "Your users, organizations and sessions are rows in a database you own. You can query or export them with Cloudflare's D1 tools whenever you like.",
  },
];

const FOOTER = [
  {
    title: "Product",
    links: [
      { href: "#features", label: "Features" },
      { href: "#steps", label: "How it works" },
      { href: "#flows", label: "Flows" },
      { href: "#self-host", label: "Self-host" },
    ],
  },
  {
    title: "Developers",
    links: [
      { href: DOCS_URL, label: "Docs", external: true },
      { href: SOURCE_URL, label: "Source", external: true },
      { href: "#sdk", label: "React SDK" },
      { href: "#faq", label: "FAQ" },
    ],
  },
  {
    title: "Account",
    links: [
      { href: "/sign-in", label: "Sign in" },
      { href: "/sign-up", label: "Create an account" },
    ],
  },
] as const;

const order = (i: number): CSSProperties => ({ "--i": i }) as CSSProperties;

function Head({ id, chip, title, lead }: { id: string; chip: string; title: ReactNode; lead?: ReactNode }) {
  return (
    <Reveal as="header" variant="fade" className="home-head">
      <span className="home-chip">{chip}</span>
      <h2 id={id} className="text-display">{title}</h2>
      {lead ? <p className="text-lead">{lead}</p> : null}
    </Reveal>
  );
}

function Reassure({ children }: { children: ReactNode }) {
  return <p className="home-reassure"><Check aria-hidden="true" />{children}</p>;
}

export function LandingPage() {
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = () => setMenuOpen(false);

  return (
    <div className="home" id="top">
      <a className="home-skip" href="#main">Skip to content</a>

      <header className="home-dock-wrap">
        <div className="home-dock home-ink">
          <a className="home-brand" href="#top" aria-label="Kova home" onClick={closeMenu}>
            <KovaLogo size={22} variant="full" />
          </a>
          <nav className="home-nav" aria-label="Primary">
            {NAV.map(({ href, label }) => <a key={href} href={href}>{label}</a>)}
            <a href={DOCS_URL} rel="noreferrer" target="_blank">Docs</a>
          </nav>
          <a className="home-dock-link" href="/sign-in">Sign in</a>
          <a className="btn btn-accent home-dock-cta" href="/sign-in">Open dashboard</a>
          <button
            className="home-menu"
            type="button"
            aria-controls="home-menu-panel"
            aria-expanded={menuOpen}
            aria-label={menuOpen ? "Close navigation" : "Open navigation"}
            onClick={() => setMenuOpen((open) => !open)}
          >
            {menuOpen ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />}
          </button>
        </div>
        <nav id="home-menu-panel" className="home-menu-panel home-ink" aria-label="Primary, small screens" hidden={!menuOpen}>
          {NAV.map(({ href, label }) => <a key={href} href={href} onClick={closeMenu}>{label}</a>)}
          <a href={DOCS_URL} rel="noreferrer" target="_blank" onClick={closeMenu}>Docs</a>
          <a href="/sign-in" onClick={closeMenu}>Sign in</a>
        </nav>
      </header>

      <main id="main">
        <section className="home-hero" aria-labelledby="home-title">
          <a className="home-announce home-a-rise" href="#flows" style={order(0)}>
            <span className="home-announce-tag">Device login</span>
            Sign a CLI in with a short code
            <ArrowRight aria-hidden="true" />
          </a>
          <h1 id="home-title" className="text-display-xl home-a-rise" style={order(1)}>
            <span className="nowrap">Sign-in</span> for every app you run, in <em>your own account</em>.
          </h1>
          <p className="text-lead home-hero-lead home-a-rise" style={order(2)}>
            Kova is an auth service you deploy to your own Cloudflare account. Passkeys, a hosted
            sign-in page and a React SDK, behind one publishable key per app.
          </p>
          <div className="home-hero-actions home-a-rise" style={order(3)}>
            <CopyPill />
            <a className="btn btn-secondary btn-lg" href={DOCS_URL} rel="noreferrer" target="_blank">
              Read the docs<ArrowUpRight className="btn-arrow" aria-hidden="true" />
            </a>
          </div>
          <div className="home-a-rise" style={order(4)}>
            <Reassure>Self-hosted. Your users stay in your database.</Reassure>
          </div>
        </section>

        <Showcase />

        <section className="home-standards" aria-labelledby="home-standards-title">
          <Reveal variant="scope" className="home-standards-inner">
            <p id="home-standards-title" className="home-standards-label reveal-fade">Built on open standards</p>
            <ul>
              {STANDARDS.map(({ icon: Icon, label }, i) => (
                <li key={label} className="reveal-fade" style={order(i + 1)}><Icon aria-hidden="true" />{label}</li>
              ))}
            </ul>
          </Reveal>
        </section>

        <section className="section" aria-labelledby="home-figures-title">
          <div className="wrap">
            <Head
              id="home-figures-title"
              chip="Defaults"
              title="No case studies yet. Here are the numbers in the code."
              lead="Kova is new, so there is nobody to quote. These are the values it ships with, and where each one comes from."
            />
            <Reveal variant="scope" className="home-figures">
              {FIGURES.map(({ figure, body, scope, source }, i) => (
                <article key={figure} className="card home-figure reveal-up" style={order(i)}>
                  <p className="text-numeral">{figure}</p>
                  <p className="text-body">{body}</p>
                  <p className="home-figure-foot">
                    <span>{scope}</span>
                    <span><span className="dot dot-success" aria-hidden="true" />{source}</span>
                  </p>
                </article>
              ))}
            </Reveal>
          </div>
        </section>

        <section className="section" id="steps" aria-labelledby="home-steps-title">
          <div className="wrap">
            <Head id="home-steps-title" chip="How it works" title="Three steps from a new app to a signed-in user." />
            <Reveal as="ol" variant="scope" className="home-steps">
              {STEPS.map(({ title, body }, i) => (
                <li key={title} className="card home-step reveal-up" style={order(i)}>
                  <span className="home-step-num" aria-hidden="true">{`0${i + 1}`}</span>
                  <p className="home-step-text"><strong>{title}</strong> {body}</p>
                </li>
              ))}
            </Reveal>
            <Reveal variant="fade" className="home-after">
              <a className="btn btn-accent btn-lg" href="/sign-in">
                Open the dashboard<ArrowRight className="btn-arrow" aria-hidden="true" />
              </a>
              <Reassure>The key is public by design. It is safe in a frontend bundle.</Reassure>
            </Reveal>
          </div>
        </section>

        <section className="section" id="features" aria-labelledby="home-features-title">
          <div className="wrap">
            <Head
              id="home-features-title"
              chip="Features"
              title="What comes with it."
              lead="Every card here is part of the same Worker. None of it is an add-on."
            />
            <div className="home-bento">
              <Reveal as="article" variant="scope" className="card home-bento-card is-wide">
                <div className="home-bento-copy">
                  <h3 className="text-title">Passkeys first.</h3>
                  <p className="text-body">
                    People register a passkey on a laptop, a phone or a hardware key, then sign in with a
                    fingerprint or a face. Passwords stay optional.
                  </p>
                </div>
                <PasskeysMock />
              </Reveal>
              <Reveal as="article" variant="scope" className="card home-bento-card is-2">
                <div className="home-bento-copy">
                  <h3 className="text-title">Sign in from a terminal.</h3>
                  <p className="text-body">Your CLI shows a short code. The person approves it in a browser and the CLI gets a session of its own.</p>
                </div>
                <DeviceCodeMock />
              </Reveal>
              <Reveal as="article" variant="scope" className="card home-bento-card is-3">
                <div className="home-bento-copy">
                  <h3 className="text-title">Organizations and roles.</h3>
                  <p className="text-body">Members, invitations by email, and owner, admin and member roles in every organization.</p>
                </div>
                <MembersMock />
              </Reveal>
              <Reveal as="article" variant="scope" className="card home-bento-card is-3">
                <div className="home-bento-copy">
                  <h3 className="text-title">Signed webhooks.</h3>
                  <p className="text-body">Kova posts its own sign-up, sign-in and sign-out events, plus a few account events, to your endpoint and retries a failed delivery.</p>
                </div>
                <WebhooksMock />
              </Reveal>
              <Reveal as="article" variant="scope" className="card home-bento-card is-2">
                <div className="home-bento-copy">
                  <h3 className="text-title">An audit log that fills itself.</h3>
                  <p className="text-body">Each event is kept with who did it and when, for one year.</p>
                </div>
                <AuditMock />
              </Reveal>
            </div>
          </div>
        </section>

        <section className="section home-sdk-section" id="sdk" aria-labelledby="home-sdk-title">
          <div className="wrap home-sdk">
            <Reveal variant="scope" className="home-sdk-copy">
              <span className="home-chip reveal-fade">React SDK</span>
              <h2 id="home-sdk-title" className="text-display reveal-fade" style={order(1)}>One key per app. One provider in your code.</h2>
              <p className="text-body reveal-fade" style={order(2)}>
                Register an app once and it gets a publishable key, an allowlist of origins and redirect
                URIs, and sessions of its own.
              </p>
              <p className="text-body reveal-fade" style={order(3)}>
                The key is public, so it ships in your bundle. The secret key is shown once and stays on your server.
              </p>
              <KeysMock />
            </Reveal>
            <Reveal variant="fade" className="home-sdk-code">
              <SdkCode />
              <ul className="home-parts" aria-label="Some of what @115jon/kova-react exports">
                {SDK_PARTS.map((part) => <li key={part}><code>{part}</code></li>)}
              </ul>
            </Reveal>
          </div>
        </section>

        <section className="section" id="flows" aria-labelledby="home-flows-title">
          <div className="wrap">
            <Head
              id="home-flows-title"
              chip="Flows"
              title="Follow a sign-in from start to finish."
              lead="Pick a flow. The values under it are the ones Kova ships with."
            />
            <FlowExplorer />
            <Reveal variant="fade" className="home-after">
              <CopyPill />
            </Reveal>
          </div>
        </section>

        <section className="section home-facts-section" aria-labelledby="home-facts-title">
          <div className="wrap">
            <h2 id="home-facts-title" className="sr-only">What you can rely on</h2>
            <Reveal as="ul" variant="scope" className="home-facts">
              {FACTS.map(({ title, body }, i) => (
                <li key={title} className="reveal-fade" style={order(i)}><strong>{title}</strong> {body}</li>
              ))}
            </Reveal>
          </div>
        </section>

        <section className="section" aria-labelledby="home-compare-title">
          <div className="wrap">
            <Head id="home-compare-title" chip="Compare" title="Where Kova sits." lead="Between renting sign-in from a vendor and writing all of it yourself." />
            <Reveal variant="fade" className="home-compare-scroll">
              <table className="home-compare">
                <thead>
                  <tr>
                    <th scope="col"><span className="sr-only">Topic</span></th>
                    <th scope="col">Hosted auth services</th>
                    <th scope="col">Building it yourself</th>
                    <th scope="col" className="is-kova">Kova</th>
                  </tr>
                </thead>
                {COMPARE.map(({ group, rows }) => (
                  <tbody key={group}>
                    <tr className="home-compare-group"><th scope="colgroup" colSpan={4}>{group}</th></tr>
                    {rows.map(({ label, hosted, diy, kova }) => (
                      <tr key={label}>
                        <th scope="row">{label}</th>
                        <td data-label="Hosted auth services">{hosted}</td>
                        <td data-label="Building it yourself">{diy}</td>
                        <td data-label="Kova" className="is-kova"><Check aria-hidden="true" />{kova}</td>
                      </tr>
                    ))}
                  </tbody>
                ))}
              </table>
            </Reveal>
            <p className="home-note">Hosted services differ a lot. This describes the category, not a product, so check the one you are considering.</p>
          </div>
        </section>

        <section className="section" id="self-host" aria-labelledby="home-host-title">
          <div className="wrap">
            <Head id="home-host-title" chip="Self-host" title="Deploy it to your own account." lead="There is no plan to pick. You run Kova, and you pay Cloudflare for what it uses." />
            <Reveal as="article" variant="up" className="card home-host">
              <div className="home-host-top">
                <h3 className="text-title">Self-hosted</h3>
                <span className="badge badge-info">The only edition</span>
              </div>
              <p className="home-host-figure">One deploy</p>
              <p className="text-body">The API, the hosted sign-in pages and the dashboard ship together as one Worker.</p>
              <dl className="home-host-needs">
                {REQUIREMENTS.map(({ label, value }) => (
                  <div key={label}><dt>{label}</dt><dd>{value}</dd></div>
                ))}
              </dl>
              <a className="btn btn-primary btn-lg btn-block" href={DOCS_URL} rel="noreferrer" target="_blank">
                Read the deploy guide<ArrowUpRight className="btn-arrow" aria-hidden="true" />
              </a>
              <ul className="home-host-list">
                {INCLUDED.map((item) => <li key={item}><Check aria-hidden="true" />{item}</li>)}
              </ul>
            </Reveal>
          </div>
        </section>

        <section className="section" id="faq" aria-labelledby="home-faq-title">
          <div className="wrap-read">
            <Head id="home-faq-title" chip="FAQ" title="Questions people ask first." />
            <Reveal variant="fade"><Faq items={FAQ} /></Reveal>
          </div>
        </section>

        <section className="section home-close-section" aria-labelledby="home-close-title">
          <Reveal variant="up" className="wrap card home-close">
            <h2 id="home-close-title" className="text-display">Sign in and register your first app.</h2>
            <p className="text-lead">Create an application, copy its key, and wrap your app in the provider.</p>
            <CopyPill />
            <div className="home-close-actions">
              <a className="btn btn-accent btn-lg" href="/sign-in">
                Open the dashboard<ArrowRight className="btn-arrow" aria-hidden="true" />
              </a>
              <a className="btn btn-secondary btn-lg" href="/sign-up">Create an account</a>
            </div>
            <Reassure>Self-hosted. Your users stay in your database.</Reassure>
          </Reveal>
        </section>
      </main>

      <footer className="home-footer">
        <div className="wrap home-footer-top">
          <div className="home-footer-brand">
            <KovaLogo size={24} variant="full" />
            <p>Self-hosted sign-in for the apps you run.</p>
          </div>
          {FOOTER.map(({ title, links }) => (
            <nav key={title} aria-label={title}>
              <p className="home-footer-title">{title}</p>
              {links.map((link) => (
                "external" in link
                  ? <a key={link.label} href={link.href} rel="noreferrer" target="_blank">{link.label}</a>
                  : <a key={link.label} href={link.href}>{link.label}</a>
              ))}
            </nav>
          ))}
        </div>
        <p className="wrap home-footer-legal">Runs on Cloudflare Workers and D1. Built on Better Auth.</p>
      </footer>
    </div>
  );
}
