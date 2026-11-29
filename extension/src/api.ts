import { z } from "zod";
import { configSchema } from "./contracts";

export class ApiError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly status?: number,
  ) {
    super(message);
  }
}
export async function api(
  path: string,
  init: RequestInit = {},
  pairingKey?: string,
): Promise<unknown> {
  const stored = await chrome.storage.local.get("config");
  const token = pairingKey ?? configSchema.parse(stored.config).token;
  const response = await fetch(
    `${__BACKEND_ORIGIN__}/api/v1/capture-poc${path}`,
    {
      ...init,
      headers: { ...init.headers, Authorization: `Bearer ${token}` },
      credentials: "omit",
      redirect: "error",
      signal: AbortSignal.timeout(120000),
    },
  );
  if (!response.ok) {
    const detail = z
      .object({
        error: z.object({
          code: z.literal("capture_error"),
          message: z.string().min(1).max(1000),
        }),
      })
      .safeParse(await response.json().catch(() => null));
    const message = detail.success
      ? detail.data.error.message
      : `Backend request failed (${response.status}). Check connection, job state and credentials.`;
    throw new ApiError(
      message,
      response.status >= 500 || response.status === 429,
      response.status,
    );
  }
  if (response.headers.get("content-type")?.includes("application/pdf"))
    return response.blob();
  return response.json();
}
export function json(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}
