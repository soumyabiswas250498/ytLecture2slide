import { expect, it, vi } from "vitest";
import {
  getWorkerPreference,
  saveWorkerPreference,
  workerPreference,
} from "./worker-preference";
it.each([undefined, null, 0, 5, 2.5, "4", NaN])(
  "defaults invalid preference %s to one",
  (value) => {
    expect(workerPreference(value)).toBe(1);
  },
);
it.each([1, 2, 3, 4])(
  "persists and restores preference %s independently of pairing",
  async (value) => {
    const store: Record<string, unknown> = {};
    vi.stubGlobal("chrome", {
      storage: {
        local: {
          get: async () => store,
          set: async (data: object) => Object.assign(store, data),
        },
      },
    });
    await saveWorkerPreference(value);
    expect(await getWorkerPreference()).toBe(value);
    expect(store).toEqual({ selectedWorkers: value });
  },
);
