import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { configureApiContext } from "../api";
import { uploadVideo } from "./upload";
import type { Job } from "./contracts";
let xhr: FakeXhr;
class FakeXhr {
  upload = { onprogress: vi.fn<(event: { loaded: number }) => void>() };
  onload = () => undefined;
  onerror = () => undefined;
  onabort = () => undefined;
  status = 200;
  responseText = "";
  open = vi.fn();
  setRequestHeader = vi.fn();
  send = vi.fn();
  abort = vi.fn(() => this.onabort());
}
const job: Job = {
  id: "b0804a37-114e-4d21-bd69-b7dc053426bf",
  request: {
    youtube_video_id: "stream00001",
    title: "Media",
    authorized: true,
  },
  status: "uploading",
  desired_state: "running",
  assignment_generation: 1,
  assigned_installation_id: "35262052-eef7-4a73-b47d-d3913b38a633",
  assigned_worker_id: "worker-1",
  lease_expires_at: 9999999999,
  retained_media_id: "retained",
  progress: null,
  failure_reason: null,
  command: null,
};
beforeEach(() => {
  xhr = new FakeXhr();
  vi.stubGlobal(
    "XMLHttpRequest",
    class {
      constructor() {
        return xhr;
      }
    },
  );
  configureApiContext({
    backendOrigin: "http://127.0.0.1:8080",
    config: {
      installationId: job.assigned_installation_id,
      token: "a".repeat(43),
    },
  });
});
afterEach(() => {
  configureApiContext(null);
  vi.unstubAllGlobals();
});
async function waitForRequest(): Promise<void> {
  await vi.waitFor(() => expect(xhr.send).toHaveBeenCalledOnce());
}
it("sends original Blob once with auth, SHA-256, generation and native progress", async () => {
  const blob = new Blob(["abc"]);
  const progress = vi.fn();
  const pending = uploadVideo(
    "worker-1",
    job,
    blob,
    new AbortController().signal,
    progress,
  );
  await waitForRequest();
  expect(xhr.send).toHaveBeenCalledWith(blob);
  expect(xhr.open).toHaveBeenCalledWith(
    "PUT",
    expect.stringContaining(
      "sha256=ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    ),
  );
  expect(xhr.open.mock.calls[0][1]).toContain("assignment_generation=1&size=3");
  expect(xhr.setRequestHeader).toHaveBeenCalledWith(
    "Authorization",
    `Bearer ${"a".repeat(43)}`,
  );
  xhr.upload.onprogress({ loaded: 2 });
  expect(progress).toHaveBeenCalledWith(2);
  xhr.responseText = JSON.stringify({
    ...job,
    status: "uploaded",
    receipt_id: "durable",
  });
  xhr.onload();
  await expect(pending).resolves.toMatchObject({
    status: "uploaded",
    receipt_id: "durable",
  });
});
it("aborts request when backend command aborts signal", async () => {
  const signal = new AbortController();
  const pending = uploadVideo(
    "worker-1",
    job,
    new Blob(["abc"]),
    signal.signal,
    vi.fn(),
  );
  const rejected = expect(pending).rejects.toMatchObject({
    name: "AbortError",
  });
  await waitForRequest();
  signal.abort();
  await rejected;
  expect(xhr.abort).toHaveBeenCalledOnce();
});
it.each(["network", "corrupt", "unauthorized", "missing receipt"])(
  "rejects %s without accepting receipt",
  async (kind) => {
    const pending = uploadVideo(
      "worker-1",
      job,
      new Blob(["abc"]),
      new AbortController().signal,
      vi.fn(),
    );
    const rejected = expect(pending).rejects.toThrow();
    await waitForRequest();
    if (kind === "network") xhr.onerror();
    else {
      xhr.status =
        kind === "unauthorized" ? 401 : kind === "corrupt" ? 422 : 200;
      xhr.responseText = JSON.stringify(job);
      xhr.onload();
    }
    await rejected;
  },
);

it("reuses a checksum only for the same immutable retained Blob on retry", async () => {
  const blob = new Blob([new Uint8Array(1024 * 1024)]);
  const slices = vi.spyOn(blob, "slice");
  for (let attempt = 0; attempt < 2; attempt++) {
    xhr.send.mockClear();
    const pending = uploadVideo(
      "worker-1",
      job,
      blob,
      new AbortController().signal,
      vi.fn(),
    );
    await waitForRequest();
    xhr.responseText = JSON.stringify({
      ...job,
      status: "uploaded",
      receipt_id: "durable",
    });
    xhr.onload();
    await pending;
    expect(slices).toHaveBeenCalledTimes(2);
    expect(xhr.onload).toBeNull();
    expect(xhr.onerror).toBeNull();
    expect(xhr.onabort).toBeNull();
    expect(xhr.upload.onprogress).toBeNull();
  }
});

it("uploads an OPFS-style File directly with unchanged checksum and authentication", async () => {
  const file = new File(["abc"], "temporary-video", { lastModified: 1 });
  const pending = uploadVideo(
    "worker-1",
    job,
    file,
    new AbortController().signal,
    vi.fn(),
  );
  await waitForRequest();
  expect(xhr.send).toHaveBeenCalledWith(file);
  expect(xhr.open.mock.calls[0][1]).toContain(
    "size=3&sha256=ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
  );
  xhr.responseText = JSON.stringify({
    ...job,
    status: "uploaded",
    receipt_id: "durable",
  });
  xhr.onload();
  await expect(pending).resolves.toMatchObject({ receipt_id: "durable" });
});
