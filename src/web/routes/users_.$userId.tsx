import { AvatarUpload } from "@/components/AvatarUpload";
import { ProviderIcon } from "@/components/BrandIcons";
import { ConfirmModal } from "@/components/ConfirmModal";
import { PendingButton, SkeletonDetail } from "@/components/ui";
import {
  useBanUser,
  useDeleteUser,
  useSetUserRole,
  useUnbanUser,
  useUserDetail,
} from "@/hooks/use-users";
import { Reveal } from "@/lib/motion";
import type { ProviderId } from "@/lib/providers";
import { activityContext } from "@/lib/audit";
import { relativeTime } from "@/lib/utils";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import {
  AlertCircle,
  ArrowLeft,
  Ban,
  CheckCircle,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserX,
} from "lucide-react";
import { useState } from "react";

// The underscore in the filename (users_.$userId.tsx) tells TanStack Router
// this is a top-level route at /users/$userId, NOT nested inside users.tsx.
export const Route = createFileRoute("/users_/$userId")({
  component: UserDetailPage,
});

// ── Sub-components ────────────────────────────────────────────────────────────

function AdminAction({
  label, icon, danger = false, disabled = false, pending = false, onClick,
}: {
  label: string; icon: React.ReactNode; danger?: boolean;
  disabled?: boolean; pending?: boolean; onClick: () => void;
}) {
  return (
    <PendingButton
      variant={danger ? "danger" : "secondary"}
      style={{ alignSelf: "flex-start" }}
      disabled={disabled}
      pending={pending}
      onClick={onClick}
    >
      {icon} {label}
    </PendingButton>
  );
}

const PROVIDER_LABELS: Record<string, string> = {
  credential: "Password",
  google: "Google",
  discord: "Discord",
  github: "GitHub",
  twitter: "Twitter / X",
};

function actionLabel(action: string): { label: string; color: string } {
  if (action === "user.signInFailed") return { label: "Failed sign-in", color: "var(--color-danger-text)" };
  if (action === "twoFactor.challengeFailed") return { label: "Failed 2FA", color: "var(--color-danger-text)" };
  if (action === "app.signIn") return { label: "Signed in to app", color: "var(--color-success-text)" };
  if (action === "app.signOut") return { label: "Signed out of app", color: "var(--color-text-tertiary)" };
  if (action === "session.ended") return { label: "Session ended", color: "var(--color-text-tertiary)" };
  if (action === "security.signInAlertSent") return { label: "Sign-in alert sent", color: "var(--color-text-secondary)" };
  if (action === "security.signOutEverywhere") return { label: "Signed out everywhere", color: "var(--color-warning-text)" };
  if (action.startsWith("user.signIn")) return { label: "Signed in", color: "var(--color-success-text)" };
  if (action.startsWith("user.signOut")) return { label: "Signed out", color: "var(--color-text-tertiary)" };
  if (action.startsWith("user.signUp")) return { label: "Account created", color: "var(--color-text-secondary)" };
  if (action.startsWith("user.password")) return { label: "Password changed", color: "var(--color-warning-text)" };
  if (action.startsWith("user.ban")) return { label: "Banned", color: "var(--color-danger-text)" };
  if (action.startsWith("user.unban")) return { label: "Unbanned", color: "var(--color-success-text)" };
  if (action.startsWith("apiKey")) return { label: "API key action", color: "var(--color-warning-text)" };
  if (action.startsWith("org.")) return { label: "Org action", color: "var(--color-text-secondary)" };
  if (action.startsWith("session.")) return { label: "Session action", color: "var(--color-text-secondary)" };
  return { label: action, color: "var(--color-text-secondary)" };
}

// ── Main page ─────────────────────────────────────────────────────────────────

