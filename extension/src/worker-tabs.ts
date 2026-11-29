import { z } from "zod";
import { lectureId } from "./contracts";

const recordsSchema = z.array(
  z.object({
    tabId: z.number().int(),
    jobId: z.string(),
    videoId: z.string(),
    marker: z.string().uuid(),
    closing: z.boolean().default(false),
  }),
);
type OwnedTab = z.infer<typeof recordsSchema>[number];
const storageKey = "captureWorkerTabs";
const markerKey = "lecture_capture_worker";

async function waitForTabComplete(tabId: number): Promise<void> {
  const current = await chrome.tabs.get(tabId);
  if (current.status === "complete") return;
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => {
      chrome.tabs.onUpdated.removeListener(onUpdated);
      reject(new Error("Lecture tab load timed out"));
    }, 30000);
    const onUpdated = (
      updatedId: number,
      change: { status?: string },
    ): void => {
      if (updatedId === tabId && change.status === "complete") {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        resolve();
      }
    };
    chrome.tabs.onUpdated.addListener(onUpdated);
    // Close the race between the first status read and listener registration.
    void chrome.tabs.get(tabId).then(
      (tab) => {
        if (tab.status === "complete") onUpdated(tabId, { status: "complete" });
      },
      () => {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(onUpdated);
        reject(new Error("Worker tab closed while loading"));
      },
    );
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

  async open(jobId: string, videoId: string): Promise<number> {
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
        const tab = await chrome.tabs.create({
          url: `https://www.youtube.com/watch?v=${videoId}`,
          active: false,
        });
        if (tab.id === undefined)
          throw new Error("Failed to open worker capture tab");
        record = { tabId: tab.id, videoId, jobId, marker, closing: false };
        this.records.push(record);
        await this.save();
      }
      await chrome.tabs.update(record.tabId, {
        autoDiscardable: false,
        muted: true,
      });
      await this.group(record);
      await waitForTabComplete(record.tabId);
      await chrome.scripting.executeScript({
        target: { tabId: record.tabId },
        func: (key: string, marker: string) =>
          sessionStorage.setItem(key, marker),
        args: [markerKey, record.marker],
      });
      return record.tabId;
    });
  }

  private async close(record: OwnedTab): Promise<void> {
    const tabs = await chrome.tabs.query({ url: "https://www.youtube.com/*" });
    if (
      tabs.some((tab) => tab.id === record.tabId && this.matches(tab, record))
    ) {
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
        const tabs = await chrome.tabs.query({
          url: "https://www.youtube.com/*",
        });
        if (tabs.some((tab) => this.matches(tab, record))) {
          await chrome.tabs.update(record.tabId, { autoDiscardable: true });
        }
      }
    });
  }

  forget(tabId: number): Promise<void> {
    return this.serialize(async () => {
      this.records = this.records.filter((r) => r.tabId !== tabId);
      await this.save();
    });
  }
}
