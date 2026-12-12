import { KovaLogo } from "@/components/KovaLogo";
import { PendingButton, Skeleton, SkeletonGroup, StepIndicator, type Step } from "@/components/ui";
import { AUTH_URL, useSession } from "@/lib/auth-client";
import { createFileRoute, Link } from "@tanstack/react-router";
import { CheckCircle, XCircle } from "lucide-react";
import { useCallback, useEffect, useState } from "react";

type ChallengeStatus = "pending" | "approved" | "denied" | "claimed";

type Challenge = {
  id: string;
  status: ChallengeStatus;
  hostname: string | null;
  platform: string | null;
  label: string | null;
  expiresAt: number;
};

export const Route = createFileRoute("/approve/$challengeId")({
  component: ApproveDevicePage,
});

function apiUrl(path: string) {
  return `${AUTH_URL}${path}`;
}

function signInHref(challengeId: string) {
  const params = new URLSearchParams({
    redirect_url: `/approve/${challengeId}`,
  });
  return `/sign-in?${params.toString()}`;
}

function ApproveDevicePage() {
  const { challengeId } = Route.useParams();
  const { data: session, isPending: sessionPending } = useSession();
  const [challenge, setChallenge] = useState<Challenge | null>(null);
  const [loadError, setLoadError] = useState("");
  const [actionError, setActionError] = useState("");
  const [busy, setBusy] = useState<"approve" | "deny" | null>(null);

  const load = useCallback(async () => {
    const res = await fetch(apiUrl(`/api/device-challenges/${challengeId}`), {
      credentials: "include",
    });
    if (res.status === 404) {
      setChallenge(null);
      setLoadError("This approval has expired or never existed. Start a new bootstrap on the machine.");
      return;
    }
    if (!res.ok) {
      setLoadError("Couldn't load this request. Check your connection and reload the page.");
      return;
    }
    setLoadError("");
    setChallenge(await res.json() as Challenge);
  }, [challengeId]);

  useEffect(() => {
    void load();
  }, [load]);

  const act = async (action: "approve" | "deny") => {
    setActionError("");
    setBusy(action);
    try {
      const res = await fetch(apiUrl(`/api/device-challenges/${challengeId}/${action}`), {
        method: "POST",
        credentials: "include",
      });
      const body = await res.json().catch(() => ({})) as {
        error?: string;
        message?: string;
        status?: ChallengeStatus;
      };
      if (res.status === 401) {
        window.location.assign(signInHref(challengeId));
        return;
      }
      if (!res.ok) {
        setActionError(body.message ?? body.error ?? "That didn't go through. Try again.");
        return;
      }
      await load();
    } finally {
      setBusy(null);
    }
  };

  const machine = challenge?.hostname
    ?? challenge?.label
    ?? "an unknown machine";

  // Presentation only: derived from the same session, challenge and busy state the page already tracks.
  const approvalSteps: Step[] = [
    { id: "request", label: "Request found", status: challenge ? "done" : "active" },
    {
      id: "session",
      label: "Signed in",
      status: sessionPending ? "active" : session ? "done" : "active",
      detail: !sessionPending && !session ? "Sign in to continue" : undefined,
    },
    {
      id: "decision",
      label: busy === "deny" ? "Denying" : "Approve this machine",
      status: busy !== null || (!sessionPending && session) ? "active" : "todo",
    },
  ];

  const statusTile = challenge?.status === "approved" || challenge?.status === "claimed"
    ? <span className="icon-tile icon-tile-lg tone-success" style={{ alignSelf: "flex-start" }} aria-hidden="true"><CheckCircle /></span>
    : challenge?.status === "denied"
      ? <span className="icon-tile icon-tile-lg tone-danger" style={{ alignSelf: "flex-start" }} aria-hidden="true"><XCircle /></span>
      : null;

  return (
    <div className="app-auth-shell is-kova">
      <header className="app-auth-brand">
        <Link to="/" aria-label="Kova home">
          <KovaLogo size={26} variant="full" />
        </Link>
      </header>
      <main className="app-auth-stage">
        <div className="card public-card stack">
          {statusTile}

          {loadError && (
            <div className="stack-sm">
              <h1 className="text-h2">Can't approve this</h1>
              <p className="text-secondary">{loadError}</p>
            </div>
          )}

          {!loadError && !challenge && (
            <SkeletonGroup label="Loading request" className="stack">
              <Skeleton variant="line" width="70%" height={28} />
              <Skeleton variant="text" lines={2} />
              <Skeleton variant="line" width="100%" height={44} />
            </SkeletonGroup>
          )}

          {!loadError && challenge?.status === "pending" && (
            <div className="stack">
              <div className="stack-sm">
                <h1 className="text-h2">Approve this machine?</h1>
                <p className="text-secondary">
                  {machine} is asking for git access. Approving does not hand over any secrets until mint runs.
                </p>
              </div>
              <div className="public-facts">
                <div className="kv-row">
                  <span className="kv-label">Machine</span>
                  <span className="kv-value text-mono">{challenge.hostname ?? challenge.label ?? "Unknown"}</span>
                </div>
                {challenge.platform && (
                  <div className="kv-row">
                    <span className="kv-label">Platform</span>
                    <span className="kv-value">{challenge.platform}</span>
                  </div>
                )}
              </div>
              {actionError && <p className="alert alert-danger" role="alert"><XCircle /> {actionError}</p>}
              <StepIndicator label="Approval progress" steps={approvalSteps} />
              {sessionPending && (
                <SkeletonGroup label="Checking your session">
                  <Skeleton variant="line" width="100%" height={44} />
                </SkeletonGroup>
              )}
              {!sessionPending && !session && (
                <a className="btn btn-accent btn-lg btn-block" href={signInHref(challengeId)}>
                  Sign in to approve
                </a>
              )}
              {!sessionPending && session && (
                <div className="stack-sm">
                  <PendingButton
                    variant="accent"
                    size="lg"
                    block
                    disabled={busy !== null}
                    pending={busy === "approve"}
                    pendingLabel="Approving…"
                    onClick={() => void act("approve")}
                  >
                    Approve machine
                  </PendingButton>
                  <PendingButton
                    variant="secondary"
                    size="lg"
                    block
                    disabled={busy !== null}
                    pending={busy === "deny"}
                    pendingLabel="Denying…"
                    onClick={() => void act("deny")}
                  >
                    Deny machine
                  </PendingButton>
                </div>
              )}
            </div>
          )}

          {!loadError && challenge?.status === "approved" && (
            <div className="stack-sm">
              <h1 className="text-h2">Machine approved</h1>
              <p className="text-secondary">{machine} can finish bootstrap. You can close this tab.</p>
            </div>
          )}

          {!loadError && challenge?.status === "claimed" && (
            <div className="stack-sm">
              <h1 className="text-h2">Already used</h1>
              <p className="text-secondary">That approval was claimed. Start a new bootstrap if you need another machine.</p>
            </div>
          )}

          {!loadError && challenge?.status === "denied" && (
            <div className="stack-sm">
              <h1 className="text-h2">Machine denied</h1>
              <p className="text-secondary">{machine} did not get access.</p>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
