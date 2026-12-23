import { expect, it } from "vitest";
import { blankPage, emptyDocument, newObject, uid } from "../src/state/model";
import { buildComments, filterComments } from "../src/annotations/comments";
import { editReplies, exportReplies, importReplies } from "../src/annotations/replies";
import { openProject, saveProject } from "../src/state/project";
import { History } from "../src/commands/history";

function fixture() {
  return { ...emptyDocument(), pages: [{ ...blankPage(), objects: [newObject("note", 1, 1), newObject("highlight", 10, 20)] }] };
}
const reply = { id: uid(), author: "テスト", text: "確認済み", created: new Date().toISOString() };

it("round trips threads and merges only new replies in one undo step", async () => {
  const doc = fixture();
  const rows = buildComments(doc, []);
  const edited = editReplies(doc, rows[0], [reply]).apply(doc);
  const restored = await openProject(await saveProject(edited));
  const comments = buildComments(restored, []);
  expect(comments[0].replies).toEqual([reply]);
  expect(filterComments(comments, { query: "ﾃｽﾄ", author: "", status: "", pageId: "", replied: true })).toEqual([comments[0]]);
  const bytes = exportReplies(restored.id, comments);
  const history = new History(doc);
  const result = importReplies(doc, rows, bytes);
  expect(result.added).toBe(1);
  history.execute(result.command);
  const merged = history.current.document;
  const again = importReplies(merged, buildComments(merged, []), bytes);
  expect(again.skipped).toBe(1);
  history.execute(again.command);
  history.undo();
  expect(history.current.document).toBe(doc);
  history.redo();
  expect(buildComments(history.current.document, [])[0].replies).toEqual([reply]);
});

it("rejects cross-document, conflicting, malformed and stale imports", () => {
  const doc = fixture();
  const rows = buildComments(doc, []);
  const file = exportReplies(doc.id, [{ ...rows[0], replies: [reply] }]);
  expect(() => importReplies(fixture(), rows, file)).toThrow(/別の文書/);
  expect(() => importReplies(doc, rows, new Uint8Array())).toThrow(/形式/);
  expect(() => importReplies(doc, [{ ...rows[0], replies: [{ ...reply, text: "変更" }] }], file)).toThrow(/異なる内容/);
  expect(() => importReplies(doc, rows, file).command.apply(fixture())).toThrow(/変更/);
  expect(importReplies(doc, [], file).skipped).toBe(1);
  expect(() => editReplies(doc, rows[0], [{ ...reply, text: " " }])).toThrow();
});
