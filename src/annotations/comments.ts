import type { DocumentModel, ReviewStatus, Source } from "../state/model";
import { sourcePdf } from "../viewer/pdf";

export const commentTypes: Record<string, string> = {
  Text: "メモ", Highlight: "蛍光ペン", Underline: "下線", StrikeOut: "取り消し線", Ink: "手描き",
  Squiggly: "波線", FreeText: "テキスト注釈", Stamp: "スタンプ", Caret: "挿入位置",
  Circle: "円", Square: "矩形", Polygon: "多角形", PolyLine: "折れ線",
};

export const reviewStatuses: Record<ReviewStatus, string> = {
  None: "未確認", Accepted: "承認", Rejected: "却下", Cancelled: "取消", Completed: "完了",
};
export interface ImportedComment {
  id: string; sourceId: string; sourceIndex: number; text: string; author: string;
  reviewStatus: ReviewStatus; reviewable: boolean; subtype?: string;
}
export interface CommentRow {
  id: string; key: string; pageId: string; pageIndex: number; text: string; author: string;
  reviewStatus: ReviewStatus; reviewable: boolean; subtype?: string; added: boolean; editable: boolean;
  replies?: import("./replies").Reply[];
  importedMarkup?: boolean;
}
const markup = new Set(["Text", "Highlight", "Underline", "StrikeOut", "Squiggly", "Ink", "FreeText", "Stamp", "Caret", "Circle", "Square", "Polygon", "PolyLine"]);
const cache = new WeakMap<Uint8Array, Promise<Omit<ImportedComment, "sourceId">[]>>();

export async function readComments(source: Source): Promise<ImportedComment[]> {
  let ready = cache.get(source.bytes);
  if (!ready) {
    ready = (async () => {
      const pdf = await sourcePdf(source);
      const result: Omit<ImportedComment, "sourceId">[] = [];
      for (let i = 0; i < pdf.numPages; i++) {
        const page = await pdf.getPage(i + 1);
        for (const annotation of await page.getAnnotations()) {
          if (!markup.has(annotation.subtype)) continue;
          const reviewable = annotation.subtype === "Text";
          const state = annotation.stateModel === "Review" && Object.hasOwn(reviewStatuses, annotation.state)
            ? annotation.state as ReviewStatus : "None";
          result.push({ id: String(annotation.id), sourceIndex: i, text: String(annotation.contentsObj?.str ?? ""),
            author: String(annotation.titleObj?.str ?? ""), reviewStatus: state, reviewable, subtype: annotation.subtype });
        }
        if (i % 10 === 0) await new Promise((resolve) => setTimeout(resolve, 0));
      }
      return result;
    })();
    cache.set(source.bytes, ready);
    ready.catch(() => cache.delete(source.bytes));
  }
  return (await ready).map((comment) => ({ ...comment, sourceId: source.id }));
}

export function buildComments(model: DocumentModel, imported: ImportedComment[]): CommentRow[] {
  const byPage = new Map<string, ImportedComment[]>();
  for (const comment of imported) {
    const key = `${comment.sourceId}:${comment.sourceIndex}`;
    const group = byPage.get(key) ?? [];
    group.push(comment);
    byPage.set(key, group);
  }
  return model.pages.flatMap((page, pageIndex) => [
    ...(byPage.get(`${page.sourceId}:${page.sourceIndex}`) ?? [])
      .filter((comment) => !page.annotationEdits?.[comment.id]?.deleted)
      .map((comment) => ({ id: comment.id, key: `${page.id}:${comment.id}`, pageId: page.id, pageIndex,
        text: page.annotationEdits?.[comment.id]?.text ?? comment.text,
        author: page.annotationEdits?.[comment.id]?.author ?? comment.author,
        replies: page.annotationEdits?.[comment.id]?.replies,
        reviewStatus: page.annotationEdits?.[comment.id]?.reviewStatus ?? comment.reviewStatus,
        subtype: comment.subtype, reviewable: comment.reviewable, added: false, editable: /^\d+R\d*$/.test(comment.id) })),
    ...(page.importedMarkups ?? []).map(markup => ({
      id: markup.id, key: `${page.id}:xfdf:${markup.id}`, pageId: page.id, pageIndex,
      replies: markup.replies, text: markup.text, author: markup.author, reviewStatus: markup.reviewStatus, subtype: markup.subtype,
      reviewable: markup.subtype === "Text", added: false, editable: true, importedMarkup: true,
    })),
    ...page.objects.filter((object) => ["note", "highlight", "underline", "strike", "ink"].includes(object.kind)).map((object) => ({
      id: object.id, key: object.id, replies: object.replies, pageId: page.id, pageIndex, text: object.text ?? "", author: object.author ?? "",
      reviewStatus: object.reviewStatus ?? "None", subtype: object.kind === "note" ? "Text" : object.kind === "highlight" ? "Highlight" : object.kind === "underline" ? "Underline" : object.kind === "strike" ? "StrikeOut" : "Ink",
      reviewable: object.kind === "note", added: true, editable: true,
    })),
  ]);
}

export interface CommentFilters { query: string; author: string; status: string; pageId: string; subtype?: string; replied?: boolean }
const normalized = (text: string) => text.normalize("NFKC").toLocaleLowerCase();
export function filterComments(comments: CommentRow[], filters: CommentFilters) {
  const query = normalized(filters.query.trim());
  return comments.filter((comment) => (!query || normalized(`${comment.text}\n${comment.author}`).includes(query) ||
    comment.replies?.some(reply => normalized(`${reply.text}\n${reply.author}`).includes(query))) &&
    (!filters.replied || !!comment.replies?.length) &&
    (!filters.author || comment.author === filters.author) &&
    (!filters.status || (comment.reviewable && comment.reviewStatus === filters.status)) &&
    (!filters.pageId || comment.pageId === filters.pageId) &&
    (!filters.subtype || (filters.subtype === "xfdf" ? ["Text", "Highlight", "Underline", "StrikeOut", "Ink"].includes(comment.subtype ?? "") : comment.subtype === filters.subtype)));
}
