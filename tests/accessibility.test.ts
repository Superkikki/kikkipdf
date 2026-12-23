import { describe, expect, it } from "vitest";
import { PDFDocument, PDFHexString, PDFName } from "pdf-lib";
import { inspectAccessibility } from "../src/accessibility/inspect";

describe("accessibility basic inspection", () => {
  it("reports absent declarations without claiming conformance", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    const result = await inspectAccessibility(await pdf.save());
    expect(result).toContain("文書タイトル：未設定");
    expect(result).toContain("文書の言語：未設定");
    expect(result).toContain("タグ付き文書の宣言：なし");
    expect(result).toContain("構造ツリー：なし");
    expect(result).toContain("PDF/UA適合性は検証しません");
  });
  it("resolves indirect dictionaries and Unicode language metadata", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    pdf.setTitle("文書の説明");
    pdf.catalog.set(PDFName.of("Lang"), PDFHexString.fromText("ja-JP"));
    pdf.catalog.set(PDFName.of("MarkInfo"), pdf.context.register(pdf.context.obj({ Marked: true })));
    pdf.catalog.set(PDFName.of("StructTreeRoot"), pdf.context.register(pdf.context.obj({ Type: "StructTreeRoot" })));
    const result = await inspectAccessibility(await pdf.save());
    expect(result).toContain("文書タイトル：文書の説明");
    expect(result).toContain("文書の言語：ja-JP");
    expect(result).toContain("タグ付き文書の宣言：あり");
    expect(result).toContain("構造ツリー：あり");
  });
  it("does not accept malformed catalog values as declarations", async () => {
    const pdf = await PDFDocument.create();
    pdf.addPage();
    pdf.catalog.set(PDFName.of("MarkInfo"), pdf.context.obj({ Marked: "true" }));
    pdf.catalog.set(PDFName.of("StructTreeRoot"), PDFName.of("Invalid"));
    const result = await inspectAccessibility(await pdf.save());
    expect(result).toContain("タグ付き文書の宣言：なし");
    expect(result).toContain("構造ツリー：なし");
  });
});
