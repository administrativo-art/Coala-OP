import assert from "node:assert/strict";
import test from "node:test";
import { displayCentsInput, editCentsInput } from "../../src/features/financial/cash-closures/cents-input-edit";

test("whole reais, grouped paste, decimals, zero and empty preserve the integer cents contract", () => {
  for (const [raw, cents, text] of [
    ["100", 10000, "100,00"], ["1000", 100000, "1.000,00"], ["81", 8100, "81,00"], ["201", 20100, "201,00"],
    ["1.000", 100000, "1.000,00"], ["1.234,56", 123456, "1.234,56"], ["R$ 1.234,56", 123456, "1.234,56"],
    ["0", 0, "0,00"], ["", null, ""],
  ] as const) {
    const result = editCentsInput(raw);
    assert.equal(result.accepted, true);
    if (result.accepted) { assert.equal(result.cents, cents); assert.equal(result.text, text); }
  }
});

test("formatting while typing keeps subsequent digits before the generated decimal comma", () => {
  let text = "", caret = 0;
  for (const digit of "1000") {
    const raw = text.slice(0, caret) + digit + text.slice(caret);
    const next = editCentsInput(raw, caret + 1);
    assert.equal(next.accepted, true);
    if (!next.accepted) throw new Error("Unexpected edit rejection");
    text = next.text; caret = next.caret;
    assert.equal(caret, text.indexOf(","));
  }
  assert.equal(text, "1.000,00");
  const middle = editCentsInput("12.000,00", 2);
  assert.deepEqual(middle, { accepted: true, cents: 1200000, text: "12.000,00", caret: 2 });
  const mobile = editCentsInput("1.0000,00", 6);
  assert.deepEqual(mobile, { accepted: true, cents: 1000000, text: "10.000,00", caret: 6 });
});

test("explicit decimal selection and safe large values are exact; invalid or overflowing input is rejected", () => {
  assert.deepEqual(editCentsInput("81,5", 4), { accepted: true, cents: 8150, text: "81,50", caret: 4 });
  assert.deepEqual(editCentsInput("81,56", 5), { accepted: true, cents: 8156, text: "81,56", caret: 5 });
  assert.equal(displayCentsInput(Number.MAX_SAFE_INTEGER), "90.071.992.547.409,91");
  assert.equal(editCentsInput("90.071.992.547.409,91").accepted, true);
  for (const raw of ["-1", "not money", "1,234", "90.071.992.547.409,92"]) assert.equal(editCentsInput(raw).accepted, false);
  assert.equal(displayCentsInput(null), "");
});

test("deleting the structural comma preserves currency units, including a selection crossing it", () => {
  assert.deepEqual(editCentsInput("8125", 2, "81,25", "deleteContentBackward"), { accepted: true, cents: 8125, text: "81,25", caret: 2 });
  assert.deepEqual(editCentsInput("825", 1, "81,25", "deleteContentBackward"), { accepted: true, cents: 825, text: "8,25", caret: 1 });
  assert.deepEqual(editCentsInput("", 0, "81,25", "deleteContentBackward"), { accepted: true, cents: null, text: "", caret: 0 });
});

test("partial replacement crossing the comma retains cents, while complete replacement enters whole reais", () => {
  for (const inputType of ["insertText", "insertReplacementText", "insertFromPaste"]) {
    assert.deepEqual(editCentsInput("8325", 2, "81,25", inputType, { start: 1, end: 3, data: "3" }),
      { accepted: true, cents: 8325, text: "83,25", caret: 2 });
    assert.deepEqual(editCentsInput("3", 1, "81,25", inputType, { start: 0, end: 5, data: "3" }),
      { accepted: true, cents: 300, text: "3,00", caret: 1 });
  }
  assert.deepEqual(editCentsInput("8325", 2, "81,25", "insertReplacementText", { start: 1, end: 3, data: null }),
    { accepted: true, cents: 8325, text: "83,25", caret: 2 });
  assert.deepEqual(editCentsInput("81.00025", 6, "81,25", "insertFromPaste", { start: 1, end: 3, data: "1.000" }),
    { accepted: true, cents: 8100025, text: "81.000,25", caret: 6 });
  assert.equal(editCentsInput("83,5025", 5, "81,25", "insertFromPaste", { start: 1, end: 3, data: "3,50" }).accepted, false);
  assert.equal(editCentsInput("8325", 2, "81,25", "insertText", { start: 1, end: 3, data: "4" }).accepted, false);
});
