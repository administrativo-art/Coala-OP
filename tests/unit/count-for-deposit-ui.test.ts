import assert from "node:assert/strict";
import test from "node:test";
import * as ReactNamespace from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyDepositRegistration, editableAuditDraftLines, countDateInput, parseCountDate, formatCountDate, countRecordActor, countRecordTime, currentDepositAuditReference, depositCountError, unitRegisteredCount } from "../../src/features/financial/cash-counting-sessions/deposit-count-presentation";
import { DepositCountAuditSource } from "../../src/features/financial/cash-closures/components/deposit-count-audit-source";
import { demoCountAudit, demoCountRecord, demoCountSession, countUnit, countCapabilities } from "../helpers/deposit-count-ui-fixture";
Object.assign(globalThis, { React: ReactNamespace });

test("bag date is civil, bounded and formatted in Brazilian order", () => {
  assert.equal(countDateInput("28112026"), "28/11/2026"); assert.equal(formatCountDate("2026-11-28"), "28/11/2026");
  assert.equal(parseCountDate("28/11/2026", "2026-10-01", "2026-12-13"), "2026-11-28");
  for (const value of ["31/11/2026", "30/09/2026", "14/12/2026", "", "28/11"]) assert.equal(parseCountDate(value, "2026-10-01", "2026-12-13"), null);
});
test("counter identity/time never fall back to the legacy finalizer", () => {
  const row = demoCountRecord();
  assert.equal(countRecordActor(row, row.countedBy!), "Contado por você");
  assert.equal(countRecordActor({ ...row, countedBy: null }, row.finalizedBy), "Autoria da contagem original não comprovada");
  assert.equal(countRecordTime({ ...row, countedAt: null }), "Horário da contagem original não comprovado");
  assert.match(countRecordTime(row), /13\/12\/2026,? 10:00/);
});
test("unit cards use server aggregates or declare loaded pagination instead of false complete totals", () => {
  const session = demoCountSession(); session.finalizedOperatorCount = 140;
  assert.equal(unitRegisteredCount(session, countUnit.id), null);
  session.scopes = [{ key: "demo-scope", kioskId: countUnit.id, kioskName: countUnit.name, year: 2026, month: 11 }];
  session.finalizedOperatorCountsByScope = { "demo-scope": 140 };
  assert.equal(unitRegisteredCount(session, countUnit.id), 140);
});
test("audit sends the current evidence reference, never the older approved snapshot or raw line alone", () => {
  const data = demoCountAudit();
  assert.deepEqual(currentDepositAuditReference(data, "101"), { key: "demo-count-101", version: 2 });
  assert.equal(data.operators[0].approvedDepositCountReference!.version, 1);
  assert.equal(currentDepositAuditReference({ ...data, depositCountEvidence: [] }, "101"), null);
});
test("readonly audit separates current81 from prior70 and stale is never called approved", () => {
  const data = demoCountAudit(), before = structuredClone(data);
  const html = renderToStaticMarkup(createElement(DepositCountAuditSource, { record: data.depositCountEvidence![0], operator: data.operators[0] }));
  assert.match(html, /81,00/); assert.match(html, /70,00/); assert.match(html, /precisa ser refeita com a revisão atual/);
  assert.doesNotMatch(html, /<input|Esta revisão está conferida|demo-count-101|pdvlegal|main\.users/);
  assert.deepEqual(data, before);
  const unknown = renderToStaticMarkup(createElement(DepositCountAuditSource, { operator: { ...data.operators[0], depositCountAuditState: "unknown" } }));
  assert.match(unknown, /ainda não foi confirmada/); assert.doesNotMatch(unknown, /Esta revisão está conferida/);
});
test("feature and version conflicts have user language without losing draft intent", () => {
  const error = Object.assign(new Error("internal flag"), { payload: { error: { code: "DEPOSIT_COUNT_NOT_ENABLED" } } });
  assert.equal(depositCountError(error), "O registro está indisponível no momento. Seus dados foram preservados.");
  error.payload.error.code = "DEPOSIT_COUNT_VERSION_CONFLICT";
  assert.match(depositCountError(error), /Recarregue o registro/);
});

test("a replay from another session cannot replace current totals, status or rights", () => {
  const current = { session: demoCountSession(), operators: [], capabilities: countCapabilities };
  const original = { ...demoCountSession(), id: "original-session", status: "completed" as const, countedCashCents: 999900 };
  const result = { outcome: "existing" as const, session: original, record: { ...demoCountRecord(), sessionId: original.id }, capabilities: countCapabilities };
  assert.equal(applyDepositRegistration(current, result, current.session.id), current);
  assert.equal(applyDepositRegistration(current, { ...result, record: demoCountRecord() }, current.session.id), current);
  assert.equal(current.session.status, "open"); assert.equal(current.session.countedCashCents, 0);
});

test("a frozen independent operator never enters autosave, including its electronic lines", () => {
  const data = demoCountAudit();
  assert.equal(editableAuditDraftLines(data).length, 0);
  const extra = { ...data.lines[0], id: "legacy-cash", operatorId: "other-operator", independentCountReference: undefined };
  assert.deepEqual(editableAuditDraftLines({ ...data, lines: [...data.lines, extra] }).map(row => row.id), ["legacy-cash"]);
});
