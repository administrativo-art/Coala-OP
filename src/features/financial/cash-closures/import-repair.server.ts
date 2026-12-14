import "server-only";
import type { DocumentReference, Transaction } from "firebase-admin/firestore";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import type { ServerUserContext } from "@/lib/auth-server";
import { canAccessUnit } from "@/lib/unit-access";
import { AppError } from "@/lib/observability/app-error";
import { assertCashClosureAccess } from "./access.server";
import { countKey } from "../cash-counting-sessions/deposit-source.server";
import { buildCashClosureFromPdv } from "./build-cash-closure";
import { createCashConferenceCollector } from "./daily-conference.server";
import { cashClosureLineId } from "./persistence";
import { evidenceHash } from "./import-snapshot";
import { linePdvSalesSource, sumPdvSales } from "./dre-contract";
import { nativeConferenceLines, parseNativeConferences } from "./native-conference";
import type { BuiltCashClosure, CashClosure, CashClosureLine, CashClosureOperator } from "./types";
import type { ImportRepairPreview, ImportRepairReason } from "./import-repair";
import { cashClosureAuditDisposition } from "./audit-disposition";

const fail = (code: "CONFLICT" | "INELIGIBLE" | "SCOPE" | "LIMIT") => { throw new AppError({ code: `CASH_IMPORT_REPAIR_${code}`,
  kind: code === "SCOPE" ? "AUTHORIZATION" : "CONFLICT", safeMessage: "A base ou as condições do reparo mudaram. Consulte uma prévia nova; as contagens foram preservadas." }); };
