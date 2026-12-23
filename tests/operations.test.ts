import { expect, test } from "vitest";
import { matchOperations, type Operation } from "../src/components/operations";

const items: Operation[] = ["編集プロジェクトを保存", "保存先", "保存", "PDF圧縮"].map(label => ({
  label, group: "ファイル", aliases: label === "PDF圧縮" ? "軽量化" : "", run() {},
}));

test("ranks exact labels before prefixes and substrings", () => {
  expect(matchOperations(items, " 保存 ")).toEqual([items[2], items[1], items[0]]);
  expect(matchOperations(items, "")).toEqual(items);
});

test("matches all terms across category, label and synonyms with width and case folding", () => {
  expect(matchOperations(items, "ｐＤＦ\u3000ﾌｧｲﾙ 軽量")).toEqual([items[3]]);
  expect(matchOperations(items, "保存 軽量")).toEqual([]);
});
