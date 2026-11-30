import { beforeEach, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  getBackendOrigin: vi.fn(async () => "http://127.0.0.1:8080"),
}));
vi.mock("./api", () => ({
  ...mocks,
  ApiError: class extends Error {
    constructor(
      message: string,
      readonly retryable: boolean,
      readonly status: number,
    ) {
      super(message);
    }
  },
}));
import { ApiError } from "./api";
import { connectionState, connectedCapacity } from "./connection";
let store: Record<string, unknown>;
beforeEach(() => {
  store = {};
  mocks.api.mockReset().mockResolvedValue([]);
  vi.stubGlobal("chrome", {
    storage: {
      local: {
        get: async () => ({ ...store }),
        set: async (data: object) => Object.assign(store, data),
        remove: async (keys: string[]) =>
          keys.forEach((key) => delete store[key]),
      },
    },
  });
});
const config = {
  token: "a".repeat(43),
  installationId: "35262052-eef7-4a73-b47d-d3913b38a633",
};
it("requires saving URL before connection and authentication before workers", async () => {
  expect((await connectionState()).state).toBe("configuration");
  store.backendUrl = "http://127.0.0.1:8080";
  expect((await connectionState()).state).toBe("saved");
  await expect(connectedCapacity()).rejects.toThrow("Connect to Backend");
});
it.each([401, 403])(
  "returns revoked/reset credentials (%s) to saved URL state",
  async (status) => {
    store.config = config;
    mocks.api.mockRejectedValue(
      new ApiError("Invalid credentials", false, status),
    );
    expect((await connectionState()).state).toBe("saved");
    expect(store.config).toBeUndefined();
    expect(store.backendUrl).toBe("http://127.0.0.1:8080");
  },
);
it("keeps credentials on transient connection errors", async () => {
  store.config = config;
  mocks.api.mockRejectedValue(new TypeError("Network error"));
  expect((await connectionState()).state).toBe("saved");
  expect(store.config).toEqual(config);
});
it("validates credentials and clamps pool capacity without changing preference", async () => {
  store.config = config;
  store.selectedWorkers = 4;
  mocks.api
    .mockResolvedValueOnce([])
    .mockResolvedValueOnce({ concurrent_limit: 1, max_workers: 4 });
  expect(await connectedCapacity()).toBe(1);
  expect(store.selectedWorkers).toBe(4);
});
it.each(["pending", "rejected", "expired", "error"])(
  "restores %s pairing state",
  async (state) => {
    store.backendUrl = "http://127.0.0.1:8080";
    store.pairingStatus = { state, error: "Pairing status" };
    expect(await connectionState()).toMatchObject({
      state: "saved",
      pairing: state,
      error: "Pairing status",
    });
  },
);
