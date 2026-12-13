import "server-only";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import type { CashClosure, CashClosureLine } from "../cash-closures/types";
import type { CashCountingSessionOperator } from "./types";
import { countingFailure } from "./deposit-source.server";
import { financeExpectedCentsForLine, financeReportedCentsForLine } from "../cash-closures/supply-classification";

export async function loadIndependentCashCounts(closure: CashClosure) {
  const claims = await db.collection("cashCountingOperatorKeys").where("workspaceId", "==", closure.workspaceId).where("kioskId", "==", closure.kioskId)
    .where("refDate", "==", closure.date).limit(51).get();
  if (claims.size > 50) countingFailure("EVIDENCE_LIMIT", "Mais de50 vínculos na auditoria desta unidade/data.");
  const manual = claims.docs.filter(doc => doc.get("source") === "manual_deposit");
  if (!manual.length) return [];
  for (const claim of manual) if (![claim.get("sessionId"), claim.get("sessionOperatorId")].every(value => typeof value === "string" && value.length > 0 && value.length <= 500 && !value.includes("/"))) countingFailure("CLAIM_INVALID", "Endereço de contagem inválido.");
  const rows = await db.getAll(...manual.map(doc => db.collection("cashCountingSessions").doc(doc.get("sessionId")).collection("operators").doc(doc.get("sessionOperatorId"))));
  return rows.map((row, index) => {
    const record = row.data() as CashCountingSessionOperator | undefined, claim = manual[index];
    if (!record || record.source !== "manual_deposit" || record.version !== claim.get("version") || record.countKey !== claim.id
      || record.workspaceId !== closure.workspaceId || record.kioskId !== closure.kioskId || record.refDate !== closure.date
      || record.operatorId !== claim.get("operatorId") || record.operatorNamespace !== "pdvlegal.usuariopdv"
      || !record.countedBy || record.countedBy.startsWith("system:") || !record.countedAt || !Number.isSafeInteger(record.countedCashCents) || record.countedCashCents < 0) countingFailure("CLAIM_INVALID", "Referência de contagem inconsistente.");
    return record!;
  });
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
