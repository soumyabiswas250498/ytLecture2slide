/** Diagnostics contain fixed labels only, never upstream messages or credentials. */
export type AcquisitionPhase =
  | "initialization"
  | "session_registration"
  | "watch_page_fetch"
  | "watch_page_parse"
  | "session_attestation"
  | "stream_acquisition";
const reasons = new Set([
  "retention_limit",
  "incomplete_download",
  "invalid_media",
  "download_stalled",
  "auth_required",
  "security_verification",
  "video_unavailable",
  "unsupported_playback",
  "protected_content",
  "invalid_duration",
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
): AcquisitionFailure {
  return error instanceof AcquisitionFailure
    ? error
    : new AcquisitionFailure(error, phase);
}
