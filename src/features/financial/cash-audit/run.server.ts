import "server-only";
import { randomUUID } from "node:crypto";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import { reportSystemError } from "@/lib/observability/reporter";
import { withdrawalSources, MAX_WITHDRAWALS } from "../cash-closures/withdrawal-classification";
import type { CashClosure, CashClosureLine } from "../cash-closures/types";
import type { WithdrawalClassification } from "../cash-closures/withdrawal-classification";
import { classifyAuditedWithdrawal } from "../cash-closures/withdrawal-classification.server";
import { finalizeCashClosureOperator } from "../cash-closures/repository.server";
import { loadIndependentCashCounts } from "../cash-counting-sessions/audit-evidence.server";
import { analyzeCashAuditEvidence } from "./evidence.server";
import { proveCashAuditPurchase, proveFiscalIssuer } from "./purchase-proof";
import { assertCashAuditAuthority, type CashAuditAuthority } from "./authority.server";
import { addDays, belemDate, cashAuditConfigSchema, dueCashAuditWindow, hashAudit } from "./contract";
import { AuditBudgetExhausted, cycleRef, monthKey, monthRef, nextMonth } from "./budget.server";

const configRef = () => db.collection("cashAuditConfigs").doc(WORKSPACE_ID);
const modelsDisabled = { status: "budget_exhausted", reason: "MODELS_DISABLED", resumeAt: null } as const;
type Decision = { sourceId: string; scanId: string; fingerprint: string; closureId: string; operatorId: string; operatorNamespace: "pdvlegal.usuariopdv"; pdvFilialId: string; workspaceId: string; unitId: string; day: string;
  state: "verified" | "needs_review" | "uncertain"; reason: string; expenseId: string | null;
  evidenceId: string | null; evidenceSha256: string | null; ruleId: string | null; ruleVersion: string;
  amountCents: number; currency: "BRL"; originLiteral: string | null; treatedName: string | null; treatedDescription: string | null;
  treatmentProof: { archiveId: string; sha256: string; analysisHash: string; version: 1 } | null;
  ruleKind: "direct_expense" | "stock_purchase" | null; classificationDescription: string | null; purchaseId: string | null };
function reportUnexpected(error: unknown, unitId: string, day: string, operation: string) {
  return reportSystemError({ error, source: "cash-audit", operation, code: "CASH_AUDIT_UNEXPECTED",
    kind: "UNEXPECTED_APPLICATION", metadata: { unitId, day } }).eventId;
}

