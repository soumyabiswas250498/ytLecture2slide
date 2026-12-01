import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import * as settingsApi from "@/services/settings";
import { SettingsPage } from "./settings-page";

vi.mock("@/services/settings");

function wrapper({ children }: { children: React.ReactNode }) {
  return (
    <MemoryRouter>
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
        {children}
      </QueryClientProvider>
    </MemoryRouter>
  );
}

describe("SettingsPage", () => {
  beforeEach(() => {
    vi.resetAllMocks();
    vi.mocked(settingsApi.getDiscoverySettings).mockResolvedValue({
      lookback_days: 7,
    });
    vi.mocked(settingsApi.updateDiscoverySettings).mockImplementation(
      async (lookback_days) => ({ lookback_days }),
    );
    vi.mocked(settingsApi.getInclusionKeywords).mockResolvedValue({
      keywords: [],
      suggested_keywords: [],
      reevaluated_count: 0,
      excluded_video_count: 1,
      eligible_video_count: 3,
    });
    vi.mocked(settingsApi.updateInclusionKeywords).mockImplementation(
      async (keywords) => ({
        keywords,
        suggested_keywords: [],
        reevaluated_count: 4,
        excluded_video_count: 3,
        eligible_video_count: 1,
      }),
    );
    vi.mocked(settingsApi.getExclusionKeywords).mockResolvedValue({
      keywords: ["Math", "গণিত"],
      suggested_keywords: [
        "Math",
        "Mathematics",
        "Reasoning",
        "অঙ্ক",
        "গণিত",
        "রিজনিং",
      ],
      updated_at: null,
      reevaluated_count: 0,
      excluded_video_count: 1,
      eligible_video_count: 3,
    });
    vi.mocked(settingsApi.updateExclusionKeywords).mockImplementation(
      async (keywords) => ({
        keywords,
        suggested_keywords: [
          "Math",
          "Mathematics",
          "Reasoning",
          "অঙ্ক",
          "গণিত",
          "রিজনিং",
        ],
        updated_at: "2026-11-27T07:00:00Z",
        reevaluated_count: 4,
        excluded_video_count: 2,
        eligible_video_count: 2,
      }),
    );
  });

  it("loads keywords, validates empty/duplicates, supports add/edit/remove/examples, and saves", async () => {
    const user = userEvent.setup();
    render(<SettingsPage />, { wrapper });

    expect(await screen.findByText("Math")).toBeInTheDocument();
    expect(screen.getByText("গণিত")).toBeInTheDocument();

    const input = screen.getByLabelText("Add exclusion keyword");
    const addBtn = within(
      screen.getByRole("region", { name: "Exclude Keywords" }),
    ).getByRole("button", { name: /Add keyword/i });

    // Reject empty keyword
    await user.click(addBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "Keyword cannot be empty.",
    );

    // Reject case-insensitive duplicate
    await user.type(input, "math");
    await user.click(addBtn);
    expect(screen.getByRole("alert")).toHaveTextContent(
      '"math" is already in the exclusion list.',
    );

    // Add valid Bengali phrase
    await user.clear(input);
    await user.type(input, "রিজনিং");
    await user.click(addBtn);
    expect(screen.getByText("রিজনিং")).toBeInTheDocument();

    // Edit Math -> Mathematics
    await user.click(screen.getByRole("button", { name: "Edit Math" }));
    const editInput = screen.getByLabelText("Edit keyword Math");
    await user.clear(editInput);
    await user.type(editInput, "Mathematics");
    await user.click(screen.getByRole("button", { name: "Save keyword Math" }));
    expect(screen.getByText("Mathematics")).toBeInTheDocument();

    // Remove গণিত
    await user.click(screen.getByRole("button", { name: "Remove গণিত" }));
    expect(
      screen.queryByRole("button", { name: "Remove গণিত" }),
    ).not.toBeInTheDocument();

    // Click suggested example Reasoning
    await user.click(screen.getByRole("button", { name: "Reasoning" }));

    // Save changes
    await user.click(
      within(
        screen.getByRole("region", { name: "Exclude Keywords" }),
      ).getByRole("button", { name: /Save changes/i }),
    );
    await waitFor(() =>
      expect(settingsApi.updateExclusionKeywords).toHaveBeenCalledWith([
        "Mathematics",
        "রিজনিং",
        "Reasoning",
      ]),
    );
    expect(
      await screen.findByText(/Saved 3 exclusion keywords/i),
    ).toBeInTheDocument();
  });

  it("saves inclusion keywords independently and validates duplicates", async () => {
    const user = userEvent.setup();
    render(<SettingsPage />, { wrapper });
    const section = within(
      await screen.findByRole("region", { name: "Include Keywords" }),
    );
    const input = await section.findByLabelText("Add inclusion keyword");
    await user.type(input, "IDO");
    await user.click(section.getByRole("button", { name: "Add keyword" }));
    await user.type(input, "ido");
    await user.click(section.getByRole("button", { name: "Add keyword" }));
    expect(section.getByRole("alert")).toHaveTextContent(
      "already in the inclusion list",
    );
    await user.click(section.getByRole("button", { name: "Save changes" }));
    await waitFor(() =>
      expect(settingsApi.updateInclusionKeywords).toHaveBeenCalledWith(["IDO"]),
    );
    expect(settingsApi.updateExclusionKeywords).not.toHaveBeenCalled();
  });

  it("validates and saves the discovery window and reports failures", async () => {
    const user = userEvent.setup();
    render(<SettingsPage />, { wrapper });
    const input = await screen.findByLabelText("Look back (days)");
    await user.clear(input);
    await user.type(input, "31");
    expect(
      screen.getByRole("button", { name: "Save discovery settings" }),
    ).toBeDisabled();
    await user.clear(input);
    await user.type(input, "3");
    vi.mocked(settingsApi.updateDiscoverySettings).mockRejectedValueOnce(
      new Error("Save failed"),
    );
    await user.click(
      screen.getByRole("button", { name: "Save discovery settings" }),
    );
    expect(await screen.findByText("Save failed")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", { name: "Save discovery settings" }),
    );
    expect(await screen.findByRole("status")).toHaveTextContent(
      "Discovery settings saved",
    );
    expect(settingsApi.updateDiscoverySettings).toHaveBeenCalledWith(
      3,
      expect.anything(),
    );
  });

  it("does not render PDF compression dropdown on Settings page", async () => {
    render(<SettingsPage />, { wrapper });

    expect(await screen.findByText("Exclude Keywords")).toBeInTheDocument();
    expect(
      screen.queryByRole("combobox", { name: /PDF compression mode/i }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: /Save PDF settings/i }),
    ).not.toBeInTheDocument();
  });

  it("does not offer automatic scheduling", async () => {
    render(<SettingsPage />, { wrapper });
    await screen.findByText("Math");
    expect(
      screen.queryByText("Automatic daily execution"),
    ).not.toBeInTheDocument();
  });
});
