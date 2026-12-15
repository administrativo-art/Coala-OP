import "server-only";
import { FieldPath } from "firebase-admin/firestore";
import { dbAdmin } from "@/lib/firebase-admin";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { AppError } from "@/lib/observability/app-error";
import { WORKSPACE_ID } from "@/lib/workspace";
import { isLocalPurchaseStockProduct, toLocalPurchaseProduct } from "@/features/purchasing/local-purchase-stock";
import { mobileCountDisplayUnit } from "@/features/stock-count/mobile-count";
import { isWithdrawalClassifiableAccount, WITHDRAWAL_STOCK_ACCOUNT_PARENT_IDS } from "../cash-closures/withdrawal-account-policy";
import { withdrawalSources } from "../cash-closures/withdrawal-classification";
import type { CashClosure, CashClosureLine } from "../cash-closures/types";
import { cashAuditConfigSchema, cashAuditWindowForDay } from "./contract";

const invalid = (code: string) => new AppError({ code, kind: "VALIDATION" });
type Kind = "units" | "accounts" | "centers" | "products" | "sources";
export async function listCashAuditCatalog(input: { kind: Kind; unitId?: string; ruleKind?: "direct_expense" | "stock_purchase"; day?: string; search?: string; cursor?: string; limit: number }) {
  if (input.kind === "units") {
    const rows = await dbAdmin.collection("kiosks").limit(51).get();
    if (rows.size > 50) throw invalid("CASH_AUDIT_UNIT_CATALOG_OVERFLOW");
    return { items: rows.docs.filter(row => (row.get("workspaceId") ?? WORKSPACE_ID) === WORKSPACE_ID && row.get("active") !== false)
      .map(row => ({ id: row.id, name: String(row.get("name") ?? row.id) })), nextCursor: null };
  }
  if (!input.unitId) throw invalid("CASH_AUDIT_UNIT_REQUIRED");
  const unit = await dbAdmin.collection("kiosks").doc(input.unitId).get();
  if (!unit.exists || (unit.get("workspaceId") ?? WORKSPACE_ID) !== WORKSPACE_ID || unit.get("active") === false)
    throw invalid("CASH_AUDIT_UNIT_INVALID");
  if (input.kind === "accounts") {
    if (!input.ruleKind) throw invalid("CASH_AUDIT_RULE_KIND_REQUIRED");
    const rows = await db.collection("accounts").limit(501).get();
    if (rows.size > 500) throw invalid("CASH_AUDIT_ACCOUNT_CATALOG_OVERFLOW");
    const candidates = rows.docs.filter(row => (row.get("workspaceId") ?? WORKSPACE_ID) === WORKSPACE_ID
      && isWithdrawalClassifiableAccount(row.data())
      && (input.ruleKind === "direct_expense" ? row.get("is_dre_account") === true
        : row.get("is_dre_account") === false && WITHDRAWAL_STOCK_ACCOUNT_PARENT_IDS.has(row.get("parentId"))));
    const checks = await Promise.all(candidates.map(row => db.collection("accounts").where("parentId", "==", row.id).limit(1).get()));
    return { items: candidates.filter((_, index) => checks[index].empty).map(row => ({ id: row.id, name: String(row.get("name") ?? row.id) })), nextCursor: null };
  }
  if (input.kind === "centers") {
    const rows = await db.collection("resultCenters").where("unitIds", "array-contains", input.unitId).limit(501).get();
    if (rows.size > 500) throw invalid("CASH_AUDIT_CENTER_CATALOG_OVERFLOW");
    return { items: rows.docs.filter(row => (row.get("workspaceId") ?? WORKSPACE_ID) === WORKSPACE_ID
      && row.get("active") !== false && JSON.stringify(row.get("unitIds")) === JSON.stringify([input.unitId]))
      .map(row => ({ id: row.id, name: String(row.get("name") ?? row.id) })), nextCursor: null };
  }
  if (input.kind === "products") {
    const search = input.search?.trim();
    let query = dbAdmin.collection("products").where("workspaceId", "==", WORKSPACE_ID)
      .orderBy("baseName").orderBy(FieldPath.documentId()).limit(input.limit + 1);
    if (search) query = query.startAt(search).endAt(search + "\uf8ff");
    if (input.cursor) {
      let decoded: unknown;
      try { decoded = JSON.parse(Buffer.from(input.cursor, "base64url").toString("utf8")); } catch { throw invalid("CASH_AUDIT_CURSOR_INVALID"); }
      if (!Array.isArray(decoded) || decoded.length !== 2 || typeof decoded[0] !== "string" || decoded[0].length > 200
        || typeof decoded[1] !== "string" || decoded[1].length > 200 || search && !decoded[0].startsWith(search))
        throw invalid("CASH_AUDIT_CURSOR_INVALID");
      query = query.startAfter(decoded[0], decoded[1]);
    }
    const rows = await query.get();
    const page = rows.docs.slice(0, input.limit);
    return { items: page.filter(row => (row.get("workspaceId") ?? WORKSPACE_ID) === WORKSPACE_ID
      && isLocalPurchaseStockProduct(row.data()) && (row.get("defaultCountingUnit") ?? "package") === "package")
      .map(row => ({ ...toLocalPurchaseProduct(row.id, row.data() as never),
        quantityUnit: mobileCountDisplayUnit(row.data() as never, undefined),
        baseProductId: row.get("baseProductId"), packageSize: row.get("packageSize"), unit: row.get("unit") })),
      nextCursor: rows.size > input.limit ? Buffer.from(JSON.stringify([page.at(-1)!.get("baseName"), page.at(-1)!.id])).toString("base64url") : null };
  }
  if (!input.day || !/^\d{4}-\d{2}-\d{2}$/.test(input.day)) throw invalid("CASH_AUDIT_DAY_REQUIRED");
  const config = await db.collection("cashAuditConfigs").doc(WORKSPACE_ID).get();
  const saved = cashAuditConfigSchema.safeParse(config.get("config"));
  if (!saved.success || !saved.data.unitIds.includes(input.unitId) || !cashAuditWindowForDay(saved.data, input.day)) throw invalid("CASH_AUDIT_DAY_OUT_OF_PERIOD");
  const closure = await db.collection("cashClosures").doc(`${input.unitId}_${input.day}`).get();
  if (!closure.exists || closure.get("workspaceId") !== WORKSPACE_ID || closure.get("kioskId") !== input.unitId || closure.get("date") !== input.day)
    throw invalid("CASH_AUDIT_SOURCE_ABSENT");
  const lines = await closure.ref.collection("lines").limit(351).get();
  if (lines.size > 350) throw invalid("CASH_AUDIT_SOURCE_OVERFLOW");
  const result = withdrawalSources({ id: closure.id, ...closure.data() } as CashClosure,
    lines.docs.map(row => ({ id: row.id, ...row.data() }) as CashClosureLine));
  if (result.issues.length) throw invalid("CASH_AUDIT_SOURCE_INCOMPLETE");
  return { items: result.sources.filter(row => row.identityVerified).map(row => ({ sourceId: row.sourceId, closureId: row.closureId,
    day: row.settledOn, amountCents: row.amountCents, currency: "BRL", originLiteral: row.pdvReason,
    operatorId: row.operatorId, fingerprint: row.fingerprint })), nextCursor: null };
}
