import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, expect, it, vi } from "vitest";
import * as api from "@/services/api";
import { StorageSection } from "./storage-section";

const session = vi.hoisted(() => ({ authenticated: true }));
vi.mock("@/features/capture/use-capture-session", () => ({
  useCaptureSession: () => ({ data: session }),
}));
vi.mock("@/services/api", () => ({
  apiGet: vi.fn(),
  apiPost: vi.fn(),
  apiPut: vi.fn(),
}));
const summary = {
  screenshot_bytes: 2048,
  pdf_bytes: 4096,
  reclaimable_bytes: 2048,
  eligible_jobs: 1,
  protected_jobs: 2,
  cleaned_files: 0,
  cleaned_bytes: 0,
  dry_run: true,
  policy: { retention_days: 30, automatic_deletion: false },
  errors: [],
};
function show() {
  return render(
    <QueryClientProvider
      client={
        new QueryClient({
          defaultOptions: {
            queries: { retry: false },
            mutations: { retry: false },
          },
        })
      }
    >
      <StorageSection />
    </QueryClientProvider>,
  );
}
beforeEach(() => {
  vi.resetAllMocks();
  session.authenticated = true;
  vi.mocked(api.apiGet).mockResolvedValue(summary);
  vi.mocked(api.apiPost).mockResolvedValue(summary);
  vi.mocked(api.apiPut).mockResolvedValue(summary.policy);
});
it("shows storage, requires confirmation and separates dry run from deletion", async () => {
  const user = userEvent.setup();
  show();
  const clean = await screen.findByRole("button", {
    name: "Clean verified screenshots",
  });
  expect(clean).toBeDisabled();
  await user.click(screen.getByRole("button", { name: "Dry run cleanup" }));
  await screen.findByText(/Dry run: .* reclaimable/);
  expect(api.apiPost).toHaveBeenCalledWith(
    "capture/admin/storage/cleanup?dry_run=true",
    {},
    expect.anything(),
  );
  await user.click(screen.getByRole("checkbox"));
  await user.click(clean);
  await waitFor(() =>
    expect(api.apiPost).toHaveBeenLastCalledWith(
      "capture/admin/storage/cleanup?dry_run=false",
      {},
      expect.anything(),
    ),
  );
  expect(screen.getByRole("checkbox")).not.toBeChecked();
});
it("saves retention without enabling automatic deletion and displays failures", async () => {
  const user = userEvent.setup();
  show();
  const days = await screen.findByRole("spinbutton");
  await user.clear(days);
  await user.type(days, "7");
  await user.click(screen.getByRole("button", { name: "Save retention" }));
  await screen.findByText(
    "Retention saved. Automatic deletion remains disabled.",
  );
  expect(api.apiPut).toHaveBeenCalledWith(
    "capture/admin/storage/policy",
    { retention_days: 7, automatic_deletion: false },
    expect.anything(),
  );
  vi.mocked(api.apiPost).mockRejectedValue(new Error("Storage unavailable"));
  await user.click(screen.getByRole("button", { name: "Dry run cleanup" }));
  expect(await screen.findByRole("alert")).toHaveTextContent(
    "Storage unavailable",
  );
});
it("makes no storage request without an administrator session", () => {
  session.authenticated = false;
  const { container } = show();
  expect(container).toBeEmptyDOMElement();
  expect(api.apiGet).not.toHaveBeenCalled();
});
