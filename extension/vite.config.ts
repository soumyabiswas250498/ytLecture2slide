import { defineConfig } from "vite";

const backendOrigin = new URL(
  process.env.CAPTURE_BACKEND_ORIGIN ?? "http://127.0.0.1:8000",
);
if (
  backendOrigin.pathname !== "/" ||
  backendOrigin.search ||
  backendOrigin.hash ||
  backendOrigin.username ||
  backendOrigin.password ||
  !(
    backendOrigin.protocol === "https:" ||
    (backendOrigin.protocol === "http:" &&
      ["localhost", "127.0.0.1"].includes(backendOrigin.hostname))
  )
) {
  throw new Error(
    "CAPTURE_BACKEND_ORIGIN must be an HTTPS origin or loopback HTTP origin",
  );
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
              name: "Lecture frame capture POC",
              version: "0.1.0",
              minimum_chrome_version: "116",
              permissions: [
                "activeTab",
                "scripting",
                "storage",
                "offscreen",
                "alarms",
              ],
              host_permissions: [`${backendOrigin.origin}/*`],
              background: { service_worker: "worker.js", type: "module" },
              action: { default_popup: "popup.html" },
              content_security_policy: {
                extension_pages: `script-src 'self'; object-src 'self'; connect-src 'self' ${backendOrigin.origin}`,
              },
            },
            null,
            2,
          ),
        });
      },
    },
  ],
  define: { __BACKEND_ORIGIN__: JSON.stringify(backendOrigin.origin) },
  build: {
    rollupOptions: {
      input: {
        popup: "popup.html",
        offscreen: "offscreen.html",
        worker: "src/worker.ts",
      },
      output: {
        entryFileNames: "[name].js",
        chunkFileNames: "chunks/[name]-[hash].js",
      },
    },
  },
});
