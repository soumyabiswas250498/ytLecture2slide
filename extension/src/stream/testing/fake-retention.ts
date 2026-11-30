/** In-memory test double only. Production has no RAM fallback. */
import type { MediaRetention } from "../retention";
export class FakeRetention implements MediaRetention {
  private used = 0;
  private reservations = new Map<string, number>();
  private media = new Map<string, { blob: Blob; owner: string; job: string }>();
  readonly cleanupPending = 0;
  constructor(readonly limitBytes = 1024 * 1024 * 1024) {}
  get bytes(): number {
    return this.used;
  }
  async initialize(): Promise<void> {}
  async begin(): Promise<void> {}
  async append(): Promise<void> {
    throw new Error("Use a fake filesystem for acquisition tests");
  }
  async finish(): Promise<File> {
    throw new Error("Use a fake filesystem for acquisition tests");
  }
  async retryCleanup(): Promise<void> {}
  reserve(key: string, bytes: number): void {
    if (
      !Number.isSafeInteger(bytes) ||
      bytes < 0 ||
      this.used + bytes > this.limitBytes
    )
      throw new Error("retention_limit");
    this.used += bytes;
    this.reservations.set(key, (this.reservations.get(key) ?? 0) + bytes);
  }
  releasePartial(key: string): void {
    this.used -= this.reservations.get(key) ?? 0;
    this.reservations.delete(key);
  }
  retain(key: string, owner: string, job: string, blob: Blob): string {
    if (this.reservations.get(key) !== blob.size || blob.size === 0)
      throw new Error("incomplete_download");
    this.reservations.delete(key);
    const id = `${owner}:${crypto.randomUUID()}`;
    this.media.set(id, { blob, owner, job });
    return id;
  }
  lookup(id: string, owner: string, job: string): Blob | null {
    const item = this.media.get(id);
    return item?.owner === owner && item.job === job ? item.blob : null;
  }
  discard(id: string): void {
    const item = this.media.get(id);
    if (item) this.used -= item.blob.size;
    this.media.delete(id);
  }
  clear(): void {
    this.media.clear();
    this.reservations.clear();
    this.used = 0;
  }
}
