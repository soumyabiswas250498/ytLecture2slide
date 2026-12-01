import { trace } from "./trace";
import {
  openTemporaryDirectory,
  WRITE_SLICE_BYTES,
  type OpenTemporaryDirectory,
  type TemporaryDirectory,
  type TemporaryWriter,
} from "./opfs";

export interface MediaRetention {
  readonly bytes: number;
  readonly limitBytes: number;
  readonly cleanupPending: number;
  initialize(): Promise<void>;
  begin(key: string): Promise<void>;
  append(
    key: string,
    bytes: Uint8Array<ArrayBuffer>,
    signal: AbortSignal,
  ): Promise<void>;
  finish(key: string): Promise<File>;
  retain(key: string, owner: string, job: string, file: Blob): string;
  lookup(
    id: string,
    owner: string,
    job: string,
  ): Promise<Blob | null> | Blob | null;
  releasePartial(key: string): Promise<void> | void;
  discard(id: string): Promise<void> | void;
  retryCleanup(): Promise<void>;
  clear(): Promise<void> | void;
}
interface Entry {
  name: string;
  size: number;
  writer?: TemporaryWriter;
  getFile?: () => Promise<File>;
  file?: File;
  closed: boolean;
  owner?: string;
  job?: string;
  operation?: Promise<unknown>;
  removal?: Promise<void>;
  removed?: boolean;
}
export class MediaStorageError extends Error {
  constructor(
    readonly reason: string,
    cause?: unknown,
  ) {
    super(reason, { cause });
  }
}

