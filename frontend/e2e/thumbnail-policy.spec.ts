import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";

test("production CSP permits YouTube thumbnails and blocks unrelated image hosts", async ({
  page,
}) => {
  const nginxConfig = readFileSync(
    new URL("../nginx.conf", import.meta.url),
    "utf8",
  );
  const policy = nginxConfig.match(
    /add_header Content-Security-Policy "([^"]+)" always;/,
  )?.[1];
  expect(policy).toBeTruthy();
  if (!policy)
    throw new Error("Nginx Content-Security-Policy header is missing");

  const hosts = ["i.ytimg.com", "img.youtube.com", "unrelated.example"];
  const requestedHosts: string[] = [];
  const pixel = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aM1sAAAAASUVORK5CYII=",
    "base64",
  );
  await page.route("https://**/*", async (route) => {
    requestedHosts.push(new URL(route.request().url()).hostname);
    await route.fulfill({ contentType: "image/png", body: pixel });
  });
  await page.route("**/__thumbnail-policy", async (route) => {
    await route.fulfill({
      contentType: "text/html",
      headers: { "Content-Security-Policy": policy },
      body: hosts
        .map(
          (host) => `<img alt="${host}" src="https://${host}/thumbnail.png">`,
        )
        .join(""),
    });
  });

  await page.goto("/__thumbnail-policy");
  for (const host of hosts.slice(0, 2)) {
    await expect(page.getByAltText(host)).toHaveJSProperty("naturalWidth", 1);
    expect(requestedHosts).toContain(host);
  }
  await expect(page.getByAltText("unrelated.example")).toHaveJSProperty(
    "naturalWidth",
    0,
  );
  expect(requestedHosts).not.toContain("unrelated.example");
});
