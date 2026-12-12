import { AppLogo } from "@/components/AppLogo";
import { KovaLogo } from "@/components/KovaLogo";
import { PendingButton, Skeleton, SkeletonGroup } from "@/components/ui";
import { UserAvatar } from "@/components/UserAvatar";
import { useSession } from "@/lib/auth-client";
import { buildSignInReturnPath } from "@/lib/sign-in-redirect";
import { createFileRoute, Link } from "@tanstack/react-router";
import { AlertCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

/**
 * "Allow <app> to use your Kova account?" — asked once per app, when an app
 * wants to sign in a visitor who is already signed in to Kova. The API is
 * routes/consent.ts; the rule is lib/app-consent.ts.
 */

type ConsentSearch = { pk?: string; return_to?: string };

type ConsentInfo = {
  app: { name: string; logoUrl: string | null; homeUrl: string | null; privacyUrl: string | null; termsUrl: string | null };
  user: { name: string | null; email: string; image: string | null } | null;
  consented: boolean;
};

export const Route = createFileRoute("/consent")({
  validateSearch: (search: Record<string, unknown>): ConsentSearch => ({
    pk: typeof search["pk"] === "string" ? search["pk"] : undefined,
    return_to: typeof search["return_to"] === "string" ? search["return_to"] : undefined,
  }),
  component: ConsentPage,
});

function consentApi(pk: string, returnTo?: string) {
  const query = returnTo ? `?${new URLSearchParams({ return_to: returnTo })}` : "";
  return `/api/consent/${encodeURIComponent(pk)}${query}`;
}

/** The app's page, told the user said no. */
function declinedUrl(returnTo: string): string {
  const url = new URL(returnTo);
  url.searchParams.set("kova_consent", "denied");
  return url.toString();
}

function ConsentPage() {
  const { pk, return_to: returnTo } = Route.useSearch();
  const { data: session, isPending: sessionPending } = useSession();
  const [info, setInfo] = useState<ConsentInfo | null>(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!pk) {
      setLoadError("This link is missing the app it is for.");
      return;
    }
    const res = await fetch(consentApi(pk, returnTo), { credentials: "include" }).catch(() => null);
    if (!res) {
      setLoadError("Couldn't reach Kova. Check your connection and try again.");
      return;
    }
    if (res.status === 404) {
      setLoadError("This app doesn't exist or is suspended.");
      return;
    }
    if (res.status === 400) {
      setLoadError("This link would send you somewhere the app doesn't own, so Kova stopped here.");
      return;
    }
    if (!res.ok) {
      setLoadError("Couldn't load this request. Try again.");
      return;
    }
    setLoadError("");
    setInfo(await res.json() as ConsentInfo);
  }, [pk, returnTo]);

  useEffect(() => {
    if (sessionPending) return;
    void load();
  }, [load, sessionPending, session?.user?.id]);

  // Already allowed: nothing to ask.
  useEffect(() => {
    if (info?.consented && info.user && returnTo) window.location.replace(returnTo);
  }, [info, returnTo]);

  const allow = async () => {
    if (!pk) return;
    setActionError("");
    setBusy(true);
    try {
      const res = await fetch(consentApi(pk), {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ return_to: returnTo ?? null }),
      });
      const body = await res.json().catch(() => ({})) as { redirect?: string | null; error?: string };
      if (res.status === 401) {
        window.location.assign(signInHref());
        return;
      }
      if (!res.ok) {
        setActionError("Couldn't save your answer. Try again.");
        setBusy(false);
        return;
      }
      if (body.redirect) {
        window.location.assign(body.redirect);
        return;
      }
      setInfo((current) => current ? { ...current, consented: true } : current);
      setBusy(false);
    } catch {
      setActionError("Couldn't reach Kova. Try again.");
      setBusy(false);
    }
  };

  const cancel = () => {
    if (returnTo) window.location.assign(declinedUrl(returnTo));
    else window.history.back();
  };

  const appName = info?.app.name ?? "This app";

  return (
    <div className="app-auth-shell is-kova">
      <header className="app-auth-brand">
        <Link to="/" aria-label="Kova home">
          <KovaLogo size={26} variant="full" />
        </Link>
      </header>
      <main className="app-auth-stage">
        <div className="card public-card stack">
          {info && <AppLogo name={info.app.name} logoUrl={info.app.logoUrl} size={40} />}

          {loadError && (
            <div className="stack-sm">
              <h1 className="text-h2">Can't continue</h1>
              <p className="text-secondary">{loadError}</p>
            </div>
          )}

          {!loadError && !info && (
            <SkeletonGroup label="Loading request" className="stack">
              <Skeleton variant="line" width="70%" height={28} />
              <Skeleton variant="text" lines={2} />
              <Skeleton variant="line" width="100%" height={44} />
            </SkeletonGroup>
          )}

          {!loadError && info && !info.user && (
            <div className="stack">
              <div className="stack-sm">
                <h1 className="text-h2">Sign in to continue to {appName}</h1>
                <p className="text-secondary">Sign in to Kova first. You'll then choose whether {appName} can use your account.</p>
              </div>
              <a className="btn btn-accent btn-lg btn-block" href={signInHref()}>
                Sign in with Kova
              </a>
            </div>
          )}

          {!loadError && info?.user && info.consented && (
            <div className="stack-sm">
              <h1 className="text-h2">{appName} can use your Kova account</h1>
              {returnTo
                ? <p className="text-secondary row" style={{ gap: 8 }}><span className="live-dot" aria-hidden="true" />Taking you back to {appName}</p>
                : <p className="text-secondary">You can close this page.</p>}
            </div>
          )}

          {!loadError && info?.user && !info.consented && (
            <div className="stack">
              <div className="stack-sm">
                <h1 className="text-h2">Allow {appName} to use your Kova account?</h1>
                <p className="text-secondary">
                  {appName} will see your name, email address, profile picture and connected sign-in providers, and can
                  sign you in without asking again. It can't change your account, your password or your sign-in methods.
                </p>
              </div>

              <div className="tile row" style={{ gap: 12 }}>
                <UserAvatar src={info.user.image} name={info.user.name ?? info.user.email} size={36} />
                <span className="min-w-0" style={{ flex: 1 }}>
                  <span className="text-strong truncate" style={{ display: "block" }}>{info.user.name || info.user.email}</span>
                  <span className="text-sm text-secondary text-mono truncate" style={{ display: "block" }}>{info.user.email}</span>
                </span>
              </div>

              {actionError && <p className="alert alert-danger" role="alert"><AlertCircle /> {actionError}</p>}

              <div className="stack-sm">
                <PendingButton
                  variant="accent"
                  size="lg"
                  block
                  pending={busy}
                  pendingLabel="Allowing"
                  onClick={() => void allow()}
                >
                  Allow {appName}
                </PendingButton>
                <button className="btn btn-secondary btn-lg btn-block" type="button" disabled={busy} onClick={cancel}>
                  Cancel
                </button>
              </div>

              {(info.app.privacyUrl || info.app.termsUrl) && (
                <p className="text-sm text-tertiary">
                  {info.app.privacyUrl && <a className="link" href={info.app.privacyUrl} target="_blank" rel="noopener noreferrer">Privacy policy</a>}
                  {info.app.privacyUrl && info.app.termsUrl && " · "}
                  {info.app.termsUrl && <a className="link" href={info.app.termsUrl} target="_blank" rel="noopener noreferrer">Terms</a>}
                </p>
              )}
            </div>
          )}
        </div>
        {!loadError && info?.user && !info.consented && (
          <p className="app-auth-aside">You can sign out of {appName} at any time from the app.</p>
        )}
      </main>
    </div>
  );
}

function signInHref(): string {
  if (typeof window === "undefined") return "/sign-in";
  return buildSignInReturnPath({ redirect_url: `${window.location.pathname}${window.location.search}` });
}
