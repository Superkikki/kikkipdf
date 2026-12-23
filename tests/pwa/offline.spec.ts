import { preview } from "vite";
import { test, expect } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import { readFile } from "node:fs/promises";

test("install, restart offline, open a local PDF, rotate and download a copy", async ({ page: initial, context }, info) => {
  // Stop the HTTP server to test a real offline launch in both browser engines.
  const server = await preview({
    base: process.env.PWA_BASE || "/", configFile: false, build: { outDir: "dist-pwa" },
    preview: { host: "127.0.0.1", port: 0 },
  });
  const url = server.resolvedUrls!.local[0];
  const errors: string[] = [];
  try {
    initial.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
    await initial.goto(url);
    const manifest = await initial.evaluate(async () => {
      const url = document.querySelector<HTMLLinkElement>('link[rel="manifest"]')!.href;
      return (await fetch(url)).json();
    });
    expect(manifest.display).toBe("standalone");
    expect(manifest.icons.map((icon: { sizes: string }) => icon.sizes)).toEqual(["192x192", "512x512"]);
    await expect(initial.getByText("オフラインで利用できます")).toBeVisible();
    await initial.screenshot({ path: info.outputPath("start.png") });
    await expect.poll(() => initial.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  } finally {
    await initial.close();
    await server.close();
  }
  const page = await context.newPage();
  page.on("pageerror", e => { errors.push(e.message); console.error(e.message); });
  await page.goto(url);
  await expect(page.getByText("オフラインで利用できます")).toBeVisible();
  const pdf = await PDFDocument.create();
  pdf.addPage([440, 660]).drawText("Local PDF", { x: 36, y: 600 });
  pdf.addPage([440, 660]);
  const open = page.getByRole("button", { name: "PDFを開く", exact: true });
  const cancelled = page.waitForEvent("filechooser");
  await open.tap();
  const input = (await cancelled).element();
  expect(await input.evaluate(el => el.isConnected)).toBe(true);
  await input.dispatchEvent("cancel");
  await expect(page.locator('body > input[type="file"]')).toHaveCount(0);
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "PDFを開く", exact: true }).tap();
  await (await chooser).setFiles({ name: "local.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  const first = page.locator(".viewer-scroll .page-view").first();
  await expect(first).toHaveAttribute("data-rendered", "true");
  await expect(page.locator(".sidebar")).toBeHidden();
  await expect(page.locator(".sidebar .thumbnail")).toHaveCount(0);
  await expect(first.locator(".page-content")).toHaveCSS("touch-action", "pan-x pan-y");
  await page.screenshot({ path: info.outputPath("editor.png") });
  await page.getByRole("button", { name: "読書モード" }).tap();
  const reader = page.getByRole("dialog", { name: "読書モード" });
  await expect(reader.getByRole("article")).toContainText("Local PDF");
  await reader.getByRole("button", { name: "文字を大きく" }).tap();
  await expect(reader.getByRole("article")).toHaveCSS("font-size", "22px");
  await reader.getByRole("button", { name: "次へ" }).tap();
  await expect(reader).toContainText("文字が見つかりません");
  await reader.getByRole("button", { name: "前へ" }).tap();
  await reader.getByTitle("閉じる").tap();
  const paints = await first.locator(".page-content").evaluate(async el => {
    const canvas = el.querySelector("canvas")!;
    let writes = 0;
    const observer = new MutationObserver(records => { writes += records.length; });
    observer.observe(canvas, { attributeFilter: ["width"] });
    function gesture(type: string, distance: number) {
      const event = new Event(type, { bubbles: true, cancelable: true });
      const touches = distance ? [
        { clientX: 160 - distance, clientY: 375 },
        { clientX: 160 + distance, clientY: 375 },
      ] : [];
      Object.defineProperty(event, "touches", { value: touches });
      el.dispatchEvent(event);
    }
    gesture("touchstart", 40);
    for (let i = 1; i <= 10; i++) {
      gesture("touchmove", 40 + i * 4);
      await new Promise(resolve => setTimeout(resolve, 45));
    }
    observer.disconnect();
    gesture("touchend", 0);
    return writes;
  });
  console.log("Canvas width changes during pinch", paints);
  expect(paints).toBe(0);
  const zoom = page.getByLabel("ズーム", { exact: true });
  await expect.poll(async () => Number(await zoom.inputValue())).toBeGreaterThan(1);
  await expect(first).toHaveAttribute("data-rendered", "true");
  await expect.poll(() => first.locator(".page-content canvas").evaluate(c => (c as HTMLCanvasElement).width)).toBeGreaterThan(1000);
  await zoom.selectOption("width");
  await page.getByRole("button", { name: "ページ管理", exact: true }).tap();
  await page.getByRole("button", { name: "回転", exact: true }).tap();
  const reopen = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "開く", exact: true }).tap();
  await (await reopen).setFiles({ name: "next.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await page.getByRole("dialog").getByRole("button", { name: "キャンセル" }).tap();
  await expect(page.locator(".document-name")).toContainText("local.pdf");
  const saving = page.waitForEvent("download", { timeout: 20000 });
  await page.getByRole("button", { name: "保存", exact: true }).tap();
  const result = await saving;
  const output = await PDFDocument.load(await readFile(await result.path()));
  expect(output.getPage(0).getRotation().angle).toBe(90);
  expect(output.getPageCount()).toBe(2);
  const recoveryCount = () => page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("kikki-pdf-local");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const request = db.transaction("recovery").objectStore("recovery").count();
    db.close();
    return new Promise<number>((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  });
  await page.getByRole("button", { name: "未保存のまま戻る" }).tap();
  expect(await recoveryCount()).toBe(1);
  await expect(page.locator(".unsaved-dot")).toBeVisible();
  const retry = page.waitForEvent("download");
  await page.getByRole("button", { name: "保存", exact: true }).tap();
  await retry;
  await page.getByRole("button", { name: "保存を確認しました" }).tap();
  await expect(page.locator(".unsaved-dot")).toHaveCount(0);
  await expect.poll(recoveryCount).toBe(0);
  const again = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "開く", exact: true }).tap();
  await (await again).setFiles({ name: "local.pdf", mimeType: "application/pdf", buffer: Buffer.from(await pdf.save()) });
  await expect.poll(async () => first.evaluate(el => el.clientHeight > el.clientWidth)).toBe(true);
  await expect(first).toHaveAttribute("data-rendered", "true");
  const large = await PDFDocument.create();
  for (let i = 0; i < 320; i++) large.addPage([400 + i, 600]);
  const largeFile = { name: "large.pdf", mimeType: "application/pdf", buffer: Buffer.from(await large.save()) };
  await page.evaluate(() => {
    const observer = new MutationObserver(() => {
      const progress = document.querySelector<HTMLProgressElement>(".busy-card progress");
      if (progress && progress.value > 0 && progress.value < 1) {
        observer.disconnect();
        document.querySelector<HTMLButtonElement>(".busy-card button")!.click();
      }
    });
    observer.observe(document.body, { childList: true, subtree: true, attributes: true });
  });
  const cancelImport = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "開く", exact: true }).tap();
  await (await cancelImport).setFiles(largeFile);
  await expect(page.locator(".status-message")).toContainText("キャンセルしました");
  await expect(page.locator(".document-name")).toContainText("local.pdf");
  const retryImport = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "開く", exact: true }).tap();
  await (await retryImport).setFiles(largeFile);
  await expect(page.locator(".document-name")).toContainText("large.pdf");
  await expect(page.locator(".page-section")).toHaveCount(320);
  await expect(page.locator(".page-caption").last()).toContainText("719 × 600");
  const cached = await page.evaluate(async () => {
    const keys = await caches.keys();
    const cache = await caches.open(keys.find(key => key.startsWith("kikki-pdf:"))!);
    return (await cache.keys()).map(request => new URL(request.url).pathname);
  });
  expect(cached).toContain(new URL("assets/ocr/jpn.traineddata", url).pathname);
  expect(cached).toContain(new URL("assets/NotoSansJP-Regular.otf", url).pathname);
  expect(cached.some(path => path.endsWith(".pdf"))).toBe(false);
  expect(errors).toEqual([]);
});
