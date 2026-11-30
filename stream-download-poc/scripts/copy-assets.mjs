import { cpSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "dist");
mkdirSync(dist, { recursive: true });

for (const file of ["manifest.json", "popup.html", "popup.css"]) {
  cpSync(resolve(root, "src", file), resolve(dist, file));
}
