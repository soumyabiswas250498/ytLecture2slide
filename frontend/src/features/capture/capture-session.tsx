import type { ReactNode } from "react";
import { useCaptureSession } from "./use-capture-session";
import { Link } from "react-router-dom";
import { ApiError } from "@/services/api";

export function CaptureSessionNotice({ children }: { children?: ReactNode }) {
  const session = useCaptureSession();
  if (session.isPending) return <p>Checking administrator session…</p>;
  if (session.error instanceof ApiError && session.error.status === 404)
    return <p>Chrome capture is disabled on this server.</p>;
  if (!session.data?.authenticated)
    return (
      <p>
        Sign in once in{" "}
        <Link className="text-primary underline" to="/settings">
          Settings → Connected Extensions
        </Link>{" "}
        to manage captures.{session.error && ` ${session.error.message}`}
      </p>
    );
  return <>{children}</>;
}
