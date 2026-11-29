import { defineConfig } from "vite";

const backendOrigin = new URL(
  process.env.CAPTURE_BACKEND_ORIGIN ?? "http://127.0.0.1:8000",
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
        ["localhost", "127.0.0.1"].includes(origin.hostname))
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
              name: "Lecture frame capture",
              version: "0.2.0",
              minimum_chrome_version: "116",
              permissions: ["scripting", "storage", "tabs", "tabGroups"],
              host_permissions: [
                "http://127.0.0.1/*",
                "http://localhost/*",
                "https://www.youtube.com/*",
              ],
              optional_host_permissions: ["https://*/*"],
              background: { service_worker: "worker.js", type: "module" },
              action: { default_popup: "popup.html" },
              content_security_policy: {
                extension_pages:
                  "script-src 'self'; object-src 'self'; connect-src 'self' http://127.0.0.1:* http://localhost:* https://*",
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
    __BACKEND_ORIGIN__: JSON.stringify(backendOrigin.origin),
    __DASHBOARD_ORIGIN__: JSON.stringify(dashboardOrigin.origin),
  },
  build: {
    rollupOptions: {
      input: {
        popup: "popup.html",
        worker: "src/worker.ts",
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
      },
    },
  },
});
