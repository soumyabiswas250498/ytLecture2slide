/** Browser filesystem boundary. Only this module touches the extension's OPFS directory. */
export const STAGING_DIRECTORY = "lecture-video-staging";
export const WRITE_SLICE_BYTES = 1024 * 1024;
export interface TemporaryWriter {
  write(bytes: Uint8Array<ArrayBuffer>): Promise<void>;
  close(): Promise<void>;
  abort(): Promise<void>;
}
export interface TemporaryFile {
  writer: TemporaryWriter;
  getFile(): Promise<File>;
}
export interface TemporaryDirectory {
  create(name: string): Promise<TemporaryFile>;
  remove(name: string): Promise<void>;
}
export type OpenTemporaryDirectory = () => Promise<TemporaryDirectory>;

export const openTemporaryDirectory: OpenTemporaryDirectory = async () => {
  if (!globalThis.navigator?.storage?.getDirectory)
    throw new Error("storage_unavailable");
  const root = await navigator.storage.getDirectory();
  // Cold offscreen startup owns no live files. Never clear other extension storage.
  try {
    await root.removeEntry(STAGING_DIRECTORY, { recursive: true });
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "NotFoundError"))
      throw error;
  }
  const directory = await root.getDirectoryHandle(STAGING_DIRECTORY, {
    create: true,
  });
  return {
    async create(name) {
      const handle = await directory.getFileHandle(name, { create: true });
      const writer = await handle.createWritable();
      return {
        writer: {
          write: (bytes) => writer.write(bytes),
          close: () => writer.close(),
          abort: () => writer.abort(),
        },
        getFile: () => handle.getFile(),
      };
    },
    async remove(name) {
      try {
        await directory.removeEntry(name);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "NotFoundError"))
          throw error;
      }
    },
  };
};