const refsFor = (ids: unknown[]) => [...new Set(ids.filter((id): id is string => typeof id === "string" && id.length > 0 && id.length <= 200 && !id.includes("/")))];
const value = <T>(doc: FirebaseFirestore.DocumentSnapshot) => ({ ...doc.data(), id: doc.id }) as T;
async function repairState(id: string, context: ServerUserContext, tx?: Transaction) {
  const ref = db.collection("cashClosures").doc(id);
  const header = tx ? (await tx.getAll(ref, { fieldMask: ["workspaceId", "kioskId"] }))[0] : (await db.getAll(ref, { fieldMask: ["workspaceId", "kioskId"] }))[0];
  if (!header.exists) fail("CONFLICT"); if (header.get("workspaceId") !== context.workspace_id) fail("SCOPE");
  try { assertCashClosureAccess(context, "resync", header.get("kioskId")); } catch { fail("SCOPE"); }
  const read = (query: FirebaseFirestore.Query) => tx ? tx.get(query) : query.get();
  const parent = tx ? await tx.get(ref) : await ref.get(); if (!parent.exists) fail("CONFLICT"); const closure = value<CashClosure>(parent);
  if (closure.workspaceId !== context.workspace_id) fail("SCOPE");
  try { assertCashClosureAccess(context, "resync", closure.kioskId); } catch { fail("SCOPE"); }
  const [rawLines, rawOperators, withdrawals] = await Promise.all([read(ref.collection("lines").limit(351)), read(ref.collection("cashClosureOperators").limit(51)), read(ref.collection("withdrawals").limit(101))]);
  const linesSnapshot = rawLines, opsSnapshot = rawOperators, withdrawalSnapshot = withdrawals;
  if (linesSnapshot.size > 350 || opsSnapshot.size > 50 || withdrawalSnapshot.size > 100) fail("LIMIT");
  const lines = linesSnapshot.docs.map(doc => value<CashClosureLine>(doc)).sort((a,b) => a.id.localeCompare(b.id));
  const operators = opsSnapshot.docs.map(doc => value<CashClosureOperator>(doc)).sort((a,b) => a.id.localeCompare(b.id));
  const masked = async (references: DocumentReference[], fields: string[]) => {
    if (references.length > 100) fail("LIMIT");
    if (!references.length) return [];
    const snapshots = tx ? await tx.getAll(...references, { fieldMask: fields }) : await db.getAll(...references, { fieldMask: fields });
    return snapshots.map(doc => ({ id: doc.id, exists: doc.exists, version: doc.updateTime?.toMillis() ?? null, data: doc.data() ?? {} }));
  };
  const keys = await masked(operators.map(operator => db.collection("cashCountingOperatorKeys").doc(countKey({ workspaceId: closure.workspaceId, kioskId: closure.kioskId, refDate: closure.date, operatorId: operator.operatorId }))), ["version", "sessionId", "workspaceId", "kioskId", "refDate"]);
  if (keys.some(row => row.exists && (row.data.workspaceId !== closure.workspaceId || row.data.kioskId !== closure.kioskId || row.data.refDate !== closure.date))) fail("SCOPE");
  const sessions = await masked(refsFor([...operators.map(op => op.countingSessionId), ...keys.map(row => row.data.sessionId)]).map(sessionId => db.collection("cashCountingSessions").doc(sessionId)), ["workspaceId", "kioskIds", "batchIds"]);
  for (const session of sessions) if (!session.exists || session.data.workspaceId !== closure.workspaceId || !Array.isArray(session.data.kioskIds)
    || !session.data.kioskIds.includes(closure.kioskId)
    || !session.data.kioskIds.every((unit: unknown) => typeof unit === "string" && unit.length > 0 && unit.trim() === unit && canAccessUnit(context.userDoc, unit, { isDefaultAdmin: context.isDefaultAdmin }))) fail("SCOPE");
  const batches = await masked(refsFor([closure.cashDeposit?.batchId, ...(closure.cashDeposit?.manualSplitBatchIds ?? []), ...sessions.flatMap(row => row.data.batchIds ?? [])]).map(batchId => db.collection("cashDepositBatches").doc(batchId)), ["workspaceId", "countingSessionId", "kioskIds", "kioskId"]);
  for (const batch of batches) {
    if (!batch.exists || batch.data.workspaceId !== closure.workspaceId) fail("SCOPE");
    const data = batch.data, hasUnits = Object.hasOwn(data, "kioskIds"), hasLegacyUnit = Object.hasOwn(data, "kioskId");
    if (hasUnits && (!Array.isArray(data.kioskIds) || !data.kioskIds.length || !data.kioskIds.includes(closure.kioskId)
      || !data.kioskIds.every((unit: unknown) => typeof unit === "string" && unit.length > 0 && unit.trim() === unit && canAccessUnit(context.userDoc, unit, { isDefaultAdmin: context.isDefaultAdmin })))) fail("SCOPE");
    if (hasLegacyUnit && (typeof data.kioskId !== "string" || !data.kioskId.length || data.kioskId.trim() !== data.kioskId || data.kioskId !== closure.kioskId
      || !canAccessUnit(context.userDoc, data.kioskId, { isDefaultAdmin: context.isDefaultAdmin })
      || hasUnits && !data.kioskIds.includes(data.kioskId))) fail("SCOPE");
    if (Object.hasOwn(data, "countingSessionId") && (typeof data.countingSessionId !== "string" || !sessions.some(session => session.id === data.countingSessionId))) fail("SCOPE");
    if (!hasUnits && !hasLegacyUnit && !sessions.some(session => session.id === data.countingSessionId)) fail("SCOPE");
  }
  const classifications = withdrawalSnapshot.docs.map(doc => doc.data());
  const expenses = await masked(refsFor(classifications.map(row => row.expenseId)).map(expenseId => db.collection("expenses").doc(expenseId)), ["workspaceId", "kioskId"]);
  if (expenses.some(row => !row.exists || row.data.workspaceId !== closure.workspaceId || row.data.kioskId && row.data.kioskId !== closure.kioskId)) fail("SCOPE");
  const claims = await masked(refsFor(withdrawalSnapshot.docs.map(doc => doc.id)).map(sourceId => db.collection("financialSourceSettlements").doc(sourceId)), ["source.workspaceId", "source.unitId"]);
  if (claims.some(row => row.exists && (row.data.source?.workspaceId !== closure.workspaceId || row.data.source?.unitId !== closure.kioskId))) fail("SCOPE");
  const binding = evidenceHash({ closure, lines, operators, classifications, keys, sessions, batches, expenses, claims });
  return { ref, closure, lines, operators, binding };
}
type RepairState = Awaited<ReturnType<typeof repairState>>;
const money = (line: { metadata: CashClosureLine["metadata"] }) => {
  const m = line.metadata; return [m.grossCashCents, m.changeCents, m.supplyCents, m.withdrawalCents].every(Number.isSafeInteger)
    ? m.grossCashCents! - m.changeCents! + m.supplyCents! - m.withdrawalCents! : null;
};
function movements(line: { metadata: CashClosureLine["metadata"] }) {
  const rows = line.metadata.cashMovements;
  if (!Array.isArray(rows) || rows.some(row => row.identitySource !== "provider")) return null;
  return rows.map(row => [row.id,row.kind,row.amountCents,row.occurredAt,row.date,row.operatorId,row.terminalId,row.paymentMethodId,row.isCash,row.cancelled]).sort((a,b) => evidenceHash(a).localeCompare(evidenceHash(b)));
}
function previewFor(state: RepairState, candidate: BuiltCashClosure, official: unknown): ImportRepairPreview {
  const { closure, lines, operators } = state, candidates = new Map(candidate.lines.map(line => [cashClosureLineId(line.operatorId,line.channel),line]));
  const reasons: ImportRepairReason[] = [];
  if (closure.status === "approved") reasons.push("approved");
  if (parseNativeConferences(official, closure.pdvFilialId, closure.date).some(source => !operators.some(op => op.operatorId === String(source.codusuario)))) reasons.push("line_set_changed");
  if (candidates.size !== lines.length || lines.some(line => !candidates.has(line.id))) reasons.push("line_set_changed");
  if (!candidate.importSnapshot || candidate.importSnapshot.counts.syntheticCouponIds || candidate.importSnapshot.counts.unknownTerminalCoupons
    || candidate.importSnapshot.limitations.length || candidate.source.integrityWarnings.length) reasons.push("coverage_unknown");
  const native = new Map(operators.map(operator => [operator.operatorId, nativeConferenceLines(official, closure, lines, operator.operatorId, "") ]));
  const rows = lines.map(line => {
    const next = candidates.get(line.id), local: ImportRepairReason[] = [];
    if (operators.some(operator => operator.operatorId === line.operatorId && operator.status === "approved")) local.push("approved");
    const appliedSalesCents = linePdvSalesSource(line).amountCents, candidateSalesCents = next?.pdvSales?.amountCents ?? null;
    if (appliedSalesCents === null || candidateSalesCents === null || line.pdvSourceMissing || next?.pdvSourceMissing) local.push("coverage_unknown");
    const source = native.get(line.operatorId)?.get(line.channel), persisted = line.nativeConference;
    const nativeValue = (data: typeof source) => data ? { expected: data.expectedCents, reported: data.reportedCents, entries: data.entries } : null;
    if (!persisted || line.nativeConferenceMissing || evidenceHash(nativeValue(persisted)) !== evidenceHash(nativeValue(source))) local.push("native_changed");
    if (!next?.importEvidence || !next.importEvidence.windows.length || next.importEvidence.windows.some(window => !window.complete)
      || next.importEvidence.limitations.length || next.importEvidence.collectedDates.length !== 1) local.push("coverage_unknown");
    if (line.channel === "cash" && (!next || movements(line) === null || movements(next) === null || evidenceHash(movements(line)) !== evidenceHash(movements(next))
      || line.metadata.supplyCents !== next.metadata.supplyCents || line.metadata.withdrawalCents !== next.metadata.withdrawalCents)) local.push("movement_changed");
    if (line.stoneCountProof && appliedSalesCents !== candidateSalesCents) local.push("stone_projection_changed");
    const changed = !!next && (evidenceHash(line.pdvSales ?? null) !== evidenceHash(next.pdvSales ?? null)
      || ["grossCashCents","changeCents","paymentRowCount"].some(key => line.metadata[key as keyof typeof line.metadata] !== next.metadata[key as keyof typeof next.metadata])
      || line.importEvidence?.fingerprint !== next.importEvidence?.fingerprint);
    return { lineId: line.id, operatorId: line.operatorId, operatorNamespace: "pdvlegal.usuariopdv" as const, channel: line.channel,
      appliedSalesCents, candidateSalesCents, officialPdvCents: source?.expectedCents ?? null,
      importedCashPositionCents: line.channel === "cash" ? money(line) : null,
      candidateCashPositionCents: line.channel === "cash" && next ? money(next) : null,
      salesDeltaCents: appliedSalesCents !== null && candidateSalesCents !== null ? candidateSalesCents - appliedSalesCents : null,
      changed, legacyApplied: !line.importEvidence, eligible: local.length === 0 && reasons.length === 0, reasons: local };
  });
  const targets = rows.filter(row => !row.reasons.includes("approved"));
  if (!targets.some(row => row.changed)) reasons.push("unchanged");
  const eligible = reasons.length === 0 && targets.length > 0 && targets.every(row => row.eligible);
  const previewHash = evidenceHash({ version: 1, id: closure.id, binding: state.binding, candidate: candidate.importSnapshot?.fingerprint,
    applied: rows, reasons, official: [...native].map(([operatorId,channels]) => [operatorId, Array.from(channels?.entries() ?? []).map(([channel,source]) => [channel,source.expectedCents,source.reportedCents,source.entries])]) });
  return { version: 1, closureId: closure.id, previewHash, eligible, reasons, rows,
    effects: { couponProjectionOnly: true, movementsUnchanged: rows.every(row => !row.reasons.includes("movement_changed")), preservesNativeDeclaredHumanStone: true, autoLinkApp: false } };
}
/** Exact authorized receipt lookup; absence cannot establish that an in-flight commit stopped. */
async function importRepairReceipt(id: string, context: ServerUserContext, previewHash: string | undefined) {
  if (!previewHash || !/^[a-f0-9]{64}$/.test(previewHash)) fail("CONFLICT");
  const [header] = await db.getAll(db.collection("cashClosures").doc(id), { fieldMask: ["workspaceId", "kioskId"] });
  if (!header.exists) fail("CONFLICT");
  if (header.get("workspaceId") !== context.workspace_id) fail("SCOPE");
  try { assertCashClosureAccess(context, "resync", header.get("kioskId")); } catch { fail("SCOPE"); }
  const receiptId = `import-repair-${previewHash}`;
  const [receipt] = await db.getAll(db.collection("cashClosureAuditLogs").doc(receiptId), {
    fieldMask: ["workspaceId", "closureId", "action", "createdAt", "newValue.previewHash"] });
  const applied = receipt.exists && receipt.get("workspaceId") === context.workspace_id && receipt.get("closureId") === id
    && receipt.get("action") === "coupon_import_repaired" && receipt.get("newValue.previewHash") === previewHash;
  return applied
    ? { outcome: "receipt" as const, status: "applied" as const, receiptId, previewHash, appliedAt: receipt.get("createdAt") as string }
    : { outcome: "receipt" as const, status: "not_found" as const, previewHash, uncertain: true as const };
}
export async function repairCashImport(input: { id: string; context: ServerUserContext; action: "preview" | "apply" | "receipt"; previewHash?: string;
  signal?: AbortSignal; collector?: ReturnType<typeof createCashConferenceCollector> }) {
  if (input.action === "receipt") return importRepairReceipt(input.id, input.context, input.previewHash);
  const base = await repairState(input.id, input.context);
  if (cashClosureAuditDisposition(base.closure.workspaceId, base.closure.date).state === "historical_cutoff") {
    if (input.action === "apply") fail("INELIGIBLE");
    const preview: ImportRepairPreview = { version: 1, closureId: input.id, eligible: false, reasons: ["historical_cutoff"],
      previewHash: evidenceHash([input.id, base.binding, "historical_cutoff"]),
      rows: base.lines.map(line => ({ lineId: line.id, operatorId: line.operatorId, operatorNamespace: "pdvlegal.usuariopdv", channel: line.channel,
        appliedSalesCents: linePdvSalesSource(line).amountCents, candidateSalesCents: null, officialPdvCents: line.nativeConference?.expectedCents ?? null,
        importedCashPositionCents: line.channel === "cash" ? money(line) : null, candidateCashPositionCents: null, salesDeltaCents: null,
        changed: false, legacyApplied: !line.importEvidence, eligible: false, reasons: ["historical_cutoff"] })),
      effects: { couponProjectionOnly: true, movementsUnchanged: null, preservesNativeDeclaredHumanStone: true, autoLinkApp: false } };
    return { outcome: "preview" as const, preview };
  }
  const auditId = input.previewHash ? `import-repair-${input.previewHash}` : null;
  if (input.action === "apply" && auditId) {
    const [previous] = await db.getAll(db.collection("cashClosureAuditLogs").doc(auditId), { fieldMask: ["workspaceId", "closureId", "action", "createdAt", "newValue.previewHash"] });
    if (previous.exists && previous.get("workspaceId") === base.closure.workspaceId && previous.get("closureId") === input.id && previous.get("action") === "coupon_import_repaired")
      return { outcome: "already_applied" as const, repairId: auditId, previewHash: input.previewHash };
  }
  const deadlineAt = Date.now() + 150_000, signal = AbortSignal.any([AbortSignal.timeout(150_000), ...(input.signal ? [input.signal] : [])]);
  let collected: Awaited<ReturnType<ReturnType<typeof createCashConferenceCollector>["collect"]>>;
  try { collected = await (input.collector ?? createCashConferenceCollector()).collect(base.closure.pdvFilialId, base.closure.date, signal, deadlineAt); }
  catch { throw new AppError({ code: "CASH_IMPORT_REPAIR_SOURCE_UNAVAILABLE", kind: "TRANSIENT_EXTERNAL", safeMessage: "Não foi possível comprovar a fonte completa. Nenhum reparo foi aplicado." }); }
  const candidate = buildCashClosureFromPdv(collected.coupons, { workspaceId: base.closure.workspaceId, kioskId: base.closure.kioskId, kioskName: base.closure.kioskName,
    pdvFilialId: base.closure.pdvFilialId, date: base.closure.date, cashMovements: collected.cashMovements, collectedDates: collected.collectedDates,
    movementDates: collected.movementDates, nativeConferences: collected.officialRaw });
  const preview = previewFor(base, candidate, collected.officialRaw);
  if (input.action === "preview") return { outcome: "preview" as const, preview };
  if (input.previewHash !== preview.previewHash) fail("CONFLICT"); if (!preview.eligible) fail("INELIGIBLE");
  return db.runTransaction(async tx => {
    const current = await repairState(input.id, input.context, tx), audit = db.collection("cashClosureAuditLogs").doc(auditId!);
    const [done] = await tx.getAll(audit, { fieldMask: ["workspaceId", "closureId", "action", "createdAt", "newValue.previewHash"] });
    if (done.exists) {
      if (done.get("workspaceId") !== input.context.workspace_id || done.get("closureId") !== input.id || done.get("action") !== "coupon_import_repaired" || done.get("newValue.previewHash") !== input.previewHash) fail("CONFLICT");
      return { outcome: "already_applied" as const, repairId: audit.id, previewHash: input.previewHash };
    }
    if (current.binding !== base.binding || previewFor(current, candidate, collected.officialRaw).previewHash !== input.previewHash) fail("CONFLICT");
    signal.throwIfAborted(); const now = new Date().toISOString();
    const nextLines = current.lines.map(line => {
      if (!preview.rows.find(row => row.lineId === line.id)?.eligible) return line;
      const next = candidate.lines.find(row => cashClosureLineId(row.operatorId,row.channel) === line.id)!;
      return { ...line, pdvSales: next.pdvSales, rawPaymentNames: next.rawPaymentNames,
        importEvidence: { ...next.importEvidence!, committedAt: now }, metadata: { ...line.metadata,
          ...Object.fromEntries((["grossCashCents", "changeCents", "paymentRowCount", "firstCouponAt", "lastCouponAt"] as const)
            .filter(key => next.metadata[key] !== undefined).map(key => [key, next.metadata[key]])) } };
    });
    for (const line of nextLines.filter(line => preview.rows.find(row => row.lineId === line.id)?.eligible)) tx.update(current.ref.collection("lines").doc(line.id), { pdvSales: line.pdvSales!, rawPaymentNames: line.rawPaymentNames,
      importEvidence: line.importEvidence!, metadata: line.metadata });
    tx.update(current.ref, { pdvSales: sumPdvSales(nextLines.map(line => line.pdvSales)), source: candidate.source,
      importSnapshot: { ...candidate.importSnapshot!, kind: "collection-manifest", windows: [], committedAt: now } });
    tx.create(audit, { id: audit.id, workspaceId: current.closure.workspaceId, closureId: input.id, action: "coupon_import_repaired", userId: input.context.decoded.uid,
      userName: "Reparo assistido de importação", createdAt: now, previousValue: { importBinding: base.binding, couponCount: current.closure.source.couponCount }, newValue: { previewHash: preview.previewHash,
        candidateFingerprint: candidate.importSnapshot!.fingerprint, changedLineCount: preview.rows.filter(row => row.changed && row.eligible).length,
        changes: preview.rows.filter(row => row.changed && row.eligible).map(row => ({ lineId: row.lineId, operatorNamespace: "pdvlegal.usuariopdv", operatorField: "operatorId",
          beforeSalesCents: row.appliedSalesCents, afterSalesCents: row.candidateSalesCents, beforeCashPositionCents: row.importedCashPositionCents,
          afterCashPositionCents: row.candidateCashPositionCents, legacyApplied: row.legacyApplied })) } });
    return { outcome: "applied" as const, repairId: audit.id, previewHash: preview.previewHash, requiresRecheck: true };
  }, { maxAttempts: 2 });
}
