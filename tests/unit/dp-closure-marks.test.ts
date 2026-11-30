import assert from "node:assert/strict";
import test from "node:test";

import { ABONO_LABEL, applyAbono, warningChecked } from "../../src/features/dp/time-adjustments/closure-marks";
import { closureMarkSchema, closureSubmitSchema } from "../../src/features/dp/time-adjustments/schemas";

const absence = { id: "a", typeName: "Falta injustificada automática", startDate: "2026-11-05", endDate: "2026-11-05", startTime: null, endTime: null,
  quantity: 1, unit: "day" as const, status: "approved", approval: "automatic_timeout" as const, decidedBy: null, decidedAt: null, attachmentCount: 0,
  effect: "unexcused_absence" as const, automatic: true };
const mark = { by: "rh", at: "2026-12-02T12:00:00.000Z", reason: "Motivo reservado do DP" };

test("abono: só a falta automática do dia marcado passa a não descontar, e o motivo do DP não vai para a declaração", () => {
  const paid = applyAbono(absence, { "2026-11-05": mark });
  assert.deepEqual([paid.effect, paid.typeName, paid.approval, paid.decidedBy, paid.automatic], ["excused_absence", ABONO_LABEL, "review", "rh", true]);
  assert.equal(JSON.stringify(paid).includes(mark.reason), false);
  assert.equal(applyAbono(absence, { "2026-11-06": mark }), absence);
  assert.equal(applyAbono(absence, undefined), absence);
  const requested = { ...absence, automatic: false };
  assert.equal(applyAbono(requested, { "2026-11-05": mark }), requested, "ausência pedida pela pessoa não é abonada por aqui");
});

test("aviso conferido deixa de valer quando os avisos do dia mudam", () => {
  const warnings = { "2026-11-05": { by: "rh", at: mark.at, incidents: ["late_exit", "long_break"] } };
  assert.ok(warningChecked({ warnings }, "2026-11-05", ["long_break", "late_exit"]));
  assert.equal(warningChecked({ warnings }, "2026-11-05", ["late_exit"]), null);
  assert.equal(warningChecked({ warnings }, "2026-11-06", ["late_exit", "long_break"]), null);
});

test("entrada das conferências: abonar exige motivo; campos extras são recusados", () => {
  const base = { employeeUid: "u1", operationId: "7f0c6f4e-0f0f-4c55-9c3e-3f6a2e1c9b10", expectedRevision: 0, checked: true };
  assert.equal(closureSubmitSchema.safeParse({ action: "markMonth", competence: "2026-11", ...base }).success, true);
  assert.equal(closureMarkSchema.safeParse({ action: "markAbono", date: "2026-11-05", ...base }).success, false);
  assert.equal(closureMarkSchema.safeParse({ action: "markAbono", date: "2026-11-05", ...base, reason: "curto" }).success, false);
  assert.equal(closureMarkSchema.safeParse({ action: "markAbono", date: "2026-11-05", ...base, checked: false }).success, true);
  assert.equal(closureMarkSchema.safeParse({ action: "markWarning", date: "2026-11-05", incidents: ["late_exit", "coverage_early_exit"], ...base }).success, true);
  assert.equal(closureMarkSchema.safeParse({ action: "markMonth", competence: "2026-11", ...base, by: "outro" }).success, false);
});
