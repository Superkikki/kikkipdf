import { test, expect } from "@playwright/test";

test("loads optional panels only when opened and keeps OCR out of startup", async ({ page }) => {
  const requests: string[] = [];
  const errors: string[] = [];
  page.on("request", request => requests.push(request.url()));
  page.on("pageerror", error => errors.push(error.message));
  await page.goto("/");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("heading", { name: "PDFを、思いどおりに。" })).toBeVisible();

  const optionalModules = /ProcessingPanel|ComparisonPanel|FormPanel|BatesEditor|PageOrderEditor|PageLabelEditor|LinkPanel|\/Signature[.-]|\/ocr\/engine|tesseract/i;
  expect(requests.filter(url => optionalModules.test(url))).toEqual([]);

  await page.locator("summary").filter({ hasText: /^ファイル$/ }).click();
  await page.getByRole("button", { name: "複数PDFを一括処理", exact: true }).click();
  const dialog = page.getByRole("dialog", { name: "複数PDFを一括処理", exact: true });
  await expect(dialog.getByRole("button", { name: "処理するPDFを選択", exact: true })).toBeVisible();
  expect(requests.some(url => /ProcessingPanel/.test(url))).toBe(true);
  expect(requests.filter(url => /\/ocr\/engine|tesseract/i.test(url))).toEqual([]);
  await dialog.getByTitle("閉じる", { exact: true }).click();
  await expect(dialog).toHaveCount(0);
  expect(errors).toEqual([]);
});
