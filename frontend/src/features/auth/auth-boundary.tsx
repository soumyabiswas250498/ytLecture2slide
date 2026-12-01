import { endLocalSession } from "./session-cache";
import { safeReturnPath } from "./return-path";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  Navigate,
  Outlet,
  useLocation,
  useSearchParams,
} from "react-router-dom";
import { Button } from "@/components/ui/button";
import { useCaptureSession } from "@/features/capture/use-capture-session";
import { loginAdminSession, logoutAdminSession } from "@/services/extensions";

export function AuthBoundary() {
  const session = useCaptureSession();
  const location = useLocation();
  if (session.isPending)
    return <p role="status">Checking administrator session…</p>;
  if (!session.data?.authenticated) {
    if (session.error)
      return (
        <div role="alert">
          {session.error.message}
          <Button onClick={() => void session.refetch()}>Retry</Button>
        </div>
      );
    const next = `${location.pathname}${location.search}${location.hash}`;
    return <Navigate to={`/login?next=${encodeURIComponent(next)}`} replace />;
  }
  return <Outlet />;
}

export function LoginPage() {
  const session = useCaptureSession();
  const client = useQueryClient();
  const [params] = useSearchParams();
  const [secret, setSecret] = useState("");
  const [visible, setVisible] = useState(false);
  const login = useMutation({
    mutationFn: () => loginAdminSession(secret),
    onSuccess: async () => {
      await client.cancelQueries({ queryKey: ["capture", "admin-session"] });
      setSecret("");
      client.setQueryData(["capture", "admin-session"], {
        authenticated: true,
      });
    },
  });
  if (session.data?.authenticated)
    return <Navigate to={safeReturnPath(params.get("next"))} replace />;
  return (
    <main className="flex min-h-screen items-center justify-center p-6">
      <form
        className="w-full max-w-sm space-y-4 rounded-xl border border-border bg-white p-6 shadow-xs"
        onSubmit={(event) => {
          event.preventDefault();
          login.mutate();
        }}
      >
        <h1 className="text-xl font-semibold">Sign in</h1>
        <p className="text-sm text-muted-foreground">
          ytLecture2slide administrator
        </p>
        <label className="block" htmlFor="admin-secret">
          Secret key
        </label>
        <input
          id="admin-secret"
          type={visible ? "text" : "password"}
          autoComplete="current-password"
          required
          maxLength={512}
          value={secret}
          onChange={(event) => setSecret(event.target.value)}
          className="w-full rounded-md border border-border p-2"
        />
        <button
          type="button"
          aria-pressed={visible}
          onClick={() => setVisible(!visible)}
        >
          {visible ? "Hide" : "Show"} secret
        </button>
        {login.error && <p role="alert">{login.error.message}</p>}
        <Button
          className="w-full"
          disabled={!secret || login.isPending}
          type="submit"
        >
          {login.isPending ? "Signing in…" : "Sign in"}
        </Button>
      </form>
    </main>
  );
}

export function LogoutButton() {
  const client = useQueryClient();
  const logout = useMutation({
    mutationFn: logoutAdminSession,
    onSuccess: () => endLocalSession(client),
  });
  return (
    <div>
      <Button
        variant="outline"
        size="sm"
        disabled={logout.isPending}
        onClick={() => logout.mutate()}
      >
        Logout
      </Button>
      {logout.error && <span role="alert">{logout.error.message}</span>}
    </div>
  );
}
