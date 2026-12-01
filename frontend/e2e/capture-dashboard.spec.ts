import { expect, test } from "./fixtures";

const csrf = { "X-CSRF-Protection": "1" };
test("stream queue and historical screenshot/PDF compatibility", async ({
  page,
}, testInfo) => {
  await page.goto("/settings");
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
  // Do not leave this test's queued work available to later worker-claim tests.
  const queued = await page.request.get(
    "/api/v1/stream/dashboard/jobs?search=Phase%208.2E%20capture%20fixture",
  );
  expect(queued.ok()).toBeTruthy();
  const queuedJobs = (await queued.json()).items as { id: string }[];
  expect(queuedJobs).toHaveLength(1);
  expect(
    (
      await page.request.post(
        `/api/v1/stream/jobs/${queuedJobs[0].id}/cancel`,
        {
          headers: csrf,
        },
      )
    ).ok(),
  ).toBeTruthy();
  // Historical artifacts are installed by the isolated fixture seeder.
  const response = await page.request.get(
    "/api/v1/capture/dashboard/jobs?search=Historical%20Canvas%20fixture",
  );
  const job = (await response.json()).items[0] as {
    id: string;
    timestamps: number[];
  };
  const generated = await page.request.post(
    `/api/v1/capture/jobs/${job.id}/pdf`,
    { headers: csrf },
  );
  expect(generated.ok()).toBeTruthy();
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
    page.getByText("Historical Canvas fixture", { exact: true }),
  ).toBeVisible({ timeout: 20000 });
  await page.screenshot({
    path: testInfo.outputPath("library.png"),
    fullPage: true,
  });
  await page
    .getByRole("button", {
      name: "Preview Historical Canvas fixture",
      exact: true,
    })
    .click();
  const iframe = page.getByTitle("PDF preview for Historical Canvas fixture");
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
      name: "Download Historical Canvas fixture",
      exact: true,
    })
    .click();
  expect((await download).suggestedFilename()).toContain(job.id);
  await page
    .getByRole("checkbox", {
      name: "Select Historical Canvas fixture",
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
    .fill("Historical Canvas fixture");
  await page
    .getByRole("button", { name: "Recapture lecture", exact: true })
    .click();
  await page
    .getByRole("button", { name: "Queue new capture", exact: true })
    .click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  const recaptured = await page.request.get(
    "/api/v1/stream/dashboard/jobs?search=Historical%20Canvas%20fixture",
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
      await page.request.post(`/api/v1/stream/jobs/${rerun.id}/cancel`, {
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
  expect((await recovered.body()).length).toBeGreaterThan(0);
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
