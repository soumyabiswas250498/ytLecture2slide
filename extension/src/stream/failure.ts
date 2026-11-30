import type { AcquisitionDiagnostic } from "./transport-contracts";
/** Diagnostics contain safe labels and protocol identifiers, never raw messages or credentials. */
export type AcquisitionPhase =
  | "initialization"
  | "session_registration"
  | "watch_page_fetch"
  | "watch_page_parse"
  | "session_attestation"
  | "stream_acquisition";
const reasons = new Set([
  "retention_limit",
  "storage_unavailable",
  "storage_write_failed",
  "storage_close_failed",
  "storage_read_failed",
  "storage_cleanup_failed",
  "incomplete_download",
  "invalid_media",
  "download_stalled",
  "auth_required",
  "security_verification",
  "video_unavailable",
  "unsupported_playback",
  "protected_content",
  "invalid_duration",
  "video_live",
  "video_upcoming",
  "recording_processing",
  "duration_unavailable",
  "video_metadata_mismatch",
  "download_network_error",
  "worker_disconnected",
  "frame_observation_timeout",
  "session_request_timeout",
  "session_attestation_timeout",
]);
const kinds = new Set([
  "Error",
  "TypeError",
  "AbortError",
  "TimeoutError",
  "NotAllowedError",
  "SecurityError",
  "NotSupportedError",
  "ReferenceError",
]);
export class AcquisitionFailure extends Error {
  readonly reason: string;
  readonly kind: string;
  constructor(
    error: unknown,
    readonly phase: AcquisitionPhase,
    readonly diagnostic?: AcquisitionDiagnostic,
  ) {
    const message = error instanceof Error ? error.message : "";
    const reason = reasons.has(message) ? message : "download_network_error";
    super(reason, { cause: error });
    this.reason = reason;
    this.kind =
      error instanceof Error && kinds.has(error.name) ? error.name : "Error";
  }
}
export function acquisitionFailure(
  error: unknown,
  phase: AcquisitionPhase,
  diagnostic?: AcquisitionDiagnostic,
): AcquisitionFailure {
  return error instanceof AcquisitionFailure
    ? error
    : new AcquisitionFailure(error, phase, diagnostic);
}

export function failureExplanation(failure: AcquisitionFailure): string {
  if (failure.reason.startsWith("storage_"))
    return "Temporary video storage unavailable; backend controls bounded retries. No RAM fallback.";
  if (failure.reason !== "download_network_error") return "";
  const detail = failure.diagnostic;
  const explanation =
    detail?.category === "sabr_protocol_error" ||
    detail?.category === "invalid_protocol_response" ||
    detail?.category === "unexpected_content_type"
      ? "Video stream processing failed; see diagnostic logs."
      : "Video download interrupted; backend controls bounded retries.";
  const sabr = detail?.sabrError;
  return `${explanation}${sabr ? ` SABR: ${sabr.type} (code ${sabr.code}).` : ""}${detail?.networkError ? ` Browser diagnostic: ${detail.networkError}.` : ""}`;
}
