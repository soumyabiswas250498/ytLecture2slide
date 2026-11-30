import type { StreamView } from "./stream/contracts";

const STATUS_STALE_MS = 15_000;

export function workerStatus(connected: boolean, pool: StreamView) {
  const active = pool.workers.filter(
    (w) =>
      w.jobId !== null &&
      [
        "preparing",
        "downloading",
        "downloaded",
        "uploading",
        "paused",
        "retrying",
      ].includes(w.status),
  ).length;
  const requested = pool.requestedEnabled ?? false;
  const fresh =
    pool.observedAt != null && Date.now() - pool.observedAt < STATUS_STALE_MS;
  const observed = pool.acquisitionEnabled === true;
  if (!connected)
    return {
      label: "Disconnected",
      indicator: "disconnected",
      disabled: true,
      stop: false,
      active,
    };
  if (!fresh && (pool.observedAt != null || !requested))
    return {
      label: "Disconnected",
      indicator: "disconnected",
      disabled: true,
      stop: requested,
      active,
    };
  if (requested && (!fresh || !observed))
    return {
      label: "Workers starting",
      indicator: "transitioning",
      disabled: true,
      stop: true,
      active,
    };
  if (!requested && (!fresh || observed || active > 0))
    return {
      label: "Workers stopping — finishing existing assignments",
      indicator: "transitioning",
      disabled: true,
      stop: true,
      active,
    };
  if (!requested)
    return {
      label: "Workers stopped",
      indicator: "stopped",
      disabled: false,
      stop: false,
      active,
    };
  return {
    label: active ? "Workers running — active" : "Workers running — idle",
    indicator: "running",
    disabled: false,
    stop: true,
    active,
  };
}
