import { PDFDocument } from "pdf-lib";
import { expect, test } from "@playwright/test";
import { blankPage, emptyDocument } from "../../src/state/model";
import { exportPdf } from "../../src/export/engine";

test("palette filters unavailable actions, handles IME and stays inside a narrow window", async ({ page }, info) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await page.goto("/");
  await page.keyboard.press("Escape");
  const trigger = page.getByRole("button", { name: "操作を検索" });
  await trigger.click();
  const dialog = page.getByRole("dialog", { name: "操作を検索" });
  const input = dialog.getByRole("combobox");
  await expect(input).toBeFocused();
  for (const element of [page.locator(".menubar"), dialog]) {
    expect(await element.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  }
  await expect(dialog.getByRole("option").filter({ hasText: "保存" })).toHaveCount(0);
  await input.press("ArrowUp");
  await expect(dialog.locator('[aria-selected=true]')).toContainText("テーマ切替");
  await input.fill("unknown action");
  await input.press("Enter");
  await expect(dialog).toContainText("一致する項目がありません");
  await input.fill("新規");
  await input.dispatchEvent("keydown", { key: "Enter", isComposing: true });
  await expect(dialog).toBeVisible();
  await page.screenshot({ path: info.outputPath("mobile.png") });
  await input.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(trigger).toBeFocused();
  await page.keyboard.press("Control+k");
  await input.fill("新規");
  await input.press("Enter");
  await expect(page.locator(".document-tab")).toBeVisible();
});

test("palette jumps by page, nested bookmark and label, switches tools and opens panels", async ({ page }, info) => {
  const doc = emptyDocument();
  doc.pages = [blankPage(), blankPage(), blankPage()];
  doc.pages[0].label = "表紙";
  doc.bookmarks = [{ id: "root", title: "Root", children: [
    { id: "target", title: "第2章 Example", pageId: doc.pages[1].id, children: [] },
    { id: "url", title: "External", url: "https://example.com", children: [] },
  ] }];
  await page.goto("/");
  await page.keyboard.press("Escape");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "PDFを開く", exact: true }).click();
  await (await chooser).setFiles({ name: "palette.pdf", mimeType: "application/pdf", buffer: Buffer.from(await exportPdf(doc)) });
  const number = page.getByLabel("ページ番号", { exact: true });
  await expect(number).toHaveValue("1");
  const dialog = page.getByRole("dialog", { name: "操作を検索" });
  const input = dialog.getByRole("combobox");
  async function execute(query: string) {
    await page.keyboard.press("Control+k");
    await input.fill(query);
    await input.press("Enter");
    await expect(dialog).toHaveCount(0);
  }
  await execute("３");
  await expect(number).toHaveValue("3");
  await execute("ＥＸＡＭＰＬＥ 章");
  await expect(number).toHaveValue("2");
  await execute("表紙");
  await expect(number).toHaveValue("1");
  await page.getByRole("button", { name: "ツールバーを折りたたむ" }).click();
  await execute("ハイライト");
  await expect(page.getByRole("button", { name: "蛍光ペン", exact: true })).toHaveAttribute("aria-pressed", "true");
  await execute("コメント");
  await expect(page.getByRole("button", { name: "コメント", exact: true })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Control+k");
  await input.fill("External");
  await expect(dialog.getByRole("option")).toHaveCount(0);
  await input.fill("ＰＤＦ");
  await page.screenshot({ path: info.outputPath("palette.png") });
  await input.fill("軽量化");
  await dialog.getByRole("option").click();
  await expect(page.getByRole("dialog")).toContainText("圧縮");
  await page.keyboard.press("Control+k");
  await expect(dialog).toHaveCount(0);
});

test("transfers the original search phrase and navigates results with the sidebar closed", async ({ page }) => {
  const pdf = await PDFDocument.create();
  for (let i = 0; i < 3; i++) pdf.addPage([420, 900]).drawText("Project Alpha", { x: 35, y: 790 });
  await page.goto("/");
  await page.keyboard.press("Escape");
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "PDFを開く", exact: true }).click();
  await (await chooser).setFiles({ name: "find.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  const number = page.getByLabel("ページ番号", { exact: true });
  await expect(number).toHaveValue("1");
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox", { name: "操作を検索" });
  await input.fill("90");
  await input.press("Enter");
  await expect(input).toBeFocused();
  await input.fill("Project Alpha");
  await input.press("Control+f");
  const search = page.getByLabel("PDF内を検索", { exact: true });
  await expect(search).toBeFocused();
  await expect(search).toHaveValue("Project Alpha");
  await expect(page.locator(".search-count")).toContainText("1 / 3 件");
  await page.getByRole("button", { name: "サイドバー", exact: true }).click();
  await page.keyboard.press("Shift+F3");
  await expect(number).toHaveValue("3");
  await page.keyboard.press("F3");
  await expect(number).toHaveValue("1");
  await expect(search).toBeHidden();
});
