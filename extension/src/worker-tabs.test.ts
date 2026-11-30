import { beforeEach, describe, expect, it, vi } from "vitest";
import { WorkerTabs } from "./worker-tabs";

let tabs: chrome.tabs.Tab[];
let stored: Record<string, unknown>;
let nextId: number;
let nextGroup: number;
let markers: Map<number, string>;
let collapsed: Map<number, boolean>;
const chromeMock = {
  storage: {
    local: {
      get: vi.fn(async (key: string) => ({
        [key]: structuredClone(stored[key]),
      })),
      set: vi.fn(async (data: Record<string, unknown>) => {
        Object.assign(stored, structuredClone(data));
      }),
    },
  },
  scripting: {
    executeScript: vi.fn(
      async (options: { target: { tabId: number }; args: string[] }) => {
        const { tabId } = options.target;
        if (options.args.length >= 2) markers.set(tabId, options.args[1]);
        return [{ result: markers.get(tabId) ?? null }];
      },
    ),
  },
  windows: { getLastFocused: vi.fn(async () => ({ id: 1, type: "normal" })) },
  tabs: {
    get: vi.fn(async (id: number) => ({
      ...tabs.find((tab) => tab.id === id),
      status: "complete",
    })),
    onUpdated: { addListener: vi.fn(), removeListener: vi.fn() },
    query: vi.fn(async () => tabs),
    create: vi.fn(async ({ url }: { url: string }) => {
      const tab = {
        id: nextId++,
        url,
        groupId: -1,
        windowId: 1,
      } as chrome.tabs.Tab;
      tabs.push(tab);
      return tab;
    }),
    group: vi.fn(
      async ({ tabIds, groupId }: { tabIds: number[]; groupId?: number }) => {
        const group = groupId ?? nextGroup++;
        collapsed.set(group, false);
        for (const tab of tabs)
          if (tabIds.includes(tab.id!)) tab.groupId = group;
        return group;
      },
    ),
    update: vi.fn().mockResolvedValue(undefined),
    remove: vi.fn(async (id: number) => {
      tabs = tabs.filter((tab) => tab.id !== id);
    }),
  },
  tabGroups: {
    get: vi.fn(async (id: number) => ({
      collapsed: collapsed.get(id) ?? false,
    })),
    update: vi.fn(async (id: number, properties: { collapsed?: boolean }) => {
      if (properties.collapsed !== undefined)
        collapsed.set(id, properties.collapsed);
    }),
  },
};
vi.stubGlobal("chrome", chromeMock);
beforeEach(() => {
  vi.clearAllMocks();
  tabs = [
    {
      id: 900,
      url: "https://www.youtube.com/watch?v=jjsNByVZHlo",
      groupId: 90,
    } as chrome.tabs.Tab,
  ];
  stored = {};
  markers = new Map();
  collapsed = new Map();
  nextId = 1;
  nextGroup = 10;
});

