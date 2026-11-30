import type { QueueItem, QueueState } from "./types.js";

const STORAGE_KEY = "yt_stream_poc_queue_state";

export const DEFAULT_STATE: QueueState = {
  items: [],
  isRunning: false,
  activeItemId: null,
  activeTabId: null,
};

export async function loadQueueState(): Promise<QueueState> {
  const result = await chrome.storage.local.get(STORAGE_KEY);
  const stored = result[STORAGE_KEY] as QueueState | undefined;
  if (!stored || !Array.isArray(stored.items)) {
    return { ...DEFAULT_STATE };
  }
  return stored;
}

export async function saveQueueState(state: QueueState): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEY]: state });
}

export function updateItemInState(
  state: QueueState,
  itemId: string,
  patch: Partial<QueueItem>
): QueueState {
  return {
    ...state,
    items: state.items.map((item) =>
      item.id === itemId ? { ...item, ...patch } : item
    ),
  };
}
