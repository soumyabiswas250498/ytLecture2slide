import { expect, test } from "@playwright/test";
import { createHash, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const csrf = { "X-CSRF-Protection": "1" };
test("stream UI lifecycle through fixture upload, native processing, artifacts and session expiry", async ({
  page,
}, testInfo) => {
  await page.goto("/settings");
  await page
    .getByLabel("Administrator Token")
    .fill("phase82e-isolated-test-admin-token-32chars");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await expect(
    page.getByText("Maximum backend processing jobs", { exact: true }),
  ).toBeVisible();
  await page.goto("/videos");
  await page
    .getByRole("searchbox", { name: "Search videos by title" })
    .fill("Phase 9.5 stream fixture");
  await expect(
    page.getByRole("checkbox", {
      name: "Select Phase 9.5 stream fixture",
      exact: true,
    }),
  ).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Queue stream processing", exact: true }),
  ).toHaveCount(1);
  await page
    .getByRole("button", { name: "Queue stream processing", exact: true })
    .click();
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(
              "/api/v1/stream/dashboard/jobs?search=Phase%209.5%20stream%20fixture",
            )
          ).json()
        ).total,
    )
    .toBe(1);
  const response = await page.request.get(
    "/api/v1/stream/dashboard/jobs?search=Phase%209.5%20stream%20fixture",
  );
  const job = (await response.json()).items[0] as { id: string };
  expect(job.id).toBeTruthy();
  await page
    .getByRole("button", { name: "View details for Phase 9.5 stream fixture" })
    .click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  const box = await dialog.boundingBox();
  const viewport = page.viewportSize()!;
  expect(Math.abs(box!.x + box!.width / 2 - viewport.width / 2)).toBeLessThan(
    2,
  );
  expect(Math.abs(box!.y + box!.height / 2 - viewport.height / 2)).toBeLessThan(
    2,
  );
  await page.keyboard.press("Escape");
  await page.goto("/jobs");
  await page
    .getByRole("textbox", { name: "Search capture jobs" })
    .fill("Phase 9.5 stream fixture");
  await page.getByRole("button", { name: "Pause job", exact: true }).click();
  await page.getByRole("button", { name: "Resume job", exact: true }).click();
  const secret = randomUUID() + randomUUID();
  const installation = randomUUID();
  const pairing = await page.request.post("/api/v1/capture/pairing/requests", {
    headers: csrf,
    data: {
      installation_id: installation,
      secret,
      label: "Phase 9.5 isolated fixture",
    },
  });
  const requestId = (await pairing.json()).request_id as string;
  expect(
    (
      await page.request.post(
        `/api/v1/capture/admin/pairing/requests/${requestId}/approve`,
        { headers: csrf },
      )
    ).ok(),
  ).toBeTruthy();
  const token = (
    await (
      await page.request.post(
        `/api/v1/capture/pairing/requests/${requestId}/poll`,
        { headers: csrf, data: { secret } },
      )
    ).json()
  ).token as string;
  const auth = { Authorization: `Bearer ${token}` };
  expect(
    (
      await page.request.post("/api/v1/capture/workers/register", {
        headers: auth,
        data: { worker_id: "fixture-stream" },
      })
    ).ok(),
  ).toBeTruthy();
  const claim = await page.request.post(
    "/api/v1/stream/workers/fixture-stream/claim",
    { headers: auth },
  );
  const assigned = (await claim.json()).job as {
    id: string;
    assignment_generation: number;
  };
  expect(assigned.id).toBe(job.id);
  const folder = mkdtempSync(join(tmpdir(), "phase95-authorized-media-"));
  try {
    const path = join(folder, "synthetic.mp4");
    execFileSync(process.env.FFMPEG_PATH ?? "ffmpeg", [
      "-v",
      "error",
      "-f",
      "lavfi",
      "-i",
      "color=c=blue:s=160x90:r=1:d=120",
      "-c:v",
      "libx264",
      "-threads",
      "1",
      "-pix_fmt",
      "yuv420p",
      path,
    ]);
    const media = readFileSync(path);
    const reportUrl = `/api/v1/stream/workers/fixture-stream/jobs/${job.id}/reports`;
    expect(
      (
        await page.request.post(reportUrl, {
          headers: auth,
          data: {
            assignment_generation: assigned.assignment_generation,
            progress: {
              stage: "downloading",
              download: {
                bytes: media.length,
                total_bytes: media.length,
                bytes_per_second: 1024,
              },
              stage_elapsed_seconds: 60,
              overall_elapsed_seconds: 60,
            },
          },
        })
      ).ok(),
    ).toBeTruthy();
    await page.reload();
    await page
      .getByRole("textbox", { name: "Search capture jobs" })
      .fill("Phase 9.5 stream fixture");
    await expect(page.getByText(/100.0%/).first()).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("stream-download.png"),
      fullPage: true,
    });
    expect(
      (
        await page.request.post(reportUrl, {
          headers: auth,
          data: {
            assignment_generation: assigned.assignment_generation,
            result: "download_complete",
            retained_media_id: "synthetic-authorized-fixture",
          },
        })
      ).ok(),
    ).toBeTruthy();
    expect(
      (
        await page.request.post(reportUrl, {
          headers: auth,
          data: {
            assignment_generation: assigned.assignment_generation,
            progress: {
              stage: "uploading",
              download: { bytes: media.length, total_bytes: media.length },
              upload: { bytes: 0, total_bytes: media.length },
              stage_elapsed_seconds: 0,
              overall_elapsed_seconds: 60,
            },
          },
        })
      ).ok(),
    ).toBeTruthy();
    await page.reload();
    await page
      .getByRole("textbox", { name: "Search capture jobs" })
      .fill("Phase 9.5 stream fixture");
    await expect(
      page.getByRole("progressbar", { name: "uploading progress" }).first(),
    ).toBeVisible();
    const params = new URLSearchParams({
      assignment_generation: String(assigned.assignment_generation),
      size: String(media.length),
      sha256: createHash("sha256").update(media).digest("hex"),
    });
    const uploaded = await page.request.put(
      `/api/v1/stream/workers/fixture-stream/jobs/${job.id}/media?${params}`,
      {
        headers: { ...auth, "Content-Type": "application/octet-stream" },
        data: media,
      },
    );
    expect(uploaded.ok(), await uploaded.text()).toBeTruthy();
    await expect
      .poll(
        async () =>
          (
            await (
              await page.request.get(`/api/v1/stream/jobs/${job.id}`)
            ).json()
          ).status,
        { timeout: 60000 },
      )
      .toBe("completed");
    await page.reload();
    await page
      .getByRole("textbox", { name: "Search capture jobs" })
      .fill("Phase 9.5 stream fixture");
    await page
      .getByRole("button", { name: "Preview screenshots", exact: true })
      .click();
    await expect(
      page.getByRole("img", { name: "Screenshot at 00:00:00" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Last", exact: true }).click();
    await expect(
      page.getByRole("img", { name: "Screenshot at 00:01:00" }),
    ).toBeVisible();
    await page.screenshot({
      path: testInfo.outputPath("stream-screenshot.png"),
      fullPage: true,
    });
    await page.keyboard.press("Escape");
    await page
      .getByRole("button", { name: "Regenerate PDF", exact: true })
      .click();
    await expect
      .poll(
        async () =>
          (
            await (
              await page.request.get(`/api/v1/stream/jobs/${job.id}`)
            ).json()
          ).status,
      )
      .toBe("completed");
    await page.goto("/library");
    await page
      .getByRole("button", {
        name: "Preview Phase 9.5 stream fixture",
        exact: true,
      })
      .click();
    await expect(
      page.getByTitle("PDF preview for Phase 9.5 stream fixture"),
    ).toHaveAttribute("src", new RegExp(job.id));
    await page.keyboard.press("Escape");
    for (const path of ["/videos", "/jobs", "/library", "/settings"]) {
      await page.setViewportSize({ width: 375, height: 812 });
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= innerWidth,
        ),
      ).toBe(true);
      await page.screenshot({
        path: testInfo.outputPath(`${path.slice(1)}-mobile.png`),
        fullPage: true,
      });
    }
    await page.request.delete("/api/v1/capture/admin/session", {
      headers: csrf,
    });
    await page.goto("/jobs");
    await expect(page.getByText(/Sign in once/)).toBeVisible();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
