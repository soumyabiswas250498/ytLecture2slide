import { test, expect } from "@playwright/test";

test.describe("Videos page", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/videos");
  });

  test("renders the Videos page heading", async ({ page }) => {
    await expect(
      page.getByRole("heading", { name: "Videos", exact: true }),
    ).toBeVisible();
  });

  test("renders summary cards", async ({ page }) => {
    const summary = page.getByRole("region", { name: "Video summary" });
    await expect(summary.getByText("Total videos")).toBeVisible();
    await expect(summary.getByText("Eligible")).toBeVisible();
    await expect(summary.getByText("Excluded")).toBeVisible();
    await expect(summary.getByText("Pending", { exact: true })).toHaveCount(0);
  });

  test("renders Discover Videos button", async ({ page }) => {
    await expect(
      page.getByRole("button", { name: /Discover Videos/i }),
    ).toBeVisible();
  });

  test("renders empty state when no videos exist", async ({ page }) => {
    // Explicitly model an empty library even when a Docker volume retains real videos.
    await page.route(/\/api\/v1\/videos\?/, (route) =>
      route.fulfill({
        json: {
          items: [],
          total: 0,
          page: 1,
          page_size: 20,
          total_pages: 1,
        },
      }),
    );
    await page.reload();
    await expect(page.getByText(/No videos discovered yet/i)).toBeVisible();
  });

  test("shows search and filter controls", async ({ page }) => {
    await expect(
      page.getByRole("searchbox", { name: /search/i }),
    ).toBeVisible();
    await expect(page.getByLabel("Filter by channel")).toBeVisible();
    await expect(page.getByLabel("Filter by processing status")).toHaveCount(0);
    await expect(page.getByLabel("Filter by eligibility")).toBeVisible();
    await expect(page.getByLabel("Published after")).toBeVisible();
    await expect(page.getByLabel("Published before")).toBeVisible();
    await expect(page.getByLabel("Sort videos")).toBeVisible();
  });

  test("navigates to Videos from sidebar", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: "Videos" }).click();
    await expect(page).toHaveURL(/\/videos/);
    await expect(
      page.getByRole("heading", { name: "Videos", exact: true }),
    ).toBeVisible();
  });

  test("avoids horizontal overflow across 1280, 1440, and 1920 viewports", async ({
    page,
  }) => {
    for (const width of [1280, 1440, 1920]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto("/channels");
      await expect(
        page.getByRole("heading", { name: "Channels", exact: true }),
      ).toBeVisible();
      const channelsOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(channelsOverflow).toBe(false);

      await page.goto("/videos");
      await expect(
        page.getByRole("heading", { name: "Videos", exact: true }),
      ).toBeVisible();
      const videosOverflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(videosOverflow).toBe(false);
    }
  });

  test("collapses and expands sidebar and manages exclusion keywords in Settings", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/");
    await expect(page.getByText("Local by design")).toBeVisible();
    await page.getByRole("button", { name: "Collapse sidebar" }).click();
    await expect(page.getByText("Local by design")).toHaveCount(0);

    await page.getByRole("link", { name: "Settings", exact: true }).click();
    await expect(
      page.getByRole("heading", { name: "Exclude Keywords" }),
    ).toBeVisible();
    // Collapsed state persists across navigation
    await expect(page.getByText("Local by design")).toHaveCount(0);

    await page.getByRole("button", { name: "Expand sidebar" }).click();
    await expect(page.getByText("Local by design")).toBeVisible();
  });
});

test("long bilingual metadata stays inside desktop and narrow viewports", async ({
  page,
}) => {
  await page.route(/\/api\/v1\/videos\?/, async (route) => {
    const response = await route.fetch();
    const data = await response.json();
    data.items[0].description = (
      "বাংলা শিক্ষামূলক আলোচনা English https://example.com/" +
      "long".repeat(80) +
      "\n"
    ).repeat(50);
    await route.fulfill({ response, json: data });
  });
  for (const width of [1440, 375]) {
    await page.setViewportSize({ width, height: 600 });
    await page.goto("/videos");
    await page
      .getByRole("button", { name: /^View details for / })
      .first()
      .click();
    const popup = page.getByRole("dialog", { name: "Video metadata" });
    await expect(popup).toBeVisible();
    await expect
      .poll(async () =>
        popup.evaluate((el) => {
          const r = el.getBoundingClientRect();
          return (
            r.left >= 0 &&
            r.top >= 0 &&
            r.right <= innerWidth &&
            r.bottom <= innerHeight
          );
        }),
      )
      .toBe(true);
    const content = popup.getByRole("region", {
      name: "Video metadata content",
    });
    expect(
      await content.evaluate((el) => el.scrollHeight > el.clientHeight),
    ).toBe(true);
    expect(
      await content.evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true);
    await content.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    expect(await content.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
    await page.keyboard.press("Escape");
  }
});