/** Session-only metadata; all video bytes live in OPFS, including incomplete downloads. */
export class RetainedMedia implements MediaRetention {
  private used = 0;
  private directory?: TemporaryDirectory;
  private opening?: Promise<void>;
  private partial = new Map<string, Entry>();
  private media = new Map<string, Entry>();
  private pending = new Set<Entry>();
  constructor(
    readonly limitBytes = 1024 * 1024 * 1024,
    private open: OpenTemporaryDirectory = openTemporaryDirectory,
  ) {}
  get bytes(): number {
    return this.used;
  }
  get cleanupPending(): number {
    return this.pending.size;
  }
  async initialize(): Promise<void> {
    if (this.directory) return;
    this.opening ??= this.open()
      .then((directory) => {
        this.directory = directory;
      })
      .catch((error: unknown) => {
        throw new MediaStorageError("storage_unavailable", error);
      })
      .finally(() => {
        this.opening = undefined;
      });
    await this.opening;
  }
  async begin(key: string): Promise<void> {
    await this.initialize();
    if (this.pending.size)
      throw new MediaStorageError("storage_cleanup_failed");
    if (this.partial.has(key))
      throw new MediaStorageError("storage_write_failed");
    const entry: Entry = { name: crypto.randomUUID(), size: 0, closed: false };
    this.partial.set(key, entry);
    try {
      const creation = this.directory!.create(entry.name);
      entry.operation = creation;
      const temporary = await creation;
      entry.writer = temporary.writer;
      entry.getFile = temporary.getFile;
    } catch (error) {
      await this.releasePartial(key);
      throw new MediaStorageError("storage_write_failed", error);
    } finally {
      entry.operation = undefined;
    }
  }
  async append(
    key: string,
    bytes: Uint8Array<ArrayBuffer>,
    signal: AbortSignal,
  ): Promise<void> {
    const entry = this.partial.get(key);
    if (
      !entry?.writer ||
      entry.closed ||
      entry.operation ||
      this.pending.has(entry)
    )
      throw new MediaStorageError("storage_write_failed");
    signal.throwIfAborted();
    if (this.used + bytes.byteLength > this.limitBytes)
      throw new MediaStorageError("retention_limit");
    // Reserve synchronously before yielding: concurrent workers cannot oversubscribe.
    this.used += bytes.byteLength;
    entry.size += bytes.byteLength;
    const write = async () => {
      for (
        let offset = 0;
        offset < bytes.byteLength;
        offset += WRITE_SLICE_BYTES
      ) {
        signal.throwIfAborted();
        await entry.writer!.write(
          bytes.subarray(offset, offset + WRITE_SLICE_BYTES),
        );
      }
      signal.throwIfAborted();
    };
    try {
      entry.operation = write();
      await entry.operation;
    } catch (error) {
      if (signal.aborted) throw signal.reason;
      throw new MediaStorageError("storage_write_failed", error);
    } finally {
      entry.operation = undefined;
    }
  }
  async finish(key: string): Promise<File> {
    const entry = this.partial.get(key);
    if (
      !entry?.writer ||
      entry.closed ||
      entry.operation ||
      this.pending.has(entry)
    )
      throw new MediaStorageError("storage_close_failed");
    try {
      entry.operation = entry.writer.close();
      await entry.operation;
      entry.closed = true;
      entry.writer = undefined;
      entry.file = await entry.getFile!();
      if (!entry.size || entry.file.size !== entry.size)
        throw new MediaStorageError("incomplete_download");
      return entry.file;
    } catch (error) {
      if (error instanceof MediaStorageError) throw error;
      throw new MediaStorageError("storage_close_failed", error);
    } finally {
      entry.operation = undefined;
    }
  }
  retain(key: string, owner: string, job: string, file: Blob): string {
    const entry = this.partial.get(key);
    if (!entry?.closed || entry.file !== file || this.pending.has(entry))
      throw new MediaStorageError("incomplete_download");
    const id = `${owner}:${crypto.randomUUID()}`;
    entry.owner = owner;
    entry.job = job;
    this.partial.delete(key);
    this.media.set(id, entry);
    trace("media.retained", {
      mediaId: id,
      jobId: job,
      bytes: entry.size,
      storage: "opfs",
    });
    return id;
  }
  async lookup(id: string, owner: string, job: string): Promise<File | null> {
    const entry = this.media.get(id);
    if (
      !entry ||
      entry.owner !== owner ||
      entry.job !== job ||
      this.pending.has(entry)
    )
      return null;
    try {
      const current = await entry.getFile!();
      if (
        current.size !== entry.size ||
        current.lastModified !== entry.file!.lastModified
      )
        throw new MediaStorageError("storage_read_failed");
      // Preserve File identity for bounded checksum caching across same-session retries.
      return entry.file!;
    } catch (error) {
      // The controller must stop any active XHR before removing this file.
      throw new MediaStorageError("storage_read_failed", error);
    }
  }
  private async remove(entry: Entry): Promise<void> {
    if (entry.removed) return;
    if (!entry.removal)
      entry.removal = this.removeFile(entry).finally(() => {
        entry.removal = undefined;
      });
    await entry.removal;
  }
  private async removeFile(entry: Entry): Promise<void> {
    this.pending.add(entry);
    try {
      try {
        await entry.operation;
      } catch {
        /* Failed I/O is reported by its caller. */
      }
      if (entry.writer && !entry.closed) {
        await entry.writer.abort();
        entry.closed = true;
        entry.writer = undefined;
      }
      await this.directory!.remove(entry.name);
      this.used -= entry.size;
      entry.removed = true;
      entry.file = undefined;
      entry.getFile = undefined;
      this.pending.delete(entry);
      trace("media.discarded", { bytes: entry.size, storage: "opfs" });
    } catch (error) {
      trace("media.cleanup.failed", { error, bytes: entry.size });
    }
  }
  async releasePartial(key: string): Promise<void> {
    const entry = this.partial.get(key);
    if (!entry) return;
    this.partial.delete(key);
    await this.remove(entry);
  }
  async discard(id: string): Promise<void> {
    const entry = this.media.get(id);
    if (!entry) return;
    this.media.delete(id);
    await this.remove(entry);
  }
  async retryCleanup(): Promise<void> {
    for (const entry of [...this.pending]) await this.remove(entry);
  }
  async clear(): Promise<void> {
    for (const key of [...this.partial.keys()]) await this.releasePartial(key);
    for (const id of [...this.media.keys()]) await this.discard(id);
    await this.retryCleanup();
    if (this.pending.size)
      throw new MediaStorageError("storage_cleanup_failed");
  }
}