describe("owned worker tab lifecycle", () => {
  it("serializes four simultaneous opens into one blue group without touching user tabs", async () => {
    const manager = new WorkerTabs();
    await Promise.all(
      [1, 2, 3, 4].map((id) => manager.open(`job-${id}`, "jjsNByVZHlo")),
    );
    expect(
      new Set(tabs.filter((t) => t.id !== 900).map((t) => t.groupId)),
    ).toEqual(new Set([10]));
    expect(tabs[0].groupId).toBe(90);
    expect(chrome.tabs.create).toHaveBeenCalledTimes(4);
    expect(chrome.tabs.create).toHaveBeenCalledWith(
      expect.objectContaining({ active: false }),
    );
    expect(chrome.tabGroups.update).toHaveBeenLastCalledWith(10, {
      title: "Lecture Capture",
      color: "blue",
    });
    expect(nextGroup).toBe(11);
  });

  it("reuses the same job tab but gives other assignments their own tab", async () => {
    const manager = new WorkerTabs();
    const original = await manager.open("paused-job", "jjsNByVZHlo");
    await manager.finish("paused-job", false);
    expect(await manager.open("paused-job", "jjsNByVZHlo")).toBe(original);
    expect(await manager.open("another-job", "KJ0OdCpIcZ4")).not.toBe(original);
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    expect(chrome.tabs.update).toHaveBeenCalledWith(original, {
      autoDiscardable: true,
    });
  });

  it("does not regroup a collapsed tab during retry or recovery", async () => {
    const manager = new WorkerTabs();
    await manager.open("job", "jjsNByVZHlo");
    collapsed.set(10, true);
    vi.mocked(chrome.tabs.group).mockClear();
    await manager.open("job", "jjsNByVZHlo");
    const restarted = new WorkerTabs();
    await restarted.recover();
    expect(chrome.tabs.group).not.toHaveBeenCalled();
    expect(collapsed.get(10)).toBe(true);
  });

  it("preserves collapse when adding the next assignment to a retained group", async () => {
    const manager = new WorkerTabs();
    await manager.open("paused", "jjsNByVZHlo");
    collapsed.set(10, true);
    await manager.open("next", "KJ0OdCpIcZ4");
    expect(collapsed.get(10)).toBe(true);
    expect(chrome.tabGroups.update).toHaveBeenLastCalledWith(10, {
      title: "Lecture Capture",
      color: "blue",
      collapsed: true,
    });
  });

  it("does not adopt a user group when its worker was manually moved there", async () => {
    const manager = new WorkerTabs();
    await manager.open("job", "jjsNByVZHlo");
    tabs[1].groupId = 90;
    await manager.open("next", "KJ0OdCpIcZ4");
    expect(tabs[0].groupId).toBe(90);
    expect(tabs[1].groupId).toBe(11);
    expect(tabs[2].groupId).toBe(11);
    expect(chrome.tabGroups.update).not.toHaveBeenCalledWith(
      90,
      expect.anything(),
    );
  });

  it("recovers after YouTube canonicalizes the watch URL", async () => {
    const manager = new WorkerTabs();
    const id = await manager.open("job", "jjsNByVZHlo");
    tabs[1].url = "https://www.youtube.com/watch?v=jjsNByVZHlo";
    const restarted = new WorkerTabs();
    await restarted.recover();
    expect(await restarted.open("job", "jjsNByVZHlo")).toBe(id);
    expect(chrome.tabs.create).toHaveBeenCalledOnce();
  });

  it("recovers ownership and the existing group with reassigned browser IDs", async () => {
    const manager = new WorkerTabs();
    await manager.open("job", "jjsNByVZHlo");
    markers.set(22, markers.get(tabs[1].id!)!);
    tabs[1].id = 22;
    tabs[1].groupId = 33;
    const restarted = new WorkerTabs();
    await restarted.recover();
    expect(await restarted.open("job", "jjsNByVZHlo")).toBe(22);
    await restarted.open("next", "KJ0OdCpIcZ4");
    expect(tabs[2].groupId).toBe(33);
    expect(chrome.tabs.create).toHaveBeenCalledTimes(2);
  });

  it("closes acknowledged captures and naturally recreates an empty group for next work", async () => {
    const manager = new WorkerTabs();
    const id = await manager.open("job", "jjsNByVZHlo");
    await manager.finish("job", true);
    expect(chrome.tabs.remove).toHaveBeenCalledWith(id);
    expect(tabs.map((tab) => tab.id)).toEqual([900]);
    await manager.open("next", "KJ0OdCpIcZ4");
    expect(tabs[1].groupId).toBe(11);
  });

  it("never closes or groups a reused tab ID or a navigated-away worker", async () => {
    const manager = new WorkerTabs();
    await manager.open("job", "jjsNByVZHlo");
    tabs[1].url = "https://www.youtube.com/watch?v=KJ0OdCpIcZ4";
    await manager.finish("job", true);
    await manager.finish("user-job", true);
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    const restarted = new WorkerTabs();
    await restarted.recover();
    expect(stored.captureWorkerTabs).toEqual([]);
  });

  it("refuses closure if a same-video tab no longer has its ownership marker", async () => {
    const manager = new WorkerTabs();
    const id = await manager.open("job", "jjsNByVZHlo");
    markers.delete(id);
    await expect(manager.finish("job", true)).rejects.toThrow(
      "ownership could not be verified",
    );
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
  });

  it("clears only proven owned tabs and keeps personal tabs", async () => {
    const manager = new WorkerTabs();
    await manager.open("job", "jjsNByVZHlo");
    await manager.open("next", "KJ0OdCpIcZ4");
    await manager.closeAll();
    expect(tabs.map((tab) => tab.id)).toEqual([900]);
    expect(stored.captureWorkerTabs).toEqual([]);
  });

  it("preserves uncertain restart ownership and creates no replacement group", async () => {
    const manager = new WorkerTabs();
    const id = await manager.open("job", "jjsNByVZHlo");
    const saved = structuredClone(stored.captureWorkerTabs);
    const marker = markers.get(id)!;
    markers.delete(id);
    const restarted = new WorkerTabs();
    await expect(restarted.recover()).rejects.toThrow(
      "ownership could not be verified",
    );
    expect(stored.captureWorkerTabs).toEqual(saved);
    expect(chrome.tabs.create).toHaveBeenCalledOnce();
    expect(chrome.tabs.remove).not.toHaveBeenCalled();
    markers.set(id, marker);
    await restarted.recover();
    expect(await restarted.open("job", "jjsNByVZHlo")).toBe(id);
    expect(chrome.tabs.create).toHaveBeenCalledOnce();
  });

  it("does not discard records when scripting fails on a restored worker", async () => {
    const manager = new WorkerTabs();
    await manager.open("job", "jjsNByVZHlo");
    const saved = structuredClone(stored.captureWorkerTabs);
    chromeMock.scripting.executeScript
      .mockResolvedValueOnce([{ result: null }])
      .mockRejectedValueOnce(new Error("Discarded document"));
    const restarted = new WorkerTabs();
    await expect(restarted.recover()).rejects.toThrow(
      "ownership could not be verified",
    );
    expect(stored.captureWorkerTabs).toEqual(saved);
    await restarted.recover();
    expect(chrome.tabs.create).toHaveBeenCalledOnce();
  });

  it("finishes an interrupted intentional close after service worker restart", async () => {
    const manager = new WorkerTabs();
    await manager.open("job", "jjsNByVZHlo");
    chromeMock.tabs.remove.mockRejectedValueOnce(
      new Error("Chrome interrupted"),
    );
    await expect(manager.finish("job", true)).rejects.toThrow(
      "Chrome interrupted",
    );
    const restarted = new WorkerTabs();
    await restarted.recover();
    expect(tabs.map((tab) => tab.id)).toEqual([900]);
    expect(stored.captureWorkerTabs).toEqual([]);
  });

  it("forgets unexpectedly closed tabs without claiming a same-named user group", async () => {
    const manager = new WorkerTabs();
    const id = await manager.open("job", "jjsNByVZHlo");
    tabs = tabs.filter((tab) => tab.id !== id);
    await manager.forget(id);
    const next = await manager.open("job", "jjsNByVZHlo");
    expect(next).not.toBe(id);
    expect(tabs[0].groupId).toBe(90);
    expect(tabs[1].groupId).toBe(11);
  });
});

