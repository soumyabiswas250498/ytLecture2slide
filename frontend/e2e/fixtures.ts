import { expect, test as base } from "@playwright/test";

// Exercise the real login boundary in each isolated browser context.
export const test = base.extend({
  page: async ({ page }, runTest) => {
    await page.goto("/login");
    await page
      .getByLabel("Secret key", { exact: true })
      .fill(
        process.env.CAPTURE_ADMIN_TOKEN ??
          "phase82e-isolated-test-admin-token-32chars",
      );
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(
      page.getByRole("button", { name: "Logout", exact: true }),
    ).toBeVisible();
    await runTest(page);
  },
});

export { expect };
