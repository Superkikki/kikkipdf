import { PWA } from "../config";
import type { Action } from "./Toolbar";

const allFileActions = [
  ["open", "開く", "Ctrl+O"],
  ["new", "新規PDF", ""],
  ["projectOpen", "編集プロジェクトを開く", ""],
  ["projectSave", "編集プロジェクトを保存", ""],
  ["print", "印刷", "Ctrl+P"],
  ["save", "保存", "Ctrl+S"],
  ["saveAs", "名前を付けて保存", "Ctrl+Shift+S"],
  ["rename", "名前を変更", "F2"],
  ["merge", "PDFを結合 / 追加", ""],
  ["imagesPdf", "画像からPDFを作成", ""],
  ["officeImport", "OfficeからPDFを作成", ""],
  ["officeExportWord", "Word形式で書き出し（テキスト）", ""],
  ["officeExportExcel", "Excel形式で書き出し（テキスト）", ""],
  ["officeExportPowerPoint", "PowerPoint形式で書き出し（画像）", ""],
  ["optimize", "PDF圧縮・最適化", ""],
  ["batchPdf", "複数PDFを一括処理", ""],
  ["png", "現在のページをPNGへ", ""],
  ["jpeg", "現在のページをJPEGへ", ""],
  ["batchImages", "ページを一括画像出力（ZIP）", ""],
  ["textExport", "テキストを抽出", ""],
  ["metadata", "文書のプロパティ", ""],
  ["accessibility", "アクセシビリティの基本確認", ""],
] as const satisfies readonly (readonly [Action, string, string?])[];

export const fileActions = allFileActions.filter(([id]) => !PWA || id !== "officeImport");

export const pageActions = [
  ["rotate", "90° 回転"],
  ["duplicate", "複製"],
  ["delete", "削除"],
  ["blank", "空白ページを追加"],
  ["extract", "ページを抽出"],
  ["split", "1ページずつ分割"],
  ["splitZip", "分割してZIPに保存"],
  ["pageBatch", "ページを一括操作"],
  ["pageOrder", "ページ順序を編集"],
  ["crop", "トリミング"],
] as const satisfies readonly (readonly [Action, string, string?])[];

export function needsDocument(id: Action) {
  return !["open", "new", "projectOpen", "imagesPdf", "officeImport", "batchPdf"].includes(id);
}

export const panels = {
  pages: "ページ一覧",
  bookmarks: "しおり",
  comments: "コメント",
  search: "文書内検索",
  attachments: "添付ファイル",
  ocr: "OCR校正",
  layers: "レイヤー",
};
export type Panel = keyof typeof panels;
export type PanelRequest = { tab: Panel; serial: number };

export interface Operation {
  label: string;
  group: string;
  shortcut?: string;
  aliases?: string;
  run: () => void;
}

export function normalizeQuery(value: string) {
  return value.normalize("NFKC").trim().toLowerCase();
}

export function matchOperations(items: Operation[], query: string) {
  const normalized = normalizeQuery(query);
  if (!normalized) return items;
  const words = normalized.split(/\s+/);
  const exact: Operation[] = [], prefix: Operation[] = [], partial: Operation[] = [];
  for (const item of items) {
    const label = normalizeQuery(item.label);
    if (label === normalized) exact.push(item);
    else if (label.startsWith(normalized)) prefix.push(item);
    else {
      const text = label + " " + normalizeQuery(item.group + " " + (item.aliases ?? ""));
      if (words.every(word => text.includes(word))) partial.push(item);
    }
  }
  return [...exact, ...prefix, ...partial];
}
