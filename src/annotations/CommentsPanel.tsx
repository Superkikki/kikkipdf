import { ReplyThread } from "./ReplyThread";
import { exportReplies, importReplies } from "./replies";
import { Fragment, useEffect, useRef, useState } from "react";
import type { AnnotationEdit, DocumentModel, ReviewStatus } from "../state/model";
import { documentStore } from "../state/store";
import { deleteObject, updateObject } from "../commands/document";
import { usePrompt } from "../components/Prompt";
import { batchComments, type CommentBatchAction } from "./bulk";
import { editAnnotation } from "./commands";
import { buildComments, filterComments, readComments, commentTypes, reviewStatuses, type ImportedComment } from "./comments";
import { commentsCsv } from "./commentCsv";
import { commentsXfdf } from "./commentXfdf";
import { parseCommentsCsv } from "./importCsv";
import { parseXfdf } from "./importXfdf";
import { addImportedMarkups, removeImportedMarkup, updateImportedMarkup } from "./importedMarkup";
import { flushInlineText } from "../editor/flushInlineText";
import { pickFiles, saveBytes } from "../platform/files";

export function CommentsPanel({ model, jump }: { model: DocumentModel; jump: (id: string) => void }) {
  const prompt = usePrompt();
  const editorRef = useRef<HTMLDivElement>(null);
  const toolsRef = useRef<HTMLElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const [batchReview, setBatchReview] = useState<ReviewStatus>("Accepted");
  const [loaded, setLoaded] = useState<{ sources: DocumentModel["sources"]; comments: ImportedComment[] }>();
  const [error, setError] = useState("");
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const [importStatus, setImportStatus] = useState("");
  const [selected, setSelected] = useState("");
  const [query, setQuery] = useState("");
  const [author, setAuthor] = useState("");
  const [status, setStatus] = useState("");
  const [pageId, setPageId] = useState("");
  const [subtype, setSubtype] = useState("");
  const [replyAuthor, setReplyAuthor] = useState("");
  const [replied, setReplied] = useState(false);
  const [offset, setOffset] = useState(0);
  const sources = model.sources;
  useEffect(() => {
    let live = true;
    setError("");
    void Promise.all(Object.values(sources).map(readComments)).then((comments) => {
      if (live) setLoaded({ sources, comments: comments.flat() });
    }).catch(() => { if (live) setError("元のPDFのコメントを読み込めませんでした。"); });
    return () => { live = false; };
  }, [sources]);
  useEffect(() => {
    setReplied(false); setReplyAuthor(""); setSelected(""); setQuery(""); setAuthor(""); setStatus(""); setPageId(""); setSubtype(""); setOffset(0); setSaveError(""); setImportStatus("");
  }, [model.id]);
  const comments = buildComments(model, loaded?.sources === sources ? loaded.comments : []);
  const filtered = filterComments(comments, { query, author, status, pageId, subtype, replied });
  const start = Math.min(offset, Math.max(0, Math.floor((filtered.length - 1) / 100) * 100));
  const current = comments.find((comment) => comment.key === selected);
  const authors = [...new Set(comments.map((comment) => comment.author).filter(Boolean))].sort();
  function update(patch: AnnotationEdit) {
    if (!current) return;
    documentStore.execute(current.importedMarkup ? updateImportedMarkup(current.pageId, current.id, patch)
      : current.added ? updateObject(current.pageId, current.id, patch) : editAnnotation(current.pageId, current.id, patch));
  }
  function resetList() { setSelected(""); setOffset(0); }
  async function shareReplies(read: boolean) {
    if (!flushInlineText()) return;
    setSaving(true); setSaveError(""); setImportStatus("");
    try {
      const snapshot = documentStore.document;
      if (!snapshot || snapshot.id !== model.id || loaded?.sources !== snapshot.sources) return;
      const rows = buildComments(snapshot, loaded.comments);
      if (read) {
        const [file] = await pickFiles("json");
        if (!file) return;
        const { added, skipped, command } = importReplies(snapshot, rows, file.bytes);
        documentStore.execute(command);
        setImportStatus(`返信を${added}件追加しました。重複・対象なしで${skipped}件をスキップしました。`);
      } else {
        await saveBytes(exportReplies(snapshot.id, rows), snapshot.name.replace(/\.k?pdf$/i, "") + "-返信.json");
      }
    } catch (reason) {
      setSaveError(reason instanceof Error ? reason.message : "返信の共有に失敗しました。");
    } finally { setSaving(false); }
  }
  async function importComments(format: "xfdf" | "csv" = "xfdf") {
    if (!flushInlineText()) return;
    setSaveError(""); setImportStatus(""); setSaving(true);
    try {
      const [file] = await pickFiles(format);
      if (!file) return;
      if (!flushInlineText()) return;
      const snapshot = documentStore.document;
      if (!snapshot || snapshot.id !== model.id) throw Error("文書が切り替わりました。読み込み先のPDFで再度実行してください。");
      const result = format === "xfdf" ? await parseXfdf(file.bytes, snapshot) : { entries: parseCommentsCsv(file.bytes, snapshot) };
      if (documentStore.document !== snapshot) throw Error("読み込み中に文書が変更されました。再度実行してください。");
      documentStore.execute(addImportedMarkups(result.entries, format === "csv" ? "CSVコメントを読み込み" : "XFDFコメントを読み込み"));
      resetList();
      setImportStatus(`${result.entries.length}件の注釈を読み込みました。Undoで戻せます。`);
    } catch (reason) {
      setSaveError(reason instanceof Error ? reason.message : "XFDFを読み込めませんでした。");
    } finally { setSaving(false); }
  }
  async function saveComments(filteredOnly: boolean, format: "csv" | "xfdf" = "csv") {
    if (!flushInlineText()) return;
    setSaveError(""); setSaving(true);
    try {
      const snapshot = documentStore.document;
      if (!snapshot || snapshot.id !== model.id || loaded?.sources !== snapshot.sources) return;
      const all = buildComments(snapshot, loaded.comments);
      const rows = filteredOnly ? filterComments(all, { query, author, status, pageId, subtype, replied }) : all;
      const bytes = format === "xfdf" ? await commentsXfdf(snapshot, rows) : commentsCsv(rows);
      await saveBytes(bytes, `${snapshot.name.replace(/\.(pdf|kpdf)$/i, "")}-コメント${filteredOnly ? "-絞り込み" : ""}.${format}`);
    } catch (reason) {
      setSaveError(reason instanceof Error ? reason.message : "コメント一覧を保存できませんでした。");
    } finally { setSaving(false); }
  }
  async function applyBatch(kind: CommentBatchAction["kind"]) {
    if (!flushInlineText()) return;
    setSaveError(""); setImportStatus(""); setSaving(true);
    try {
      const snapshot = documentStore.document;
      if (!snapshot || snapshot.id !== model.id || loaded?.sources !== snapshot.sources) throw Error("コメントの読み込み後に再度実行してください。");
      const all = filterComments(buildComments(snapshot, loaded.comments), { query, author, status, pageId, subtype, replied });
      const rows = all.filter(row => row.editable && (kind !== "review" || row.reviewable));
      if (!rows.length) return;
      if (rows.length > 5000) throw Error("コメントの一括操作は5000件までです。条件を絞り込んでください。");
      let action: CommentBatchAction;
      if (kind === "delete") {
        const result = await prompt.ask({ title: "コメントを一括削除", danger: true, confirm: "削除",
          message: `絞り込み結果のうち、編集できる${rows.length}件を削除します。Undoで戻せます。` });
        if (!result) return;
        action = { kind };
      } else if (kind === "author") {
        const common = rows.every(row => row.author === rows[0].author) ? rows[0].author : "";
        const result = await prompt.ask({ title: "作成者を一括変更", message: `${rows.length}件の作成者を変更します。空欄にすると作成者を解除します。`,
          fields: [{ key: "author", label: "一括変更する作成者", value: common }] });
        if (!result) return;
        action = { kind, author: result.author };
      } else action = { kind, status: batchReview };
      documentStore.execute(batchComments(snapshot, rows, action));
      resetList();
      setImportStatus(documentStore.document === snapshot ? "変更はありません。" : `${rows.length}件を一括変更しました。Undoで戻せます。`);
    } catch (reason) { setSaveError(reason instanceof Error ? reason.message : "コメントを一括変更できません。"); }
    finally { setSaving(false); }
  }
  const editableCount = filtered.filter(row => row.editable).length;
  const reviewableCount = filtered.filter(row => row.editable && row.reviewable).length;
  const cannotExport = loaded?.sources !== sources || !!error || saving;
  const visible = filtered.slice(start, start + 100);
  const keepEditor = current && !visible.includes(current);
  const editor = current && current.editable && <div className="comment-editor" ref={editorRef}>
      <button onClick={() => setSelected("")}>ページ {current.pageIndex + 1} の編集を閉じる ↑</button>
      <label>コメント内容<textarea aria-label="コメント内容" value={current.text}
        onChange={(event) => update({ text: event.target.value })} /></label>
      <label>作成者<input aria-label="コメントの作成者" value={current.author} maxLength={10000}
        onChange={(event) => update({ author: event.target.value })} /></label>
      {current.reviewable && <label>レビュー状態<select aria-label="コメントのレビュー状態" value={current.reviewStatus}
        onChange={(event) => update({ reviewStatus: event.target.value as ReviewStatus })}>
        {Object.entries(reviewStatuses).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>}
      <button className="danger" onClick={() => {
        documentStore.execute(current.importedMarkup ? removeImportedMarkup(current.pageId, current.id)
          : current.added ? deleteObject(current.pageId, current.id) : editAnnotation(current.pageId, current.id, { deleted: true }));
        setSelected("");
      }}>コメントを削除</button>
      <ReplyThread key={current.key} model={model} row={current} author={replyAuthor} setAuthor={setReplyAuthor} />
    </div>;
  return <>
    <div className="comment-filters">
      <label>検索<input ref={searchRef} aria-label="コメントを検索" type="search" value={query}
        onChange={(event) => { setQuery(event.target.value); resetList(); }} placeholder="内容・作成者・返信" /></label>
      <label>作成者<select aria-label="コメントの作成者で絞り込み" value={author}
        onChange={(event) => { setAuthor(event.target.value); resetList(); }}>
        <option value="">すべての作成者</option>
        {authors.map((name) => <option key={name} value={name}>{name}</option>)}
      </select></label>
      <label>状態<select aria-label="コメントの状態で絞り込み" value={status}
        onChange={(event) => { setStatus(event.target.value); resetList(); }}>
        <option value="">すべての状態</option>
        {Object.entries(reviewStatuses).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
      </select></label>
      <label>ページ<select aria-label="コメントのページで絞り込み" value={pageId}
        onChange={(event) => { setPageId(event.target.value); resetList(); }}>
        <option value="">すべてのページ</option>
        {model.pages.map((page, index) => <option key={page.id} value={page.id}>ページ {index + 1}</option>)}
      </select></label>
      <label>種類<select aria-label="コメントの種類で絞り込み" value={subtype}
        onChange={(event) => { setSubtype(event.target.value); resetList(); }}>
        <option value="">すべての種類</option>
        <option value="xfdf">XFDF対応の種類</option>
        {[...new Set(comments.map(comment => comment.subtype).filter((value): value is string => !!value))].sort().map(value =>
          <option key={value} value={value}>{commentTypes[value] ?? value}</option>)}
      </select></label>
      <label className="reply-filter"><input type="checkbox" checked={replied}
        onChange={event => { setReplied(event.target.checked); resetList(); }} />返信ありのみ</label>
      <p role="status">{filtered.length} / {comments.length} 件</p>
      {(query || author || status || pageId || subtype || replied) && <button onClick={() => {
        setReplied(false); setQuery(""); setAuthor(""); setStatus(""); setPageId(""); setSubtype(""); resetList();
      }}>絞り込みを解除</button>}
    </div>
    <div className="comment-shortcuts">
      <button onClick={() => toolsRef.current?.focus()}>共有・入出力・一括変更 ↓</button>
    </div>
    {prompt.dialog}
    {loaded?.sources !== sources && !error && <p className="empty-panel" role="status">コメントを読み込み中…</p>}
    {(keepEditor ? [current, ...visible] : visible).map((comment) => <Fragment key={comment.key}>{!(keepEditor && current === comment) && <button
      className={`comment-card ${selected === comment.key ? "active" : ""}`} aria-expanded={selected === comment.key}
      onClick={() => {
        setSelected(comment.key);
        jump(comment.pageId);
        if (comment.editable) requestAnimationFrame(() => editorRef.current?.scrollIntoView({ block: "start" }));
      }}>
      <small>ページ {comment.pageIndex + 1} · {comment.author || "作成者なし"}</small>
      {comment.reviewable && <small className="comment-state">{reviewStatuses[comment.reviewStatus]}</small>}
      <p>{comment.text || "（内容なし）"}</p>
      {!!comment.replies?.length && <small>返信 {comment.replies.length}件</small>}
    </button>}{current === comment && editor}</Fragment>)}
    {filtered.length > 100 && <div className="comment-pagination">
      <button disabled={start === 0} onClick={() => { setSelected(""); setOffset(start - 100); }}>前の100件</button>
      <span>{start + 1}–{Math.min(start + 100, filtered.length)}</span>
      <button disabled={start + 100 >= filtered.length} onClick={() => { setSelected(""); setOffset(start + 100); }}>次の100件</button>
    </div>}
    {error && <p className="warning" role="alert">{error}</p>}
    {!filtered.length && loaded?.sources === sources && <p className="empty-panel">条件に一致するコメントがありません。</p>}
    <p className="empty-panel">コメントを選ぶと内容・作成者を編集できます。レビュー状態はメモ注釈に対応します。</p>
    <section className="comment-tools" ref={toolsRef} tabIndex={-1}>
      <strong>返信の共有</strong>
      <p className="hint">同じ .kpdf を開いた人と、全件の返信をJSONで交換できます。重複は除き、削除は同期しません。</p>
      <div className="comment-export">
        <button disabled={cannotExport || !comments.some(row => row.replies?.length)} onClick={() => void shareReplies(false)}>全返信をJSON保存</button>
        <button disabled={cannotExport} onClick={() => void shareReplies(true)}>返信を取り込む</button>
      </div>
      {saveError && <p className="warning" role="alert">{saveError}</p>}
      {importStatus && <p role="status">{importStatus}</p>}
      <strong>コメントの入出力</strong>
      <div className="comment-export">
        <button disabled={saving} onClick={() => void importComments()}>XFDFを読み込む</button>
        <button disabled={saving} onClick={() => void importComments("csv")}>CSVを読み込む</button>
        <p className="hint">CSVは位置情報を含まないため、各コメントを指定ページの新しい付箋として追加します。</p>
      </div>

      <div className="comment-export">
        <button disabled={cannotExport || !comments.length} onClick={() => void saveComments(false)}>全件をCSV保存</button>
        <button disabled={cannotExport || !filtered.length} onClick={() => void saveComments(true)}>絞り込み結果をCSV保存</button>
      </div>
      <div className="comment-export">
        <button disabled={cannotExport || !comments.length} onClick={() => void saveComments(false, "xfdf")}>全件をXFDF保存</button>
        <button disabled={cannotExport || !filtered.length} onClick={() => void saveComments(true, "xfdf")}>絞り込み結果をXFDF保存</button>
      </div>
      <fieldset className="comment-bulk" disabled={cannotExport}>
        <legend>絞り込み結果を一括変更</legend>
        <p className="hint">編集できる{editableCount}件が対象です。一覧の次ページも含めます（最大5000件）。</p>
        <label>一括レビュー状態<select aria-label="一括レビュー状態" value={batchReview}
          onChange={event => setBatchReview(event.target.value as ReviewStatus)}>
          {Object.entries(reviewStatuses).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select></label>
        <button disabled={!reviewableCount || reviewableCount > 5000} onClick={() => void applyBatch("review")}>メモ注釈{reviewableCount}件を一括レビュー</button>
        <button disabled={!editableCount || editableCount > 5000} onClick={() => void applyBatch("author")}>作成者を一括変更</button>
        <button className="danger" disabled={!editableCount || editableCount > 5000} onClick={() => void applyBatch("delete")}>絞り込み結果を一括削除</button>
      </fieldset>
      <button onClick={() => searchRef.current?.focus()}>検索に戻る ↑</button>
    </section>
  </>;
}
