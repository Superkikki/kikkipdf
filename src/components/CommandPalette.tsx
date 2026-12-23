import { PWA } from "../config";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { ArrowRight, Search } from "lucide-react";
import type { BookmarkDestination, BookmarkModel, DocumentModel } from "../state/model";
import type { Tool } from "../viewer/PageView";
import type { ZoomMode } from "../viewer/zoom";
import type { Action } from "./Toolbar";
import { Dialog } from "./Dialog";
import {
  fileActions, pageActions, matchOperations, needsDocument, normalizeQuery, panels,
  type Operation, type Panel,
} from "./operations";

export interface PaletteNavigation {
  model: DocumentModel | null;
  jump: (id: string, destination?: BookmarkDestination) => void;
  openPanel: (tab: Panel) => void;
  setQuery: (query: string) => void;
  zoom: (value: ZoomMode) => void;
}

interface Props {
  navigation: PaletteNavigation;
  action: (id: Action) => void;
  chooseTool: (id: Tool, group: string) => void;
  canUndo: boolean;
  canRedo: boolean;
  toggleTheme: () => void;
  close: () => void;
}

const aliases: Partial<Record<Action, string>> = {
  open: "PDF ファイル open", new: "作成 白紙", save: "上書き save",
  merge: "統合 連結 まとめる merge", optimize: "軽量化 サイズ縮小 compress",
  crop: "切り抜き クロップ", pageOrder: "並べ替え 入れ替え",
  duplicate: "コピー", delete: "消去", metadata: "文書情報 タイトル",
  officeExportWord: "docx", officeExportExcel: "xlsx", officeExportPowerPoint: "pptx",
  ocr: "文字認識 スキャン 読み取り", compare: "差分", decorate: "透かし ヘッダー フッター",
  encrypt: "暗号化 保護", forms: "入力欄 計算", image: "写真 挿入",
};

const tools: [Tool, string, string, string?][] = [
  ["select", "選択", "編集"], ["text", "テキストを追加", "編集", "文字入力"],
  ["link", "リンクを追加", "編集"], ["rect", "矩形", "編集", "四角"],
  ["ellipse", "円", "編集"], ["line", "直線", "編集"], ["arrow", "矢印", "編集"],
  ["ink", "ペン", "注釈", "手書き"], ["highlight", "蛍光ペン", "注釈", "ハイライト"],
  ["underline", "下線", "注釈"], ["strike", "取り消し線", "注釈"], ["note", "付箋", "注釈"],
  ["editText", "既存文字を編集", "ツール", "テキスト修正"],
  ["editImage", "既存画像を編集", "ツール"],
  ["appearanceText", "見た目の置換（元の文字情報は残ります）", "ツール"],
  ["redaction", "墨消し候補", "ツール", "黒塗り"],
];

function commands({ navigation, action, chooseTool, canUndo, canRedo, toggleTheme }: Props) {
  const items: Operation[] = [];
  function add(id: Action, label: string, group = "ツール", shortcut?: string) {
    items.push({ label, group, shortcut, aliases: aliases[id], run: () => action(id) });
  }
  for (const [id, label, key] of fileActions) {
    if (navigation.model || !needsDocument(id)) add(id, label, "ファイル", key);
  }
  if (navigation.model) {
    if (canUndo) add("undo", "元に戻す", "編集", "Ctrl+Z");
    if (canRedo) add("redo", "やり直す", "編集", "Ctrl+Y");
    for (const [id, label] of pageActions) add(id, label, "ページ");
    add("pageLabels", "ページラベル", "ページ");
    add("bates", "ベイツ番号", "ページ");
    add("image", "画像を追加", "編集");
    add("signature", "簡易署名", "注釈");
    add("savedSignature", "登録署名", "注釈");
    add("ocr", "OCR");
    add("compare", "PDF比較");
    add("forms", "フォーム入力");
    add("links", "リンク管理");
    add("decorate", "ページ装飾");
    if (!PWA) add("encrypt", "パスワード");
    add("redact", "墨消しを適用");
    for (const [id, label, group, keywords] of tools) {
      items.push({ label, group, aliases: keywords, run: () => chooseTool(id, group) });
    }
    for (const tab of Object.keys(panels) as Panel[]) {
      items.push({ label: panels[tab], group: "サイドバー", shortcut: tab === "search" ? "Ctrl+F" : "",
        run: () => navigation.openPanel(tab) });
    }
    items.push(
      { group: "表示", label: "ページ幅に合わせる", run: () => navigation.zoom("width") },
      { group: "表示", label: "ページ全体を表示", run: () => navigation.zoom("page") },
      { group: "表示", label: "ズーム 100%", run: () => navigation.zoom(1) },
    );
  }
  items.push({ group: "表示", label: "テーマ切替", aliases: "ダーク ライト", run: toggleTheme });
  return items;
}

