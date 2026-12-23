import { describe, it, expect } from "vitest";
import { PDFDocument } from "pdf-lib";
import { blankPage, emptyDocument, type FormFieldModel } from "../src/state/model";
import { calculateForms, checkedFormCalculations, type FormCalculation } from "../src/forms/calculations";
import { History } from "../src/commands/history";
import { updateFormField, removeFormField } from "../src/forms/commands";
import { duplicatePage } from "../src/commands/document";
import { saveProject, openProject } from "../src/state/project";
import { exportPdf } from "../src/export/engine";
import { dataFields, applyFormData } from "../src/forms/data";

function fixture(operation: FormCalculation["operation"] = "sum") {
  const model = emptyDocument();
  model.pages = [blankPage()];
  const field = (id: string, value: string, index: number): FormFieldModel => ({ id, name: id, pageId: model.pages[0].id,
    kind: "text", value, x: 20, y: 20 + index * 40, width: 200, height: 30,
    fontSize: 12, required: false, readOnly: false, multiline: false, options: [] });
  model.formFields = [field("a", "2", 0), field("b", "4", 1), {
    ...field("total", "stale", 2), calculation: { operation, sources: ["a", "b"], decimals: 2 },
  }];
  return model;
}
const result = (model: ReturnType<typeof fixture>) => model.formFields!.find(field => field.id === "total")!.value;

describe("form calculations", () => {
  it.each([["sum", "6.00"], ["product", "8.00"], ["average", "3.00"], ["min", "2.00"], ["max", "4.00"]] as const)("evaluates %s", (operation, expected) => {
    const model = fixture(operation);
    expect(result(checkedFormCalculations(model))).toBe(expected);
    expect(result(model)).toBe("stale");
  });
  it("recalculates chains in dependency order, including empty and decimal inputs", () => {
    const model = fixture();
    model.formFields![0].value = "";
    model.formFields![1].value = "-0.25";
    model.formFields!.unshift({ ...model.formFields![2], id: "chain", name: "chain", calculation: { operation: "product", sources: ["total", "b"], decimals: 4 } });
    const next = checkedFormCalculations(model);
    expect(result(next)).toBe("-0.25");
    expect(next.formFields![0].value).toBe("0.0625");
  });
  it("keeps recalculation in the same undo step and restores deleted references", () => {
    const history = new History(fixture());
    expect(result(history.current.document)).toBe("6.00");
    history.execute(updateFormField("a", { value: "10" }));
    expect(result(history.current.document)).toBe("14.00");
    history.undo(); expect(result(history.current.document)).toBe("6.00");
    history.redo(); expect(result(history.current.document)).toBe("14.00");
    history.execute(removeFormField("b"));
    expect(result(history.current.document)).toBe("");
    expect(() => checkedFormCalculations(history.current.document)).toThrow(/参照欄/);
    history.undo(); expect(result(history.current.document)).toBe("14.00");
  });
  it.each(["abc", "1,000", "Infinity", "0x10", "1e999"])("clears invalid numeric input %s without retaining stale totals", value => {
    const history = new History(fixture());
    history.execute(updateFormField("a", { value }));
    expect(result(history.current.document)).toBe("");
    expect(calculateForms(history.current.document).errors.size).toBe(1);
  });
  it("rejects cycles, duplicate references, overflow and excessive output length", () => {
    const cycle = fixture();
    cycle.formFields![0].calculation = { operation: "sum", sources: ["total"], decimals: 0 };
    expect(() => checkedFormCalculations(cycle)).toThrow();
    const duplicate = fixture(); duplicate.formFields![2].calculation!.sources = ["a", "a"];
    expect(() => checkedFormCalculations(duplicate)).toThrow();
    const overflow = fixture("product"); overflow.formFields![0].value = "1e308";
    expect(() => checkedFormCalculations(overflow)).toThrow(/大きすぎ/);
    const limited = fixture(); limited.formFields![2].maxLength = 2;
    expect(() => checkedFormCalculations(limited)).toThrow(/最大文字数/);
  });
  it("treats calculation outputs as read-only for form data transfer", () => {
    const model = checkedFormCalculations(fixture());
    expect(dataFields(model, []).find(field => field.name === "total")!.readOnly).toBe(true);
    expect(() => applyFormData([], [{ name: "total", values: ["999"] }]).apply(model)).toThrow(/読み取り専用/);
  });
  it("remaps references when duplicating a page", () => {
    const model = fixture();
    const copy = checkedFormCalculations(duplicatePage(model.pages[0].id).apply(model));
    const copied = copy.formFields!.filter(field => field.pageId !== model.pages[0].id);
    const total = copied.find(field => field.calculation)!;
    expect(total.calculation!.sources).toEqual(copied.filter(field => !field.calculation).map(field => field.id));
    const changed = updateFormField(copied[0].id, { value: "20" }).apply(copy);
    expect(result(checkedFormCalculations(changed))).toBe("6.00");
    expect(checkedFormCalculations(changed).formFields!.find(field => field.id === total.id)!.value).toBe("24.00");
  });
  it("round-trips rules in projects and exports read-only calculated PDF values", async () => {
    const model = await openProject(await saveProject(fixture()));
    expect(result(model)).toBe("6.00");
    expect(model.formFields![2].calculation).toEqual(fixture().formFields![2].calculation);
    const pdf = await PDFDocument.load(await exportPdf(model));
    const total = pdf.getForm().getTextField("total");
    expect(total.getText()).toBe("6.00");
    expect(total.isReadOnly()).toBe(true);
    expect(pdf.getForm().getTextField("a").isReadOnly()).toBe(false);
    model.formFields![0].value = "invalid";
    await expect(exportPdf(model)).rejects.toThrow(/数値/);
    const restored = await openProject(await saveProject(model));
    expect(result(restored)).toBe("");
  });
});
