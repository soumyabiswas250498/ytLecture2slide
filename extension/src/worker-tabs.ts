import { z } from "zod";
import { lectureId, shouldCloseWorkerTab } from "./contracts";

const recordsSchema = z.array(
  z.object({
    tabId: z.number().int(),
    jobId: z.string(),
    videoId: z.string(),
    marker: z.string().uuid(),
    closing: z.boolean().default(false),
    retained: z.boolean().default(false),
    workerId: z.string().optional(),
    generation: z.number().int().positive().optional(),
  }),
);
type OwnedTab = z.infer<typeof recordsSchema>[number];
const storageKey = "captureWorkerTabs";
const markerKey = "lecture_capture_worker";

function isLoadedLecture(tab: chrome.tabs.Tab, videoId: string): boolean {
  try {
    // Chrome may report the initial about:blank document as complete while the
    // requested watch URL is only pending. Never inject or stamp that document.
    return tab.status === "complete" && lectureId(tab.url ?? "") === videoId;
  } catch {
    return false;
  }
}

async function waitForTabComplete(
  tabId: number,
  videoId: string,
): Promise<void> {
  if (isLoadedLecture(await chrome.tabs.get(tabId), videoId)) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(onUpdated);
    };
    const check = () => {
      void chrome.tabs.get(tabId).then(
        (tab) => {
          if (isLoadedLecture(tab, videoId)) {
            cleanup();
            resolve();
          }
        },
        () => {
          cleanup();
          reject(new Error("Worker tab closed while loading"));
        },
      );
    };
    const onUpdated = (updatedId: number) => {
      if (updatedId === tabId) check();
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Lecture tab load timed out"));
    }, 30000);
    chrome.tabs.onUpdated.addListener(onUpdated);
    check();
  });
}

/** Own only tabs created here; group names and remembered tab IDs are not ownership proof. */
export class WorkerTabs {
  private records: OwnedTab[] = [];
  private queue: Promise<unknown> = Promise.resolve();

  private serialize<T>(operation: () => Promise<T>): Promise<T> {
    const result = this.queue.then(operation);
    this.queue = result.catch(() => undefined);
    return result;
  }

  private async save(): Promise<void> {
    await chrome.storage.local.set({ [storageKey]: this.records });
  }

  private matches(tab: chrome.tabs.Tab, record: OwnedTab): boolean {
    try {
      const url = tab.pendingUrl ?? tab.url ?? "";
      return tab.id === record.tabId && lectureId(url) === record.videoId;
    } catch {
      return false;
    }
  }

  async recover(): Promise<void> {
    return this.serialize(async () => {
      const stored = await chrome.storage.local.get(storageKey);
      const records = recordsSchema.catch([]).parse(stored[storageKey]);
      const tabs = await chrome.tabs.query({
        url: "https://www.youtube.com/*",
      });
      this.records = records;
      const recovered: OwnedTab[] = [];
      let ownershipUncertain = false;
      for (const record of records) {
        let matched = false;
        let hasCandidate = false;
        for (const tab of tabs) {
          if (tab.id === undefined || recovered.some((r) => r.tabId === tab.id))
            continue;
          try {
            if (lectureId(tab.url ?? "") !== record.videoId) continue;
            hasCandidate = true;
            const result = await chrome.scripting.executeScript({
              target: { tabId: tab.id },
              func: (key: string) => sessionStorage.getItem(key),
              args: [markerKey],
            });
            if (result[0]?.result !== record.marker) continue;
            recovered.push({ ...record, tabId: tab.id });
            matched = true;
            break;
          } catch {
            // A restored/discarded document may not yet permit marker inspection.
          }
        }
        if (hasCandidate && !matched) ownershipUncertain = true;
      }
      if (ownershipUncertain) {
        // Preserve all evidence. Never turn a temporary inspection failure into a
        // replacement tab/group, or treat a same-video user tab as owned.
        throw new Error(
          "Worker tab ownership could not be verified after restart. Open the retained lecture tabs, then start workers again.",
        );
      }
      this.records = recovered;
      await this.save();
      for (const record of [...this.records]) {
        if (record.closing) await this.close(record);
      }
      for (const record of this.records) await this.group(record);
    });
  }

