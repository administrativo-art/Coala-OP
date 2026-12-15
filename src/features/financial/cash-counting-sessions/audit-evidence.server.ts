import "server-only";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import type { CashClosure, CashClosureLine } from "../cash-closures/types";
import type { CashCountingSessionOperator } from "./types";
import type { ServerUserContext } from "@/lib/auth-server";
import { readIndependentCount, countingFailure } from "./deposit-source.server";
import type { CashAuditAuthority } from "../cash-audit/authority.server";
import { financeExpectedCentsForLine, financeReportedCentsForLine } from "../cash-closures/supply-classification";

export async function readIndependentCashCountsForOperators(tx: FirebaseFirestore.Transaction, closure: CashClosure,
  operatorIds: string[], context?: ServerUserContext, auditAuthority?: CashAuditAuthority) {
  const ids = [...new Set(operatorIds)];
  if (ids.length > 50) countingFailure("EVIDENCE_LIMIT", "Mais de50 operadores na auditoria desta unidade/data.");
  const sources = await Promise.all(ids.map(operatorId => readIndependentCount(tx, { workspaceId: closure.workspaceId,
    kioskId: closure.kioskId, refDate: closure.date, operatorId }, context, "view", false, auditAuthority)));
  return sources.flatMap(source => source.record ? [source.record] : []);
}
export async function loadIndependentCashCounts(closure: CashClosure, context?: ServerUserContext, auditAuthority?: CashAuditAuthority) {
  const claims = await db.collection("cashCountingOperatorKeys").where("workspaceId", "==", closure.workspaceId).where("kioskId", "==", closure.kioskId)
    .where("refDate", "==", closure.date).limit(51).get();
  if (claims.size > 50) countingFailure("EVIDENCE_LIMIT", "Mais de50 vínculos na auditoria desta unidade/data.");
  const ids = claims.docs.filter(doc => doc.get("source") === "manual_deposit").map(doc => String(doc.get("operatorId")));
  return db.runTransaction(tx => readIndependentCashCountsForOperators(tx, closure, ids, context, auditAuthority));
}
/** Presentation and transaction-local audit projection; never persists into the PDV source line. */
export function projectIndependentCashCount(line: CashClosureLine, record?: CashCountingSessionOperator | null): CashClosureLine {
  if (line.channel !== "cash" || !record || record.operatorId !== line.operatorId || record.kioskId !== line.kioskId || record.refDate !== line.date) return line;
  const expected = financeExpectedCentsForLine(line), reported = financeReportedCentsForLine(line);
  const difference = line.nativeConferenceMissing ? null : record.countedCashCents - expected;
  return { ...line, independentCountReference: { key: record.countKey!, sessionId: record.sessionId, recordId: record.id, version: record.version! },
    countedCents: record.countedCashCents, countedBy: record.countedBy ?? null, countedAt: record.countedAt ?? null,
    differenceCents: difference, conferenceDifferenceCents: reported === null ? null : record.countedCashCents - reported,
    status: difference === null ? "pending" : difference === 0 ? "matched" : "divergent" };
}