it("closes a paused tab cancelled later while preserving active and intervention tabs", async () => {
  const manager = new WorkerTabs();
  const id = await manager.open("paused", "jjsNByVZHlo", {
    workerId: "worker-1",
    generation: 1,
  });
  await manager.finish("paused", false);
  await manager.open("active", "KJ0OdCpIcZ4", {
    workerId: "worker-2",
    generation: 1,
  });
  const status = vi
    .fn()
    .mockResolvedValueOnce("awaiting_user_action")
    .mockResolvedValue("cancelled");
  await manager.reconcileRetained(status);
  expect(chrome.tabs.remove).not.toHaveBeenCalled();
  await manager.reconcileRetained(status);
  expect(chrome.tabs.remove).toHaveBeenCalledWith(id);
  expect(status).toHaveBeenCalledTimes(2);
  expect(tabs.map((tab) => tab.id)).toEqual([900, 2]);
});

it("waits for the watch document rather than a completed about:blank with a pending URL", async () => {
  const manager = new WorkerTabs();
  chromeMock.tabs.get
    .mockResolvedValueOnce({
      status: "complete",
      url: "about:blank",
      pendingUrl: "https://www.youtube.com/watch?v=jjsNByVZHlo",
    })
    .mockResolvedValueOnce({
      status: "loading",
      url: "https://www.youtube.com/watch?v=jjsNByVZHlo",
    });
  const opening = manager.open("job", "jjsNByVZHlo");
  await vi.waitFor(() =>
    expect(chromeMock.tabs.onUpdated.addListener).toHaveBeenCalled(),
  );
  expect(chrome.scripting.executeScript).not.toHaveBeenCalled();
  const listener = chromeMock.tabs.onUpdated.addListener.mock.calls[0][0] as (
    id: number,
  ) => void;
  listener(1);
  expect(await opening).toBe(1);
  expect(chromeMock.tabs.onUpdated.removeListener).toHaveBeenCalledWith(
    listener,
  );
});

it("opens worker tabs in a normal browser window even while DevTools has focus", async () => {
  const manager = new WorkerTabs();
  await manager.open("job", "jjsNByVZHlo");
  expect(chrome.windows.getLastFocused).toHaveBeenCalledWith({
    windowTypes: ["normal"],
  });
  expect(chrome.tabs.create).toHaveBeenCalledWith(
    expect.objectContaining({ windowId: 1, active: false }),
  );
});
