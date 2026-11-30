import { formatISTDateTime } from "@/lib/utils";
import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useSearchParams } from "react-router-dom";
import { Check, LogOut, ShieldCheck, Unplug, X } from "lucide-react";
import { NotificationAlert } from "@/components/shared/notification-alert";
import { StatusBadge } from "@/components/shared/status-badge";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/services/api";
import {
  approvePairingRequest,
  getAdminSession,
  getExtensionsOverview,
  loginAdminSession,
  logoutAdminSession,
  rejectPairingRequest,
  revokeExtension,
} from "@/services/extensions";

function formatEpoch(epochSeconds: number | null): string {
  if (!epochSeconds) return "Never";
  return formatISTDateTime(new Date(epochSeconds * 1000).toISOString());
}

function getErrorMessage(error: unknown): string {
  if (error instanceof ApiError || error instanceof Error) return error.message;
  return "An unexpected error occurred.";
}

export function ConnectedExtensionsSection() {
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const highlightedRequestId = searchParams.get("pairing_request");
  const [adminToken, setAdminToken] = useState("");
  const [feedback, setFeedback] = useState<{
    type: "success" | "error";
    message: string;
  } | null>(null);

  const sessionQuery = useQuery({
    queryKey: ["capture", "admin-session"],
    queryFn: ({ signal }) => getAdminSession(signal),
    retry: false,
  });

  const isAuthenticated = sessionQuery.data?.authenticated === true;

  const overviewQuery = useQuery({
    queryKey: ["capture", "extensions"],
    queryFn: ({ signal }) => getExtensionsOverview(signal),
    enabled: isAuthenticated,
    retry: false,
    refetchInterval: (query) =>
      query.state.error instanceof ApiError && query.state.error.status === 401
        ? false
        : isAuthenticated
          ? 3000
          : false,
  });

  const refreshAll = async () => {
    await queryClient.invalidateQueries({
      queryKey: ["capture", "admin-session"],
    });
    await queryClient.invalidateQueries({
      queryKey: ["capture", "extensions"],
    });
  };

  const loginMutation = useMutation({
    mutationFn: (token: string) => loginAdminSession(token),
    onSuccess: async () => {
      setAdminToken("");
      setFeedback({
        type: "success",
        message: "Administrator session started.",
      });
      await refreshAll();
    },
    onError: (err) => {
      setFeedback({ type: "error", message: getErrorMessage(err) });
    },
  });

  const logoutMutation = useMutation({
    mutationFn: () => logoutAdminSession(),
    onSuccess: async () => {
      setFeedback({ type: "success", message: "Administrator session ended." });
      await refreshAll();
    },
    onError: (err) => {
      setFeedback({ type: "error", message: getErrorMessage(err) });
    },
  });

  const approveMutation = useMutation({
    mutationFn: (requestId: string) => approvePairingRequest(requestId),
    onSuccess: async (res) => {
      if (highlightedRequestId === res.request_id) {
        const next = new URLSearchParams(searchParams);
        next.delete("pairing_request");
        setSearchParams(next, { replace: true });
      }
      setFeedback({
        type: "success",
        message: "Extension pairing request approved.",
      });
      await queryClient.invalidateQueries({
        queryKey: ["capture", "extensions"],
      });
    },
    onError: (err) => {
      setFeedback({ type: "error", message: getErrorMessage(err) });
    },
  });

  const rejectMutation = useMutation({
    mutationFn: (requestId: string) => rejectPairingRequest(requestId),
    onSuccess: async (res) => {
      if (highlightedRequestId === res.request_id) {
        const next = new URLSearchParams(searchParams);
        next.delete("pairing_request");
        setSearchParams(next, { replace: true });
      }
      setFeedback({
        type: "success",
        message: "Extension pairing request rejected.",
      });
      await queryClient.invalidateQueries({
        queryKey: ["capture", "extensions"],
      });
    },
    onError: (err) => {
      setFeedback({ type: "error", message: getErrorMessage(err) });
    },
  });

  const revokeMutation = useMutation({
    mutationFn: (installationId: string) => revokeExtension(installationId),
    onSuccess: async () => {
      setFeedback({
        type: "success",
        message: "Extension connection revoked.",
      });
      await queryClient.invalidateQueries({
        queryKey: ["capture", "extensions"],
      });
    },
    onError: (err) => {
      setFeedback({ type: "error", message: getErrorMessage(err) });
    },
  });

  const sessionExpired =
    overviewQuery.error instanceof ApiError &&
    overviewQuery.error.status === 401;
  const captureDisabled =
    sessionQuery.isError &&
    sessionQuery.error instanceof ApiError &&
    sessionQuery.error.status === 404;

  return (
    <section
      aria-labelledby="connected-extensions-heading"
      className="rounded-lg border border-border bg-card p-5 shadow-xs"
    >
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border pb-4">
        <div>
          <h2
            id="connected-extensions-heading"
            className="text-base font-semibold text-foreground"
          >
            Connected Extensions
          </h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Approve pending Chrome extension pairing requests and manage active
            installations.
          </p>
        </div>
        {isAuthenticated && !sessionExpired && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => logoutMutation.mutate()}
            disabled={logoutMutation.isPending}
          >
            <LogOut size={14} aria-hidden="true" />
            Sign out
          </Button>
        )}
      </div>

      {feedback && (
        <div className="mt-4">
          <NotificationAlert
            tone={feedback.type}
            summary={feedback.message}
            onDismiss={() => setFeedback(null)}
          />
        </div>
      )}

      {overviewQuery.error && !sessionExpired && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {overviewQuery.error.message}
        </p>
      )}
      {captureDisabled ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Chrome capture orchestration is disabled on the backend.
        </p>
      ) : !isAuthenticated || sessionExpired ? (
        <form
          className="mt-4 flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            if (adminToken.trim()) loginMutation.mutate(adminToken.trim());
          }}
        >
          <div className="min-w-[260px] flex-1">
            <label
              htmlFor="capture-admin-token"
              className="block text-xs font-medium text-foreground"
            >
              Administrator Token
            </label>
            <input
              id="capture-admin-token"
              type="password"
              autoComplete="off"
              value={adminToken}
              onChange={(e) => setAdminToken(e.target.value)}
              placeholder="Enter backend administrator token"
              className="mt-1 w-full rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground focus:border-primary focus:outline-none"
            />
          </div>
          <Button
            type="submit"
            size="sm"
            disabled={!adminToken.trim() || loginMutation.isPending}
          >
            <ShieldCheck size={14} aria-hidden="true" />
            {loginMutation.isPending ? "Signing in…" : "Sign in"}
          </Button>
        </form>
      ) : (
        <div className="mt-4 space-y-5">
          <div>
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Pending Connection Requests (
              {overviewQuery.data?.pending_requests.length ?? 0})
            </h3>
            {overviewQuery.data &&
            overviewQuery.data.pending_requests.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">
                No pending pairing requests.
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {overviewQuery.data?.pending_requests.map((req) => {
                  const isHighlighted = highlightedRequestId === req.request_id;
                  return (
                    <li
                      key={req.request_id}
                      className={`flex flex-wrap items-center justify-between gap-3 rounded-md border px-3 py-2 text-sm ${
                        isHighlighted
                          ? "border-primary bg-primary/5"
                          : "border-border bg-background"
                      }`}
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-foreground">
                          {req.label || "Chrome Extension"}{" "}
                          <span className="font-mono text-xs text-muted-foreground">
                            ({req.installation_id.slice(0, 8)})
                          </span>
                        </p>
                        <p className="text-xs text-muted-foreground">
                          Expires {formatEpoch(req.expires_at)}
                        </p>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => approveMutation.mutate(req.request_id)}
                          disabled={
                            approveMutation.isPending ||
                            rejectMutation.isPending
                          }
                        >
                          <Check size={14} aria-hidden="true" />
                          Approve
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={() => rejectMutation.mutate(req.request_id)}
                          disabled={
                            approveMutation.isPending ||
                            rejectMutation.isPending
                          }
                        >
                          <X size={14} aria-hidden="true" />
                          Reject
                        </Button>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          <div className="border-t border-border pt-4">
            <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
              Connected Extensions ({overviewQuery.data?.extensions.length ?? 0}
              )
            </h3>
            {overviewQuery.data &&
            overviewQuery.data.extensions.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">
                No extensions connected yet.
              </p>
            ) : (
              <ul className="mt-2 space-y-2">
                {overviewQuery.data?.extensions.map((ext) => (
                  <li
                    key={ext.installation_id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-border bg-background px-3 py-2 text-sm"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-foreground">
                          {ext.label || "Chrome Extension"}
                        </span>
                        <span className="font-mono text-xs text-muted-foreground">
                          {ext.installation_id.slice(0, 8)}
                        </span>
                        <StatusBadge
                          label={ext.status}
                          tone={
                            ext.status === "connected" ? "success" : "neutral"
                          }
                        />
                      </div>
                      <p className="text-xs text-muted-foreground">
                        Active workers: {ext.active_worker_count} · Last
                        heartbeat: {formatEpoch(ext.last_heartbeat_at)}
                      </p>
                    </div>
                    {ext.status === "connected" && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          revokeMutation.mutate(ext.installation_id)
                        }
                        disabled={revokeMutation.isPending}
                      >
                        <Unplug size={14} aria-hidden="true" />
                        Revoke
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
