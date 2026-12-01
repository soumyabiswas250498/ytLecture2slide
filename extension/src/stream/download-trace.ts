import { trace } from "./trace";
export const DOWNLOAD_TRACE_INTERVAL_MS = 1000;
/** Aggregate read/reservation activity before it reaches runtime transport or storage. */
export class DownloadTrace {
  private chunks = 0;
  private bytes = 0;
  private lastEmission: number;
  constructor(
    private assignment: string,
    private expectedBytes: number | null,
    private now: () => number = Date.now,
  ) {
    this.lastEmission = now();
  }
  record(bytes: number, retainedBytes: number): void {
    this.chunks++;
    this.bytes += bytes;
    if (this.now() - this.lastEmission >= DOWNLOAD_TRACE_INTERVAL_MS)
      this.flush(retainedBytes, false);
  }
  flush(retainedBytes: number, terminal = true): void {
    trace("download.progress", {
      assignment: this.assignment,
      receivedBytes: this.bytes,
      chunks: this.chunks,
      expectedBytes: this.expectedBytes,
      retainedBytes,
      terminal,
    });
    this.lastEmission = this.now();
  }
}