function UserDetailPage() {
  const { userId } = Route.useParams();
  const navigate = useNavigate();

  // ── Data ──────────────────────────────────────────────────────────────────
  const { data, isLoading, error, refetch } = useUserDetail(userId);

  // ── Mutations ──────────────────────────────────────────────────────────────
  const setRoleMut = useSetUserRole();
  const banMut = useBanUser();
  const unbanMut = useUnbanUser();
  const deleteMut = useDeleteUser();

  const anyMutPending =
    setRoleMut.isPending || banMut.isPending || unbanMut.isPending || deleteMut.isPending;

  // ── Local UI ───────────────────────────────────────────────────────────────
  const [localImage, setLocalImage] = useState<string | null>(null);
  const [confirmState, setConfirmState] = useState<{
    title: string; body: string; confirmLabel: string; onConfirm: () => void;
  } | null>(null);

  /** Show a ConfirmModal and execute fn only if user confirms. */
  const withConfirm = (title: string, body: string, confirmLabel: string, fn: () => void) => {
    setConfirmState({ title, body, confirmLabel, onConfirm: () => { setConfirmState(null); fn(); } });
  };

  // Aggregate mutation errors for the right-column error banner
  const actionError =
    setRoleMut.error?.message ??
    banMut.error?.message ??
    unbanMut.error?.message ??
    deleteMut.error?.message ??
    "";

  const actionSuccess =
    (!setRoleMut.isPending && setRoleMut.isSuccess) ||
    (!banMut.isPending && banMut.isSuccess) ||
    (!unbanMut.isPending && unbanMut.isSuccess);

  // ── Loading / error states ─────────────────────────────────────────────────
  if (isLoading) {
    return <SkeletonDetail label="Loading user" />;
  }

  if (error || !data) {
    return (
      <div>
        <Link to="/users" className="back-link">
          <ArrowLeft /> Back to users
        </Link>
        <p className="alert alert-danger" role="alert">
          <AlertCircle /> {error?.message ?? "User not found"}
        </p>
      </div>
    );
  }

  const { user, accounts, sessionCount, apiKeyCount, recentActivity } = data;

  return (
    <Reveal variant="up">
      {confirmState && (
        <ConfirmModal
          title={confirmState.title}
          body={confirmState.body}
          confirmLabel={confirmState.confirmLabel}
          loading={anyMutPending}
          onConfirm={confirmState.onConfirm}
          onClose={() => setConfirmState(null)}
        />
      )}

      <Link to="/users" className="back-link">
        <ArrowLeft /> Back to users
      </Link>

      <header className="page-header">
        <div className="page-header-main">
          <div className="row" style={{ alignItems: "flex-start", gap: "var(--space-4)" }}>
            <AvatarUpload
              src={localImage ?? user.image}
              name={user.name}
              size={56}
              uploadUrl={`/api/admin/users/${userId}/avatar`}
              onSuccess={(url) => setLocalImage(url)}
              onError={(msg) => console.error("Avatar upload error:", msg)}
            />
            <div className="min-w-0">
              <div className="row" style={{ flexWrap: "wrap" }}>
                <h1 className="page-title">{user.name}</h1>
                {user.banned ? (
                  <span className="badge badge-danger"><Ban /> Banned</span>
                ) : !user.emailVerified ? (
                  <span className="badge badge-warning">Unverified</span>
                ) : null}
              </div>
              <p className="page-subtitle"><span className="mono-chip">{user.id}</span></p>
            </div>
          </div>
        </div>
        <div className="page-header-actions">
          <button
            type="button"
            className="btn btn-secondary btn-icon"
            onClick={() => void refetch()}
            title="Refresh"
            aria-label="Refresh user"
          >
            <RefreshCw />
          </button>
        </div>
      </header>

      <div className="stack-lg">
        {/* Profile */}
        <section className="card card-flush" aria-labelledby="user-profile">
          <div className="panel-header">
            <h2 className="panel-title" id="user-profile">Profile</h2>
          </div>
          <div className="kv-row">
            <span className="kv-label">Email</span>
            <span className="kv-value text-mono">{user.email}</span>
          </div>
          {user.username && (
            <div className="kv-row">
              <span className="kv-label">Username</span>
              <span className="kv-value text-mono">@{user.username}</span>
            </div>
          )}
          <div className="kv-row">
            <span className="kv-label">Email status</span>
            <span className="kv-value">{user.emailVerified ? "Verified" : "Unverified"}</span>
          </div>
          <div className="kv-row">
            <span className="kv-label">Role</span>
            <span className="kv-value">{user.role === "admin" ? "Admin" : "User"}</span>
          </div>
          <div className="kv-row">
            <span className="kv-label">Joined</span>
            <span className="kv-value">{relativeTime(new Date(user.createdAt).toISOString())}</span>
          </div>
          <div className="kv-row">
            <span className="kv-label">Last updated</span>
            <span className="kv-value">{relativeTime(new Date(user.updatedAt).toISOString())}</span>
          </div>
          <div className="kv-row">
            <span className="kv-label">Active sessions</span>
            <span className="kv-value tabular">{sessionCount}</span>
          </div>
          <div className="kv-row">
            <span className="kv-label">API keys</span>
            <span className="kv-value tabular">{apiKeyCount}</span>
          </div>
        </section>

        {/* Linked accounts */}
        <section className="card card-flush" aria-labelledby="user-providers">
          <div className="panel-header">
            <h2 className="panel-title" id="user-providers">Identity providers</h2>
          </div>
          {accounts.length === 0 ? (
            <p className="panel-body text-sm text-tertiary" style={{ textAlign: "center" }}>No linked providers</p>
          ) : (
            accounts.map(acc => {
              const label = PROVIDER_LABELS[acc.providerId] ?? acc.providerId;
              return (
                <div key={acc.id} className="list-row">
                  <span className="icon-tile icon-tile-sm tone-neutral" aria-hidden="true">
                    {acc.providerId === "credential"
                      ? <KeyRound />
                      : <ProviderIcon id={acc.providerId as ProviderId} size={16} />}
                  </span>
                  <div className="list-row-main">
                    <p className="list-row-title">{label}</p>
                    <p className="text-sm text-tertiary">
                      Linked {new Date(acc.createdAt).toLocaleDateString()}
                    </p>
                  </div>
                  <span className="badge badge-success">Connected</span>
                </div>
              );
            })
          )}
        </section>

        {/* Recent activity */}
        <section className="card card-flush" aria-labelledby="user-recent">
          <div className="panel-header">
            <h2 className="panel-title" id="user-recent">Recent activity</h2>
            <Link to="/audit-logs" search={{ q: userId }} className="btn btn-subtle btn-sm">
              View all →
            </Link>
          </div>
          {recentActivity.length === 0 ? (
            <p className="panel-body text-sm text-tertiary" style={{ textAlign: "center" }}>No activity recorded</p>
          ) : (
            recentActivity.map(entry => {
              const { label, color } = actionLabel(entry.action);
              return (
                <div key={entry.id} className="list-row" style={{ alignItems: "flex-start" }}>
                  <span
                    aria-hidden="true"
                    style={{ width: 8, height: 8, borderRadius: "50%", background: color, flexShrink: 0, marginTop: 6 }}
                  />
                  <div className="list-row-main">
                    <p className="text-strong">{label}</p>
                    {activityContext(entry) && (
                      <p className="text-sm text-secondary">{activityContext(entry)}</p>
                    )}
                    {entry.ipAddress && (
                      <p className="text-mono text-tertiary">{entry.ipAddress}</p>
                    )}
                  </div>
                  <p className="text-sm text-tertiary tabular" style={{ flexShrink: 0 }}>
                    {relativeTime(new Date(entry.createdAt).toISOString())}
                  </p>
                </div>
              );
            })
          )}
          <div className="panel-footer">
            <span className="text-sm text-tertiary">Last 10 audit log entries</span>
          </div>
        </section>

        {actionError && (
          <p className="alert alert-danger" role="alert"><AlertCircle /> {actionError}</p>
        )}
        {actionSuccess && !anyMutPending && (
          <p className="alert alert-success" role="status"><CheckCircle /> Done</p>
        )}

        {/* Role */}
        <section className="card card-flush" aria-labelledby="user-role">
          <div className="panel-header">
            <h2 className="panel-title" id="user-role">Role</h2>
          </div>
          <div className="panel-body stack-sm">
            {user.role !== "admin" ? (
              <AdminAction
                label="Promote to admin"
                icon={<ShieldCheck />}
                disabled={anyMutPending}
                pending={setRoleMut.isPending}
                onClick={() => withConfirm(
                  "Promote to admin?",
                  "This user will have full dashboard access.",
                  "Promote",
                  () => setRoleMut.mutate({ userId, role: "admin" })
                )}
              />
            ) : (
              <AdminAction
                label="Demote to user"
                icon={<UserX />}
                disabled={anyMutPending}
                pending={setRoleMut.isPending}
                onClick={() => withConfirm(
                  "Remove admin role?",
                  "This user will lose dashboard access.",
                  "Demote",
                  () => setRoleMut.mutate({ userId, role: "user" })
                )}
              />
            )}
          </div>
        </section>

        {/* Status */}
        <section className="card card-flush" aria-labelledby="user-status">
          <div className="panel-header">
            <h2 className="panel-title" id="user-status">Account status</h2>
          </div>
          <div className="panel-body stack-sm">
            {user.banned ? (
              <>
                {user.banReason && (
                  <p className="text-sm text-danger">
                    Reason: {user.banReason}
                  </p>
                )}
                <AdminAction
                  label="Unban user"
                  icon={<CheckCircle />}
                  disabled={anyMutPending}
                  pending={unbanMut.isPending}
                  onClick={() => unbanMut.mutate({ userId })}
                />
              </>
            ) : (
              <AdminAction
                label="Ban user"
                icon={<Ban />}
                danger
                disabled={anyMutPending}
                pending={banMut.isPending}
                onClick={() => withConfirm(
                  "Ban this user?",
                  "They will be unable to sign in until unbanned.",
                  "Ban user",
                  () => banMut.mutate({ userId, banReason: "Banned by admin" })
                )}
              />
            )}
          </div>
        </section>

        {/* Danger zone */}
        <section className="card card-flush" aria-labelledby="user-danger">
          <div className="panel-header">
            <h2 className="panel-title text-danger" id="user-danger">Danger zone</h2>
          </div>
          <div className="panel-body stack-sm">
            <p className="text-sm text-secondary">
              Deleting this account permanently erases all of this user&apos;s data.
            </p>
            <AdminAction
              label="Delete account"
              icon={<Trash2 />}
              danger
              disabled={anyMutPending}
              pending={deleteMut.isPending}
              onClick={() => withConfirm(
                `Delete ${user.name}'s account?`,
                "This will permanently erase all data for this user. This cannot be undone.",
                "Delete permanently",
                () => deleteMut.mutate(
                  { userId },
                  { onSuccess: () => void navigate({ to: "/users" }) }
                )
              )}
            />
          </div>
        </section>
      </div>
    </Reveal>
  );
}
