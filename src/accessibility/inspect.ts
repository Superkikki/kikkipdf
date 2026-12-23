import { PDFBool, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString } from "pdf-lib";

/** Reports catalog declarations only; never asserts PDF/UA conformance. */
export async function inspectAccessibility(bytes: Uint8Array): Promise<string> {
  const pdf = await PDFDocument.load(bytes);
  const read = (dict: PDFDict, key: string) => dict.lookup(PDFName.of(key));
  const language = read(pdf.catalog, "Lang");
  const markInfo = read(pdf.catalog, "MarkInfo");
  const marked = markInfo instanceof PDFDict ? read(markInfo, "Marked") : undefined;
  const structure = read(pdf.catalog, "StructTreeRoot");
  const text = (value: unknown) => value instanceof PDFString || value instanceof PDFHexString ? value.decodeText().trim() : "";
  return [
    `ページ数：${pdf.getPageCount()}`,
    `文書タイトル：${pdf.getTitle()?.trim() || "未設定"}`,
    `文書の言語：${text(language) || "未設定"}`,
    `タグ付き文書の宣言：${marked instanceof PDFBool && marked.asBoolean() ? "あり" : "なし"}`,
    `構造ツリー：${structure instanceof PDFDict ? "あり" : "なし"}`,
    "",
    "現在の編集内容をPDFへ書き出した結果を確認しています。元のPDFの状態とは異なる場合があります。",
    "この確認は文書情報と構造の有無だけを調べます。読み順、代替テキスト、タグの正しさ、PDF/UA適合性は検証しません。",
  ].join("\n");
}
