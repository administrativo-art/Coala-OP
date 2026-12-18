import "server-only";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { electronicChannelAudits } from "../cash-closures/electronic-audit.server";
import { isStoneCashChannel } from "../cash-closures/stone-count-proof";
import { linePdvSalesSource } from "../cash-closures/dre-contract";
import { cashSyncUnitRef } from "../cash-closures/daily-sync-attempts.server";
import { officialSourceReference } from "../cash-closures/daily-conference";
import { operatorPdvReviewIsStale } from "../cash-closures/operator-source-review.server";
import type { CashClosure, CashClosureLine } from "../cash-closures/types";
import { assertCashAuditAuthority, auditFailure, type CashAuditAuthority } from "./authority.server";
import { hashAudit } from "./contract";

function cents(value: unknown): number | null {
  return typeof value === "number" && Number.isSafeInteger(value) ? value : null;
}

export function auditElectronicBinding(lines: readonly CashClosureLine[], operatorId: string) {
  const electronic = lines.filter(line => line.operatorId === operatorId && isStoneCashChannel(line.channel));
  return hashAudit([officialSourceReference(electronic), electronic.map(line => [line.id, line.pdvSales ?? null,
    line.pdvSourceMissing ?? false, line.importEvidence?.fingerprint ?? null, line.calculatedExpectedCents ?? null,
    line.metadata?.paymentRowCount ?? null, line.countedCents, line.countedBy, line.stoneCountProof ?? null])
    .sort(([left], [right]) => String(left).localeCompare(String(right)))]);
}

export async function closeCashAuditElectronicChannels(authority: CashAuditAuthority, day: string) {
  const closureId = `${authority.unitId}_${day}`;
  const ref = db.collection("cashClosures").doc(closureId);
  return db.runTransaction(async tx => {
    await assertCashAuditAuthority(tx, authority, day);
    const [header, rows, sync] = await Promise.all([tx.get(ref), tx.get(ref.collection("lines").limit(351)),
      tx.get(cashSyncUnitRef({ workspaceId: authority.workspaceId, kioskId: authority.unitId, date: day }))]);
    if (!header.exists || header.get("workspaceId") !== authority.workspaceId || header.get("kioskId") !== authority.unitId
      || header.get("date") !== day || header.get("status") === "sync_error") auditFailure("ELECTRONIC_SCOPE_CHANGED");
    if (rows.size > 350) auditFailure("ELECTRONIC_LINE_LIMIT");
    const closure = { id: header.id, ...header.data() } as CashClosure;
    const allLines = rows.docs.map(row => ({ id: row.id, ...row.data() }) as CashClosureLine);
    const staleSourceOperators = new Set((closure.pdvOperatorSourceReviews ?? [])
      .filter(review => operatorPdvReviewIsStale(closure, allLines, review.operatorId)).map(review => review.operatorId));
    if (closure.pdvChangedAfterApproval && !closure.pdvOperatorSourceReviews?.length) staleSourceOperators.add("");
    const lines = allLines.filter(line => isStoneCashChannel(line.channel));
    const audit = electronicChannelAudits(lines);
    const byIdentity = new Map<string, number>();
    for (const line of lines) {
      const key = hashAudit([line.operatorId, line.channel]);
      byIdentity.set(key, (byIdentity.get(key) ?? 0) + 1);
    }
    const open = sync.get("openRegisterOperatorIds");
    const openFromImport = header.get("pdvOpenRegisterOperatorIds");
    const openOperators = new Set<string>([...Array.isArray(open) ? open.filter(id => typeof id === "string") : [],
      ...Array.isArray(openFromImport) ? openFromImport.filter(id => typeof id === "string") : []]);
    const pendingOperators = new Set([...openOperators, ...staleSourceOperators]);
    const records = lines.flatMap((line, index) => {
      const identity = { workspaceId: authority.workspaceId, unitId: authority.unitId, day, closureId, pdvFilialId: closure.pdvFilialId,
        operatorId: line.operatorId, operatorNamespace: "pdvlegal.usuariopdv", channel: line.channel };
      const native = line.nativeConferenceMissing ? null : line.nativeConference;
      const officialExpectedCents = cents(native?.expectedCents);
      const officialReportedCents = cents(native?.reportedCents);
      const couponCents = line.pdvSourceMissing ? null : cents(linePdvSalesSource(line).amountCents);
      const expectedCents = officialExpectedCents ?? couponCents;
      if (!line.operatorId || openOperators.has(line.operatorId) || staleSourceOperators.has(line.operatorId) || staleSourceOperators.has("") || expectedCents === null || byIdentity.get(hashAudit([line.operatorId, line.channel])) !== 1) {
        pendingOperators.add(line.operatorId);
        return [];
      }
      const observation = audit[index];
      const stone = observation.proof;
      const manualCents = line.countedBy && !line.countedBy.startsWith("system:") ? cents(line.countedCents) : null;
      const comparisonCents = stone?.grossAmountCents ?? manualCents ?? officialReportedCents;
      const comparisonSource = stone ? "stone" : manualCents !== null ? "finance_manual" : officialReportedCents !== null ? "pdv_reported" : null;
      const difference = comparisonCents === null ? null : cents(comparisonCents - expectedCents);
      const evidence = { expectedCents, couponCents, officialExpectedCents, officialReportedCents, comparisonCents, comparisonSource,
        differenceCents: difference, proofState: observation.state, stoneEvidenceHash: stone?.evidenceHash ?? null,
        officialBinding: officialSourceReference([line]), importFingerprint: line.importEvidence?.fingerprint ?? null };
      const sourceVersion = hashAudit([1, evidence]);
      const id = hashAudit([identity, sourceVersion]);
      return [{ ref: db.collection("cashAuditElectronicClosures").doc(id),
        value: { ...identity, ...evidence, sourceVersion, version: 1, state: "closed", reconciliation: "pending",
          runId: authority.runId, closedBy: "system:cash-audit-service" } }];
    });
    if (records.length) {
      const saved = await tx.getAll(...records.map(record => record.ref));
      const closedAt = new Date().toISOString();
      records.forEach((record, index) => {
        if (!saved[index].exists) tx.create(record.ref, { ...record.value, closedAt });
      });
    }
    const bindings = new Map([...new Set(lines.map(line => line.operatorId))].map(operatorId =>
      [operatorId, auditElectronicBinding(lines, operatorId)]));
    return { pendingOperators, staleSourceOperators, registerOpen: openOperators.size > 0, bindings };
  });
}
