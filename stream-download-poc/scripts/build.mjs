import { cpSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "dist");
mkdirSync(resolve(dist, "rules"), { recursive: true });

await build({
  entryPoints: [
    resolve(root, "src/background.ts"),
    resolve(root, "src/offscreen.ts"),
    resolve(root, "src/popup.ts"),
    resolve(root, "src/mute-iframe.ts"),
  ],
  outdir: dist,
  bundle: true,
  format: "esm",
  target: "es2022",
  platform: "browser",
  sourcemap: false,
});

for (const file of ["manifest.json", "popup.html", "popup.css", "offscreen.html"]) {
  cpSync(resolve(root, "src", file), resolve(dist, file));
}

cpSync(
  resolve(root, "src/rules/strip-youtube-frame-headers.json"),
  resolve(dist, "rules/strip-youtube-frame-headers.json")
);
