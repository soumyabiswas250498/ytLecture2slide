import { z } from "zod";
export function workerPreference(value: unknown): number {
  return z.number().int().min(1).max(4).catch(1).parse(value);
}
export async function getWorkerPreference(): Promise<number> {
  return workerPreference(
    (await chrome.storage.local.get("selectedWorkers")).selectedWorkers,
  );
}
export async function saveWorkerPreference(value: unknown): Promise<number> {
  const selectedWorkers = workerPreference(value);
  await chrome.storage.local.set({ selectedWorkers });
  return selectedWorkers;
}
