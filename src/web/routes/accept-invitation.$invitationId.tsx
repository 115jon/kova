import { KovaLogo } from "@/components/KovaLogo";
import { ProgressBar } from "@/components/ui";
import { organization } from "@/lib/auth-client";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { CheckCircle, XCircle } from "lucide-react";
import { useEffect, useState } from "react";

export const Route = createFileRoute("/accept-invitation/$invitationId")({
  component: AcceptInvitationPage,
});

function AcceptInvitationPage() {
  const { invitationId } = Route.useParams();
  const navigate = useNavigate();
  const [status, setStatus] = useState<"loading" | "success" | "error">("loading");
  const [orgName, setOrgName] = useState("");
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    const accept = async () => {
      const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
      if (!UUID_RE.test(invitationId)) {
        setErrorMsg("Invalid invitation link.");
        setStatus("error");
        return;
      }
      try {
        const res = await organization.acceptInvitation({ invitationId });
        if (res.error) throw new Error(res.error.message);
        setOrgName("the organization");
        setStatus("success");
        setTimeout(() => navigate({ to: "/organizations" as any }), 2500);
      } catch (e: any) {
        setErrorMsg(e?.message ?? "This invitation is invalid or has expired.");
        setStatus("error");
      }
    };
    accept();
  }, [invitationId]);

  return (
    <div className="app-auth-shell is-kova">
      <header className="app-auth-brand">
        <Link to="/" aria-label="Kova home">
          <KovaLogo size={26} variant="full" />
        </Link>
      </header>
      <main className="app-auth-stage">
        <div className="card public-card stack">
          {status === "loading" && (
            <div className="stack" role="status">
              <div className="stack-sm">
                <h1 className="text-h2">Accepting your invitation</h1>
                <p className="text-secondary">This takes a moment.</p>
              </div>
              <ProgressBar label="Accepting invitation" tone="accent" />
            </div>
          )}

          {status === "success" && (
            <div className="stack" role="status">
              <span className="icon-tile icon-tile-lg tone-success" style={{ alignSelf: "flex-start" }} aria-hidden="true"><CheckCircle /></span>
              <div className="stack-sm">
                <h1 className="text-h2">You joined {orgName}</h1>
                <p className="text-secondary">Taking you to your organizations.</p>
              </div>
            </div>
          )}

          {status === "error" && (
            <div className="stack">
              <span className="icon-tile icon-tile-lg tone-danger" style={{ alignSelf: "flex-start" }} aria-hidden="true"><XCircle /></span>
              <div className="stack-sm">
                <h1 className="text-h2">Couldn't accept this invitation</h1>
                <p className="text-secondary">{errorMsg}</p>
              </div>
              <button
                className="btn btn-accent btn-lg btn-block"
                onClick={() => navigate({ to: "/sign-in" as any })}
                type="button"
              >
                Sign in
              </button>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
