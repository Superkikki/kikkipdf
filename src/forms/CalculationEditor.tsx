import { useState } from "react";
import type { DocumentModel, FormFieldModel } from "../state/model";
import { calculationLabels, checkedFormCalculations, type FormCalculation } from "./calculations";
import { documentStore } from "../state/store";
import { change } from "../commands/document";

export function CalculationEditor({ model, field }: { model: DocumentModel; field: FormFieldModel }) {
  const [operation, setOperation] = useState<FormCalculation["operation"]>(field.calculation?.operation ?? "sum");
  const [sources, setSources] = useState(field.calculation?.sources ?? []);
  const [decimals, setDecimals] = useState(field.calculation?.decimals ?? 2);
  const [error, setError] = useState("");
  const [status, setStatus] = useState("");
  function save(remove = false) {
    setError(""); setStatus("");
    try {
      const calculation = remove ? undefined : { operation, sources: [...sources], decimals };
      documentStore.execute(change(remove ? "フォーム計算を解除" : "フォーム計算を設定", current => {
        if (current.id !== model.id || !current.formFields?.some(candidate => candidate.id === field.id)) throw Error("編集対象が切り替わりました。");
        const next = { ...current, formFields: current.formFields.map(candidate => candidate.id === field.id ? { ...candidate, calculation } : candidate) };
        return remove ? next : checkedFormCalculations(next);
      }));
      setStatus(remove ? "計算を解除しました。現在の値は保持します。" : "計算を設定しました。");
    } catch (reason) { setError(reason instanceof Error ? reason.message : "計算を設定できませんでした。"); }
  }
  return <fieldset>
    <legend>自動計算</legend>
    <p className="hint">追加したテキスト欄を参照します。空欄は0として扱い、入力が変わると再計算します。結果は直接入力できません。通常のPDFには計算済みの値を保存します。再計算を続けるには編集プロジェクトも保存してください。</p>
    <label>計算方法<select aria-label="計算方法" value={operation} onChange={event => setOperation(event.target.value as FormCalculation["operation"])}>
      {Object.entries(calculationLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
    </select></label>
    <label>小数桁数<input aria-label="計算の小数桁数" type="number" min={0} max={10} value={decimals} onChange={event => setDecimals(Number(event.target.value))} /></label>
    <label>参照するテキスト欄<select aria-label="計算の参照欄" multiple size={5} value={sources} onChange={event => setSources(Array.from(event.target.selectedOptions, option => option.value))}>
      {(model.formFields ?? []).filter(candidate => candidate.kind === "text" && candidate.id !== field.id && model.pages.some(page => page.id === candidate.pageId)).map(candidate => <option key={candidate.id} value={candidate.id}>{candidate.name}</option>)}
    </select></label>
    <p className="hint">Ctrlキーで複数選択できます。参照先の計算結果も利用できます。小数桁数は各計算結果に適用されます。</p>
    <div className="form-kind-buttons">
      <button type="button" onClick={() => save()}>計算を設定</button>
      <button type="button" disabled={!field.calculation} onClick={() => save(true)}>計算を解除</button>
    </div>
    {error && <p role="alert" className="warning">{error}</p>}
    {status && <p role="status">{status}</p>}
  </fieldset>;
}
