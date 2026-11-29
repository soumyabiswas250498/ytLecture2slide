import { expect, test } from "@playwright/test";
test("previews a previously generated PDF in PDF Library", async ({ page }) => {
  const pdfGenerated = true;
  await page.route(/\/api\/v1\/pdfs(\?.*)?$/, (route) => {
    const items = pdfGenerated
      ? [
          {
            video_id: 888,
            youtube_video_id: "pdf_e2e_001",
            video_title: "WBPSC IDO Geography Lecture",
            channel_id: 1,
            channel_name: "BSSEI Competitive",
            published_at: "2026-11-20T10:00:00Z",
            generated_at: "2026-11-27T08:00:00Z",
            page_count: 12,
            file_size_bytes: 524288,
            pdf_filename:
              "2026-11-20_BSSEI_WBPSC-IDO-Geography-Lecture_pdf_e2e_001.pdf",
            source_slide_generation: "gen1",
            is_excluded: false,
          },
        ]
      : [];
    return route.fulfill({
      json: {
        items,
        total: items.length,
        page: 1,
        page_size: 20,
        total_pages: 1,
        total_bytes: items.reduce((a, b) => a + b.file_size_bytes, 0),
        total_pages_sum: items.reduce((a, b) => a + b.page_count, 0),
      },
    });
  });

  await page.route("**/api/v1/pdfs/888/preview", (route) =>
    route.fulfill({
      status: 200,
      contentType: "application/pdf",
      body: "%PDF-1.4\n%%EOF\n",
    }),
  );

  await page.goto("/library");
  await expect(
    page.getByRole("heading", { name: "PDF Library", level: 1 }),
  ).toBeVisible();
  await expect(page.getByText("WBPSC IDO Geography Lecture")).toBeVisible();

  // Preview PDF in fullscreen modal
  await page
    .getByRole("button", { name: "Preview WBPSC IDO Geography Lecture" })
    .click();
  await expect(
    page.getByTitle("PDF preview for WBPSC IDO Geography Lecture"),
  ).toBeVisible();
});
