import type { DocumentModel, FormFieldModel } from "../state/model";

export interface FormCalculation {
  operation: "sum" | "product" | "average" | "min" | "max";
  sources: string[];
  decimals: number;
}
export const calculationLabels = { sum: "合計", product: "積", average: "平均", min: "最小", max: "最大" };

/** Calculations reference immutable field IDs, never names or executable expressions. */
export function calculateForms(model: DocumentModel) {
  const fields = model.formFields ?? [];
  const byId = new Map(fields.map(field => [field.id, field]));
  const pages = new Set(model.pages.map(page => page.id));
  const values = new Map<string, string>();
  const errors = new Map<string, string>();
  const visiting = new Set<string>();
  const done = new Set<string>();
  function evaluate(field: FormFieldModel, depth: number): string {
    if (!field.calculation) return String(field.value);
    if (done.has(field.id)) return values.get(field.id) ?? "";
    if (visiting.has(field.id)) throw Error("計算の参照が循環しています。");
    if (depth > 100) throw Error("計算の参照は100段までです。");
    visiting.add(field.id);
    try {
      const rule = field.calculation;
      if (field.kind !== "text" || !pages.has(field.pageId)) throw Error("計算結果のテキスト欄がありません。");
      if (!Object.hasOwn(calculationLabels, rule.operation) || !Number.isInteger(rule.decimals) || rule.decimals < 0 || rule.decimals > 10 ||
        !rule.sources.length || rule.sources.length > 100 || new Set(rule.sources).size !== rule.sources.length)
        throw Error("計算方法・参照欄・小数桁数を確認してください。");
      const numbers = rule.sources.map(id => {
        const source = byId.get(id);
        if (!source || source.kind !== "text" || !pages.has(source.pageId)) throw Error("計算の参照欄が削除されたか、テキスト欄ではありません。");
        const text = evaluate(source, depth + 1).trim();
        if (errors.has(id)) throw Error("参照先の計算にエラーがあります。");
        if (text && !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(text)) throw Error(`「${source.name}」に数値を入力してください。`);
        const number = text ? Number(text) : 0;
        if (!Number.isFinite(number)) throw Error(`「${source.name}」の数値が大きすぎます。`);
        return number;
      });
      let result: number;
      switch (rule.operation) {
        case "sum": result = numbers.reduce((a, b) => a + b, 0); break;
        case "product": result = numbers.reduce((a, b) => a * b, 1); break;
        case "average": result = numbers.reduce((a, b) => a + b / numbers.length, 0); break;
        case "min": result = Math.min(...numbers); break;
        case "max": result = Math.max(...numbers); break;
      }
      if (!Number.isFinite(result) || Math.abs(result) >= 1e21) throw Error("計算結果が大きすぎます。");
      const value = (Object.is(result, -0) ? 0 : result).toFixed(rule.decimals);
      if (field.maxLength && value.length > field.maxLength) throw Error("計算結果が最大文字数を超えています。");
      values.set(field.id, value);
      return value;
    } catch (reason) {
      errors.set(field.id, reason instanceof Error ? reason.message : "計算できませんでした。");
      values.set(field.id, "");
      return "";
    } finally {
      visiting.delete(field.id);
      done.add(field.id);
    }
  }
  for (const field of fields) if (field.calculation) evaluate(field, 0);
  let changed = false;
  const updated = fields.map(field => {
    if (!values.has(field.id) || field.value === values.get(field.id)) return field;
    changed = true;
    return { ...field, value: values.get(field.id)! };
  });
  return { model: changed ? { ...model, formFields: updated } : model, errors };
}

export function checkedFormCalculations(model: DocumentModel): DocumentModel {
  const result = calculateForms(model);
  if (result.errors.size) throw Error(`フォームの計算エラー: ${[...result.errors.values()][0]}`);
  return result.model;
}
