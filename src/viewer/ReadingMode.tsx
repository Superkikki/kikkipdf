import { useEffect, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { Dialog } from "../components/Dialog";
import { extractPageTexts } from "../export/batch";
import type { DocumentModel } from "../state/model";

function ReadingPage({ model, index, size }: { model: DocumentModel; index: number; size: number }) {
  const [text, setText] = useState("");
  const [message, setMessage] = useState("本文を読み込み中…");
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    // Extracted text could expose content hidden under a mask.
    if (model.pages[index].objects.some(o => o.kind === "redaction" || o.kind === "replacement")) {
      setMessage("墨消し候補や見た目の置換があるページは本文を表示できません。");
      return;
    }
    void extractPageTexts(model, [index], () => {}, signal).then(([value]) => {
      if (signal.aborted) return;
      const body = value.trim();
      setText(body);
      setMessage(body ? "" : "文字が見つかりません。画像だけのページはOCRをお試しください。");
    }).catch(() => {
      if (!signal.aborted) setMessage("このページの本文を読み込めませんでした。");
    });
    return () => controller.abort();
  }, [index, model]);

  return <article tabIndex={0} aria-label="ページ本文" style={{ fontSize: size }}>
    {message ? <p role="status">{message}</p> : text}
  </article>;
}

export function ReadingMode({ model, initial, close }: {
  model: DocumentModel;
  initial: number;
  close: (index: number) => void;
}) {
  const [index, setIndex] = useState(initial);
  const [size, setSize] = useState(20);
  return <Dialog title="読書モード" className="reading-mode" onClose={() => close(index)}>
    <div className="reading-settings">
      <span>本文のみ · 読み順が変わる場合があります</span>
      <button aria-label="文字を小さく" disabled={size <= 14} onClick={() => setSize(size - 2)}>A−</button>
      <output>{size}px</output>
      <button aria-label="文字を大きく" disabled={size >= 36} onClick={() => setSize(size + 2)}>A＋</button>
    </div>
    <ReadingPage key={index} model={model} index={index} size={size} />
    <footer>
      <button disabled={!index} onClick={() => setIndex(index - 1)}><ChevronLeft size={16} />前へ</button>
      <span aria-live="polite">{index + 1} / {model.pages.length}</span>
      <button disabled={index === model.pages.length - 1} onClick={() => setIndex(index + 1)}>次へ<ChevronRight size={16} /></button>
    </footer>
  </Dialog>;
}
