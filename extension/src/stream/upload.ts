import { ApiError, getApiContext, parseResponse } from "../api";
import { jobSchema, type Job } from "./contracts";
import { sha256 } from "./sha256";
import { trace } from "./trace";

export type Upload = (
  worker: string,
  job: Job,
  blob: Blob,
  signal: AbortSignal,
  progress: (bytes: number) => void,
) => Promise<Job>;

// Blob contents are immutable; weak keys release cached digests with retained media.
const checksums = new WeakMap<Blob, string>();

/** One HTTP request, original retained Blob. XHR provides native upload progress. */
export const uploadVideo: Upload = async (
  worker,
  job,
  blob,
  signal,
  progress,
) => {
  signal.throwIfAborted();
  const checksum = checksums.get(blob) ?? (await sha256(blob, signal));
  signal.throwIfAborted();
  checksums.set(blob, checksum);
  const { backendOrigin, config } = await getApiContext();
  signal.throwIfAborted();
  const query = new URLSearchParams({
    assignment_generation: String(job.assignment_generation),
    size: String(blob.size),
    sha256: checksum,
  });
  trace("upload.started", {
    workerId: worker,
    jobId: job.id,
    bytes: blob.size,
  });
  return new Promise<Job>((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    const abort = (): void => {
      xhr.abort();
      reject(new DOMException("Aborted", "AbortError"));
    };
    const cleanup = (): void => {
      signal.removeEventListener("abort", abort);
      xhr.upload.onprogress = null;
      xhr.onload = null;
      xhr.onerror = null;
      xhr.onabort = null;
    };
    xhr.open(
      "PUT",
      `${backendOrigin}/api/v1/stream/workers/${encodeURIComponent(worker)}/jobs/${job.id}/media?${query}`,
    );
    xhr.setRequestHeader("Authorization", `Bearer ${config.token}`);
    xhr.setRequestHeader("Content-Type", "application/octet-stream");
    xhr.upload.onprogress = (event) =>
      progress(Math.min(event.loaded, blob.size));
    xhr.onerror = () => {
      cleanup();
      reject(new ApiError("upload_interrupted", true));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new DOMException("Aborted", "AbortError"));
    };
    xhr.onload = () => {
      cleanup();
      void parseResponse(new Response(xhr.responseText, { status: xhr.status }))
        .then((value) => {
          const received = jobSchema.parse(value);
          if (
            received.id !== job.id ||
            received.status !== "uploaded" ||
            !received.receipt_id
          )
            throw new ApiError("upload_receipt_missing", true);
          trace("upload.acknowledged", {
            workerId: worker,
            jobId: job.id,
            receiptId: received.receipt_id,
          });
          resolve(received);
        })
        .catch(reject);
    };
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
    else xhr.send(blob);
  });
};
