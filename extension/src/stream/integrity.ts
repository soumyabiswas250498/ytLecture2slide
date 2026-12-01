/** Bounded structural checks; full backend validation remains Phase 9.4. */
export async function verifyContainer(blob: Blob, type: string): Promise<void> {
  if (blob.size < 16) throw new Error("incomplete_download");
  const header = new Uint8Array(await blob.slice(0, 16).arrayBuffer());
  if (type === "video/webm") {
    if (header.slice(0, 4).join() !== "26,69,223,163")
      throw new Error("invalid_media");
    return;
  }
  let offset = 0;
  const boxes = new Set<string>();
  while (offset < blob.size) {
    const buffer = await blob.slice(offset, offset + 16).arrayBuffer();
    if (buffer.byteLength < 8) throw new Error("incomplete_download");
    const view = new DataView(buffer);
    let size = view.getUint32(0);
    const name = String.fromCharCode(...new Uint8Array(buffer, 4, 4));
    let minimum = 8;
    if (size === 1) {
      if (buffer.byteLength < 16) throw new Error("incomplete_download");
      size = Number(view.getBigUint64(8));
      minimum = 16;
    }
    if (size === 0) size = blob.size - offset;
    if (
      !Number.isSafeInteger(size) ||
      size < minimum ||
      offset + size > blob.size
    )
      throw new Error("incomplete_download");
    boxes.add(name);
    offset += size;
  }
  if (!["ftyp", "moov", "mdat"].every((box) => boxes.has(box)))
    throw new Error("invalid_media");
}
export async function verifyMetadata(
  blob: Blob,
  width: number,
  height: number,
  duration: number,
  signal: AbortSignal,
): Promise<void> {
  const video = document.createElement("video");
  const url = URL.createObjectURL(blob);
  try {
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => finish(new Error("invalid_media")), 10000);
      const aborted = () => finish(new Error("cancelled"));
      const finish = (error?: Error) => {
        clearTimeout(timer);
        signal.removeEventListener("abort", aborted);
        video.onloadedmetadata = null;
        video.onerror = null;
        if (error) reject(error);
        else resolve();
      };
      signal.addEventListener("abort", aborted, { once: true });
      video.onloadedmetadata = () =>
        finish(
          video.videoWidth !== width ||
            video.videoHeight !== height ||
            !Number.isFinite(video.duration) ||
            Math.abs(video.duration - duration) > Math.max(2, duration * 0.01)
            ? new Error("invalid_media")
            : undefined,
        );
      video.onerror = () => finish(new Error("invalid_media"));
      if (signal.aborted) {
        aborted();
        return;
      }
      video.preload = "metadata";
      video.src = url;
    });
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}
export function verifyCompletion(
  bytes: number,
  expected: number | null,
  ended: boolean,
  aborted: boolean,
): void {
  if (
    !ended ||
    aborted ||
    bytes <= 0 ||
    (expected !== null && bytes !== expected)
  )
    throw new Error("incomplete_download");
}
