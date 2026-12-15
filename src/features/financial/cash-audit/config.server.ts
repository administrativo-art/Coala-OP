import "server-only";
import type { ServerUserContext } from "@/lib/auth-server";
import { dbAdmin } from "@/lib/firebase-admin";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { AppError } from "@/lib/observability/app-error";
import { WORKSPACE_ID } from "@/lib/workspace";
import { readClassificationCatalog } from "../cash-closures/withdrawal-classification.server";
import { isLocalPurchaseStockProduct } from "@/features/purchasing/local-purchase-stock";
import { mobileCountDisplayUnit } from "@/features/stock-count/mobile-count";
import { withdrawalSources } from "../cash-closures/withdrawal-classification";
import type { CashClosure, CashClosureLine } from "../cash-closures/types";
import { cashAuditConfigSchema, cashAuditConfigInputSchema, cashAuditWindowForDay, hashAudit, type CashAuditConfig } from "./contract";

function assertAdmin(actor: ServerUserContext) {
  if (!actor.isDefaultAdmin || actor.workspace_id !== WORKSPACE_ID) throw new AppError({ code: "CASH_AUDIT_ADMIN_REQUIRED", kind: "AUTHORIZATION" });
}
export async function readCashAuditConfig(actor: ServerUserContext) {
  assertAdmin(actor);
  const doc = await db.collection("cashAuditConfigs").doc(actor.workspace_id).get();
  return doc.exists ? { revision: doc.get("revision") as number, config: doc.get("config") as CashAuditConfig } : null;
}
/** No implicit seed. A stale revision cannot reenable a suspended routine. */
export async function saveCashAuditConfig(actor: ServerUserContext, input: { expectedRevision: number; config: Omit<CashAuditConfig, "rulesVersion"> & { rulesVersion?: string } }) {
  assertAdmin(actor);
  const supplied = cashAuditConfigInputSchema.safeParse(input.config);
  const parsed = supplied.success ? cashAuditConfigSchema.safeParse({ ...supplied.data, rulesVersion: hashAudit(supplied.data.approvedRules) }) : null;
  if (!parsed?.success || !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0)
    throw new AppError({ code: "CASH_AUDIT_CONFIG_INVALID", kind: "VALIDATION" });
  const unitDocs = await dbAdmin.getAll(...parsed.data.unitIds.map(unitId => dbAdmin.collection("kiosks").doc(unitId)));
  if (unitDocs.some(doc => !doc.exists || (doc.get("workspaceId") ?? WORKSPACE_ID) !== WORKSPACE_ID || doc.get("active") === false))
    throw new AppError({ code: "CASH_AUDIT_UNIT_INVALID", kind: "VALIDATION" });
  for (const rule of parsed.data.approvedRules) {
    if (rule.kind === "stock_purchase") {
      const products = await dbAdmin.getAll(...rule.items.map(item => dbAdmin.collection("products").doc(item.productId)));
      for (const [index, product] of products.entries()) {
        if (!product.exists || (product.get("workspaceId") ?? WORKSPACE_ID) !== WORKSPACE_ID
          || !isLocalPurchaseStockProduct(product.data()) || (product.get("defaultCountingUnit") ?? "package") !== "package"
          || rule.items[index].quantityUnit !== mobileCountDisplayUnit(product.data() as never, undefined))
          throw new AppError({ code: "CASH_AUDIT_PRODUCT_UNIT_INVALID", kind: "VALIDATION" });
      }
    }
  }
  const reference = db.collection("cashAuditConfigs").doc(actor.workspace_id);
  return db.runTransaction(async tx => {
    const current = await tx.get(reference);
    const revision = Number(current.get("revision") ?? 0);
    if (revision !== input.expectedRevision) throw new AppError({ code: "CASH_AUDIT_CONFIG_STALE", kind: "CONFLICT" });
    const stored = current.get("config");
    // Preserve the anchor guard when an invalid, previously enabled legacy configuration is repaired.
    const previous = cashAuditConfigSchema.safeParse(stored && { ...stored, enabled: false });
    if (previous.success && previous.data.firstRunDate !== parsed.data.firstRunDate) {
      const progressDocs = await Promise.all(previous.data.unitIds.map(unitId =>
        tx.get(db.collection("cashAuditProgress").doc(hashAudit([actor.workspace_id, unitId])))));
      const runs = await Promise.all(previous.data.unitIds.map(unitId => tx.get(db.collection("cashAuditWindows")
        .where("workspaceId", "==", actor.workspace_id).where("unitId", "==", unitId).limit(1))));
      if (progressDocs.some(doc => Number(doc.get("examinedWindows") ?? doc.get("completedWindows") ?? 0) > 0)
        || runs.some(snapshot => !snapshot.empty))
        throw new AppError({ code: "CASH_AUDIT_ANCHOR_LOCKED", kind: "CONFLICT" });
    }
    for (const rule of parsed.data.approvedRules) {
      await readClassificationCatalog(tx, { workspaceId: actor.workspace_id, unitId: rule.unitId }, rule.accountPlanId, rule.resultCenterId, rule.kind);
      if (rule.kind === "direct_expense") {
        const proof = await tx.get(db.collection("cashWithdrawalEvidence").doc(rule.sourceId!));
        const day = proof.get("businessDate");
        if (!proof.exists || proof.get("workspaceId") !== actor.workspace_id || proof.get("unitId") !== rule.unitId
          || typeof day !== "string" || !cashAuditWindowForDay(parsed.data, day))
          throw new AppError({ code: "CASH_AUDIT_SOURCE_INVALID", kind: "VALIDATION" });
        const closure = await tx.get(db.collection("cashClosures").doc(`${rule.unitId}_${day}`));
        const lines = await tx.get(closure.ref.collection("lines").limit(351));
        if (!closure.exists || closure.get("workspaceId") !== actor.workspace_id || closure.get("date") !== day || lines.size > 350)
          throw new AppError({ code: "CASH_AUDIT_SOURCE_INVALID", kind: "VALIDATION" });
        const resolved = withdrawalSources({ id: closure.id, ...closure.data() } as CashClosure,
          lines.docs.map(row => ({ id: row.id, ...row.data() }) as CashClosureLine));
        if (resolved.issues.length || !resolved.sources.some(row => row.sourceId === rule.sourceId && row.identityVerified
          && row.fingerprint === proof.get("source.fingerprint")))
          throw new AppError({ code: "CASH_AUDIT_SOURCE_INVALID", kind: "VALIDATION" });
      }
    }
    const next = revision + 1;
    const now = new Date().toISOString();
    const actorId = actor.userDoc.id;
    tx.set(reference, { workspaceId: actor.workspace_id, revision: next, config: parsed.data,
      updatedAt: now, updatedBy: actorId, updatedByNamespace: "main.users" });
    tx.create(db.collection("cashAuditConfigAuditLogs").doc(hashAudit([actor.workspace_id, next])), {
      workspaceId: actor.workspace_id, revision: next, previousRulesVersion: previous.success ? previous.data.rulesVersion : null,
      rulesVersion: parsed.data.rulesVersion, enabled: parsed.data.enabled, actorId, actorNamespace: "main.users", createdAt: now,
    });
    return { revision: next, config: parsed.data };
  });
}
