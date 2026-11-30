// Synthetic Node Blob evaluation; Chrome/SABR process measurements require live testing.
import { readFile } from "node:fs/promises";
import ts from "typescript";
const source = await readFile(
  new URL("../src/stream/retention.ts", import.meta.url),
  "utf8",
);
const compiled = ts.transpileModule(
  source.replace(
    'import { trace } from "./trace";',
    "const trace = () => undefined;",
  ),
  {
    compilerOptions: {
      target: ts.ScriptTarget.ES2022,
      module: ts.ModuleKind.ES2022,
    },
  },
).outputText;
const { RetainedMedia } = await import(
  `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`
);
const MiB = 1024 * 1024;
const store = new RetainedMedia(64 * MiB);
global.gc?.();
const rssBefore = process.memoryUsage().rss;
let peak = rssBefore;
const tokens = [];
for (let worker = 0; worker < 4; worker++) {
  const key = `worker-${worker}`;
  const chunks = [];
  for (let chunk = 0; chunk < 16; chunk++) {
    const bytes = new Uint8Array(MiB).fill(worker + 1);
    store.reserve(key, bytes.byteLength);
    chunks.push(bytes);
  }
  const blob = new Blob(chunks, { type: "video/mp4" });
  chunks.length = 0;
  tokens.push(store.retain(key, "synthetic-installation", key, blob));
  peak = Math.max(peak, process.memoryUsage().rss);
}
let bounded = false;
try {
  store.reserve("overflow", 1);
} catch (error) {
  bounded = error.message === "retention_limit";
}
console.log(
  JSON.stringify({
    workers: 4,
    logicalMiB: store.bytes / MiB,
    rssBeforeMiB: rssBefore / MiB,
    sampledPeakRssMiB: peak / MiB,
    overflowRejected: bounded,
  }),
);
for (const token of tokens) store.discard(token);
if (!bounded || store.bytes !== 0)
  throw new Error("Retention budget/cleanup verification failed");
console.log(JSON.stringify({ logicalBytesAfterCleanup: store.bytes }));
