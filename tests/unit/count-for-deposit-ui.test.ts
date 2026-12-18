import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import * as ReactNamespace from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { applyDepositRegistration, editableAuditDraftLines, countDateInput, parseCountDate, formatCountDate, countRecordActor, countRecordTime, currentDepositAuditReference, depositAuditFinalizeInput, createDepositSessionReadGuard, registeredCountSummary, depositCountError, unitRegisteredCount } from "../../src/features/financial/cash-counting-sessions/deposit-count-presentation";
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

test("audit CAS retains the displayed revision across a concurrent autosave response", async () => {
  const displayed = demoCountAudit();
  const displayedPdvVersion = "a".repeat(64);
  displayed.operators[0].pdvApprovalSourceVersion = displayedPdvVersion;
  const input = depositAuditFinalizeInput(displayed, "101", null);
  let release!: () => void;
  const autosave = new Promise<void>(resolve => { release = resolve; });
  const pending = autosave.then(() => input);
  displayed.depositCountEvidence![0].version = 3;
  displayed.depositCountEvidence![0].countedCashCents = 9900;
  displayed.operators[0].pdvApprovalSourceVersion = "b".repeat(64);
  release();
  assert.deepEqual(await pending, { operatorId: "101", depositCountReference: { key: "demo-count-101", version: 2 },
    pdvApprovalSourceVersion: displayedPdvVersion });
  assert.equal(currentDepositAuditReference(displayed, "101")!.version, 3);
  const source = readFileSync("src/features/financial/cash-closures/components/cash-closure-day-page.tsx", "utf8");
  const finalize = source.slice(source.indexOf("async function finalizeCount("), source.indexOf("function handleFinalizeOperator("));
  assert.match(finalize, /const finalizeInput = depositAuditFinalizeInput\(data, operatorId, countingSessionId\);/);
  assert.ok(finalize.indexOf("const finalizeInput = depositAuditFinalizeInput(data,") < finalize.indexOf("await save()"));
  assert.match(finalize, /json: finalizeInput\b/);
  const afterSave = finalize.slice(finalize.indexOf("await save()") + "await save()".length);
  const recalculatesReference = /\b(?:depositAuditFinalizeInput|currentDepositAuditReference)\s*\(/;
  assert.doesNotMatch(afterSave, recalculatesReference);
  assert.doesNotMatch(afterSave, /\bfinalizeInput(?:\.depositCountReference(?:\.(?:key|version))?)?\s*=(?!=)/);
  assert.match("currentDepositAuditReference(latestData.current!, operatorId)", recalculatesReference);
  assert.doesNotMatch("!finalizeInput.depositCountReference && legacyMissingCounts(latestData.current?.lines ?? [])", recalculatesReference);
});

test("late refresh and pagination cannot overwrite accepted registration, correction or newer refresh", async () => {
  for (const mutation of ["registration", "correction", "refresh"] as const) {
    const guard = createDepositSessionReadGuard();
    let current = { countedCashCents: 0, operators: ["old"] };
    const request = guard.begin();
    let release!: () => void;
    const oldRead = new Promise<void>(resolve => { release = resolve; }).then(() => {
      current = guard.commit(request, current, () => ({ countedCashCents: 0, operators: ["stale"] }));
    });
    if (mutation === "registration") {
      guard.invalidate(); current = { countedCashCents: 8100, operators: ["new"] };
    } else {
      const newer = guard.begin();
      current = guard.commit(newer, current, () => ({ countedCashCents: 8200, operators: ["revised"] }));
    }
    const accepted = current;
    release(); await oldRead;
    assert.equal(current, accepted, mutation);
    assert.equal(guard.isCurrent(request), false, mutation);
  }
  const source = readFileSync("src/features/financial/cash-counting-sessions/components/cash-counting-session-page.tsx", "utf8");
  assert.equal((source.match(/readGuard\.commit\(request, current,/g) ?? []).length, 2);
  assert.match(source, /const request = readGuard\.beginFull\(\)/);
  assert.match(source, /const request = readGuard\.beginPage\(\)/);
  assert.match(source, /async function acceptRegistration[\s\S]*?readGuard\.invalidate\(\)/);
  assert.match(source, /onCorrected=\{\(\) => load\(true\)\}/);
});

test("refresh blocks an old-cursor page synchronously and retains the new first page of151", async () => {
  const guard = createDepositSessionReadGuard();
  let current = { total: 150, operators: ["old-first-page"], cursor: "old-cursor" };
  const refresh = guard.beginFull();
  let release!: () => void;
  const pending = new Promise<void>(resolve => { release = resolve; }).then(() => {
    current = guard.commit(refresh, current, () => ({ total: 151, operators: ["new-count", "new-first-page"], cursor: "new-cursor" }));
    assert.equal(guard.endFull(refresh), true);
  });
  assert.equal(guard.beginPage(), null);
  assert.equal(guard.isCurrent(refresh), true);
  release(); await pending;
  assert.equal(current.total, 151); assert.equal(current.operators[0], "new-count"); assert.equal(current.cursor, "new-cursor");
  assert.notEqual(guard.beginPage(), null);
  const source = readFileSync("src/features/financial/cash-counting-sessions/components/cash-counting-session-page.tsx", "utf8");
  assert.match(source, /const request = readGuard\.beginPage\(\);\s*if \(request === null\) return;/);
  assert.match(source, /disabled=\{loadingMore \|\| refreshing\}/);
  assert.match(source, /finally \{\s*if \(readGuard\.endFull\(request\)\) setRefreshing\(false\);/);
});

test("failed refresh releases pagination and a retry cannot be unlocked by an older completion", async () => {
  const guard = createDepositSessionReadGuard();
  const failed = guard.beginFull();
  assert.equal(guard.beginPage(), null);
  await assert.rejects(Promise.reject(new Error("refresh failed")).finally(() => { guard.endFull(failed); }), /refresh failed/);
  assert.notEqual(guard.beginPage(), null);
  const retry = guard.beginFull();
  assert.equal(guard.endFull(failed), false);
  assert.equal(guard.beginPage(), null);
  assert.equal(guard.endFull(retry), true);
  assert.notEqual(guard.beginPage(), null);
  const mutated = guard.beginFull(); guard.invalidate();
  assert.equal(guard.isCurrent(mutated), false);
  assert.equal(guard.endFull(mutated), false);
  assert.notEqual(guard.beginPage(), null);
});

test("paginated header uses the complete session count and labels only loaded dates", () => {
  assert.equal(registeredCountSummary(150, 1, true), "150 contagem(ns) registrada(s) · 1 data(s) de malote carregada(s) · lista parcial");
  assert.equal(registeredCountSummary(150, 4, false), "150 contagem(ns) registrada(s) · 4 data(s) de malote");
  const source = readFileSync("src/features/financial/cash-counting-sessions/components/cash-counting-session-page.tsx", "utf8");
  assert.match(source, /registeredCountSummary\(session\.finalizedOperatorCount, finalizedByDate\.length, !!data\.nextOperatorCursor\)/);
});

test("count-bag dialog keeps its accessible name and shows the dark header with the three steps", () => {
  const source = readFileSync("src/features/financial/cash-counting-sessions/components/deposit-count-entry-dialog.tsx", "utf8");
  assert.match(source, /bg-ds-dark[\s\S]*Contagem para depósito[\s\S]*Contar malote<span className="sr-only"> · \{unit\.name\}<\/span>/);
  assert.match(source, /label: "Data"[\s\S]*label: "Operador"[\s\S]*label: "Valor contado"/);
  assert.match(source, /aria-current=\{index === currentStep \? "step" : undefined\}/);
  assert.match(source, /<DialogContent hideClose /);
});

test("kanban places one card per session by the real batch statuses", async () => {
  const { kanbanPhase } = await import("@/features/financial/cash-counting-sessions/kanban-phase");
  const base = { batchIds: ["a", "b"], paidBatchCount: 0 };
  assert.equal(kanbanPhase({ ...base, status: "open" }, [])?.phase, "count");
  assert.equal(kanbanPhase({ ...base, status: "counted" }, [])?.phase, "composition");
  assert.equal(kanbanPhase({ ...base, status: "cancelled" }, []), null);
  assert.equal(kanbanPhase({ ...base, status: "completed" }, [])?.phase, "done");
  assert.equal(kanbanPhase({ ...base, status: "deposit_ready" }, [{ id: "a", status: "issued" }, { id: "b", status: "locked" }])?.phase, "assembly");
  assert.equal(kanbanPhase({ ...base, status: "deposit_ready" }, [{ id: "a", status: "paid" }, { id: "b", status: "issued" }])?.phase, "payment");
  assert.equal(kanbanPhase({ ...base, status: "deposit_ready" }, [{ id: "a", status: "paid" }, { id: "b", status: "issuing" }])?.phase, "payment");
  const truncated = kanbanPhase({ ...base, status: "deposit_ready" }, [{ id: "a", status: "issued" }]);
  assert.equal(truncated?.known, false);
  assert.equal(kanbanPhase({ ...base, status: "deposit_ready" }, null)?.known, false);
});

test("deposit flow step follows the real batch states and the day-count helper handles overdue dates", async () => {
  const { depositFlowStep, daysUntil, sessionBatchesOf } = await import("@/features/financial/cash-deposits/deposit-flow");
  const session = (status: "open" | "counted" | "deposit_ready" | "completed", ids: string[]) => ({ status, batchIds: ids });
  assert.equal(depositFlowStep(session("counted", []), []), 0);
  assert.equal(depositFlowStep(session("deposit_ready", ["a", "b"]), [{ status: "issued" }, { status: "open" }]), 1);
  assert.equal(depositFlowStep(session("deposit_ready", ["a", "b"]), [{ status: "issued" }]), 1, "missing batch never advances the step");
  assert.equal(depositFlowStep(session("deposit_ready", ["a", "b"]), [{ status: "issued" }, { status: "paid" }]), 2);
  assert.equal(depositFlowStep(session("completed", ["a"]), [{ status: "paid" }]), 2);
  assert.equal(daysUntil("2026-12-20", "2026-12-14"), 6);
  assert.equal(daysUntil("2026-12-13", "2026-12-14"), -1);
  assert.deepEqual(sessionBatchesOf([{ countingSessionId: "x", sequence: 2 }, { countingSessionId: "y", sequence: 1 }, { countingSessionId: "x", sequence: 1 }] as never, "x").map(b => b.sequence), [1, 2]);
});

test("issue is gated by the assembly confirmation and sessions conclude without waiting for coins", () => {
  const read = (file: string) => readFileSync(new URL(`../../${file}`, import.meta.url), "utf8");
  const service = read("src/features/financial/cash-deposits/inter-service.server.ts");
  assert.match(service, /batch\.countingSessionId && !batch\.assembledAt/);
  assert.match(service, /const completed = batchCount > 0 && paidBatchCount >= batchCount;/);
  assert.doesNotMatch(service, /coinPendingExchangeCents/);
  assert.match(read("src/app/api/financial/cash-deposits/[batchId]/issue/route.ts"), /message\.includes\("montagem"\)/);
  assert.match(read("src/app/api/financial/cash-deposits/[batchId]/assemble/route.ts"), /assertCashDepositBatchAccess\(actor, "issue"/);
});
