import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";

const csrf = { "X-CSRF-Protection": "1" };
test("capture dashboard queue, intervention, screenshots, unified PDF preview and downloads", async ({
  page,
}, testInfo) => {
  await page.goto("/settings");
  await page
    .getByLabel("Administrator Token")
    .fill("phase82e-isolated-test-admin-token-32chars");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  await page.goto("/videos");
  await page
    .getByRole("searchbox", { name: "Search videos by title" })
    .fill("Phase 8.2E capture fixture");
  await page
    .getByRole("checkbox", {
      name: "Select Phase 8.2E capture fixture",
      exact: true,
    })
    .check();
  await page
    .getByRole("button", { name: "Queue selected", exact: true })
    .click();
  await expect(page.getByText(/1 queued;/)).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("videos.png"),
    fullPage: true,
  });
  // The primary UI queues stream jobs; seed Canvas explicitly for compatibility coverage.
  const streamResponse = await page.request.get(
    "/api/v1/stream/dashboard/jobs?search=Phase%208.2E%20capture%20fixture",
  );
  const streamJob = (await streamResponse.json()).items[0] as { id: string };
  expect(
    (
      await page.request.post(`/api/v1/stream/jobs/${streamJob.id}/cancel`, {
        headers: csrf,
      })
    ).ok(),
  ).toBeTruthy();
  expect(
    (
      await page.request.post("/api/v1/capture/jobs", {
        headers: csrf,
        data: {
          videos: [
            {
              youtube_video_id: "e2eclip0001",
              title: "Phase 8.2E capture fixture",
              duration: 120,
            },
          ],
        },
      })
    ).ok(),
  ).toBeTruthy();
  const response = await page.request.get(
    "/api/v1/capture/dashboard/jobs?search=Phase%208.2E%20capture%20fixture",
  );
  const job = (await response.json()).items[0] as {
    id: string;
    timestamps: number[];
  };
  await page.goto("/jobs");
  await page
    .getByRole("button", { name: "Legacy history", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Search capture jobs" })
    .fill("Phase 8.2E capture fixture");
  await page
    .getByRole("button", { name: "Pause capture", exact: true })
    .click();
  await expect(
    page.getByRole("button", { name: "Resume capture", exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Resume capture", exact: true })
    .click();
  const secret = randomUUID() + randomUUID();
  const pairing = await page.request.post("/api/v1/capture/pairing/requests", {
    data: {
      installation_id: randomUUID(),
      secret,
      label: "E2E HTTP capture worker",
    },
    headers: csrf,
  });
  const requestId = (await pairing.json()).request_id as string;
  await page.goto("/settings");
  await page.getByRole("button", { name: "Approve", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Approve", exact: true }),
  ).toHaveCount(0);
  const poll = await page.request.post(
    `/api/v1/capture/pairing/requests/${requestId}/poll`,
    { data: { secret }, headers: csrf },
  );
  const token = (await poll.json()).token as string;
  const workerAuth = { Authorization: `Bearer ${token}` };
  for (let index = 1; index <= 4; index++)
    expect(
      (
        await page.request.post("/api/v1/capture/workers/register", {
          data: { worker_id: `worker-${index}` },
          headers: workerAuth,
        })
      ).ok(),
    ).toBeTruthy();
  const claim = await page.request.post(
    "/api/v1/capture/workers/worker-1/claim",
    { data: {}, headers: workerAuth },
  );
  const assignment = (await claim.json()).assignment_generation as number;
  const jpeg = execFileSync("../backend/.venv/bin/python", [
    "-c",
    "import pymupdf,sys; p=pymupdf.Pixmap(pymupdf.csRGB,(0,0,854,480),False); p.set_rect(p.irect,(30,60,100)); sys.stdout.buffer.write(p.tobytes('jpeg',jpg_quality=85))",
  ]);
  async function upload(timestamp: number, generation: number) {
    const params = new URLSearchParams({
      timestamp: String(timestamp),
      actual_time: String(timestamp),
      width: "854",
      height: "480",
      seek_ms: "1",
      capture_ms: "1",
      assignment_generation: String(generation),
    });
    const result = await page.request.put(
      `/api/v1/capture/workers/worker-1/jobs/${job.id}/screenshots?${params}`,
      { data: jpeg, headers: { ...workerAuth, "Content-Type": "image/jpeg" } },
    );
    expect(result.ok(), await result.text()).toBeTruthy();
  }
  await upload(0, assignment);
  const failure = await page.request.post(
    `/api/v1/capture/workers/worker-1/jobs/${job.id}/failures`,
    {
      data: {
        assignment_generation: assignment,
        timestamp: 60,
        reason: "auth_required",
        message:
          "YouTube authentication required — resolve in Chrome, then resume.",
      },
      headers: workerAuth,
    },
  );
  expect(failure.ok(), await failure.text()).toBeTruthy();
  await page.goto("/jobs");
  await page
    .getByRole("button", { name: "Legacy history", exact: true })
    .click();
  await expect(
    page.getByText(/YouTube authentication required —/),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Preview screenshots", exact: true })
    .click();
  await expect(
    page.getByRole("img", { name: "Screenshot at 00:00:00" }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("screenshot-preview.png"),
    fullPage: true,
  });
  await page.keyboard.press("ArrowRight");
  await expect(page.getByText("Missing screenshot at 00:01:00.")).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("screenshots.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  await page
    .getByRole("button", {
      name: "Issue resolved — resume capture",
      exact: true,
    })
    .click();
  const resumed = await page.request.post(
    "/api/v1/capture/workers/worker-1/claim",
    { data: {}, headers: workerAuth },
  );
  const newGeneration = (await resumed.json()).assignment_generation as number;
  await upload(60, newGeneration);
  expect(
    (
      await page.request.post(
        `/api/v1/capture/workers/worker-1/jobs/${job.id}/complete?assignment_generation=${newGeneration}`,
        { data: {}, headers: workerAuth },
      )
    ).ok(),
  ).toBeTruthy();
  await expect
    .poll(
      async () =>
        (
          await (
            await page.request.get(`/api/v1/capture/jobs/${job.id}`)
          ).json()
        ).status,
      { timeout: 20000 },
    )
    .toBe("completed");
  await page.goto("/library");
  await expect(
    page.getByText("Phase 8.2E capture fixture", { exact: true }),
  ).toBeVisible({ timeout: 20000 });
  await page.screenshot({
    path: testInfo.outputPath("library.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", {
      name: "Preview Phase 8.2E capture fixture",
      exact: true,
    })
    .click();
  const iframe = page.getByTitle("PDF preview for Phase 8.2E capture fixture");
  await expect(iframe).toHaveAttribute(
    "src",
    new RegExp(`/capture/jobs/${job.id}/pdf`),
  );
  expect(
    (
      await page.request.get(`/api/v1/capture/jobs/${job.id}/pdf?preview=true`)
    ).headers()["content-type"],
  ).toBe("application/pdf");
  await page.getByRole("button", { name: "Close dialog", exact: true }).click();
  const download = page.waitForEvent("download");
  await page
    .getByRole("link", {
      name: "Download Phase 8.2E capture fixture",
      exact: true,
    })
    .click();
  expect((await download).suggestedFilename()).toContain(job.id);
  await page
    .getByRole("checkbox", {
      name: "Select Phase 8.2E capture fixture",
      exact: true,
    })
    .check();
  const zip = page.waitForEvent("download");
  await page
    .getByRole("button", { name: "Download ZIP (1)", exact: true })
    .click();
  expect((await zip).suggestedFilename()).toBe("lecture-slides.zip");
  await page.goto("/jobs");
  await page
    .getByRole("button", { name: "Legacy history", exact: true })
    .click();
  await page
    .getByRole("textbox", { name: "Search capture jobs" })
    .fill("Phase 8.2E capture fixture");
  await page
    .getByRole("button", { name: "Recapture lecture", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Queue new capture", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const recaptured = await page.request.get(
    "/api/v1/capture/dashboard/jobs?search=Phase%208.2E%20capture%20fixture",
  );
  const rerun = (await recaptured.json()).items[0] as {
    id: string;
    timestamps: number[];
  };
  expect(rerun.id).not.toBe(job.id);
  expect(rerun.timestamps).toEqual(job.timestamps);
  expect(
    (await (await page.request.get(`/api/v1/capture/jobs/${job.id}`)).json())
      .status,
  ).toBe("completed");
  expect(
    (
      await page.request.post(`/api/v1/capture/jobs/${rerun.id}/cancel`, {
        headers: csrf,
      })
    ).ok(),
  ).toBeTruthy();
  await page.goto("/settings");
  const storage = page.getByRole("region", { name: "Storage management" });
  await expect(
    storage.getByText(/Automatic deletion is disabled/),
  ).toBeVisible();
  await storage.getByRole("spinbutton").fill("0");
  await storage
    .getByRole("button", { name: "Save retention", exact: true })
    .click();
  await expect(storage.getByRole("status")).toContainText("Retention saved");
  await storage
    .getByRole("button", { name: "Dry run cleanup", exact: true })
    .click();
  await expect(storage.getByText(/Dry run: .* reclaimable/)).toBeVisible();
  const clean = storage.getByRole("button", {
    name: "Clean verified screenshots",
    exact: true,
  });
  await expect(clean).toBeDisabled();
  await storage.getByRole("checkbox").check();
  await clean.click();
  await expect(storage.getByText(/Removed 2 screenshots/)).toBeVisible();
  const recovered = await page.request.get(
    `/api/v1/capture/jobs/${job.id}/screenshots/0`,
  );
  expect(recovered.ok()).toBeTruthy();
  expect(await recovered.body()).toEqual(jpeg);
  const regenerate = await page.request.post(
    `/api/v1/capture/jobs/${job.id}/pdf`,
    { headers: csrf },
  );
  expect(regenerate.ok(), await regenerate.text()).toBeTruthy();
  for (const [path, name] of [
    ["/", "dashboard"],
    ["/jobs", "jobs"],
    ["/settings", "settings"],
    ["/channels", "channels"],
  ]) {
    await page.goto(path);
    await page.screenshot({
      path: testInfo.outputPath(`${name}.png`),
      fullPage: true,
    });
  }
  await page.setViewportSize({ width: 375, height: 812 });
  for (const [path, name] of [
    ["/", "dashboard"],
    ["/videos", "videos"],
    ["/jobs", "jobs"],
    ["/library", "library"],
    ["/settings", "settings"],
  ]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    ).toBe(true);
    await page.screenshot({
      path: testInfo.outputPath(`${name}-mobile.png`),
      fullPage: true,
    });
  }
});
