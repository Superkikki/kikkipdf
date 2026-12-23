import { withAbort } from "../commands/abort";
import { ASSETS } from "../config";
import { readBookmarks } from "../pages/bookmarks";
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
} from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import {
  emptyDocument,
  uid,
  type DocumentModel,
  type ImageAsset,
  type Source,
  type PageModel,
} from "../state/model";
import type { LocalFile } from "../platform/files";
import { previewDirectPage } from "../export/client";
import { directReferences, directImageEdits } from "../direct/model";
import { validPageLabel } from "../pages/labels";
GlobalWorkerOptions.workerSrc = workerUrl;
const cache = new Map<string, Promise<PDFDocumentProxy>>();
interface PageLease {
  ready: Promise<{ pdf: PDFDocumentProxy; index: number }>;
  release(): void;
}
const previews = new Map<
  string,
  { users: number; ready: PageLease["ready"]; controller: AbortController }
>();
/** Share previews only while a visible viewer, thumbnail or search holds a lease. */
export function acquirePagePdf(source: Source, page: PageModel, assets: Record<string, ImageAsset> = {}): PageLease {
  const refs = directReferences(page), images = directImageEdits(page);
  if (!refs.length && !images.length)
    return {
      ready: sourcePdf(source).then((pdf) => ({
        pdf,
        index: page.sourceIndex,
      })),
      release() {},
    };
  const key = `${source.id}:${page.sourceIndex}:${JSON.stringify({ refs, images, visibility: source.layerVisibility, names: source.layerNames })}`;
  let entry = previews.get(key);
  if (!entry) {
    const controller = new AbortController();
    const ready = previewDirectPage(
      source,
      {
        ...page,
        objects: page.objects.filter((o) => o.kind === "direct-text" || o.kind === "direct-image"),
      },
      controller.signal,
      Object.fromEntries(images.filter(edit => !edit.deleted && edit.imageId).map(edit => [edit.imageId!, assets[edit.imageId!]])),
    ).then(async (bytes) => ({
      pdf: await getDocument({
        data: bytes,
        cMapUrl: ASSETS + "pdfjs/cmaps/",
        cMapPacked: true,
        standardFontDataUrl: ASSETS + "pdfjs/standard_fonts/",
        wasmUrl: ASSETS + "pdfjs/wasm/",
      }).promise,
      index: 0,
    }));
    ready.catch(() => {});
    entry = { ready, controller, users: 0 };
    previews.set(key, entry);
  }
  entry.users++;
  const captured = entry;
  let released = false;
  return {
    ready: entry.ready,
    release() {
      if (released) return;
      released = true;
      if (--captured.users === 0) {
        if (previews.get(key) === captured) previews.delete(key);
        captured.controller.abort();
        void captured.ready
          .then(({ pdf }) => pdf.loadingTask.destroy())
          .catch(() => {});
      }
    },
  };
}
function startPdf(source: Source) {
  return getDocument({
    data: source.bytes.slice(),
    cMapUrl: ASSETS + "pdfjs/cmaps/",
    cMapPacked: true,
    standardFontDataUrl: ASSETS + "pdfjs/standard_fonts/",
    wasmUrl: ASSETS + "pdfjs/wasm/",
  });
}

export function sourcePdf(source: Source): Promise<PDFDocumentProxy> {
  const existing = cache.get(source.id);
  if (existing) return existing;
  const task = startPdf(source);
  cache.set(source.id, task.promise);
  void task.promise.catch(() => {
    if (cache.get(source.id) === task.promise) cache.delete(source.id);
    void task.destroy().catch(() => {});
  });
  return task.promise;
}
export async function releasePdfs(keep: DocumentModel["sources"] = {}) {
  for (const entry of previews.values()) {
    entry.controller.abort();
    void entry.ready
      .then(({ pdf }) => pdf.loadingTask.destroy())
      .catch(() => {});
  }
  previews.clear();
  for (const [id, p] of cache) {
    // The incoming document has already been parsed by importPdf.
    if (Object.hasOwn(keep, id)) continue;
    cache.delete(id);
    void p.then((d) => d.loadingTask.destroy()).catch(() => {});
  }
}
export async function importPdf(
  file: LocalFile,
  progress: (n: number, label?: string) => void = () => {},
  signal: AbortSignal = new AbortController().signal,
): Promise<DocumentModel> {
  signal.throwIfAborted();
  const source: Source = { id: uid(), name: file.name, bytes: file.bytes };
  const task = startPdf(source);
  try {
    const pdf = await withAbort(task.promise, signal);
    const model = emptyDocument(file.name);
    model.path = file.path;
    model.sources[source.id] = source;
    const labels = await withAbort(pdf.getPageLabels().catch(() => null), signal);
    // Bound concurrent worker requests and preserve page order even if replies race.
    const batchSize = 8;
    for (let start = 0; start < pdf.numPages; start += batchSize) {
      signal.throwIfAborted();
      const count = Math.min(batchSize, pdf.numPages - start);
      const pages = await withAbort(Promise.all(
        Array.from({ length: count }, (_, offset) => pdf.getPage(start + offset + 1)),
      ), signal);
      pages.forEach((page, offset) => {
        const index = start + offset;
        const label = labels?.[index];
        const { width, height } = page.getViewport({ scale: 1, rotation: 0 });
        model.pages.push({
          id: uid(),
          ...(typeof label === "string" && validPageLabel(label) ? { label } : {}),
          sourceId: source.id, sourceIndex: index, width, height,
          rotation: page.rotate, objects: [],
        });
      });
      const done = model.pages.length;
      progress(done / pdf.numPages, `PDFを読み込み中（${done} / ${pdf.numPages}ページ）`);
      if (done % 32 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    signal.throwIfAborted();
    model.bookmarks = await withAbort(readBookmarks(pdf, model.pages).catch(() => []), signal);
    const metadata = await withAbort(pdf.getMetadata().catch(() => null), signal);
    const info = (metadata?.info ?? {}) as Record<string, unknown>;
    model.metadata = {
      title: String(info.Title ?? ""),
      author: String(info.Author ?? ""),
      subject: String(info.Subject ?? ""),
      keywords: String(info.Keywords ?? ""),
    };
    signal.throwIfAborted();
    cache.set(source.id, task.promise);
    return model;
  } catch (error) {
    void task.destroy().catch(() => {});
    throw error;
  }
}
