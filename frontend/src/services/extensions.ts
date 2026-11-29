import { z } from "zod";
import { apiDelete, apiGet, apiPost } from "./api";

export const adminSessionStatusSchema = z.object({
  authenticated: z.boolean(),
});

export const pairingRequestSchema = z.object({
  request_id: z.string(),
  installation_id: z.string(),
  label: z.string().nullable(),
  status: z.enum(["pending", "approved", "rejected", "completed", "expired"]),
  created_at: z.number(),
  expires_at: z.number(),
  decided_at: z.number().nullable(),
});

export const extensionInstallationSchema = z.object({
  installation_id: z.string(),
  label: z.string().nullable(),
  status: z.enum(["connected", "revoked"]),
  created_at: z.number(),
  last_seen_at: z.number().nullable(),
  revoked_at: z.number().nullable(),
  active_worker_count: z.number(),
  last_heartbeat_at: z.number().nullable(),
});

export const extensionsOverviewSchema = z.object({
  pending_requests: z.array(pairingRequestSchema),
  extensions: z.array(extensionInstallationSchema),
});

export type PairingRequest = z.infer<typeof pairingRequestSchema>;
export type ExtensionInstallation = z.infer<typeof extensionInstallationSchema>;
export type ExtensionsOverview = z.infer<typeof extensionsOverviewSchema>;

export function getAdminSession(signal?: AbortSignal) {
  return apiGet("capture/admin/session", adminSessionStatusSchema, signal);
}

export function loginAdminSession(token: string) {
  return apiPost("capture/admin/session", { token }, adminSessionStatusSchema);
}

export function logoutAdminSession() {
  return apiDelete("capture/admin/session");
}

export function getExtensionsOverview(signal?: AbortSignal) {
  return apiGet("capture/admin/extensions", extensionsOverviewSchema, signal);
}

export function approvePairingRequest(requestId: string) {
  return apiPost(
    `capture/admin/pairing/requests/${encodeURIComponent(requestId)}/approve`,
    {},
    pairingRequestSchema,
  );
}

export function rejectPairingRequest(requestId: string) {
  return apiPost(
    `capture/admin/pairing/requests/${encodeURIComponent(requestId)}/reject`,
    {},
    pairingRequestSchema,
  );
}

export function revokeExtension(installationId: string) {
  return apiPost(
    `capture/admin/extensions/${encodeURIComponent(installationId)}/revoke`,
    {},
    extensionInstallationSchema,
  );
}
