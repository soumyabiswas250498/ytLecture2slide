import { api, json } from "./api";
import { errorMessage, sessionSchema, type Session } from "./contracts";
export async function current(): Promise<Session> {
  return sessionSchema.parse(
    (await chrome.storage.local.get("session")).session,
  );
}

export async function save(session: Session): Promise<void> {
  await chrome.storage.local.set({ session });
}

export async function setState(
  session: Session,
  status: Session["status"],
  error: string | null = null,
): Promise<void> {
  const latest = await current();
  if (latest.generation !== session.generation) return;
  latest.status = status;
  latest.error = error;
  await save(latest);
  try {
    await api(
      `/jobs/${session.jobId}`,
      json("PATCH", {
        status,
        message: error,
        access_confirmed: status === "capturing",
      }),
    );
  } catch (problem) {
    const after = await current();
    if (after.generation !== session.generation || after.status !== status)
      return;
    after.error = `${error ?? status}. ${errorMessage(problem)}. Local state saved; resume or retry cancel to reconnect.`;
    await save(after);
  }
}
