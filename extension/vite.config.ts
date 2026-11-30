import { defineConfig } from "vite";
import { isPrivateLanHost } from "./src/contracts";

const allowLanHttp = process.env.CAPTURE_ALLOW_LAN_HTTP === "true";

const backendOrigin = new URL(
  process.env.CAPTURE_BACKEND_ORIGIN ?? "http://127.0.0.1:8080",
);
const dashboardOrigin = new URL(
  process.env.CAPTURE_DASHBOARD_ORIGIN ?? backendOrigin.origin,
);
for (const origin of [backendOrigin, dashboardOrigin]) {
  if (
    origin.pathname !== "/" ||
    origin.search ||
    origin.hash ||
    origin.username ||
    origin.password ||
    !(
      origin.protocol === "https:" ||
      (origin.protocol === "http:" &&
        (["localhost", "127.0.0.1"].includes(origin.hostname) ||
          (allowLanHttp && isPrivateLanHost(origin.hostname))))
    )
  ) {
    throw new Error(
      "CAPTURE_BACKEND_ORIGIN and CAPTURE_DASHBOARD_ORIGIN must be HTTPS or loopback HTTP origins",
    );
  }
}

export default defineConfig({
  plugins: [
    {
      name: "capture-manifest",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "manifest.json",
          source: JSON.stringify(
            {
              manifest_version: 3,
              name: "Lecture stream workers",
              version: "0.3.0",
              minimum_chrome_version: "120",
              permissions: [
                "scripting",
                "storage",
                "tabs",
                "tabGroups",
                "offscreen",
                "webRequest",
                "declarativeNetRequest",
                "alarms",
              ],
              host_permissions: [
                ...new Set([
                  `${backendOrigin.protocol}//${backendOrigin.hostname}/*`,
                  "http://127.0.0.1/*",
                  "http://localhost/*",
                  "https://www.youtube.com/*",
                  "https://*.googlevideo.com/*",
                ]),
              ],
              optional_host_permissions: [
                "https://*/*",
                ...(allowLanHttp ? ["http://*/*"] : []),
              ],
              declarative_net_request: {
                rule_resources: [
                  {
                    id: "strip_youtube_frame_headers",
                    enabled: true,
                    path: "rules/strip-youtube-frame-headers.json",
                  },
                ],
              },
              background: { service_worker: "worker.js", type: "module" },
              content_scripts: [
                {
                  matches: ["https://www.youtube.com/watch*"],
                  js: ["mute-iframe.js"],
                  all_frames: true,
                  run_at: "document_start",
                },
              ],
              action: { default_popup: "popup.html" },
              content_security_policy: {
                extension_pages: `script-src 'self'; object-src 'self'; connect-src 'self' http://127.0.0.1:* http://localhost:* ${backendOrigin.origin} https://*`,
              },
            },
            null,
            2,
          ),
        });
      },
    },
  ],
  define: {
    __ALLOW_LAN_HTTP__: JSON.stringify(allowLanHttp),
    __BACKEND_ORIGIN__: JSON.stringify(backendOrigin.origin),
    __DASHBOARD_ORIGIN__: JSON.stringify(dashboardOrigin.origin),
  },
  build: {
    rollupOptions: {
      input: {
        popup: "popup.html",
        worker: "src/stream-background.ts",
        offscreen: "offscreen.html",
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
      },
    },
  },
});
