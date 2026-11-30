import { z } from "zod";

export const transportRegistrationSchema = z.object({
  assignment: z.string().min(1).max(200),
  requestId: z.string().uuid(),
  url: z.url().max(16384),
  method: z.enum(["GET", "POST"]),
});
export type TransportRegistration = z.infer<typeof transportRegistrationSchema>;
export const transportLookupSchema = z.object({
  assignment: z.string().min(1).max(200),
});
export const transportResultSchema = z.object({
  requestId: z.string().uuid(),
  status: z.number().int().min(100).max(599).nullable(),
  networkError: z.string().max(160).transform(safeNetworkError).nullable(),
});
export type TransportResult = z.infer<typeof transportResultSchema>;
export interface AcquisitionDiagnostic {
  boundary: "starting_stream" | "reading_stream" | "validating_media";
  category:
    | "application_error"
    | "fetch_failed"
    | "empty_response"
    | "unexpected_content_type"
    | "sabr_protocol_error"
    | "invalid_protocol_response"
    | "unexpected_error";
  receivedBytes: number;
  latestHttpStatus: number | null;
  networkError: string | null;
  requestId: string | null;
  sabrError?: { type: string; code: number };
}

// Error descriptions are opaque diagnostics, never inputs to retry/control policy.
export function safeNetworkError(value: string): string {
  return /^net::[A-Z0-9_]+(?:\.[A-Z0-9_]+)?$/.test(value) && value.length <= 160
    ? value
    : "unavailable";
}
