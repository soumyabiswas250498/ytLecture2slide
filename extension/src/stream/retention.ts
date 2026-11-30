import { trace } from "./trace";
/** Active chunks and retained Blobs share one budget. Never evict accepted media. */
export class RetainedMedia {
  private used = 0;
  private reservations = new Map<string, number>();
  private media = new Map<string, { blob: Blob; owner: string; job: string }>();
  constructor(readonly limitBytes = 512 * 1024 * 1024) {}
  get bytes(): number {
    return this.used;
  }
  reserve(key: string, bytes: number): void {
    if (
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      this.used + bytes > this.limitBytes
    )
      throw new Error("retention_limit");
    trace("media.reserve", {
      assignment: key,
      bytes,
      usedBefore: this.used,
      limit: this.limitBytes,
    });
    this.used += bytes;
    this.reservations.set(key, (this.reservations.get(key) ?? 0) + bytes);
  }
  releasePartial(key: string): void {
    trace("media.partial.release", {
      assignment: key,
      bytes: this.reservations.get(key) ?? 0,
    });
    this.used -= this.reservations.get(key) ?? 0;
    this.reservations.delete(key);
  }
  retain(key: string, owner: string, job: string, blob: Blob): string {
    if (this.reservations.get(key) !== blob.size || blob.size === 0)
      throw new Error("incomplete_download");
    this.reservations.delete(key);
    const id = `${owner}:${crypto.randomUUID()}`;
    this.media.set(id, { blob, owner, job });
    trace("media.retained", {
      mediaId: id,
      owner,
      jobId: job,
      bytes: blob.size,
    });
    return id;
  }
  lookup(id: string, owner: string, job: string): Blob | null {
    const item = this.media.get(id);
    const found = item?.owner === owner && item.job === job;
    trace("media.lookup", { mediaId: id, jobId: job, found });
    return found ? item.blob : null;
  }
  discard(id: string): void {
    const item = this.media.get(id);
    if (item) this.used -= item.blob.size;
    this.media.delete(id);
    trace("media.discarded", { mediaId: id, bytes: item?.blob.size ?? 0 });
  }
  clear(): void {
    trace("media.clear", { bytes: this.used, retainedCount: this.media.size });
    this.media.clear();
    this.reservations.clear();
    this.used = 0;
  }
}
