import "server-only";
import { projectCashClosureAuditSummary } from "./audit-disposition";

import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { CASH_CLOSURE_TIMEZONE } from "./date";
import { withPdvAutomaticClosureTotals } from "./persistence";
import { cashClosureSummaryCounts } from "./summary-counts";
import { summarizeCashClosureDre } from "./dre-contract";
import type { CashClosure, CashClosureMonthlySummary, CashClosureUnitSummary } from "./types";

const MONTHLY = "cashClosureMonthlySummaries";
const UNITS = "cashClosureUnitSummaries";

function currentPeriod() {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: CASH_CLOSURE_TIMEZONE,
    year: "numeric",
    month: "numeric",
  }).formatToParts(new Date());
  return {
    year: Number(parts.find((part) => part.type === "year")?.value),
    month: Number(parts.find((part) => part.type === "month")?.value),
  };
}

function maxString(values: Array<string | null | undefined>) {
  return values.filter((value): value is string => !!value).sort().at(-1) ?? null;
}

function depositProgressCents(
  closure: CashClosure,
  field: "allocatedCents" | "issuedCents" | "paidCents",
) {
  const stored = closure.cashDeposit[field];
  if (stored !== undefined) return stored;
  if (field === "allocatedCents" && ["allocated", "issued", "paid", "adjusted"].includes(closure.cashDeposit.status)) {
    return closure.cashDeposit.eligibleCents;
  }
  if (field === "issuedCents" && ["issued", "paid"].includes(closure.cashDeposit.status)) {
    return closure.cashDeposit.eligibleCents;
  }
  if (field === "paidCents" && closure.cashDeposit.status === "paid") {
    return closure.cashDeposit.eligibleCents;
  }
  return 0;
}

function summaryFromClosures(input: {
  id: string;
  closures: CashClosure[];
  workspaceId: string;
  kioskId: string;
  kioskName: string;
  pdvFilialId: string;
  year: number;
  month: number;
  now: string;
}): CashClosureMonthlySummary {
  const closures = input.closures.map(withPdvAutomaticClosureTotals);
  const counts = cashClosureSummaryCounts(closures);
  return {
    id: input.id,
    workspaceId: input.workspaceId,
    kioskId: input.kioskId,
    kioskName: input.kioskName,
    pdvFilialId: input.pdvFilialId,
    year: input.year,
    month: input.month,
    ...counts,
    expectedTotalCents: closures.reduce((total, closure) => total + closure.expectedTotalCents, 0),
    countedTotalCents: closures.reduce((total, closure) => total + closure.finalizedCountedTotalCents, 0),
    differenceTotalCents: closures.reduce((total, closure) => total + closure.finalizedDifferenceTotalCents, 0),
    ...summarizeCashClosureDre(closures),
    countedCashCents: closures.reduce((total, closure) => total + closure.finalizedCountedCashCents, 0),
    allocatedCashCents: closures.reduce((total, closure) => total + depositProgressCents(closure, "allocatedCents"), 0),
    issuedCashCents: closures.reduce((total, closure) => total + depositProgressCents(closure, "issuedCents"), 0),
    paidCashCents: closures.reduce((total, closure) => total + depositProgressCents(closure, "paidCents"), 0),
    lastSyncedAt: maxString(closures.map((closure) => closure.syncedAt)),
    lastApprovedDate: maxString(
      closures.filter((closure) => closure.status === "approved").map((closure) => closure.date),
    ),
    updatedAt: input.now,
  };
}

async function closuresForMonth(transaction: FirebaseFirestore.Transaction, workspaceId: string, kioskId: string, year: number, month: number) {
  const maximumClosureCount = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const snapshot = await transaction.get(financialDbAdmin
    .collection("cashClosures")
    .where("workspaceId", "==", workspaceId)
    .where("kioskId", "==", kioskId)
    .where("year", "==", year)
    .where("month", "==", month)
    .limit(maximumClosureCount + 1));
  if (snapshot.size > maximumClosureCount) {
    throw new Error("Existe mais de um fechamento diário para a unidade nesta competência.");
  }
  return snapshot.docs.map((document) => ({ id: document.id, ...document.data() } as CashClosure));
}

export async function refreshCashClosureSummaries(closure: CashClosure) {
  return financialDbAdmin.runTransaction(async transaction => {
  const now = new Date().toISOString();
  const monthlyClosures = await closuresForMonth(
    transaction,
    closure.workspaceId,
    closure.kioskId,
    closure.year,
    closure.month,
  );
  const monthlyId = `${closure.workspaceId}_${closure.kioskId}_${closure.year}_${String(closure.month).padStart(2, "0")}`;
  const monthly = summaryFromClosures({
    id: monthlyId,
    closures: monthlyClosures,
    workspaceId: closure.workspaceId,
    kioskId: closure.kioskId,
    kioskName: closure.kioskName,
    pdvFilialId: closure.pdvFilialId,
    year: closure.year,
    month: closure.month,
    now,
  });
  transaction.set(financialDbAdmin.collection(MONTHLY).doc(monthlyId), monthly);

  const current = currentPeriod();
  if (closure.year === current.year && closure.month === current.month) {
    const unitId = `${closure.workspaceId}_${closure.kioskId}`;
    const unit: CashClosureUnitSummary = {
      ...summaryFromClosures({
        id: unitId,
        closures: monthlyClosures,
        workspaceId: closure.workspaceId,
        kioskId: closure.kioskId,
        kioskName: closure.kioskName,
        pdvFilialId: closure.pdvFilialId,
        year: current.year,
        month: current.month,
        now,
      }),
      currentYear: current.year,
      currentMonth: current.month,
    };
    transaction.set(financialDbAdmin.collection(UNITS).doc(unitId), unit);
  }
  return monthly;
  });
}

export async function listCashClosureMonthlySummaries(workspaceId: string, kioskId: string) {
  const snapshot = await financialDbAdmin.collection(MONTHLY)
    .where("workspaceId", "==", workspaceId)
    .where("kioskId", "==", kioskId)
    .orderBy("year", "desc")
    .orderBy("month", "desc")
    .limit(120)
    .get();
  return snapshot.docs.map((document) => projectCashClosureAuditSummary({ id: document.id, ...document.data() } as CashClosureMonthlySummary));
}
