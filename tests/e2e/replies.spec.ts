import { expect, test } from "@playwright/test";
import { PDFDocument, PDFHexString } from "pdf-lib";

test("reply, search, exchange, deduplicate and undo", async ({ page }, info) => {
  const pdf = await PDFDocument.create();
  const first = pdf.addPage();
  first.node.addAnnot(pdf.context.register(pdf.context.obj({
    Type: "Annot", Subtype: "Text", Rect: [10, 10, 40, 40], Contents: PDFHexString.fromText("初稿"), P: first.ref,
  })));
  await page.goto("/");
  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const chooser = page.waitForEvent("filechooser");
  await button("PDFを開く").click();
  await (await chooser).setFiles({ name: "draft.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await button("コメント").click();
  const card = page.locator(".comment-card");
  await card.click();
  await page.getByLabel("返信者名").fill("佐藤");
  await page.getByLabel("返信内容").fill("確認しました");
  await page.getByLabel("返信内容").press("Control+Enter");
  await expect(card).toContainText("返信 1件");
  await page.getByLabel("返信ありのみ").check();
  await page.getByLabel("コメントを検索").fill("佐藤");
  await card.click();
  await expect(page.locator(".reply-thread article")).toContainText("確認しました");
  const panel = page.locator(".sidebar .side-scroll");
  expect(await panel.evaluate(el => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
  await expect(page.locator(".reply-thread article")).toBeInViewport();
  await page.screenshot({ path: info.outputPath("reply.png") });
  const download = page.waitForEvent("download");
  await button("全返信をJSON保存").click();
  const file = info.outputPath("review.json");
  await (await download).saveAs(file);
  await button("絞り込みを解除").click();
  await card.click();
  await button("返信を削除").click();
  await expect(card).not.toContainText("返信");
  for (const count of [1, 0]) {
    const picker = page.waitForEvent("filechooser");
    await button("返信を取り込む").click();
    await (await picker).setFiles(file);
    await expect(page.getByText(`返信を${count}件追加しました。`, { exact: false })).toBeVisible();
    await expect(card).toContainText("返信 1件");
  }
  await page.getByRole("button", { name: /^元に戻す/ }).click();
  await expect(card).not.toContainText("返信");
});