async function acquire(unitId: string, now = new Date()): Promise<{ authority: CashAuditAuthority; day: string; sourceIndex: number; retry: boolean } | { budget: string; resumeAt: string | null } | null> {
  return db.runTransaction(async tx => {
    const configDoc = await tx.get(configRef());
    const parsed = cashAuditConfigSchema.safeParse(configDoc.get("config"));
    if (!parsed.success || !parsed.data.enabled || !parsed.data.unitIds.includes(unitId)) return null;
    if (parsed.data.maxModelCalls === 0) return { budget: modelsDisabled.reason, resumeAt: modelsDisabled.resumeAt };
    const progressRef = db.collection("cashAuditProgress").doc(hashAudit([WORKSPACE_ID, unitId]));
    const progress = await tx.get(progressRef);
    const examinedWindows = Number(progress.get("examinedWindows") ?? progress.get("completedWindows") ?? 0);
    if (!Number.isSafeInteger(examinedWindows) || examinedWindows < 0) return null;
    const today = belemDate(now);
    let window = dueCashAuditWindow(parsed.data, today, examinedWindows);
    let retry = false;
    let retryDay: string | null = null;
    if (!window) {
      const pending = await tx.get(db.collection("cashAuditPendingDays").where("workspaceId", "==", WORKSPACE_ID)
        .where("unitId", "==", unitId).where("nextRetryAt", "<=", now.toISOString()).orderBy("nextRetryAt").limit(1));
      const row = pending.docs[0];
      if (!row) return null;
      window = { from: row.get("from") as string, through: row.get("through") as string, runDate: row.get("runDate") as string };
      retryDay = row.get("day") as string;
      retry = true;
    }
    const runId = hashAudit([WORKSPACE_ID, unitId, window.from, window.through]);
    const runRef = db.collection("cashAuditWindows").doc(runId);
    const run = await tx.get(runRef);
    if (run.exists && run.get("leaseUntil") > now.toISOString()) return null;
    const rulesChanged = run.exists && run.get("rulesVersion") !== parsed.data.rulesVersion;
    const day = retryDay ?? (rulesChanged ? window.from
      : run.get("nextDay") && run.get("nextDay") < window.through ? run.get("nextDay") as string : window.from);
    const monthlyRef = monthRef(WORKSPACE_ID, today), dailyRef = cycleRef(WORKSPACE_ID, today);
    const [monthly, daily] = await Promise.all([tx.get(monthlyRef), tx.get(dailyRef)]);
    const visits = Number(run.get("visits") ?? 0), monthlyVisits = Number(monthly.get("visits") ?? 0), cycleVisits = Number(daily.get("visits") ?? 0);
    const windowModels = Number(run.get("modelReservations") ?? 0), monthlyModels = Number(monthly.get("modelReservations") ?? 0), cycleModels = Number(daily.get("modelReservations") ?? 0);
    if (visits >= parsed.data.maxWindowVisits || monthlyVisits >= parsed.data.maxMonthlyVisits
      || cycleVisits >= parsed.data.maxCycleVisits || windowModels >= parsed.data.maxWindowModelCalls
      || monthlyModels >= parsed.data.maxMonthlyModelCalls || cycleModels >= parsed.data.maxCycleModelCalls) {
      const reason = visits >= parsed.data.maxWindowVisits ? "WINDOW_VISITS" : monthlyVisits >= parsed.data.maxMonthlyVisits
        ? "MONTHLY_VISITS" : cycleVisits >= parsed.data.maxCycleVisits ? "CYCLE_VISITS"
          : windowModels >= parsed.data.maxWindowModelCalls ? "WINDOW_MODELS"
            : monthlyModels >= parsed.data.maxMonthlyModelCalls ? "MONTHLY_MODELS" : "CYCLE_MODELS";
      const resumeAt = reason.startsWith("MONTHLY") ? nextMonth(today) : reason.startsWith("CYCLE") ? addDays(today, 1) : null;
      const affectedDays: string[] = [];
      if (reason.startsWith("WINDOW")) for (let cursor = day; cursor < window.through; cursor = addDays(cursor, 1)) {
        affectedDays.push(cursor);
        if (retry || affectedDays.length === 15) break;
      }
      const pendingRefs = affectedDays.map(targetDay => db.collection("cashAuditPendingDays").doc(hashAudit([runId, targetDay])));
      const oldPending = await Promise.all(pendingRefs.map(ref => tx.get(ref)));
      tx.set(runRef, { workspaceId: WORKSPACE_ID, unitId, from: window.from, through: window.through,
        runDate: window.runDate, status: "budget_exhausted", reason, resumeAt,
        ...(reason.startsWith("WINDOW") && !retry ? { nextDay: window.through } : {}),
        ...(reason.startsWith("WINDOW") ? { pendingDays: Number(run.get("pendingDays") ?? 0) + oldPending.filter(row => !row.exists).length } : {}),
        updatedAt: now.toISOString() }, { merge: true });
      if (reason.startsWith("WINDOW")) {
        for (const [index, ref] of pendingRefs.entries()) tx.set(ref, { workspaceId: WORKSPACE_ID, unitId, runId,
          from: window.from, through: window.through, runDate: window.runDate, day: affectedDays[index],
          reason, attempts: Number(oldPending[index].get("attempts") ?? 0) + 1,
          nextRetryAt: new Date(now.getTime() + 24 * 3_600_000).toISOString(), updatedAt: now.toISOString() });
        if (!retry) tx.set(progressRef, { workspaceId: WORKSPACE_ID, unitId, examinedWindows: examinedWindows + 1,
          lastExaminedThrough: window.through, updatedAt: now.toISOString() }, { merge: true });
      }
      return { budget: reason, resumeAt };
    }
    const leaseId = randomUUID();
    const scanId = retry || rulesChanged || typeof run.get("scanId") !== "string" ? randomUUID() : run.get("scanId") as string;
    const leaseUntil = new Date(now.getTime() + 5 * 60_000).toISOString();
    const sourceIndex = retry || rulesChanged ? 0 : Number(run.get("nextSourceIndex") ?? 0);
    const sourceSetHash = retry || rulesChanged ? null : run.get("sourceSetHash") ?? null;
    const authority = { workspaceId: WORKSPACE_ID, unitId, window, configRevision: configDoc.get("revision") as number,
      rulesVersion: parsed.data.rulesVersion, leaseId, runId, scanId };
    tx.set(runRef, { workspaceId: WORKSPACE_ID, unitId, from: window.from, through: window.through, runDate: window.runDate,
      configRevision: authority.configRevision, rulesVersion: authority.rulesVersion, status: "processing", ...(retry ? {} : { nextDay: day }),
      nextSourceIndex: sourceIndex, sourceSetHash, modelReservations: windowModels,
      pending: Number(run.get("pending") ?? 0), pendingDays: Number(run.get("pendingDays") ?? 0),
      processed: Number(run.get("processed") ?? 0), verified: Number(run.get("verified") ?? 0),
      visits: visits + 1, scanId, leaseId, leaseUntil, leaseStartedAt: now.toISOString(),
      updatedAt: now.toISOString(), startedAt: run.get("startedAt") ?? now.toISOString() });
    tx.set(monthlyRef, { workspaceId: WORKSPACE_ID, month: monthKey(today), visits: monthlyVisits + 1,
      updatedAt: now.toISOString() }, { merge: true });
    tx.set(dailyRef, { workspaceId: WORKSPACE_ID, day: today, visits: cycleVisits + 1,
      updatedAt: now.toISOString() }, { merge: true });
    return { authority, day, sourceIndex, retry };
  });
}

