import { useState } from "react";
import { uid, type DocumentModel } from "../state/model";
import { documentStore } from "../state/store";
import type { CommentRow } from "./comments";
import { editReplies, type Reply } from "./replies";

export function ReplyThread({ model, row, author, setAuthor }: {
  model: DocumentModel; row: CommentRow; author: string; setAuthor: (value: string) => void;
}) {
  const [text, setText] = useState("");
  const [error, setError] = useState("");
  const replies = row.replies ?? [];
  function change(next: Reply[]) {
    try {
      documentStore.execute(editReplies(model, row, next));
      setError("");
      return true;
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "返信を変更できませんでした。");
      return false;
    }
  }
  function post() {
    if (!text.trim()) return;
    if (change([...replies, { id: uid(), author: author.trim(), text: text.trim(), created: new Date().toISOString() }])) setText("");
  }
  return <section className="reply-thread" aria-label="返信">
    <strong>返信 {replies.length}件</strong>
    {replies.map(reply => <article key={reply.id}>
      <b>{reply.author || "匿名"}</b>
      <time dateTime={reply.created}>{new Date(reply.created).toLocaleString("ja-JP")}</time>
      <p>{reply.text}</p>
      <button onClick={() => change(replies.filter(item => item !== reply))}>返信を削除</button>
    </article>)}
    <input aria-label="返信者名" placeholder="返信者名（任意）" value={author} maxLength={200}
      onChange={event => setAuthor(event.target.value)} />
    <textarea aria-label="返信内容" placeholder="返信を書く（Ctrl + Enter）" rows={3} maxLength={4000}
      value={text} onChange={event => setText(event.target.value)}
      onKeyDown={event => {
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && !event.nativeEvent.isComposing) {
          event.preventDefault(); event.stopPropagation(); post();
        }
      }} />
    <button className="primary" disabled={!text.trim()} onClick={post}>返信を追加</button>
    {error && <p className="warning" role="alert">{error}</p>}
    <small>返信を残すには編集プロジェクト（.kpdf）を保存してください。PDF・CSV・XFDFには含まれません。</small>
  </section>;
}
