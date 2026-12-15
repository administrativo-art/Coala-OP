import "server-only";
import type { Transaction } from "firebase-admin/firestore";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { AppError } from "@/lib/observability/app-error";
import { cashAuditConfigSchema, auditDayInWindow, type CashAuditWindow } from "./contract";

export type CashAuditAuthority = { workspaceId: string; unitId: string; window: CashAuditWindow;
  configRevision: number; rulesVersion: string; leaseId: string; runId: string; scanId: string };
export function auditFailure(code: string): never {
  throw new AppError({ code: `CASH_AUDIT_${code}`, kind: "CONFLICT", safeMessage: "A auditoria precisa ser revista antes de aplicar este efeito." });
}
/** The authority is private and bound to one configured unit, window, revision and live lease. */
export async function assertCashAuditAuthority(tx: Transaction, authority: CashAuditAuthority, day: string) {
  const [configDoc, runDoc] = await Promise.all([
    tx.get(db.collection("cashAuditConfigs").doc(authority.workspaceId)),
    tx.get(db.collection("cashAuditWindows").doc(authority.runId)),
  ]);
  const config = cashAuditConfigSchema.safeParse(configDoc.get("config"));
  if (!config.success || !config.data.enabled || config.data.maxModelCalls === 0 || configDoc.get("revision") !== authority.configRevision
    || configDoc.get("workspaceId") !== authority.workspaceId || config.data.rulesVersion !== authority.rulesVersion
    || !config.data.unitIds.includes(authority.unitId) || !auditDayInWindow(day, authority.window)
    || runDoc.get("workspaceId") !== authority.workspaceId || runDoc.get("unitId") !== authority.unitId
    || runDoc.get("from") !== authority.window.from || runDoc.get("through") !== authority.window.through
    || runDoc.get("leaseId") !== authority.leaseId || runDoc.get("scanId") !== authority.scanId
    || runDoc.get("leaseUntil") <= new Date().toISOString()
    || runDoc.get("status") !== "processing" || runDoc.get("configRevision") !== authority.configRevision) auditFailure("AUTHORITY_STALE");
  return config.data;
}