async function inspectDay(authority: CashAuditAuthority, day: string,
  analyze: typeof analyzeCashAuditEvidence, classify: typeof classifyAuditedWithdrawal, sourceIndex: number): Promise<{ decisions: Decision[]; blocked: string | null; nextSourceIndex: number; sourceSetHash?: string; closurePending?: boolean; resumeAt?: string | null }> {
  const closureId = `${authority.unitId}_${day}`;
  const ref = db.collection("cashClosures").doc(closureId);
  const [header, lineDocs, classifications] = await Promise.all([ref.get(), ref.collection("lines").limit(351).get(),
    ref.collection("withdrawals").limit(MAX_WITHDRAWALS + 1).get()]);
  if (!header.exists || header.get("workspaceId") !== authority.workspaceId || header.get("kioskId") !== authority.unitId
    || header.get("date") !== day) return { decisions: [], blocked: "CLOSURE_MISSING", nextSourceIndex: 0 };
  if (lineDocs.size > 350 || classifications.size > MAX_WITHDRAWALS) return { decisions: [], blocked: "CLOSURE_LIMIT", nextSourceIndex: 0 };
  const closure = { id: header.id, ...header.data() } as CashClosure;
  const lines = lineDocs.docs.map(row => ({ id: row.id, ...row.data() }) as CashClosureLine);
  const sources = withdrawalSources(closure, lines);
  if (sources.issues.length) return { decisions: [], blocked: "SOURCE_INCOMPLETE", nextSourceIndex: 0 };
  const sourceSetHash = hashAudit(sources.sources.map(row => [row.sourceId, row.fingerprint]));
  if (sourceIndex && (await db.collection("cashAuditWindows").doc(authority.runId).get()).get("sourceSetHash") !== sourceSetHash)
    sourceIndex = 0;
  if (!Number.isSafeInteger(sourceIndex) || sourceIndex < 0 || sourceIndex > sources.sources.length)
    return { decisions: [], blocked: "SOURCE_CURSOR_INVALID", nextSourceIndex: 0 };
  const active = new Map(classifications.docs.filter(row => row.get("active") === true).map(row => [row.id, row.data() as WithdrawalClassification]));
  const config = cashAuditConfigSchema.safeParse((await configRef().get()).get("config"));
  if (!config.success || config.data.rulesVersion !== authority.rulesVersion) return { decisions: [], blocked: "CONFIG_CHANGED", nextSourceIndex: 0 };
  const decisions: Decision[] = [];
  const invocation = { calls: 0 };
  const deadline = Date.now() + 120_000;
  for (let index = sourceIndex; index < sources.sources.length; index++) {
    if (Date.now() + 90_000 > deadline) return { decisions, blocked: "PAGE_TIME_BUDGET", nextSourceIndex: index, sourceSetHash };
    const source = sources.sources[index];
    const basis = { sourceId: source.sourceId, scanId: authority.scanId, fingerprint: source.fingerprint, closureId, operatorId: source.operatorId,
      workspaceId: authority.workspaceId, operatorNamespace: "pdvlegal.usuariopdv" as const, pdvFilialId: authority.unitId, unitId: authority.unitId,
      day, evidenceId: null, evidenceSha256: null, ruleId: null, ruleVersion: authority.rulesVersion,
      amountCents: source.amountCents, currency: "BRL" as const, originLiteral: source.pdvReason ?? null,
      treatedName: null, treatedDescription: null, treatmentProof: null,
      ruleKind: null, classificationDescription: null, purchaseId: null };
    const existing = active.get(source.sourceId);
    if (existing && existing.source.fingerprint === source.fingerprint) {
      let appliedTreatment: Pick<Decision, "treatedName" | "treatedDescription" | "treatmentProof"> | null = null;
      if (existing.auditEvidence?.ruleVersion !== authority.rulesVersion) {
        decisions.push({ ...basis, state: "needs_review", reason: "RULE_CHANGED_AFTER_EFFECT", expenseId: existing.expenseId,
          purchaseId: existing.localPurchaseId ?? null, classificationDescription: existing.description,
          evidenceId: existing.auditEvidence?.archiveId ?? null, evidenceSha256: existing.auditEvidence?.sha256 ?? null });
        continue;
      }
      if (existing.auditEvidence) {
        const [currentEvidence, currentArchive] = await Promise.all([
          db.collection("cashWithdrawalEvidence").doc(source.sourceId).get(),
          db.collection("cashWithdrawalDocuments").doc(existing.auditEvidence.archiveId).get(),
        ]);
        if (currentEvidence.get("source.fingerprint") !== source.fingerprint
          || JSON.stringify(currentEvidence.get("submissionIds")) !== JSON.stringify([existing.auditEvidence.messageId])
          || currentArchive.get("sha256") !== existing.auditEvidence.sha256 || currentArchive.get("status") !== "stored") {
          decisions.push({ ...basis, state: "needs_review", reason: "LATE_EVIDENCE_OR_SOURCE_CHANGED", expenseId: existing.expenseId,
            purchaseId: existing.localPurchaseId ?? null, classificationDescription: existing.description,
            evidenceId: existing.auditEvidence.archiveId, evidenceSha256: existing.auditEvidence.sha256 });
          continue;
        }
        const message = await db.collection("financialInboxMessages").doc(existing.auditEvidence.messageId).get();
        const analysis = message.get("cashAuditAnalysis") as import("./evidence.server").AuditedEvidence | undefined;
        if (analysis?.archiveId === existing.auditEvidence.archiveId && analysis.sha256 === existing.auditEvidence.sha256
          && Array.isArray(analysis.analysis?.items) && analysis.analysisHash === hashAudit(analysis.analysis)) appliedTreatment = {
          treatedName: analysis.analysis.supplierName ?? null,
          treatedDescription: analysis.analysis.items.map(item => item.description).filter(Boolean).join("; ").slice(0, 500) || null,
          treatmentProof: { archiveId: analysis.archiveId, sha256: analysis.sha256, analysisHash: analysis.analysisHash, version: 1 },
        };
      }
      const saga = existing.localPurchaseId ? await db.collection("cashAuditSagas").doc(source.sourceId).get() : null;
      if (!saga?.exists || saga.get("status") === "verified") {
        decisions.push({ ...basis, ...(appliedTreatment ?? {}), state: "verified", reason: "FINANCIAL_ALREADY_APPLIED", expenseId: existing.expenseId,
          evidenceId: existing.auditEvidence?.archiveId ?? null, evidenceSha256: existing.auditEvidence?.sha256 ?? null,
          purchaseId: existing.localPurchaseId ?? null, classificationDescription: existing.description });
        continue;
      }
    }
    if (!source.identityVerified) { decisions.push({ ...basis, state: "needs_review", reason: "SOURCE_IDENTITY_UNVERIFIED", expenseId: null }); continue; }
    let evidence;
    try { evidence = await analyze(authority, source.sourceId, day, undefined, invocation); }
    catch (error) {
      if (error instanceof AuditBudgetExhausted) return { decisions,
        blocked: error.reason,
        nextSourceIndex: index, sourceSetHash, resumeAt: error.resumeAt };
      reportUnexpected(error, authority.unitId, day, "evidence");
      decisions.push({ ...basis, state: "uncertain", reason: "EVIDENCE_PROCESSING_UNCERTAIN", expenseId: null }); continue; }
    if (!evidence) { decisions.push({ ...basis, state: "needs_review", reason: "DOCUMENT_OR_FISCAL_PROOF_MISSING", expenseId: null }); continue; }
    const treatment = { treatedName: evidence.analysis.supplierName ?? null,
      treatedDescription: evidence.analysis.items.map(item => item.description).filter(Boolean).join("; ").slice(0, 500) || null,
      treatmentProof: { archiveId: evidence.archiveId, sha256: evidence.sha256, analysisHash: evidence.analysisHash, version: 1 as const } };
    const message = await db.collection("financialInboxMessages").doc(evidence.messageId).get();
    if (!proveFiscalIssuer(evidence.analysis.supplierTaxId, message.get("ocrSnapshot.text") ?? null)) {
      decisions.push({ ...basis, ...treatment, evidenceId: evidence.archiveId, evidenceSha256: evidence.sha256,
        state: "needs_review", reason: "ISSUER_IDENTITY_NOT_PROVEN", expenseId: null });
      continue;
    }
    const rules = config.data.approvedRules.filter(rule => rule.unitId === authority.unitId && rule.supplierTaxId === evidence.analysis.supplierTaxId
      && (rule.kind === "direct_expense" ? rule.sourceId === source.sourceId
        : !!proveCashAuditPurchase(rule, evidence.analysis, message.get("mobilePurchaseAnalysis") ?? null,
          message.get("ocrSnapshot.text") ?? null)));
    if (rules.length !== 1) {
      decisions.push({ ...basis, ...treatment, evidenceId: evidence.archiveId, evidenceSha256: evidence.sha256, state: "needs_review",
        reason: rules.length > 1 ? "RULE_AMBIGUOUS" : "APPROVED_RULE_MISSING", expenseId: null });
      continue;
    }
    try {
      const result = await classify({ kind: "cash-audit", authority, ruleId: rules[0].id, evidence }, source.sourceId, source.fingerprint);
      decisions.push({ ...basis, ...treatment, evidenceId: evidence.archiveId, evidenceSha256: evidence.sha256, ruleId: rules[0].id,
        ruleKind: rules[0].kind, classificationDescription: rules[0].description, purchaseId: result.classification.localPurchaseId ?? null,
        state: "verified", reason: rules[0].kind === "stock_purchase" ? "PURCHASE_APPLIED" : "DIRECT_EXPENSE_APPLIED", expenseId: result.classification.expenseId });
    } catch (error) {
      const code = error && typeof error === "object" && "code" in error && typeof error.code === "string" ? error.code : null;
      if (!code?.startsWith("CASH_")) reportUnexpected(error, authority.unitId, day, "financial-effect");
      decisions.push({ ...basis, ...treatment, evidenceId: evidence.archiveId, evidenceSha256: evidence.sha256, ruleId: rules[0].id,
        ruleKind: rules[0].kind, classificationDescription: rules[0].description,
        state: code?.startsWith("CASH_") ? "needs_review" : "uncertain", reason: code?.startsWith("CASH_") ? code : "FINANCIAL_EFFECT_UNCERTAIN", expenseId: null });
    }
  }
  const operatorDocs = await ref.collection("cashClosureOperators").limit(51).get();
  if (operatorDocs.size > 50) return { decisions, blocked: "OPERATOR_LIMIT", nextSourceIndex: sources.sources.length };
  if (operatorDocs.empty && lines.some(line => line.channel === "cash")) return { decisions, blocked: "OPERATOR_STATE_MISSING", nextSourceIndex: sources.sources.length };
  const priorDecisions = sourceIndex ? await db.collection("cashAuditWindows").doc(authority.runId).collection("decisions")
    .where("day", "==", day).limit(MAX_WITHDRAWALS + 1).get() : null;
  const allDecisions = [...(priorDecisions?.docs.map(row => row.data() as Decision) ?? []), ...decisions];
  const records = await loadIndependentCashCounts(closure, undefined, authority).catch(error => {
    reportUnexpected(error, authority.unitId, day, "count-evidence"); return [];
  });
  let closurePending = false;
  for (const operator of operatorDocs.docs) {
    const operatorId = String(operator.get("operatorId") || "");
    if (operator.get("status") === "approved" && operator.get("depositCountAuditState") !== "stale") continue;
    if (!operatorId || allDecisions.some(row => row.operatorId === operatorId && row.state !== "verified")) { closurePending = true; continue; }
    const record = records.find(row => row.operatorId === operatorId);
    if (!record?.countKey || !Number.isSafeInteger(record.version)) { closurePending = true; continue; }
    try {
      await finalizeCashClosureOperator(closureId, operatorId,
        { userId: "system:cash-audit-service", userName: "Auditoria automática do caixa", namespace: "system.executors" },
        { independentCount: true, auditAuthority: authority, depositCountReference: { key: record.countKey, version: record.version! } });
    } catch (error) { closurePending = true; reportUnexpected(error, authority.unitId, day, "operator-finalize"); }
  }
  return { decisions, blocked: null, nextSourceIndex: sources.sources.length, sourceSetHash, closurePending };
}

