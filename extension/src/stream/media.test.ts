import { expect, it } from "vitest";
import { RetainedMedia } from "./retention";
import { verifyCompletion, verifyContainer } from "./integrity";
import { selectVideoOnlyFormat } from "./youtube";
import { formatTime } from "./contracts";
it("enforces shared bounded memory without evicting accepted media", () => {
  const store = new RetainedMedia(8);
  store.reserve("a", 4);
  const id = store.retain("a", "installation", "job", new Blob(["test"]));
  store.reserve("b", 4);
  expect(() => store.reserve("b", 1)).toThrow("retention_limit");
  expect(store.lookup(id, "other", "job")).toBeNull();
  expect(store.lookup(id, "installation", "other")).toBeNull();
  store.releasePartial("b");
  expect(store.bytes).toBe(4);
  store.discard(id);
  expect(store.bytes).toBe(0);
});
it.each([
  [98, 100, true, false],
  [100, 100, false, false],
  [100, 100, true, true],
  [0, null, true, false],
  [101, 100, true, false],
] as const)(
  "rejects incomplete/stalled %j/%j",
  (bytes, total, eof, aborted) => {
    expect(() => verifyCompletion(bytes, total, eof, aborted)).toThrow(
      "incomplete_download",
    );
  },
);
it("requires EOF for exact and unknown sizes", () => {
  expect(() => verifyCompletion(100, 100, true, false)).not.toThrow();
  expect(() => verifyCompletion(100, null, true, false)).not.toThrow();
});
function box(name: string, length = 8): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(length);
  new DataView(bytes.buffer).setUint32(0, length);
  bytes.set(
    [...name].map((c) => c.charCodeAt(0)),
    4,
  );
  return bytes;
}
it("checks bounded MP4 boxes, required structures and truncation", async () => {
  const valid = new Blob([box("ftyp"), box("moov"), box("mdat")]);
  await expect(verifyContainer(valid, "video/mp4")).resolves.toBeUndefined();
  await expect(
    verifyContainer(valid.slice(0, 23), "video/mp4"),
  ).rejects.toThrow("incomplete_download");
  await expect(
    verifyContainer(new Blob([box("ftyp"), box("mdat")]), "video/mp4"),
  ).rejects.toThrow("invalid_media");
});
it("recognizes WebM EBML header and rejects random bytes", async () => {
  await expect(
    verifyContainer(
      new Blob([
        new Uint8Array([26, 69, 223, 163, ...Array<number>(20).fill(0)]),
      ]),
      "video/webm",
    ),
  ).resolves.toBeUndefined();
  await expect(
    verifyContainer(new Blob(["12345678901234567890"]), "video/webm"),
  ).rejects.toThrow("invalid_media");
});
it("prefers 480p, falls back to 360p, excludes DRM and distinguishes estimates", () => {
  const formats = [360, 480, 720].map((height) => ({
    itag: height,
    height,
    mimeType: 'video/mp4; codecs="avc1"',
    contentLength: "100",
  }));
  expect(selectVideoOnlyFormat(formats)?.format.height).toBe(480);
  expect(selectVideoOnlyFormat(formats.slice(0, 1))?.format.height).toBe(360);
  expect(
    selectVideoOnlyFormat(formats.map((f) => ({ ...f, drmFamilies: ["DRM"] }))),
  ).toBeNull();
  expect(
    selectVideoOnlyFormat([
      {
        itag: 1,
        height: 360,
        mimeType: "video/mp4",
        bitrate: 100,
        approxDurationMs: "1000",
      },
    ])?.exactBytes,
  ).toBeNull();
});

it("keeps the approved 480p/360p-only policy instead of POC lower-resolution fallback", () => {
  expect(
    selectVideoOnlyFormat(
      [144, 240, 720].map((height) => ({
        itag: height,
        height,
        mimeType: 'video/mp4; codecs="avc1"',
      })),
    ),
  ).toBeNull();
});
it("formats all displayed time durations in HH:MM:SS", () => {
  expect(formatTime(3661.5)).toBe("01:01:01");
  expect(formatTime(null)).toBe("--:--:--");
  expect(formatTime(0)).toBe("00:00:00");
});
it("formats durations beyond one day without wrapping", () =>
  expect(formatTime(90000)).toBe("25:00:00"));