  private async group(record: OwnedTab): Promise<void> {
    const tabs = await chrome.tabs.query({});
    const owned = tabs.filter((tab) =>
      this.records.some((r) => this.matches(tab, r)),
    );
    const grouped = owned.find(
      (tab) =>
        tab.groupId !== undefined &&
        tab.groupId >= 0 &&
        tabs
          .filter((member) => member.groupId === tab.groupId)
          .every((member) => owned.includes(member)),
    );
    const tabIds = owned.flatMap((tab) =>
      tab.id === undefined ? [] : [tab.id],
    );
    if (!tabIds.includes(record.tabId))
      throw new Error("Worker tab no longer belongs to its lecture");
    const existingGroup = grouped?.groupId;
    const membersToMove =
      existingGroup === undefined
        ? tabIds
        : owned
            .filter((tab) => tab.groupId !== existingGroup)
            .map((tab) => tab.id!);
    // Regrouping an unchanged tab can expand a collapsed Chrome group.
    if (existingGroup !== undefined && membersToMove.length === 0) return;
    const wasCollapsed =
      existingGroup === undefined
        ? false
        : (await chrome.tabGroups.get(existingGroup)).collapsed;
    const groupId = await chrome.tabs.group({
      tabIds: [membersToMove[0], ...membersToMove.slice(1)],
      ...(existingGroup === undefined ? {} : { groupId: existingGroup }),
    });
    await chrome.tabGroups.update(groupId, {
      title: "Lecture Capture",
      color: "blue",
      ...(wasCollapsed ? { collapsed: true } : {}),
    });
  }

  async open(
    jobId: string,
    videoId: string,
    assignment?: { workerId: string; generation: number },
  ): Promise<number> {
    return this.serialize(async () => {
      const tabs = await chrome.tabs.query({
        url: "https://www.youtube.com/*",
      });
      let record = this.records.find(
        (r) =>
          r.jobId === jobId &&
          !r.closing &&
          tabs.some((tab) => tab.id === r.tabId && this.matches(tab, r)),
      );
      if (!record) {
        const marker = crypto.randomUUID();
        const window = await chrome.windows.getLastFocused({
          windowTypes: ["normal"],
        });
        if (window.id === undefined)
          throw new Error(
            "Open a regular Chrome window before starting workers",
          );
        const tab = await chrome.tabs.create({
          windowId: window.id,
          url: `https://www.youtube.com/watch?v=${videoId}`,
          active: false,
        });
        if (tab.id === undefined)
          throw new Error("Failed to open worker capture tab");
        record = {
          tabId: tab.id,
          videoId,
          jobId,
          marker,
          closing: false,
          retained: false,
        };
        this.records.push(record);
        await this.save();
      }
      Object.assign(record, assignment, { retained: false });
      await this.save();
      await chrome.tabs.update(record.tabId, {
        autoDiscardable: false,
        muted: true,
      });
      await this.group(record);
      await waitForTabComplete(record.tabId, videoId);
      await chrome.scripting.executeScript({
        target: { tabId: record.tabId },
        func: (key: string, marker: string, expectedVideo: string) => {
          if (
            location.origin !== "https://www.youtube.com" ||
            location.pathname !== "/watch" ||
            new URL(location.href).searchParams.get("v") !== expectedVideo
          )
            throw new Error("Worker document changed before initialization");
          sessionStorage.setItem(key, marker);
        },
        args: [markerKey, record.marker, videoId],
      });
      return record.tabId;
    });
  }

  private async close(record: OwnedTab): Promise<void> {
    const tabs = await chrome.tabs.query({ url: "https://www.youtube.com/*" });
    if (
      tabs.some((tab) => tab.id === record.tabId && this.matches(tab, record))
    ) {
      const proof = await chrome.scripting.executeScript({
        target: { tabId: record.tabId },
        func: (key: string) => sessionStorage.getItem(key),
        args: [markerKey],
      });
      if (proof[0]?.result !== record.marker)
        throw new Error(
          "Worker tab ownership could not be verified before closing",
        );
      record.closing = true;
      // Persist acknowledgement before removal so restart can finish an interrupted close.
      await this.save();
      await chrome.tabs.remove(record.tabId);
    }
    this.records = this.records.filter((r) => r !== record);
    await this.save();
  }

  async finish(jobId: string, completed: boolean): Promise<void> {
    return this.serialize(async () => {
      for (const record of [...this.records]) {
        if (record.jobId !== jobId) continue;
        if (completed) {
          await this.close(record);
          continue;
        }
        record.retained = true;
        await this.save();
        const tabs = await chrome.tabs.query({
          url: "https://www.youtube.com/*",
        });
        if (tabs.some((tab) => this.matches(tab, record))) {
          await chrome.tabs.update(record.tabId, { autoDiscardable: true });
        }
      }
    });
  }

  async reconcileRetained(
    status: (
      jobId: string,
      workerId: string,
      generation: number,
    ) => Promise<string>,
  ): Promise<void> {
    return this.serialize(async () => {
      for (const record of [...this.records]) {
        if (!record.retained || !record.workerId || !record.generation)
          continue;
        const state = await status(
          record.jobId,
          record.workerId,
          record.generation,
        );
        if (shouldCloseWorkerTab(state)) await this.close(record);
      }
    });
  }

  async closeAll(): Promise<void> {
    return this.serialize(async () => {
      for (const record of [...this.records]) await this.close(record);
    });
  }

  forget(tabId: number): Promise<void> {
    return this.serialize(async () => {
      this.records = this.records.filter((r) => r.tabId !== tabId);
      await this.save();
    });
  }
}