/** One bounded day per invocation. Discovery advances independently from financial resolution. */
export async function runCashAuditPage(unitId: string, analyze: typeof analyzeCashAuditEvidence = analyzeCashAuditEvidence,
  classify: typeof classifyAuditedWithdrawal = classifyAuditedWithdrawal) {
  const acquired = await acquire(unitId);
  if (!acquired) return { status: "idle" as const };
  if ("budget" in acquired) return { status: "budget_exhausted" as const, reason: acquired.budget, resumeAt: acquired.resumeAt };
  const { authority, day, sourceIndex, retry } = acquired;
  const inspected = await inspectDay(authority, day, analyze, classify, sourceIndex);
  const now = new Date().toISOString();
  return db.runTransaction(async tx => {
    await assertCashAuditAuthority(tx, authority, day);
    const runRef = db.collection("cashAuditWindows").doc(authority.runId);
    const run = await tx.get(runRef);
    const progressRef = db.collection("cashAuditProgress").doc(hashAudit([authority.workspaceId, authority.unitId]));
    const progress = await tx.get(progressRef);
    const pendingRef = db.collection("cashAuditPendingDays").doc(hashAudit([authority.runId, day]));
    const priorPending = await tx.get(pendingRef);
    for (const decision of inspected.decisions) tx.set(runRef.collection("decisions").doc(hashAudit([decision.scanId, decision.sourceId])), decision);
    const invocationLimited = inspected.blocked === "INVOCATION_MODELS" || inspected.blocked === "PAGE_TIME_BUDGET";
    if (invocationLimited) {
      tx.update(runRef, { status: "processing", reason: inspected.blocked, nextSourceIndex: inspected.nextSourceIndex,
        ...(inspected.sourceSetHash ? { sourceSetHash: inspected.sourceSetHash } : {}),
        processed: Number(run.get("processed") ?? 0) + inspected.decisions.length,
        verified: Number(run.get("verified") ?? 0) + inspected.decisions.filter(row => row.state === "verified").length,
        leaseUntil: now, updatedAt: now });
      return { status: "processing" as const, runId: authority.runId, day, reason: inspected.blocked, processed: inspected.decisions.length };
    }
    const concurrentLateEvidence = priorPending.exists && priorPending.get("reason") === "LATE_EVIDENCE"
      && priorPending.get("updatedAt") >= run.get("leaseStartedAt");
    const reason = inspected.blocked ?? (inspected.decisions.find(row => row.state !== "verified")?.reason
      ?? (inspected.closurePending ? "CLOSURE_GUARD_PENDING" : concurrentLateEvidence ? "LATE_EVIDENCE" : null));
    const pendingDay = !!reason;
    const pendingDays = Number(run.get("pendingDays") ?? 0) + (pendingDay && !priorPending.exists ? 1 : 0)
      - (!pendingDay && priorPending.exists ? 1 : 0);
    const attempts = Number(priorPending.get("attempts") ?? 0) + 1;
    const backoffHours = Math.min(168, 2 ** Math.min(attempts, 7));
    const nextRetryAt = inspected.resumeAt ?? new Date(Date.now() + backoffHours * 3_600_000).toISOString();
    if (pendingDay) tx.set(pendingRef, { workspaceId: authority.workspaceId, unitId: authority.unitId,
      runId: authority.runId, from: authority.window.from, through: authority.window.through, runDate: authority.window.runDate,
      day, reason, attempts, nextRetryAt, updatedAt: now });
    else if (priorPending.exists) tx.delete(pendingRef);
    const nextDay = retry ? String(run.get("nextDay") ?? authority.window.through) : addDays(day, 1);
    const atEnd = nextDay >= authority.window.through;
    const status = atEnd ? pendingDays ? "needs_review" : "complete" : "processing";
    tx.update(runRef, { nextDay, nextSourceIndex: 0, status, pending: pendingDays, pendingDays, reason,
      processed: Number(run.get("processed") ?? 0) + inspected.decisions.length,
      verified: Number(run.get("verified") ?? 0) + inspected.decisions.filter(row => row.state === "verified").length,
      leaseUntil: now, updatedAt: now });
    if (atEnd && !retry) {
      const examinedWindows = Number(progress.get("examinedWindows") ?? progress.get("completedWindows") ?? 0);
      if (!Number.isSafeInteger(examinedWindows) || examinedWindows < 0) throw new Error("AUDIT_PROGRESS_INVALID");
      tx.set(progressRef, { workspaceId: authority.workspaceId, unitId: authority.unitId,
        examinedWindows: examinedWindows + 1, lastExaminedThrough: authority.window.through, updatedAt: now }, { merge: true });
    }
    return { status, runId: authority.runId, day, reason, processed: inspected.decisions.length, pending: pendingDays };
  });
}