function destinations(model: DocumentModel | null, jump: PaletteNavigation["jump"]) {
  const items: Operation[] = [];
  if (!model) return items;
  const numbers = new Map<string, number>();
  model.pages.forEach(({ id, label }, index) => {
    numbers.set(id, index + 1);
    if (label) items.push({ group: "ラベル", label, shortcut: index + 1 + "ページ", run: () => jump(id) });
  });
  function visit(nodes: BookmarkModel[]) {
    for (const { title, pageId, destination, children } of nodes) {
      if (pageId && numbers.has(pageId)) {
        items.push({ group: "しおり", label: title, shortcut: numbers.get(pageId) + "ページ",
          run: () => jump(pageId, destination) });
      }
      visit(children);
    }
  }
  visit(model.bookmarks ?? []);
  return items;
}

export function CommandPalette(props: Props) {
  const { model, jump } = props.navigation;
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const listId = useId();
  const list = useRef<HTMLDivElement>(null);
  const targets = useMemo(() => destinations(model, jump), [model, jump]);
  const matches = useMemo(() => {
    const text = normalizeQuery(query);
    const number = /^(?:#|p)?(\d+)(?:ページ)?$/.exec(text)?.[1];
    // An out-of-range number must never select a command such as 90° rotation.
    const items = number ? [] : commands(props);
    const result = matchOperations(text ? items.concat(targets) : items, text);
    const page = number && model?.pages[Number(number) - 1];
    if (page) result.unshift({ group: "移動", label: Number(number) + "ページへ移動", run: () => jump(page.id) });
    return result;
  }, [props, query, targets, model, jump]);
  const visible = matches.slice(0, 100);
  useEffect(() => {
    list.current?.children[index]?.scrollIntoView({ block: "nearest" });
  }, [index, query]);
  function close() {
    list.current?.closest("dialog")?.close();
    props.close();
  }
  function findInDocument() {
    props.close();
    if (query.trim()) props.navigation.setQuery(query);
    props.navigation.openPanel("search");
  }
  function run(item: Operation) {
    props.close();
    item.run();
  }
  return <Dialog title="操作を検索" className="command-palette" onClose={close}>
    <div className="palette-field">
      <Search size={18} />
      <input data-autofocus role="combobox" aria-label="操作を検索" aria-expanded="true"
        aria-autocomplete="list" aria-controls={listId}
        aria-activedescendant={visible[index] ? listId + index : undefined}
        placeholder={model ? "操作名、ページ番号、しおり、ラベル" : "操作名を入力"}
        value={query} onChange={e => { setQuery(e.target.value); setIndex(0); }}
        onKeyDown={e => {
          if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
          if (model && (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "f") {
            e.preventDefault();
            findInDocument();
            return;
          }
          if (!visible.length) return;
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            setIndex((index + (e.key === "ArrowDown" ? 1 : -1) + visible.length) % visible.length);
          } else if (e.key === "Enter" && visible[index]) {
            e.preventDefault();
            run(visible[index]);
          }
        }} />
    </div>
    <div ref={list} className="palette-results" id={listId} role="listbox" aria-label="検索結果">
      {visible.map((item, i) => (
        <div key={i} id={listId + i} role="option" aria-selected={index === i}
          onMouseDown={e => e.preventDefault()} onClick={() => run(item)}>
          <small>{item.group}</small><span title={item.label}>{item.label}</span>
          {item.shortcut && <kbd>{item.shortcut}</kbd>}
          {index === i && <ArrowRight size={15} />}
        </div>
      ))}
    </div>
    {!visible.length && <p>一致する項目がありません。別の言葉をお試しください。</p>}
    {model && query.trim() && (
      <button className="palette-find" onClick={findInDocument}>
        <Search size={14} />PDF内を検索<kbd>Ctrl+F</kbd>
      </button>
    )}
    <div className="palette-help">
      <span role="status">{matches.length > 100 ? matches.length + "件中100件を表示" : matches.length + "件"}</span>
      <span>↑ ↓ 選択  Enter 実行  Esc 閉じる</span>
    </div>
  </Dialog>;
}
