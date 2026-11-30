import { z } from "zod";
import {
  sanitize,
  traceSchema,
  TRACE_BYTE_LIMIT,
  TRACE_LIMIT,
  type TraceEntry,
} from "./trace";
const stateSchema = z.object({
  entries: z.array(traceSchema),
  dropped: z.number().nonnegative(),
});
export class TraceStore {
  private entries: TraceEntry[] = [];
  private dropped = 0;
  private bytes = 0;
  private ready: Promise<void>;
  private timer?: ReturnType<typeof setTimeout>;
  private writes: Promise<void> = Promise.resolve();
  private pending: TraceEntry[] = [];
  private dirty = false;
  constructor(
    private storage: Pick<chrome.storage.StorageArea, "get" | "set">,
    private maxEntries = TRACE_LIMIT,
    private maxBytes = TRACE_BYTE_LIMIT,
  ) {
    this.ready = this.restore();
  }
  private async restore(): Promise<void> {
    try {
      const stored = await this.storage.get("streamTrace");
      const parsed = stateSchema.safeParse(stored.streamTrace);
      if (parsed.success) {
        this.dropped = parsed.data.dropped;
        for (const entry of parsed.data.entries) this.add(entry);
      }
    } catch {
      console.error("Diagnostic history could not be restored");
    }
    for (const entry of this.pending) this.add(entry);
    this.pending = [];
  }
  private add(entry: TraceEntry): void {
    this.dirty = true;
    this.entries.push(entry);
    this.bytes += JSON.stringify(entry).length * 2;
    while (
      this.entries.length > this.maxEntries ||
      this.bytes > this.maxBytes
    ) {
      const removed = this.entries.shift()!;
      this.bytes -= JSON.stringify(removed).length * 2;
      this.dropped++;
    }
  }
  append(entry: TraceEntry): void {
    const safe = traceSchema.parse({ ...entry, data: sanitize(entry.data) });
    this.pending.push(safe);
    if (this.pending.length > this.maxEntries) {
      this.pending.shift();
      this.dropped++;
    }
    if (!this.timer)
      this.timer = setTimeout(() => {
        this.timer = undefined;
        void this.flush().catch(() =>
          console.error("Diagnostic history could not be persisted"),
        );
      }, 250);
  }
  async flush(): Promise<void> {
    await this.ready;
    for (const entry of this.pending) this.add(entry);
    this.pending = [];
    if (!this.dirty) {
      await this.writes;
      return;
    }
    this.dirty = false;
    const state = { entries: [...this.entries], dropped: this.dropped };
    this.writes = this.writes
      .catch(() => undefined)
      .then(async () => {
        await this.storage.set({ streamTrace: state });
      });
    await this.writes;
  }
  async read(): Promise<{ entries: TraceEntry[]; dropped: number }> {
    await this.flush();
    return { entries: [...this.entries], dropped: this.dropped };
  }
  async clear(): Promise<void> {
    await this.ready;
    this.entries = [];
    this.pending = [];
    this.bytes = 0;
    this.dropped = 0;
    this.dirty = true;
    await this.flush();
  }
}
