import type { PendingFrame } from "./contracts";

async function database(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("lecture-capture-poc", 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore("frames", {
        keyPath: "key",
      });
      store.createIndex("jobId", "jobId");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
export async function persistFrame(frame: PendingFrame): Promise<void> {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("frames", "readwrite");
      tx.objectStore("frames").put(frame);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
export async function pendingFrames(jobId: string): Promise<PendingFrame[]> {
  const db = await database();
  try {
    return await new Promise((resolve, reject) => {
      const request = db
        .transaction("frames")
        .objectStore("frames")
        .index("jobId")
        .getAll(jobId);
      request.onsuccess = () =>
        resolve(
          (request.result as PendingFrame[]).filter((f) => f.jobId === jobId),
        );
      request.onerror = () => reject(request.error);
    });
  } finally {
    db.close();
  }
}
export async function deleteFrame(key: string): Promise<void> {
  const db = await database();
  try {
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("frames", "readwrite");
      tx.objectStore("frames").delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
