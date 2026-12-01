import { z } from "zod";
import { trace } from "./trace";
import {
  transportResultSchema,
  type TransportRegistration,
  type TransportResult,
  type AcquisitionDiagnostic,
} from "./transport-contracts";

const BRIDGE_TIMEOUT_MS = 500;
const ERROR_EVENT_GRACE_MS = 250;
export interface TransportBridge {
  register(input: TransportRegistration): Promise<void>;
  lookup(assignment: string): Promise<TransportResult | null>;
  finish(assignment: string): Promise<void>;
}
async function message(action: string, data: object): Promise<unknown> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      chrome.runtime
        .sendMessage({ target: "stream-background", action, data })
        .then((result: unknown) => {
          const parsed = z
            .object({ ok: z.literal(true), data: z.unknown() })
            .parse(result);
          return parsed.data;
        }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(
          () => reject(new Error("Diagnostic bridge unavailable")),
          BRIDGE_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
export const runtimeTransport: TransportBridge = {
  register: async (input) => {
    await message("transportRegister", input);
  },
  lookup: async (assignment) =>
    transportResultSchema
      .nullable()
      .parse(await message("transportLookup", { assignment })),
  finish: async (assignment) => {
    await message("transportFinish", { assignment });
  },
};

export function failureCategory(
  error: unknown,
): AcquisitionDiagnostic["category"] {
  if (!(error instanceof Error)) return "unexpected_error";
  if (
    [
      "incomplete_download",
      "invalid_media",
      "retention_limit",
      "download_stalled",
    ].includes(error.message)
  )
    return "application_error";
  if (error.message === "Failed to fetch") return "fetch_failed";
  if (error.message === "Received empty response from server.")
    return "empty_response";
  if (error.message.startsWith("Unexpected content type from server:"))
    return "unexpected_content_type";
  if (error.message.startsWith("SABR Error:")) return "sabr_protocol_error";
  if (
    [
      "No valid parts received from server.",
      "No media parts or protocol updates received from server.",
    ].includes(error.message)
  )
    return "invalid_protocol_response";
  return "unexpected_error";
}

/** Preserve SDK protocol identifiers, never arbitrary upstream messages or URLs. */
export function sabrErrorDetails(
  error: unknown,
): AcquisitionDiagnostic["sabrError"] {
  if (!(error instanceof Error)) return undefined;
  const match =
    /^SABR Error: ([A-Za-z][A-Za-z0-9_.]{0,95}) - (-?\d{1,10})$/.exec(
      error.message,
    );
  if (!match) return undefined;
  const code = Number(match[2]);
  if (!Number.isSafeInteger(code)) return undefined;
  return { type: match[1], code };
}

/** Diagnostics may fail across service-worker restart; acquisition/control never depends on them. */
export class AcquisitionDiagnostics {
  private available = true;
  private latestStatus: number | null = null;
  private latestRequestId: string | null = null;
  constructor(
    private assignment: string,
    private bridge: TransportBridge = runtimeTransport,
  ) {}
  private unavailable(): void {
    if (this.available)
      trace("transport.diagnostics.unavailable", {
        assignment: this.assignment,
      });
    this.available = false;
  }
  async register(
    requestId: string,
    url: string,
    method: string,
  ): Promise<void> {
    this.latestStatus = null;
    this.latestRequestId = requestId;
    if (!this.available) return;
    if (method !== "GET" && method !== "POST") {
      this.unavailable();
      return;
    }
    try {
      await this.bridge.register({
        assignment: this.assignment,
        requestId,
        url,
        method,
      });
    } catch {
      this.unavailable();
    }
  }
  response(status: number): void {
    this.latestStatus = status;
  }
  private async lookupLatest(): Promise<TransportResult | null> {
    const result = await this.bridge.lookup(this.assignment);
    return !this.latestRequestId || result?.requestId === this.latestRequestId
      ? result
      : null;
  }
  async failure(
    error: unknown,
    boundary: AcquisitionDiagnostic["boundary"],
    receivedBytes: number,
    signal: AbortSignal,
  ): Promise<AcquisitionDiagnostic> {
    const category = failureCategory(error);
    let result: TransportResult | null = null;
    if (this.available && !signal.aborted) {
      try {
        result = await this.lookupLatest();
        if (
          !result?.networkError &&
          category !== "application_error" &&
          !signal.aborted
        ) {
          await new Promise<void>((resolve) => {
            const done = () => {
              clearTimeout(timer);
              signal.removeEventListener("abort", done);
              resolve();
            };
            const timer = setTimeout(done, ERROR_EVENT_GRACE_MS);
            signal.addEventListener("abort", done, { once: true });
          });
          if (!signal.aborted) result = await this.lookupLatest();
        }
      } catch {
        this.unavailable();
      }
    }
    const sabrError = sabrErrorDetails(error);
    return {
      boundary,
      category,
      receivedBytes,
      latestHttpStatus: this.latestStatus,
      networkError: result?.networkError ?? null,
      requestId: result?.requestId ?? null,
      ...(sabrError ? { sabrError } : {}),
    };
  }
  async finish(): Promise<void> {
    try {
      await this.bridge.finish(this.assignment);
    } catch {
      this.unavailable();
    }
  }
}
