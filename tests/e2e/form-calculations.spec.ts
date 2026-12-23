import { test, expect } from "@playwright/test";
import { PDFDocument } from "pdf-lib";

test("configures a calculated field and updates it from the page with undo", async ({ page }) => {
  const pdf = await PDFDocument.create(); pdf.addPage();
  await page.goto("/");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "PDFを開く", exact: true }).click();
  await (await chooser).setFiles({ name: "calculation.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await page.getByRole("button", { name: "ツール", exact: true }).click();
  await page.getByRole("button", { name: "フォーム入力", exact: true }).click();
  await page.getByRole("button", { name: "フォームを作成・編集", exact: true }).click();
  const dialog = page.getByRole("dialog");
  for (const [index, name] of ["Price", "Quantity", "Total"].entries()) {
    await dialog.getByRole("button", { name: "テキスト", exact: true }).click();
    await dialog.getByLabel("フィールド名", { exact: true }).fill(name);
    await dialog.getByLabel("フィールドy", { exact: true }).fill(String(60 + index * 50));
  }
  await dialog.getByLabel("計算方法", { exact: true }).selectOption("product");
  const options = dialog.getByLabel("計算の参照欄").locator("option");
  const sources = await options.evaluateAll(elements => elements.map(element => (element as HTMLOptionElement).value));
  await dialog.getByLabel("計算の参照欄").selectOption(sources);
  await dialog.getByRole("button", { name: "計算を設定", exact: true }).click();
  await page.getByRole("button", { name: "値を入力", exact: true }).click();
  await dialog.getByLabel("Price", { exact: true }).fill("12.5");
  await dialog.getByLabel("Quantity", { exact: true }).fill("3");
  await expect(dialog.getByLabel("Total", { exact: true })).toHaveValue("37.50");
  await expect(dialog.getByLabel("Total", { exact: true })).toHaveAttribute("readonly", "");
  await dialog.getByLabel("Quantity", { exact: true }).fill("bad");
  await expect(dialog.getByLabel("Total", { exact: true })).toHaveValue("");
  await expect(dialog.getByRole("alert")).toContainText("数値を入力");
  await dialog.getByLabel("Quantity", { exact: true }).fill("3");
  await dialog.getByRole("button", { name: "閉じる", exact: true }).click();
  const viewer = page.locator(".viewer-scroll");
  await expect(viewer.getByLabel("Total", { exact: true })).toHaveValue("37.50");
  await viewer.getByLabel("Price", { exact: true }).fill("20");
  await expect(viewer.getByLabel("Total", { exact: true })).toHaveValue("60.00");
  await viewer.getByLabel("Price", { exact: true }).blur();
  await page.keyboard.press("Control+z");
  await expect(viewer.getByLabel("Total", { exact: true })).toHaveValue("37.50");
});
