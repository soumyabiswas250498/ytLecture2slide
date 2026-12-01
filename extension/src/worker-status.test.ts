import { expect, it } from "vitest";
import { workerStatus } from "./worker-status";
import type { StreamView } from "./stream/contracts";

const pool: StreamView = {
  capacity: 0,
  workers: [],
  logs: [],
  retainedBytes: 0,
  memoryLimitBytes: 536870912,
};
it("derives transitions from observed activity, including drain and expired observations", () => {
  const observed = {
    ...pool,
    observedAt: Date.now(),
    acquisitionEnabled: false,
  };
  expect(workerStatus(false, observed)).toMatchObject({
    label: "Disconnected",
    indicator: "disconnected",
  });
  expect(workerStatus(true, observed)).toMatchObject({
    label: "Workers stopped",
    indicator: "stopped",
  });
  expect(
    workerStatus(true, { ...observed, requestedEnabled: true }),
  ).toMatchObject({
    label: "Workers starting",
    indicator: "transitioning",
    disabled: true,
  });
  const running = {
    ...observed,
    requestedEnabled: true,
    acquisitionEnabled: true,
    capacity: 4,
  };
  expect(workerStatus(true, running)).toMatchObject({
    label: "Workers running — idle",
    indicator: "running",
  });
  const active = {
    ...running,
    workers: [
      {
        workerId: "worker-1",
        jobId: "job",
        videoId: "video",
        title: "Lecture",
        status: "downloading",
        error: null,
        progress: null,
      },
    ],
  };
  expect(workerStatus(true, active)).toMatchObject({
    label: "Workers running — active",
    indicator: "running",
  });
  expect(
    workerStatus(true, {
      ...active,
      requestedEnabled: false,
      acquisitionEnabled: false,
    }),
  ).toMatchObject({
    label: "Workers stopping — finishing existing assignments",
    indicator: "transitioning",
    disabled: true,
  });
  expect(
    workerStatus(true, { ...active, observedAt: Date.now() - 16000 }),
  ).toMatchObject({ label: "Disconnected", indicator: "disconnected" });
});
