import { useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { getAdminSession } from "@/services/extensions";
export function useCaptureSession() {
  const client = useQueryClient();
  useEffect(() => {
    const expired = () =>
      client.setQueryData(["capture", "admin-session"], {
        authenticated: false,
      });
    window.addEventListener("admin-session-expired", expired);
    return () => window.removeEventListener("admin-session-expired", expired);
  }, [client]);
  return useQuery({
    queryKey: ["capture", "admin-session"],
    queryFn: ({ signal }) => getAdminSession(signal),
    retry: false,
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
  });
}
