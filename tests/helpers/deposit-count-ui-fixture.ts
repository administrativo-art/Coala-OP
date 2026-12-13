import { buildCashClosureFromPdv } from "../../src/features/financial/cash-closures/build-cash-closure";
import { mergeBuiltClosureForPersistence, recalculateCountedLine } from "../../src/features/financial/cash-closures/persistence";
import { applyNativeConference } from "../../src/features/financial/cash-closures/native-conference";
import { buildCashClosureOperators } from "../../src/features/financial/cash-closures/operators";
import { cashSupplyMovementFingerprint } from "../../src/features/financial/cash-closures/supply-classification";
import type { CashCountingSession, CashCountingSessionOperator } from "../../src/features/financial/cash-counting-sessions/types";
import type { CashClosureWithLines } from "../../src/features/financial/cash-closures/types";

export const countCapabilities = { registrationEnabled: true, earliestRefDate: "2026-10-01", source: "manual_deposit", countsAreAuditApprovals: false, centsArePhysicalBag: true } as const;
export const countUnit = { id: "deposit-count-demo", name: "Unidade de contagem Demo", filialId: "101" };
export const countNow = "2026-12-13T13:00:00.000Z";
export function demoCountSession(uid = "counter-demo"): CashCountingSession {
  return { id: "deposit-count-session-demo", workspaceId: "coala", status: "open", scopes: [], scopeKeys: [], kioskIds: [countUnit.id], kioskNames: [countUnit.name], periodKeys: [], scopeAggregationVersion: 1,
    finalizedOperatorCountsByScope: {}, finalizedOperatorCountsByDate: {}, finalizedOperatorCount: 0, countedCashCents: 0, depositEligibleCents: 0, dreOnlyCashCents: 0,
    denominationTotalCents: 0, noteTotalCents: 0, coinTotalCents: 0, coinPendingExchangeCents: 0, coinExchangedCents: 0, coinReturnedToTillCents: 0,
    denominations: [], bags: [], batchIds: [], paidBatchCount: 0, openedAt: countNow, openedBy: uid, openedByName: "Contador Demo", lastDraftKioskId: null, lastDraftDate: null,
    lastDraftUpdatedAt: null, lastDraftUpdatedBy: null, countingFinishedAt: null, countingFinishedBy: null, denominationsConfirmedAt: null, denominationsConfirmedBy: null,
    completedAt: null, cancelledAt: null, cancelledBy: null, cancellationReason: null, createdAt: countNow, updatedAt: countNow };
}
export function demoCountRecord(operatorId = "101", amount = 8100, uid = "counter-demo"): CashCountingSessionOperator {
  return { id: `demo-count-${operatorId}`, countKey: `demo-count-${operatorId}`, workspaceId: "coala", sessionId: demoCountSession().id,
    closureId: `${countUnit.id}_2026-11-28`, closureDate: "2026-11-28", refDate: "2026-11-28", year: 2026, month: 11,
    source: "manual_deposit", version: 2, operatorNamespace: "pdvlegal.usuariopdv", kioskId: countUnit.id, kioskName: countUnit.name,
    operatorId, operatorName: `Operador Demo ${operatorId}`, countedCashCents: amount, countedAt: countNow, countedBy: uid,
    depositEligibleCents: amount, depositPolicy: "standard", finalizedAt: countNow, finalizedBy: uid };
}
export function demoCountAudit(uid = "counter-demo"): CashClosureWithLines {
  const date = "2026-11-28";
  const movement = { id: "demo-fund", kind: "supply" as const, amountCents: 4000, date, occurredAt: `${date}T15:00:00`, operatorId: "101", terminalId: "TERM-A", paymentMethodId: "0", paymentMethodName: null, isCash: false, cancelled: false };
  const built = buildCashClosureFromPdv([{ codcupom: 1, usuariorecebimento_id: 101, dtrecebimento: `${date}T16:00:00`, valortotal: 281,
    formaPgtos: [{ nome: "DINHEIRO", valortotal: 100 }, { nome: "TROCO", valortotal: 20 }, { nome: "CARTAO DEBITO", valortotal: 201 }] }],
    { workspaceId: "coala", kioskId: countUnit.id, kioskName: countUnit.name, pdvFilialId: "101", date, cashMovements: [movement] });
  const data = mergeBuiltClosureForPersistence({ built, existingClosure: null, now: countNow });
  const record = demoCountRecord("101", 8100, uid);
  const lines = data.lines.map(line => {
    const expectedCents = line.channel === "cash" ? 13200 : 20100, reportedCents = line.channel === "cash" ? 12000 : 0;
    const native = applyNativeConference(line, { version: 1, fetchedAt: countNow, expectedCents, reportedCents,
      entries: [{ conferenceId: "demo-native", operatorNamespace: "pdvlegal.usuariopdv", filialId: "101", operatorId: "101", terminalId: "TERM-A", startedAt: `${date}T15:00:00`, endedAt: `${date}T22:00:00`, paymentMethodId: line.channel,
        paymentName: line.channelLabel, expectedCents, reportedCents, differenceCents: reportedCents - expectedCents }] }, countNow);
    native.operatorName = record.operatorName;
    if (line.channel !== "cash") return native;
    native.metadata.supplyClassifications = [{ movementId: movement.id, movementFingerprint: cashSupplyMovementFingerprint(movement), kind: "cash_fund", classifiedAt: countNow, classifiedBy: uid, classifiedByName: "Contador Demo" }];
    return { ...recalculateCountedLine(native, 8100, null, uid, countNow), independentCountReference: { key: record.countKey!, recordId: record.id, sessionId: record.sessionId, version: 2 } };
  });
  const operators = buildCashClosureOperators({ closure: data.closure, lines, now: countNow }).operators;
  operators[0] = { ...operators[0], status: "approved", countedCashCents: 7000, depositCountAuditState: "stale", approvedAt: countNow, approvedBy: uid,
    approvedDepositCountReference: { key: record.countKey!, recordId: record.id, sessionId: record.sessionId, version: 1 } };
  return { closure: { ...data.closure, status: "pending_review" }, lines, operators, depositCountEvidence: [record] };
}
