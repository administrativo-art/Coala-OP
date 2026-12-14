import assert from "node:assert/strict";
import test from "node:test";
import * as zod from "zod";
import { serverModuleLoader } from "../helpers/load-server-module";

test("tentativa direta de confirmar evidência é recusada antes de despesa ou estoque", async () => {
  let effects = 0;
  const forbiddenEffect = () => { effects++; throw new Error("unexpected-effect"); };
  const message = { workspaceId: "demo", provider: "mobile", mobilePurchaseWorkflow: "deferred_cash_audit_v1", submittedBy: { userId: "operator" } };
  const load = serverModuleLoader({ zod,
    "firebase-admin/firestore": { Timestamp: {} },
    "@/lib/firebase-admin": { dbAdmin: { collection: () => ({ doc: () => ({ get: async () => ({ exists: true }) }) }) } },
    "@/lib/firebase-financial-admin": { financialDbAdmin: { collection: () => ({ doc: () => ({ get: async () => ({ exists: true, get: (key: string) => key.split(".").reduce<any>((value, part) => value?.[part], message) }) }) }), runTransaction: forbiddenEffect } },
    "@/lib/observability/app-error": { AppError: class extends Error { constructor(input: { code: string }) { super(input.code); } } },
    "@/lib/unit-access": { canAccessUnit: () => true },
    "@/features/financial/lib/expense-accounting-contract": {},
    "@/features/financial/cash-closures/persistence": {},
    "@/features/financial/cash-closures/withdrawal-classification.server": { autoLinkAppPreLinks: forbiddenEffect, readClassificationCatalog: forbiddenEffect },
    "@/features/financial/lib/constants": {},
    "./local-purchase-stock": { buildLocalPurchaseStockLine: forbiddenEffect },
    "./local-purchase-stock.server": { applyLocalPurchaseStockEntry: forbiddenEffect, rememberLocalPurchaseItemLinks: forbiddenEffect },
    "./local-purchase-withdrawals.server": { resolveLocalPurchaseWithdrawal: forbiddenEffect },
  });
  const { confirmLocalPurchase } = load("src/features/purchasing/local-purchase.server.ts") as typeof import("../../src/features/purchasing/local-purchase.server");
  const actor = { workspace_id: "demo", userDoc: { id: "operator" }, isDefaultAdmin: false,
    permissions: { app: { localPurchase: { register: true, stockEntry: true } } } } as Parameters<typeof confirmLocalPurchase>[1];
  await assert.rejects(confirmLocalPurchase({ submissionId: "0d19a914-a602-453b-996e-61442e0b9e3d", unitId: "u", supplierName: "Synthetic supplier",
    purchaseDate: "2026-12-14", totalCents: 500, fundingSource: "cash_withdrawal", companyPaymentMethod: null, accountPlanId: "account", resultCenterId: "center",
    items: [{ description: "Synthetic", quantity: 1, unit: "un", unitPriceCents: 500, totalCents: 500, stock: { productId: "p", quantity: 1, expiryDate: null } }] }, actor), /LOCAL_PURCHASE_EVIDENCE_ONLY/);
  assert.equal(effects, 0);
});
