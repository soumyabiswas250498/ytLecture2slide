import type {
  TransportRegistration,
  TransportResult,
} from "./transport-contracts";
import { safeNetworkError } from "./transport-contracts";

export const TRANSPORT_LIMIT = 64;
export const TRANSPORT_TTL_MS = 120_000;
const EARLY_REQUEST_TTL_MS = 5_000;
interface Entry {
  assignment: string;
  requestId: string;
  documentId: string;
  url: string | null;
  method: string;
  browserRequestId: string | null;
  expires: number;
  result: TransportResult;
}
type RequestIdentity = Pick<
  chrome.webRequest.WebRequestDetails,
  "requestId" | "url" | "method" | "documentId" | "tabId" | "frameId"
>;
interface EarlyRequest {
  identity: RequestIdentity;
  expires: number;
  terminal?: { status: number | null; error?: string };
}

/** Private descriptors live only in memory; public results contain no URLs or credentials. */
export class TransportRegistry {
  private entries = new Map<string, Entry>();
  private earlyRequests = new Map<string, EarlyRequest>();
  private finished = new Map<string, number>();
  constructor(private now: () => number = Date.now) {}
  private prune(): void {
    for (const [id, entry] of this.entries) {
      if (entry.expires <= this.now()) this.entries.delete(id);
    }
    for (const [id, request] of this.earlyRequests) {
      if (request.expires <= this.now()) this.earlyRequests.delete(id);
    }
    for (const [assignment, expires] of this.finished) {
      if (expires <= this.now()) this.finished.delete(assignment);
    }
  }
  get size(): number {
    this.prune();
    return this.entries.size;
  }
  register(input: TransportRegistration, documentId: string): void {
    this.prune();
    if (this.finished.has(input.assignment)) return;
    const address = new URL(input.url);
    if (
      address.protocol !== "https:" ||
      !address.hostname.endsWith(".googlevideo.com") ||
      address.pathname !== "/videoplayback" ||
      address.username ||
      address.password
    )
      throw new Error("Invalid transport descriptor");
    if (this.entries.has(input.requestId))
      throw new Error("Duplicate transport descriptor");
    while (this.entries.size >= TRANSPORT_LIMIT)
      this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(input.requestId, {
      ...input,
      documentId,
      url: address.href,
      browserRequestId: null,
      expires: this.now() + TRANSPORT_TTL_MS,
      result: { requestId: input.requestId, status: null, networkError: null },
    });
    // Native fetch can precede the asynchronous registration message.
    const early = [...this.earlyRequests.values()].filter(
      ({ identity }) =>
        identity.url === address.href &&
        identity.method === input.method &&
        identity.documentId === documentId,
    );
    if (early.length > 1) {
      this.entries.get(input.requestId)!.url = null;
      for (const request of early)
        this.earlyRequests.delete(request.identity.requestId);
    } else if (early.length === 1) {
      const request = early[0];
      this.earlyRequests.delete(request.identity.requestId);
      this.observe(request.identity);
      if (request.terminal)
        this.complete(
          request.identity.requestId,
          request.terminal.status,
          request.terminal.error,
        );
    }
  }
  observe(details: RequestIdentity): void {
    this.prune();
    if (details.tabId !== -1 || details.frameId !== 0 || !details.documentId)
      return;
    // A browser request identity is stable across redirects. Bind only once.
    if (
      [...this.entries.values()].some(
        (e) => e.browserRequestId === details.requestId,
      )
    )
      return;
    const candidates = [...this.entries.values()].filter(
      (e) =>
        e.browserRequestId === null &&
        e.url === details.url &&
        e.method === details.method &&
        e.documentId === details.documentId,
    );
    if (candidates.length === 0) {
      const address = new URL(details.url);
      if (
        address.protocol !== "https:" ||
        !address.hostname.endsWith(".googlevideo.com") ||
        address.pathname !== "/videoplayback" ||
        address.username ||
        address.password
      )
        return;
      while (this.earlyRequests.size >= TRANSPORT_LIMIT)
        this.earlyRequests.delete(this.earlyRequests.keys().next().value!);
      this.earlyRequests.set(details.requestId, {
        identity: {
          requestId: details.requestId,
          url: details.url,
          method: details.method,
          documentId: details.documentId,
          tabId: details.tabId,
          frameId: details.frameId,
        },
        expires: this.now() + EARLY_REQUEST_TTL_MS,
      });
      return;
    }
    if (candidates.length !== 1) {
      // Never guess when concurrent requests have indistinguishable descriptors.
      for (const entry of candidates) entry.url = null;
      return;
    }
    candidates[0].browserRequestId = details.requestId;
  }
  complete(
    browserRequestId: string,
    status: number | null,
    error?: string,
  ): (TransportResult & { assignment: string }) | null {
    this.prune();
    const entry = [...this.entries.values()].find(
      (e) => e.browserRequestId === browserRequestId,
    );
    if (!entry) {
      const early = this.earlyRequests.get(browserRequestId);
      if (early)
        early.terminal = {
          status,
          error: error === undefined ? undefined : safeNetworkError(error),
        };
      return null;
    }
    entry.url = null;
    entry.result = {
      requestId: entry.requestId,
      status,
      networkError: error === undefined ? null : safeNetworkError(error),
    };
    return { ...entry.result, assignment: entry.assignment };
  }
  lookup(assignment: string): TransportResult | null {
    this.prune();
    const entries = [...this.entries.values()].filter(
      (e) => e.assignment === assignment,
    );
    const entry = entries.at(-1);
    return entry ? { ...entry.result } : null;
  }
  finish(assignment: string): void {
    this.prune();
    while (this.finished.size >= TRANSPORT_LIMIT)
      this.finished.delete(this.finished.keys().next().value!);
    // Registration can arrive after acquisition cleanup now that it is asynchronous.
    this.finished.set(assignment, this.now() + TRANSPORT_TTL_MS);
    for (const [id, entry] of this.entries)
      if (entry.assignment === assignment) this.entries.delete(id);
  }
  clear(): void {
    this.entries.clear();
    this.earlyRequests.clear();
    this.finished.clear();
  }
}
