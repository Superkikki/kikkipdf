/// <reference lib="webworker" />
import { ASSETS } from "../config";
import { processPdf, type ProcessingOptions } from "../optimization/engine";
import { saveProject, openProject, zipFiles } from "../state/project";
import { exportPdf, inspectForms, imagesToPdf } from "./engine";
import type { DocumentModel } from "../state/model";
import { splitPdfZip } from "./split";
import { inspectFont } from "../fonts/inspect";
import {
  inspectDirectText,
  rewrittenPage,
  isolatedImagePdf,
} from "../direct/content";
import {
  directReferences,
  directImageEdits,
  type SourceImageReference,
} from "../direct/model";
import { PDFDocument, PDFName, PDFObjectCopier, PDFPage } from "pdf-lib";
import { OptionalContentSource, writeOptionalContent } from "./optionalContent";
import type { Source, PageModel, ImageAsset } from "../state/model";
import {
  inspectAttachments,
  extractAttachment,
} from "../attachments/pdfAttachments";
import { attachmentsZip } from "../attachments/archive";
import type { AttachmentModel } from "../attachments/batch";
import { BinaryStore, restoreBinaries, type BinaryValue } from "../state/binaryStore";
export interface WorkerMessage {
  request: BinaryValue<WorkerRequest>;
  binaries: Record<string, Uint8Array>;
  retain: string[];
}
export type WorkerRequest =
  | { id: number; type: "accessibility"; model: DocumentModel }
  | { id: number; type: "processPdf"; bytes: Uint8Array; options: ProcessingOptions }
  | {
      id: number;
      type: "imageExtract";
      bytes: Uint8Array;
      reference: SourceImageReference;
    }
  | { id: number; type: "directInspect"; bytes: Uint8Array; index: number }
  | {
      id: number;
      type: "directPreview";
      source: Source;
      page: PageModel;
      images: Record<string, ImageAsset>;
    }
  | { id: number; type: "fontInspect"; bytes: Uint8Array; name: string }
  | {
      id: number;
      type: "split";
      model: DocumentModel;
      indices: number[];
      groupSize: number;
    }
  | { id: number; type: "attachmentZip"; model: AttachmentModel; attachmentIds: string[] }
  | { id: number; type: "attachments"; model: Pick<DocumentModel, "sources"> }
  | {
      id: number;
      type: "attachmentExtract";
      model: Pick<DocumentModel, "sources" | "attachments">;
      attachmentId: string;
    }
  | { id: number; type: "projectSave"; model: DocumentModel }
  | { id: number; type: "projectOpen"; bytes: Uint8Array }
  | { id: number; type: "zip"; files: Record<string, Uint8Array> }
  | { id: number; type: "export"; model: DocumentModel; indices?: number[] }
  | { id: number; type: "forms"; model: Pick<DocumentModel, "sources"> }
  | { id: number; type: "images"; images: Parameters<typeof imagesToPdf>[0] };
let font: Promise<Uint8Array> | undefined;
const binaries = new BinaryStore();
self.onmessage = async (e: MessageEvent<WorkerMessage>) => {
  const id = e.data.request.id;
  try {
    binaries.register(e.data.binaries);
    binaries.retain(new Set(e.data.retain));
    const req = restoreBinaries<WorkerRequest>(e.data.request, binaries.get);
    let result: unknown;
    if (req.type === "accessibility") {
      const { inspectAccessibility } = await import("../accessibility/inspect");
      result = await inspectAccessibility(await exportPdf(req.model));
    }
    else if (req.type === "processPdf") result = await processPdf(req.bytes, req.options, progress => postMessage({ id, progress }));
    else if (req.type === "imageExtract")
      result = await isolatedImagePdf(req.bytes, req.reference);
    else if (req.type === "directInspect")
      result = await inspectDirectText(req.bytes, req.index);
    else if (req.type === "directPreview") {
      const input = await PDFDocument.load(req.source.bytes),
        source = input.getPage(req.page.sourceIndex);
      if (req.page.sourceId !== req.source.id)
        throw Error("画像・文字の参照元が一致しません。");
      const refs = directReferences(req.page);
      if (refs.some((r) => r.sourceId !== req.source.id))
        throw Error("文字の参照元が一致しません。");
      const rewritten = await rewrittenPage(
        source,
        req.page.sourceIndex,
        refs,
        directImageEdits(req.page),
        req.images,
      );
      if (rewritten.resources)
        source.node.set(PDFName.of("Resources"), rewritten.resources);
      source.node.set(
        PDFName.of("Contents"),
        input.context.register(input.context.flateStream(rewritten.bytes)),
      );
      const output = await PDFDocument.create();
      const copier = PDFObjectCopier.for(input.context, output.context);
      const layers = new OptionalContentSource(input, output, copier, req.source.layerVisibility, req.source.layerNames, req.source.layerPresets);
      const node = copier.copy(source.node);
      const page = PDFPage.of(node, output.context.register(node), output);
      output.addPage(page);
      writeOptionalContent(output, [layers.finish()]);
      result = await output.save();
    } else if (req.type === "export" || req.type === "split") {
      font ??= fetch(ASSETS + "NotoSansJP-Regular.otf")
        .then((r) => {
          if (!r.ok) throw Error("ローカル日本語フォントを読み込めません。");
          return r.arrayBuffer();
        })
        .then((b) => new Uint8Array(b))
        .catch(error => { font = undefined; throw error; });
      result =
        req.type === "split"
          ? await splitPdfZip(
              req.model,
              req.indices,
              req.groupSize,
              await font,
              (progress) => postMessage({ id: req.id, progress }),
            )
          : await exportPdf(
              req.model,
              await font,
              { indices: req.indices },
              (progress) => postMessage({ id: req.id, progress }),
            );
    } else if (req.type === "attachments")
      result = await inspectAttachments(req.model);
    else if (req.type === "attachmentZip")
      result = await attachmentsZip(req.model, req.attachmentIds, progress => postMessage({ id: req.id, progress }));
    else if (req.type === "attachmentExtract")
      result = await extractAttachment(req.model, req.attachmentId);
    else if (req.type === "projectSave") result = await saveProject(req.model);
    else if (req.type === "projectOpen") result = await openProject(req.bytes);
    else if (req.type === "zip") result = zipFiles(req.files);
    else if (req.type === "forms") result = await inspectForms(req.model);
    else if (req.type === "fontInspect")
      result = await inspectFont(req.bytes, req.name);
    else result = await imagesToPdf(req.images);
    if (result instanceof Uint8Array) {
      // Added attachments can return a view into cached input. Keep that cache intact.
      const output = binaries.owns(result.buffer) ? result.slice() : result;
      postMessage({ id: req.id, result: output }, [output.buffer]);
    }
    else if (req.type === "processPdf") {
      const output = result as import("../optimization/engine").OptimizationResult;
      const bytes = binaries.owns(output.bytes.buffer) ? output.bytes.slice() : output.bytes;
      postMessage({ id, result: { ...output, bytes } }, [bytes.buffer]);
    } else postMessage({ id: req.id, result });
  } catch (error) {
    postMessage({
      id,
      error: error instanceof Error ? error.message : "PDF処理に失敗しました。",
    });
  }
};
