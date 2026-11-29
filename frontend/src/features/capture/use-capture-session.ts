import { useQuery } from "@tanstack/react-query";
import { getAdminSession } from "@/services/extensions";
export function useCaptureSession() {
  return useQuery({
    queryKey: ["capture", "admin-session"],
    queryFn: ({ signal }) => getAdminSession(signal),
    retry: false,
    refetchInterval: 60000,
    refetchOnWindowFocus: true,
  });
}
