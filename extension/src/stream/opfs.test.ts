import { afterEach, expect, it, vi } from "vitest";
import { RetainedMedia } from "./retention";
import {
  openTemporaryDirectory,
  STAGING_DIRECTORY,
  WRITE_SLICE_BYTES,
} from "./opfs";
import { fakeOpfs } from "./testing/fake-opfs";

const signal = () => new AbortController().signal;
async function completed(
  store: RetainedMedia,
  key = "a",
  owner = "owner",
  job = "job",
) {
  await store.begin(key);
  await store.append(key, new Uint8Array([1, 2, 3, 4]), signal());
  const file = await store.finish(key);
  return { id: store.retain(key, owner, job, file), file };
}
afterEach(() => vi.unstubAllGlobals());

it("cleans cold-session staging once, without purging on initialization/wake again", async () => {
  const fs = fakeOpfs();
  fs.files.set("stale", new File(["old"], "stale"));
  const store = new RetainedMedia(100, fs.open);
  await Promise.all([store.initialize(), store.initialize()]);
  expect(fs.files.size).toBe(0);
  const { id, file } = await completed(store);
  await store.initialize();
  expect(fs.open).toHaveBeenCalledOnce();
  expect(await store.lookup(id, "owner", "job")).toBe(file);
  // A newly created offscreen context never adopts the previous session's video.
  await new RetainedMedia(100, fs.open).initialize();
  expect(fs.files.size).toBe(0);
});
it("writes in sequence, closes before reading and retains the exact file", async () => {
  const fs = fakeOpfs(),
    store = new RetainedMedia(100, fs.open);
  await store.begin("a");
  await store.append("a", new Uint8Array([1, 2]), signal());
  await store.append("a", new Uint8Array([3, 4]), signal());
  expect(fs.read).not.toHaveBeenCalled();
  expect(fs.files.values().next().value!.size).toBe(0);
  const file = await store.finish("a");
  expect(new Uint8Array(await file.arrayBuffer())).toEqual(
    new Uint8Array([1, 2, 3, 4]),
  );
  expect(fs.close.mock.invocationCallOrder[0]).toBeLessThan(
    fs.read.mock.invocationCallOrder[0],
  );
  const id = store.retain("a", "owner", "job", file);
  expect(await store.lookup(id, "other", "job")).toBeNull();
  expect(await store.lookup(id, "owner", "other")).toBeNull();
  expect(await store.lookup(id, "owner", "job")).toBe(file);
  await store.discard(id);
  await store.discard(id);
  expect(store.bytes).toBe(0);
  expect(fs.files.size).toBe(0);
  expect(fs.openWriters.size).toBe(0);
});
it("splits large writes into at most 1 MiB views without copying the source buffer", async () => {
  const fs = fakeOpfs(),
    store = new RetainedMedia(4 * WRITE_SLICE_BYTES, fs.open);
  await store.begin("a");
  const bytes = new Uint8Array(WRITE_SLICE_BYTES * 2 + 7);
  await store.append("a", bytes, signal());
  expect(fs.write.mock.calls.map(([chunk]) => chunk.byteLength)).toEqual([
    WRITE_SLICE_BYTES,
    WRITE_SLICE_BYTES,
    7,
  ]);
  expect(
    fs.write.mock.calls.every(([chunk]) => chunk.buffer === bytes.buffer),
  ).toBe(true);
  await store.clear();
});
it("rejects concurrent writes and waits for in-flight I/O before aborting/deleting", async () => {
  const fs = fakeOpfs(),
    store = new RetainedMedia(100, fs.open);
  let unblock!: () => void;
  fs.write.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        unblock = resolve;
      }),
  );
  await store.begin("a");
  const writing = store.append("a", new Uint8Array(4), signal());
  await expect(store.append("a", new Uint8Array(4), signal())).rejects.toThrow(
    "storage_write_failed",
  );
  const cleanup = store.releasePartial("a");
  expect(fs.abort).not.toHaveBeenCalled();
  expect(fs.remove).not.toHaveBeenCalled();
  unblock();
  await Promise.all([writing, cleanup]);
  expect(fs.abort).toHaveBeenCalledOnce();
  expect(fs.remove).toHaveBeenCalledOnce();
  expect(store.bytes).toBe(0);
});
it("reserves the shared budget atomically across four active workers", async () => {
  const fs = fakeOpfs(),
    store = new RetainedMedia(16, fs.open);
  await Promise.all([0, 1, 2, 3].map((i) => store.begin(String(i))));
  await Promise.all(
    [0, 1, 2, 3].map((i) =>
      store.append(String(i), new Uint8Array(4), signal()),
    ),
  );
  expect(store.bytes).toBe(16);
  await expect(store.append("0", new Uint8Array(1), signal())).rejects.toThrow(
    "retention_limit",
  );
  expect(fs.files.size).toBe(4);
  await store.clear();
  expect(store.bytes).toBe(0);
});
it.each(["write", "close", "read"] as const)(
  "reports %s errors and releases partial files",
  async (operation) => {
    const fs = fakeOpfs(),
      store = new RetainedMedia(100, fs.open);
    await store.begin("a");
    fs[operation].mockRejectedValueOnce(
      new DOMException("full", "QuotaExceededError"),
    );
    const work = async () => {
      await store.append("a", new Uint8Array(4), signal());
      await store.finish("a");
    };
    await expect(work()).rejects.toThrow(
      operation === "write" ? "storage_write_failed" : "storage_close_failed",
    );
    await store.releasePartial("a");
    expect(store.bytes).toBe(0);
    expect(fs.files.size).toBe(0);
  },
);
it("keeps deletion failures charged and coalesces concurrent cleanup retries", async () => {
  const fs = fakeOpfs(),
    store = new RetainedMedia(4, fs.open);
  await store.begin("b");
  const { id } = await completed(store);
  fs.remove.mockRejectedValueOnce(
    new DOMException("busy", "InvalidStateError"),
  );
  await store.discard(id);
  expect(store.bytes).toBe(4);
  expect(store.cleanupPending).toBe(1);
  await expect(store.append("b", new Uint8Array(1), signal())).rejects.toThrow(
    "retention_limit",
  );
  await Promise.all([store.retryCleanup(), store.retryCleanup()]);
  expect(store.bytes).toBe(0);
  expect(store.cleanupPending).toBe(0);
  expect(fs.remove).toHaveBeenCalledTimes(2);
  await store.clear();
});
it("does not claim successful clear when deletion remains blocked", async () => {
  const fs = fakeOpfs(),
    store = new RetainedMedia(4, fs.open);
  await completed(store);
  fs.remove.mockRejectedValue(new Error("locked"));
  await expect(store.clear()).rejects.toThrow("storage_cleanup_failed");
  expect(store.bytes).toBe(4);
  fs.remove.mockImplementation(async (name) => {
    fs.files.delete(name);
  });
  await store.clear();
  expect(store.bytes).toBe(0);
});
it("rejects missing or modified retained files instead of uploading a cached snapshot", async () => {
  const fs = fakeOpfs(),
    store = new RetainedMedia(100, fs.open);
  const { id } = await completed(store);
  const name = [...fs.files.keys()][0];
  fs.files.set(name, new File([new Uint8Array(4)], name, { lastModified: 3 }));
  await expect(store.lookup(id, "owner", "job")).rejects.toThrow(
    "storage_read_failed",
  );
  expect(store.bytes).toBe(4);
  await store.discard(id);
  expect(store.bytes).toBe(0);
});
it("retries unavailable initialization without RAM fallback", async () => {
  const fs = fakeOpfs();
  fs.open.mockRejectedValueOnce(new Error("unavailable"));
  const store = new RetainedMedia(100, fs.open);
  await expect(store.initialize()).rejects.toThrow("storage_unavailable");
  await store.initialize();
  expect(fs.open).toHaveBeenCalledTimes(2);
  expect(store.bytes).toBe(0);
});
it("handles abort between writes without accepting an incomplete file", async () => {
  const fs = fakeOpfs(),
    store = new RetainedMedia(4 * WRITE_SLICE_BYTES, fs.open);
  const abort = new AbortController();
  fs.write.mockImplementationOnce(async () => {
    abort.abort();
  });
  await store.begin("a");
  await expect(
    store.append("a", new Uint8Array(2 * WRITE_SLICE_BYTES), abort.signal),
  ).rejects.toMatchObject({ name: "AbortError" });
  expect(fs.write).toHaveBeenCalledOnce();
  await store.releasePartial("a");
  expect(store.bytes).toBe(0);
});
it("does not accumulate files, open writers or reservations over repeated four-worker cycles", async () => {
  const fs = fakeOpfs(),
    store = new RetainedMedia(16, fs.open);
  for (let cycle = 0; cycle < 100; cycle++) {
    const videos = await Promise.all(
      [0, 1, 2, 3].map((worker) =>
        completed(store, `${cycle}:${worker}`, "owner", String(worker)),
      ),
    );
    expect(store.bytes).toBe(16);
    await Promise.all(videos.map(({ id }) => store.discard(id)));
    expect(store.bytes).toBe(0);
    expect(fs.files.size).toBe(0);
    expect(fs.openWriters.size).toBe(0);
  }
  expect(fs.open).toHaveBeenCalledOnce();
});
it("the browser adapter removes only its own staging directory", async () => {
  const removeEntry = vi.fn(async () => {});
  const getDirectoryHandle = vi.fn(async () => ({ removeEntry }));
  vi.stubGlobal("navigator", {
    storage: {
      getDirectory: async () => ({ removeEntry, getDirectoryHandle }),
    },
  });
  await openTemporaryDirectory();
  expect(removeEntry).toHaveBeenCalledExactlyOnceWith(STAGING_DIRECTORY, {
    recursive: true,
  });
  expect(getDirectoryHandle).toHaveBeenCalledExactlyOnceWith(
    STAGING_DIRECTORY,
    { create: true },
  );
});

it("does not create additional files while cleanup is blocked, even on same-job retry", async () => {
  const fs = fakeOpfs(),
    store = new RetainedMedia(100, fs.open);
  const { id } = await completed(store);
  fs.remove.mockRejectedValue(new Error("locked"));
  await store.discard(id);
  for (let retry = 0; retry < 10; retry++)
    await expect(store.begin(`retry-${retry}`)).rejects.toThrow(
      "storage_cleanup_failed",
    );
  expect(fs.files.size).toBe(1);
  expect(store.bytes).toBe(4);
});
it("stops initialization when stale-directory cleanup is denied", async () => {
  const getDirectoryHandle = vi.fn();
  vi.stubGlobal("navigator", {
    storage: {
      getDirectory: async () => ({
        removeEntry: async () => {
          throw new DOMException("denied", "NotAllowedError");
        },
        getDirectoryHandle,
      }),
    },
  });
  const store = new RetainedMedia();
  await expect(store.initialize()).rejects.toThrow("storage_unavailable");
  expect(getDirectoryHandle).not.toHaveBeenCalled();
});