export async function runCashAuditPages(unitId: string) {
  const config = cashAuditConfigSchema.safeParse((await configRef().get()).get("config"));
  if (!config.success || !config.data.enabled || !config.data.unitIds.includes(unitId)) return { status: "idle" as const, pages: [] };
  const pages: Awaited<ReturnType<typeof runCashAuditPage>>[] = [];
  if (config.data.maxModelCalls === 0) return { ...modelsDisabled, pages };
  const deadline = Date.now() + 135_000;
  for (let index = 0; index < config.data.pageDays && Date.now() < deadline; index++) {
    const page = await runCashAuditPage(unitId);
    pages.push(page);
    if (page.status === "budget_exhausted" && page.reason === modelsDisabled.reason) return { ...modelsDisabled, pages };
    if (page.status === "idle") break;
    if (page.reason === "PAGE_TIME_BUDGET") break;
    if (page.status === "budget_exhausted" && page.reason !== "WINDOW_VISITS" && page.reason !== "WINDOW_MODELS") break;
  }
  const last = pages.at(-1);
  const progress = await db.collection("cashAuditProgress").doc(hashAudit([WORKSPACE_ID, unitId])).get();
  const examined = Number(progress.get("examinedWindows") ?? progress.get("completedWindows") ?? 0);
  const newDue = !!dueCashAuditWindow(config.data, belemDate(new Date()), examined);
  const pendingDue = newDue ? false : !(await db.collection("cashAuditPendingDays").where("workspaceId", "==", WORKSPACE_ID)
    .where("unitId", "==", unitId).where("nextRetryAt", "<=", new Date().toISOString()).orderBy("nextRetryAt").limit(1).get()).empty;
  const stoppingBudget = last?.status === "budget_exhausted" && last.reason !== "WINDOW_VISITS" && last.reason !== "WINDOW_MODELS";
  return { status: (newDue || pendingDue) && !stoppingBudget ? "processing" : last?.status ?? "idle", pages };
}
