import { createFileRoute, Link } from "@tanstack/react-router";
import { KovaLogo } from "@/components/KovaLogo";
import { ArrowLeft } from "lucide-react";

export const Route = createFileRoute("/auth-error")({
  validateSearch: (search: Record<string, unknown>) => ({
    error: (search.error as string | undefined) ?? "unknown_error",
  }),
  component: AuthErrorPage,
});

const ERROR_MESSAGES: Record<string, { title: string; description: string }> = {
  internal_server_error: {
    title: "Authentication failed",
    description:
      "Something went wrong on our end while signing you in. Try again, or use a different sign-in method.",
  },
  access_denied: {
    title: "Access denied",
    description:
      "You didn't allow access to that account. If that was a mistake, sign in again.",
  },
  oauth_error: {
    title: "Provider error",
    description:
      "The sign-in provider returned an error. Try again in a minute.",
  },
  unknown_error: {
    title: "Unexpected error",
    description:
      "Something unexpected stopped your sign-in. Try again.",
  },
};

function AuthErrorPage() {
  const { error } = Route.useSearch();
  const info =
    ERROR_MESSAGES[error as keyof typeof ERROR_MESSAGES] ?? {
      title: "Unexpected error",
      description: "Something unexpected stopped your sign-in. Try again.",
    };

  return (
    <div className="app-auth-shell is-kova">
      <header className="app-auth-brand">
        <Link to="/" aria-label="Kova home">
          <KovaLogo size={26} variant="full" />
        </Link>
      </header>
      <main className="app-auth-stage">
        <div className="card public-card stack">
          <div className="stack-sm">
            <h1 className="text-h2">{info.title}</h1>
            <p className="text-secondary">{info.description}</p>
            {error !== "unknown_error" && (
              <p className="text-sm text-tertiary">
                Error code: <code>{error}</code>
              </p>
            )}
          </div>

          <Link className="btn btn-secondary btn-lg btn-block" to="/sign-in">
            <ArrowLeft /> Back to sign in
          </Link>
        </div>
      </main>
    </div>
  );
}
