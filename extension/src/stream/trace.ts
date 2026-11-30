/** Shared structured trace. Sinks are injected because offscreen supports runtime only. */
import { z } from "zod";
export const TRACE_LIMIT = 5000;
export const TRACE_BYTE_LIMIT = 2 * 1024 * 1024;
export const traceSchema = z.object({
  at: z.string(),
  source: z.enum(["background", "offscreen", "popup"]),
  event: z.string().max(100),
  data: z.unknown(),
});
export type TraceEntry = z.infer<typeof traceSchema>;
let source: TraceEntry["source"] = "background";
let sink: ((entry: TraceEntry) => void) | undefined;
const sensitive =
  /token|secret|cookie|authorization|password|header|streamingurl|ustreamerconfig|^url$|^html$|^body$|^blob$|^formats$|^config$/i;
export function sanitize(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[depth limit]";
  if (value === null || typeof value === "boolean" || typeof value === "number")
    return value;
  if (typeof value === "string")
    return value
      .replace(/https?:\/\/[^\s"'<>]+/g, "[URL redacted]")
      .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
      .replace(/\p{Cc}/gu, " ")
      .slice(0, 600);
  if (value instanceof Error)
    return {
      kind: value.name,
      ...("reason" in value ? { reason: sanitize(value.reason) } : {}),
      ...("phase" in value ? { phase: sanitize(value.phase) } : {}),
    };
  if (value instanceof Blob) return { bytes: value.size, mime: value.type };
  if (value instanceof ArrayBuffer || ArrayBuffer.isView(value))
    return { binaryBytes: value.byteLength };
  if (Array.isArray(value))
    return value.slice(0, 40).map((item) => sanitize(item, depth + 1));
  if (typeof value === "object" && value)
    return Object.fromEntries(
      Object.entries(value)
        .slice(0, 50)
        .map(([key, item]) => [
          key,
          sensitive.test(key) ? "[redacted]" : sanitize(item, depth + 1),
        ]),
    );
  return String(value);
}
export function configureTrace(
  nextSource: TraceEntry["source"],
  nextSink: (entry: TraceEntry) => void,
): void {
  source = nextSource;
  sink = nextSink;
}
export function trace(event: string, data: unknown = {}): void {
  if (!sink) return;
  const safe = sanitize(data);
  const entry = {
    at: new Date().toISOString(),
    source,
    event,
    data:
      JSON.stringify(safe).length > 6000
        ? { summary: "[event data exceeds 6000 characters]" }
        : safe,
  };
  try {
    sink(entry);
  } catch {
    console.error("Extension diagnostic sink failed");
  }
}
export function formatTrace(entry: TraceEntry): string {
  const wallTime = entry.at.replace("T", " ").replace(/\.\d{3}Z$/, " UTC");
  return `${wallTime} [${entry.source}] ${entry.event} ${JSON.stringify(entry.data)}`;
}
export function requestMetadata(
  details: Pick<
    chrome.webRequest.WebRequestDetails,
    | "url"
    | "requestId"
    | "method"
    | "documentId"
    | "parentDocumentId"
    | "frameId"
    | "tabId"
    | "type"
  >,
): object {
  const url = new URL(details.url);
  return {
    requestId: details.requestId,
    method: details.method,
    host: url.hostname,
    path: url.pathname,
    queryKeys: [...url.searchParams.keys()],
    itag: url.searchParams.get("itag"),
    sabr: url.searchParams.get("sabr"),
    ump: url.searchParams.get("ump"),
    documentId: details.documentId,
    parentDocumentId: details.parentDocumentId,
    frameId: details.frameId,
    tabId: details.tabId,
    type: details.type,
  };
}
