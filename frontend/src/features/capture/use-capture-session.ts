import {
  clearPrivateCache,
  endLocalSession,
} from "@/features/auth/session-cache";
import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getAdminSession } from "@/services/extensions";
export function useCaptureSession() {
  const client = useQueryClient();
  useEffect(() => {
    const expired = () => endLocalSession(client);
    window.addEventListener("admin-session-expired", expired);
    return () => window.removeEventListener("admin-session-expired", expired);
  }, [client]);
  const session = useQuery({
    queryKey: ["capture", "admin-session"],
    queryFn: ({ signal }) => getAdminSession(signal),
    retry: false,
    staleTime: 0,
    refetchInterval: (query) =>
      query.state.data?.authenticated ? 60000 : false,
    refetchOnWindowFocus: true,
  });
  useEffect(() => {
    if (session.data?.authenticated === false) {
      clearPrivateCache(client);
    }
  }, [client, session.data?.authenticated]);
  return session;
}
