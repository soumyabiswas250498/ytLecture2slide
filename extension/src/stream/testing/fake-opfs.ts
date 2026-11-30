import { vi } from "vitest";
import type { TemporaryDirectory, TemporaryFile } from "../opfs";
/** Models close/abort visibility, with controllable I/O failures and slow writes. */
export function fakeOpfs() {
  const files = new Map<string, File>();
  const openWriters = new Set<string>();
  const write = vi.fn(async (bytes: Uint8Array<ArrayBuffer>): Promise<void> => {
    void bytes;
  });
  const close = vi.fn(async (): Promise<void> => {});
  const abort = vi.fn(async (): Promise<void> => {});
  const read = vi.fn(async (): Promise<void> => {});
  const remove = vi.fn(async (name: string) => {
    files.delete(name);
  });
  const directory: TemporaryDirectory = {
    async create(name): Promise<TemporaryFile> {
      files.set(name, new File([], name, { lastModified: 1 }));
      openWriters.add(name);
      const chunks: BlobPart[] = [];
      return {
        writer: {
          async write(bytes) {
            await write(bytes);
            chunks.push(bytes.slice());
          },
          async close() {
            await close();
            files.set(name, new File(chunks, name, { lastModified: 2 }));
            chunks.length = 0;
            openWriters.delete(name);
          },
          async abort() {
            await abort();
            chunks.length = 0;
            openWriters.delete(name);
          },
        },
        async getFile() {
          await read();
          const file = files.get(name);
          if (!file) throw new DOMException("Missing", "NotFoundError");
          return file;
        },
      };
    },
    remove,
  };
  const open = vi.fn(async () => {
    files.clear();
    return directory;
  });
  return {
    open,
    directory,
    files,
    openWriters,
    write,
    close,
    abort,
    read,
    remove,
  };
}
