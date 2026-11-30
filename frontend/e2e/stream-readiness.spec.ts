import { expect, test } from "@playwright/test";
import { randomUUID } from "node:crypto";

const csrf = { "X-CSRF-Protection": "1" };
test("readiness deferral releases worker and exposes waiting controls and deadline", async ({
  page,
}) => {
  await page.goto("/settings");
  await page
    .getByLabel("Administrator Token")
    .fill("phase82e-isolated-test-admin-token-32chars");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("button", { name: "Sign out" })).toBeVisible();
  const created = await page.request.post("/api/v1/stream/jobs", {
    headers: csrf,
    data: {
      request_id: randomUUID(),
      youtube_video_id: "ready000001",
      title: "Readiness test recording",
      authorized: true,
    },
  });
  expect(created.ok()).toBeTruthy();
  const job = (await created.json()) as { id: string };
  await page.request.put("/api/v1/stream/queue", {
    headers: csrf,
    data: { running: true },
  });
  const secret = randomUUID() + randomUUID();
  const pairing = await page.request.post("/api/v1/capture/pairing/requests", {
    headers: csrf,
    data: { installation_id: randomUUID(), secret, label: "Readiness fixture" },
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
  const paired = await page.request.post(
    `/api/v1/capture/pairing/requests/${requestId}/poll`,
    { headers: csrf, data: { secret } },
  );
  const token = (await paired.json()).token as string;
  const auth = { Authorization: `Bearer ${token}` };
  expect(
    (
      await page.request.post("/api/v1/capture/workers/register", {
        headers: auth,
        data: { worker_id: "readiness-worker" },
      })
    ).ok(),
  ).toBeTruthy();
  const claimed = await page.request.post(
    "/api/v1/stream/workers/readiness-worker/claim",
    { headers: auth },
  );
  const assigned = (await claimed.json()).job as {
    id: string;
    assignment_generation: number;
  };
  expect(assigned.id).toBe(job.id);
  const reported = await page.request.post(
    `/api/v1/stream/workers/readiness-worker/jobs/${job.id}/reports`,
    {
      headers: auth,
      data: {
        assignment_generation: assigned.assignment_generation,
        result: "failure",
        failure_reason: "recording_processing",
      },
    },
  );
  expect(reported.ok()).toBeTruthy();
  const waiting = (await reported.json()).job as {
    lease_expires_at: number | null;
    retry_count: number;
    readiness_wait_started_at: number;
    readiness_deadline_at: number;
  };
  expect(waiting.lease_expires_at).toBeNull();
  expect(waiting.retry_count).toBe(0);
  expect(
    waiting.readiness_deadline_at - waiting.readiness_wait_started_at,
  ).toBe(43200);
  const next = await page.request.post(
    "/api/v1/stream/workers/readiness-worker/claim",
    { headers: auth },
  );
  expect((await next.json()).job).toBeNull();
  await page.goto("/jobs");
  await page
    .getByRole("textbox", { name: "Search capture jobs" })
    .fill("Readiness test recording");
  await expect(
    page.getByText("Waiting for YouTube recording", { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(/Next check/)).toBeVisible();
  await expect(page.getByText(/Waiting deadline/)).toBeVisible();
  await page.getByRole("button", { name: "Pause job", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Resume job", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Resume job", exact: true }).click();
  await expect(
    page.getByText("Waiting for YouTube recording", { exact: true }),
  ).toBeVisible();
  expect(
    (
      await page.request.post(`/api/v1/stream/jobs/${job.id}/cancel`, {
        headers: csrf,
      })
    ).ok(),
  ).toBeTruthy();
});
