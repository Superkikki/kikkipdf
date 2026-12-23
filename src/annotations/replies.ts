import { z } from "zod";
import type { DocumentModel } from "../state/model";
import type { CommentRow } from "./comments";
import type { Command } from "../commands/history";

const replySchema = z.object({
  id: z.uuid(),
  author: z.string().max(200),
  text: z.string().trim().min(1).max(4000),
  created: z.iso.datetime({ precision: 3 }),
});
export type Reply = z.infer<typeof replySchema>;
export const repliesSchema = z.array(replySchema).max(500)
  .refine(items => new Set(items.map(item => item.id)).size === items.length);

const exchange = z.object({
  format: z.literal("kikki-replies-v1"),
  documentId: z.string().min(1).max(200),
  threads: z.array(z.object({ key: z.string().max(1000), replies: repliesSchema })).max(5000),
});
const limit = 8 * 1024 * 1024;
const target = (row: CommentRow) => JSON.stringify([row.pageId, row.added ? "object" : row.importedMarkup ? "markup" : "source", row.id]);

export function exportReplies(documentId: string, rows: CommentRow[]) {
  const threads = rows.filter(row => row.replies?.length).map(row => ({ key: target(row), replies: row.replies }));
  const bytes = new TextEncoder().encode(JSON.stringify({ format: "kikki-replies-v1", documentId, threads }));
  if (threads.length > 5000 || bytes.length > limit) throw Error("返信の共有は5000スレッド・8MBまでです。");
  return bytes;
}

function replaceThreads(snapshot: DocumentModel, changes: Map<CommentRow, Reply[]>, label: string): Command {
  return { label, apply(document) {
    if (document !== snapshot) throw Error("文書が変更されました。もう一度お試しください。");
    if (!changes.size) return document;
    const groups = new Map<string, Map<CommentRow, Reply[]>>();
    for (const [row, replies] of changes) {
      const group = groups.get(row.pageId) ?? new Map();
      group.set(row, replies);
      groups.set(row.pageId, group);
    }
    return { ...document, pages: document.pages.map(page => {
      const group = groups.get(page.id);
      if (!group) return page;
      const objects = new Map<string, Reply[]>(), markups = new Map<string, Reply[]>();
      const annotationEdits = { ...page.annotationEdits };
      for (const [row, replies] of group) {
        if (row.added) objects.set(row.id, replies);
        else if (row.importedMarkup) markups.set(row.id, replies);
        else annotationEdits[row.id] = { ...annotationEdits[row.id], replies };
      }
      return { ...page, annotationEdits,
        objects: page.objects.map(o => objects.has(o.id) ? { ...o, replies: objects.get(o.id) } : o),
        importedMarkups: page.importedMarkups?.map(m => markups.has(m.id) ? { ...m, replies: markups.get(m.id) } : m),
      };
    }) };
  } };
}

export function editReplies(snapshot: DocumentModel, row: CommentRow, replies: Reply[]) {
  if (!row.editable || !repliesSchema.safeParse(replies).success) throw Error("返信は1件4000文字、各コメント500件までです。");
  return replaceThreads(snapshot, new Map([[row, replies]]), "コメントの返信を変更");
}

export function importReplies(snapshot: DocumentModel, rows: CommentRow[], bytes: Uint8Array) {
  if (bytes.length > limit) throw Error("返信ファイルは8MBまでです。");
  let parsed;
  try { parsed = exchange.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))); }
  catch { throw Error("返信用JSONの形式を確認してください。"); }
  if (parsed.documentId !== snapshot.id) throw Error("別の文書の返信です。同じ編集プロジェクトを開いてください。");
  const index = new Map(rows.filter(row => row.editable).map(row => [target(row), row]));
  const changes = new Map<CommentRow, Reply[]>();
  let added = 0, skipped = 0;
  for (const thread of parsed.threads) {
    const row = index.get(thread.key);
    if (!row) { skipped += thread.replies.length; continue; }
    const existing = changes.get(row) ?? row.replies ?? [];
    const byId = new Map(existing.map(reply => [reply.id, reply]));
    for (const reply of thread.replies) {
      const old = byId.get(reply.id);
      if (old) {
        if (old.author !== reply.author || old.text !== reply.text || old.created !== reply.created)
          throw Error("同じIDの返信に異なる内容があります。取り込みを中止しました。");
        skipped++;
      } else { byId.set(reply.id, reply); added++; }
    }
    if (byId.size > 500) throw Error("取り込むと1つのコメントの返信が500件を超えます。");
    if (byId.size !== existing.length)
      changes.set(row, [...byId.values()].sort((a, b) => a.created.localeCompare(b.created)));
  }
  return { added, skipped, command: replaceThreads(snapshot, changes, "共有された返信を取り込み") };
}
