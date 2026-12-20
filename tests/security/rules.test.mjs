import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import {
  collection,
  doc,
  deleteDoc,
  getDoc,
  getDocs,
  limit,
  query,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import {
  getDownloadURL,
  listAll,
  ref,
  uploadBytes,
} from "firebase/storage";
import { interStatementTransactionDocumentId } from "../../src/lib/integrations/inter/statements.server.ts";

const root = new URL("../../", import.meta.url);
const rules = {
  main: await readFile(new URL("firestore.rules", root), "utf8"),
  financial: await readFile(new URL("firestore.financial.rules", root), "utf8"),
  rh: await readFile(new URL("firestore.rh.rules", root), "utf8"),
  rep: await readFile(new URL("firestore.rep.rules", root), "utf8"),
  storage: await readFile(new URL("storage.rules", root), "utf8"),
};

test("histórico de remuneração só pode ser consultado ou criado pelo servidor", async () => {
  const env = await initializeTestEnvironment({ projectId: "demo-security-salary-history", firestore: { rules: rules.rh } });
  try {
    await env.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), "jobFunctionSalaryHistory/private"), { functionId: "attendant", actorUserId: "owner", after: { amount: 1894.54 } });
      await setDoc(doc(context.firestore(), "rh_access_cache/owner"), { rh_role: "admin", profile_compliance_status: "complete", profile_compliance_policy_version: 1 });
    });
    for (const context of [env.unauthenticatedContext(), env.authenticatedContext("owner", { isDefaultAdmin: true })]) {
      const reference = doc(context.firestore(), "jobFunctionSalaryHistory/private");
      await assertFails(getDoc(reference));
      await assertFails(getDocs(collection(context.firestore(), "jobFunctionSalaryHistory")));
      await assertFails(setDoc(reference, { forged: true }));
      await assertFails(updateDoc(reference, { "after.amount": 1 }));
      await assertFails(deleteDoc(reference));
    }
  } finally { await env.cleanup(); }
});

test("ARP do REP-P no banco dedicado não é acessível a nenhum cliente, nem administrador", async () => {
  const env = await initializeTestEnvironment({ projectId: "demo-security-rep-p-arp", firestore: { rules: rules.rep } });
  const collections = ["repP_establishments", "repP_employees", "repP_events", "repP_attempts", "repP_receipts", "repP_offlinePermits", "repP_exportAudit",
    "repP_locationPolicies", "repP_locationEvidence", "repP_locationReviews", "repP_locationAccessAudit", "repP_offlineCycles", "repP_offlineCycleHeads"];
  try {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), "rh_access_cache/owner"), { active: true, isDefaultAdmin: true, sessionVersion: 1 });
      for (const collectionName of collections) await setDoc(doc(context.firestore(), collectionName, "original"), { nsr: 1 });
    });
    for (const context of [env.unauthenticatedContext(), env.authenticatedContext("owner", { sessionVersion: 1, isDefaultAdmin: true })]) {
      for (const collectionName of collections) {
        const reference = doc(context.firestore(), collectionName, "original");
        await assertFails(getDoc(reference));
        await assertFails(setDoc(reference, { nsr: 2 }));
        await assertFails(deleteDoc(reference));
      }
    }
  } finally { await env.cleanup(); }
});

test("coleções do ensaio REP-P e da localização de jornada no RH não são acessíveis por clientes", async () => {
  const env = await initializeTestEnvironment({ projectId: "demo-security-rep-p-pilot", firestore: { rules: rules.rh } });
  const collections = ["repP_pilotHeads", "repP_pilotMarkings", "repP_pilotOfflinePermits", "repP_pilotClassificationEvents", "repP_pilotDayGuards",
    "repP_pilotAdjustmentRequests", "dp_journeyLocationSessions", "dp_journeyLocationEvents", "repP_offlineCycles", "repP_offlineCycleHeads"];
  try {
    await env.withSecurityRulesDisabled(async (context) => {
      for (const collectionName of collections) await setDoc(doc(context.firestore(), collectionName, "private"), { protected: true });
    });
    for (const context of [env.unauthenticatedContext(), env.authenticatedContext("owner", { sessionVersion: 1, isDefaultAdmin: true })]) {
      for (const collectionName of collections) {
        const reference = doc(context.firestore(), collectionName, "private");
        await assertFails(getDoc(reference));
        await assertFails(setDoc(reference, { protected: false }));
        await assertFails(deleteDoc(reference));
      }
    }
  } finally { await env.cleanup(); }
});

test("referências históricas privadas não são acessíveis nem por administrador cliente", async () => {
  const env = await initializeTestEnvironment({ projectId: "demo-security-shift-reference", firestore: { rules: rules.main } });
  try {
    await env.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), "users/owner"), { isActive: true, sessionVersion: 1, isDefaultAdmin: true });
      await setDoc(doc(context.firestore(), "dp_shiftReferenceHistory/private"), { userId: "owner", reference: { employerCnpj: "14276603000125" } });
      for (const collectionName of ["dp_employmentReferenceHeads", "dp_employmentReferenceHistories", "dp_employmentReferenceRequests", "systemNotices", "trainingQuizAttempts", "trainingQuizScores", "trainingQuizSessions"]) {
        await setDoc(doc(context.firestore(), collectionName, "private"), { userId: "owner" });
      }
    });
    for (const context of [env.unauthenticatedContext(), env.authenticatedContext("owner", { sessionVersion: 1, isDefaultAdmin: true })]) {
      for (const collectionName of ["dp_shiftReferenceHistory", "dp_employmentReferenceHeads", "dp_employmentReferenceHistories", "dp_employmentReferenceRequests", "systemNotices", "trainingQuizAttempts", "trainingQuizScores", "trainingQuizSessions"]) {
        const reference = doc(context.firestore(), collectionName, "private");
        await assertFails(getDoc(reference));
        await assertFails(setDoc(reference, { altered: true }));
        await assertFails(deleteDoc(reference));
      }
    }
  } finally { await env.cleanup(); }
});

test("conta inativa ou token de sessão anterior não acessa o próprio cadastro", async () => {
  const env = await initializeTestEnvironment({ projectId: "demo-security-account-lifecycle", firestore: { rules: rules.main } });
  try {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await Promise.all([
        setDoc(doc(db, "users/current"), { isActive: true, sessionVersion: 4 }),
        setDoc(doc(db, "users/inactive"), { isActive: false, sessionVersion: 4 }),
      ]);
    });
    await assertSucceeds(getDoc(doc(env.authenticatedContext("current", { sessionVersion: 4 }).firestore(), "users/current")));
    await assertFails(getDoc(doc(env.authenticatedContext("current", { sessionVersion: 3 }).firestore(), "users/current")));
    await assertFails(getDoc(doc(env.authenticatedContext("inactive", { sessionVersion: 4 }).firestore(), "users/inactive")));
  } finally { await env.cleanup(); }
});

test("sessão revogada também perde acesso direto aos bancos RH e financeiro", async () => {
  const rhEnv = await initializeTestEnvironment({ projectId: "demo-security-rh-session-lifecycle", firestore: { rules: rules.rh } });
  const financialEnv = await initializeTestEnvironment({ projectId: "demo-security-financial-session-lifecycle", firestore: { rules: rules.financial } });
  try {
    await rhEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, "rh_access_cache/person"), {
        rh_role: "employee",
        bizneo_employee_id: "employee-person",
        is_active: true,
        session_version: 7,
        profile_compliance_status: "complete",
        profile_compliance_policy_version: 1,
      });
      await setDoc(doc(db, "employees/employee-person"), { unit_id: "unit-a" });
    });
    const currentRh = rhEnv.authenticatedContext("person", { sessionVersion: 7 }).firestore();
    const staleRh = rhEnv.authenticatedContext("person", { sessionVersion: 6 }).firestore();
    await assertSucceeds(getDoc(doc(currentRh, "employees/employee-person")));
    await assertFails(getDoc(doc(staleRh, "employees/employee-person")));

    await financialEnv.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, "users/person"), { active: true, sessionVersion: 7, permissions: { view: true, expenses: { view: true } } });
      await setDoc(doc(db, "expenses/expense"), { status: "pending" });
    });
    const currentFinancial = financialEnv.authenticatedContext("person", { sessionVersion: 7 }).firestore();
    const staleFinancial = financialEnv.authenticatedContext("person", { sessionVersion: 6 }).firestore();
    await assertSucceeds(getDoc(doc(currentFinancial, "expenses/expense")));
    await assertFails(getDoc(doc(staleFinancial, "expenses/expense")));
  } finally {
    await Promise.all([rhEnv.cleanup(), financialEnv.cleanup()]);
  }
});

test("claim administrativa antiga não contorna a versão de sessão financeira", async () => {
  const env = await initializeTestEnvironment({
    projectId: "demo-security-financial-admin-session-lifecycle",
    firestore: { rules: rules.financial },
  });
  try {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await Promise.all([
        setDoc(doc(db, "users/admin"), {
          active: true,
          sessionVersion: 9,
          isDefaultAdmin: true,
          permissions: { view: true },
        }),
        setDoc(doc(db, "users/other"), {
          active: true,
          sessionVersion: 0,
          permissions: { view: true },
        }),
      ]);
    });
    const current = env.authenticatedContext("admin", { isDefaultAdmin: true, sessionVersion: 9 }).firestore();
    const stale = env.authenticatedContext("admin", { isDefaultAdmin: true, sessionVersion: 8 }).firestore();
    await assertSucceeds(getDocs(collection(current, "users")));
    await assertFails(getDocs(collection(stale, "users")));
  } finally { await env.cleanup(); }
});

test("despesa quitada na origem protege financeiro e permite notas/anexos; cliente não forja origem", async () => {
  const env = await initializeTestEnvironment({ projectId: "demo-security-source-settlement", firestore: { rules: rules.financial } });
  try {
    await env.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      await setDoc(doc(db, "users/admin"), { active: true, isDefaultAdmin: true, permissions: { view: true, expenses: { view: true, create: true, edit: true, delete: true } } });
      await setDoc(doc(db, "users/auditor"), { active: true, isDefaultAdmin: true, permissions: { view: true, cardStatements: { audit: true } } });
      await setDoc(doc(db, "accounts/source-expense"), { name: "Limpeza", active: true, isGroup: false });
      for (const kind of ["cash_withdrawal", "acquirer_fee"]) {
        await setDoc(doc(db, `expenses/${kind}`), { status: "paid", accountPlan: "source-expense", accountId: "source-expense", totalValue: 10, sourceSettlement: { version: 1, kind } });
      }
      await setDoc(doc(db, "expenses/ordinary-source-test"), { status: "pending", accountPlan: "source-expense", accountId: "source-expense" });
      await setDoc(doc(db, "accounts/source-other"), { name: "Outra", active: true, isGroup: false });
      await setDoc(doc(db, "expenses/source-card-legacy"), { status: "paid", accountPlan: "source-expense", accountId: "source-expense", importedFrom: "card_statement", sourceSettlement: { kind: "acquirer_fee" } });
      await setDoc(doc(db, "expenses/card-ordinary"), { status: "pending", accountPlan: "source-expense", accountId: "source-expense", importedFrom: "card_statement" });
    });
    const db = env.authenticatedContext("admin", { isDefaultAdmin: true }).firestore();
    for (const kind of ["cash_withdrawal", "acquirer_fee"]) {
      const target = doc(db, `expenses/${kind}`);
      await assertSucceeds(updateDoc(target, { notes: "Comprovante", attachments: [{ name: "recibo" }] }));
      await assertFails(updateDoc(target, { totalValue: 20 }));
      await assertFails(updateDoc(target, { status: "pending" }));
      await assertFails(updateDoc(target, { sourceSettlement: null }));
      await assertFails(setDoc(target, { status: "paid", accountPlan: "source-expense", accountId: "source-expense" }));
      await assertFails(deleteDoc(target));
    }
    await assertSucceeds(setDoc(doc(db, "expenses/ordinary-source-create"), { status: "pending", accountPlan: "source-expense", accountId: "source-expense" }));
    await assertFails(setDoc(doc(db, "expenses/forged-source"), { status: "paid", accountPlan: "source-expense", accountId: "source-expense", sourceSettlement: { kind: "cash_withdrawal" } }));
    await assertFails(updateDoc(doc(db, "expenses/ordinary-source-test"), { sourceSettlement: {} }));
    await assertFails(setDoc(doc(db, "financialSourceSettlements/forged"), { active: true }));
    await assertFails(setDoc(doc(db, "cashClosures/forged/withdrawals/forged"), { active: true }));
    const auditor = env.authenticatedContext("auditor", { isDefaultAdmin: true }).firestore();
    const reclassify = { accountPlan: "source-other", accountId: "source-other" };
    await assertSucceeds(updateDoc(doc(auditor, "expenses/card-ordinary"), reclassify));
    await assertFails(updateDoc(doc(auditor, "expenses/source-card-legacy"), reclassify));
  } finally { await env.cleanup(); }
});

test("previsão transferida para orçamento não pode ser reativada, apagada ou forjada pelo cliente", async () => {
  const env = await initializeTestEnvironment({ projectId: "demo-security-budget-conversion", firestore: { rules: rules.financial } });
  try {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, "users/admin"), { active: true, isDefaultAdmin: true, permissions: { view: true, expenses: { view: true, create: true, edit: true, delete: true } } });
      await setDoc(doc(db, "accounts/vt"), { name: "VT", active: true, isGroup: false });
      await setDoc(doc(db, "expenses/converted"), { status: "cancelled", accountId: "vt", budgetMigration: { operationId: "test" } });
      await setDoc(doc(db, "expenses/ordinary"), { status: "pending", accountId: "vt" });
    });
    const db = env.authenticatedContext("admin", { isDefaultAdmin: true }).firestore();
    await assertSucceeds(updateDoc(doc(db, "expenses/ordinary"), { notes: "Revisão normal" }));
    await assertFails(updateDoc(doc(db, "expenses/converted"), { status: "provisioned" }));
    await assertFails(deleteDoc(doc(db, "expenses/converted")));
    await assertFails(updateDoc(doc(db, "expenses/ordinary"), { budgetMigration: { operationId: "forged" } }));
    await assertFails(setDoc(doc(db, "expenses/forged"), { status: "cancelled", accountId: "vt", budgetMigration: { operationId: "forged" } }));
    await assertFails(getDoc(doc(db, "financialBudgetConversions/test")));
  } finally { await env.cleanup(); }
});

test("claim financial do token não concede acesso; só o users/{uid} do banco financeiro vale", async () => {
  const env = await initializeTestEnvironment({ projectId: "demo-security-financial-claim", firestore: { rules: rules.financial } });
  try {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await setDoc(doc(db, "users/revoked"), { active: true, isDefaultAdmin: false, permissions: { view: false, expenses: { view: false } } });
      await setDoc(doc(db, "users/granted"), { active: true, isDefaultAdmin: false, permissions: { view: true, expenses: { view: true } } });
      await setDoc(doc(db, "expenses/e1"), { status: "pending", accountId: "a" });
    });
    const stale = { view: true, expenses: { view: true, create: true, edit: true, delete: true } };
    await assertFails(getDoc(doc(env.authenticatedContext("no-doc", { financial: stale }).firestore(), "expenses/e1")));
    await assertFails(getDoc(doc(env.authenticatedContext("revoked", { financial: stale }).firestore(), "expenses/e1")));
    await assertSucceeds(getDoc(doc(env.authenticatedContext("granted", {}).firestore(), "expenses/e1")));
  } finally { await env.cleanup(); }
});

test("orçamentos só podem ser lidos e escritos pela API financeira", async () => {
  const env = await initializeTestEnvironment({
    projectId: "demo-security-budgets",
    firestore: { rules: rules.financial },
  });
  try {
    const collections = ["financialBudgets", "financialBudgetRules", "financialBudgetProjects",
      "financialBudgetAccountClaims", "financialBudgetRuleAccountClaims",
      "financialBudgetProjectExpenseClaims", "financialBudgetRevisions", "financialBudgetProjectEvents"];
    await env.withSecurityRulesDisabled(async (context) => {
      const firestore = context.firestore();
      await setDoc(doc(firestore, "users/budget-admin"), { isDefaultAdmin: true, permissions: { view: true } });
      await Promise.all(collections.map((name) => setDoc(doc(firestore, name, "budget-test"), { name: "Teste" })));
    });
    const admin = env.authenticatedContext("budget-admin").firestore();
    for (const name of collections) {
      await assertFails(getDoc(doc(admin, name, "budget-test")));
      await assertFails(setDoc(doc(admin, name, "forged"), { name: "Forjado" }));
    }
  } finally { await env.cleanup(); }
});

const basePermissions = {
  settings: {
    manageProfiles: false,
    manageUsers: false,
    manageKiosks: false,
  },
  dp: {
    collaborators: {
      view: false,
      edit: false,
      terminate: false,
    },
  },
  stock: {
    inventoryControl: {
      view: false,
      addLot: false,
      editLot: false,
      writeDown: false,
      transfer: false,
      viewHistory: false,
    },
    stockCount: {
      view: false,
      perform: false,
      approve: false,
    },
    purchasing: {
      view: false,
      approve: false,
    },
  },
  purchasing: {
    view: false,
    receivePurchase: false,
  },
  assets: {
    view: false,
    viewHistory: false,
  },
};

function profile(overrides = {}) {
  return {
    name: "Perfil",
    isDefaultAdmin: false,
    permissions: {
      ...basePermissions,
      ...overrides,
      settings: {
        ...basePermissions.settings,
        ...(overrides.settings ?? {}),
      },
      dp: {
        ...basePermissions.dp,
        ...(overrides.dp ?? {}),
        collaborators: {
          ...basePermissions.dp.collaborators,
          ...(overrides.dp?.collaborators ?? {}),
        },
      },
      stock: {
        ...basePermissions.stock,
        ...(overrides.stock ?? {}),
        inventoryControl: {
          ...basePermissions.stock.inventoryControl,
          ...(overrides.stock?.inventoryControl ?? {}),
        },
        stockCount: {
          ...basePermissions.stock.stockCount,
          ...(overrides.stock?.stockCount ?? {}),
        },
        purchasing: {
          ...basePermissions.stock.purchasing,
          ...(overrides.stock?.purchasing ?? {}),
        },
      },
      purchasing: {
        ...basePermissions.purchasing,
        ...(overrides.purchasing ?? {}),
      },
      assets: {
        ...basePermissions.assets,
        ...(overrides.assets ?? {}),
      },
    },
  };
}

function compliantUser(profileId) {
  return {
    profileId,
    profileCompliance: {
      status: "complete",
      policyVersion: 1,
      lastConfirmedAt: new Date(),
      nextReviewAt: new Date("2000-01-01T03:00:00.000Z"),
    },
  };
}

test("Firestore principal bloqueia escalação e preserva operações autorizadas", async () => {
  const env = await initializeTestEnvironment({
    projectId: "demo-security-main",
    firestore: { rules: rules.main },
    storage: { rules: rules.storage },
  });

  try {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      const {
        isDefaultAdmin: _legacyAdminFlag,
        ...legacyStockProfile
      } = profile({
        stock: { inventoryControl: { view: true, writeDown: true } },
      });
      await Promise.all([
        setDoc(doc(db, "profiles/basic"), profile()),
        setDoc(doc(db, "profiles/profile-manager"), profile({
          settings: { manageProfiles: true },
        })),
        setDoc(doc(db, "profiles/stock-operator"), legacyStockProfile),
        setDoc(doc(db, "profiles/stock-viewer"), profile({
          stock: { stockCount: { view: true } },
        })),
        setDoc(doc(db, "profiles/asset-viewer"), profile({
          assets: { view: true, viewHistory: true },
        })),
        setDoc(doc(db, "users/basic-user"), compliantUser("basic")),
        setDoc(doc(db, "users/profile-manager"), compliantUser("profile-manager")),
        setDoc(doc(db, "users/stock-operator"), compliantUser("stock-operator")),
        setDoc(doc(db, "users/count-owner"), compliantUser("stock-viewer")),
        setDoc(doc(db, "users/count-viewer"), compliantUser("stock-viewer")),
        setDoc(doc(db, "users/asset-viewer"), compliantUser("asset-viewer")),
        setDoc(doc(db, "users/other-user"), compliantUser("basic")),
        setDoc(doc(db, "users/admin-user"), compliantUser("basic")),
        setDoc(doc(db, "users/pending-user"), {
          profileId: "stock-operator",
          profileCompliance: {
            status: "pending",
            policyVersion: 1,
            nextReviewAt: new Date("2099-01-01T03:00:00.000Z"),
          },
        }),
        setDoc(doc(db, "assets/asset-1"), { name: "Notebook" }),
        setDoc(doc(db, "instagramScheduledPosts/schedule-1"), {
          workspace_id: "coala",
          status: "scheduled",
          deliveryUrl: "https://example.invalid/private-token",
        }),
        setDoc(doc(db, "instagramMediaLibrary/library-1"), {
          workspace_id: "coala",
          objectPath: "instagram/library/coala/library-1/post.jpg",
        }),
        setDoc(doc(db, "instagramMediaFolders/folder-1"), {
          workspace_id: "coala",
          name: "Campanhas",
          parentId: null,
        }),
        setDoc(doc(db, "lots/lot-1"), {
          kioskId: "kiosk-1",
          productId: "product-1",
          quantity: 10,
        }),
        setDoc(doc(db, "lots/uniform-lot"), {
          kioskId: "__uniform_stock__",
          productId: "uniform-product",
          quantity: 5,
          condition: "novo",
        }),
        setDoc(doc(db, "stockAuditSessions/count-1"), {
          workspaceId: "coala",
          kioskId: "kiosk-1",
          status: "pending_review",
          auditedBy: { userId: "count-owner", username: "Responsável" },
          startedAt: "2026-08-29T12:00:00.000Z",
          items: [],
        }),
      ]);

      const storage = context.storage();
      await uploadBytes(
        ref(storage, "hr/resumes/internal/private.pdf"),
        new Uint8Array([0x25, 0x50, 0x44, 0x46]),
        { contentType: "application/pdf" },
      );
      await uploadBytes(
        ref(storage, "instagram/scheduled/schedule-1/post.jpg"),
        new Uint8Array([0xff, 0xd8, 0xff]),
        { contentType: "image/jpeg" },
      );
      await uploadBytes(
        ref(storage, "instagram/library/coala/library-1/post.jpg"),
        new Uint8Array([0xff, 0xd8, 0xff]),
        { contentType: "image/jpeg" },
      );
    });

    const basic = env.authenticatedContext("basic-user");
    const manager = env.authenticatedContext("profile-manager");
    const stockOperator = env.authenticatedContext("stock-operator");
    const countOwner = env.authenticatedContext("count-owner");
    const countViewer = env.authenticatedContext("count-viewer");
    const assetViewer = env.authenticatedContext("asset-viewer");
    const pending = env.authenticatedContext("pending-user");
    const admin = env.authenticatedContext("admin-user", { isDefaultAdmin: true });

    await assertFails(getDoc(doc(basic.firestore(), "users/other-user")));
    await assertSucceeds(getDoc(doc(pending.firestore(), "users/pending-user")));
    await assertSucceeds(getDoc(doc(pending.firestore(), "profiles/stock-operator")));
    await assertFails(getDoc(doc(pending.firestore(), "lots/lot-1")));
    await assertFails(setDoc(doc(basic.firestore(), "users/basic-user"), { profileId: "profile-manager" }, { merge: true }));
    await assertSucceeds(getDoc(doc(stockOperator.firestore(), "lots/lot-1")));
    await assertFails(updateDoc(doc(stockOperator.firestore(), "lots/uniform-lot"), {
      quantity: 4,
    }));
    await assertFails(setDoc(doc(stockOperator.firestore(), "uniformAssignments/forged"), {
      collaboratorUserId: "other-user",
      quantityInPossession: 1,
    }));
    await assertSucceeds(getDoc(doc(countOwner.firestore(), "stockAuditSessions/count-1")));
    await assertSucceeds(getDocs(query(
      collection(countOwner.firestore(), "stockAuditSessions"),
      where("status", "==", "pending_review"),
      where("auditedBy.userId", "==", "count-owner"),
      limit(26),
    )));
    await assertFails(getDoc(doc(countViewer.firestore(), "stockAuditSessions/count-1")));
    await assertFails(updateDoc(doc(countOwner.firestore(), "stockAuditSessions/count-1"), {
      status: "completed",
    }));
    await assertFails(setDoc(doc(admin.firestore(), "stockAuditSessions/direct-admin-write"), {
      workspaceId: "coala",
      kioskId: "kiosk-1",
      status: "pending_review",
      auditedBy: { userId: "admin-user", username: "Admin" },
      startedAt: "2026-08-29T13:00:00.000Z",
      items: [],
    }));

    await assertFails(updateDoc(doc(manager.firestore(), "profiles/profile-manager"), {
      isDefaultAdmin: true,
    }));
    await assertFails(setDoc(doc(manager.firestore(), "profiles/elevated"), profile({
      settings: { manageUsers: true },
    })));
    await assertSucceeds(updateDoc(doc(manager.firestore(), "profiles/basic"), {
      name: "Perfil operacional",
    }));
    await assertSucceeds(updateDoc(doc(admin.firestore(), "profiles/profile-manager"), {
      isDefaultAdmin: true,
    }));

    await assertFails(setDoc(doc(basic.firestore(), "movementHistory/spoofed"), {
      type: "SAIDA",
      userId: "admin-user",
      timestamp: new Date().toISOString(),
    }));
    await assertSucceeds(setDoc(doc(stockOperator.firestore(), "movementHistory/valid"), {
      type: "SAIDA",
      userId: "stock-operator",
      timestamp: new Date().toISOString(),
    }));
    await assertFails(setDoc(doc(stockOperator.firestore(), "movementHistory/other-user"), {
      type: "SAIDA",
      userId: "other-user",
      timestamp: new Date().toISOString(),
    }));

    const batch = writeBatch(stockOperator.firestore());
    batch.set(doc(stockOperator.firestore(), "movementHistory/uniform-movement"), {
      type: "SAIDA_ENTREGA_UNIFORME",
      userId: "stock-operator",
      timestamp: new Date().toISOString(),
    });
    batch.set(doc(stockOperator.firestore(), "uniformEvents/uniform-event"), {
      movementId: "uniform-movement",
      registeredByUserId: "stock-operator",
      collaboratorUserId: "other-user",
    });
    await assertFails(batch.commit());

    await assertFails(getDoc(doc(basic.firestore(), "assets/asset-1")));
    await assertSucceeds(getDoc(doc(assetViewer.firestore(), "assets/asset-1")));
    await assertFails(getDoc(doc(basic.firestore(), "instagramScheduledPosts/schedule-1")));
    await assertFails(getDoc(doc(admin.firestore(), "instagramScheduledPosts/schedule-1")));
    await assertFails(setDoc(doc(admin.firestore(), "instagramScheduledPosts/forged"), {
      workspace_id: "coala",
      status: "scheduled",
    }));
    await assertFails(getDoc(doc(basic.firestore(), "instagramMediaLibrary/library-1")));
    await assertFails(getDoc(doc(admin.firestore(), "instagramMediaLibrary/library-1")));
    await assertFails(getDoc(doc(basic.firestore(), "instagramMediaFolders/folder-1")));
    await assertFails(getDoc(doc(admin.firestore(), "instagramMediaFolders/folder-1")));
    await assertFails(setDoc(doc(admin.firestore(), "instagramMediaLibrary/forged"), {
      workspace_id: "coala",
    }));

    await assertFails(getDownloadURL(ref(basic.storage(), "hr/resumes/internal/private.pdf")));
    await assertFails(listAll(ref(basic.storage(), "hr/resumes/internal")));
    await assertFails(uploadBytes(
      ref(basic.storage(), "assets/asset-1/forged.jpg"),
      new Uint8Array([1, 2, 3]),
      { contentType: "image/jpeg" },
    ));
    await assertFails(getDownloadURL(ref(admin.storage(), "instagram/scheduled/schedule-1/post.jpg")));
    await assertFails(getDownloadURL(ref(admin.storage(), "instagram/library/coala/library-1/post.jpg")));
    await assertFails(uploadBytes(
      ref(admin.storage(), "instagram/scheduled/schedule-1/forged.jpg"),
      new Uint8Array([0xff, 0xd8, 0xff]),
      { contentType: "image/jpeg" },
    ));
    await assertSucceeds(uploadBytes(
      ref(basic.storage(), "avatars/basic-user"),
      new Uint8Array([1, 2, 3]),
      { contentType: "image/png" },
    ));
    await assertFails(uploadBytes(
      ref(basic.storage(), "avatars/other-user"),
      new Uint8Array([1, 2, 3]),
      { contentType: "image/png" },
    ));
  } finally {
    await env.cleanup();
  }
});

test("Financeiro separa edição de despesa do registro de pagamento", async () => {
  const env = await initializeTestEnvironment({
    projectId: "demo-security-financial",
    firestore: { rules: rules.financial },
  });

  try {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      const permissions = {
        view: true,
        dashboard: false,
        financialFlow: false,
        dre: false,
        cashFlow: { view: false, create: false },
        expenses: {
          view: true,
          create: false,
          edit: false,
          pay: true,
          import: false,
          delete: false,
        },
        audits: { view: false, import: false, edit: false, ignore: false, effectuate: false, manage: false },
        cardStatements: { view: true, import: false, audit: false, close: false, reconcile: true },
        personnelCosts: { view: false, edit: false, export: false },
        settings: {
          view: false,
          manageAccountPlans: false,
          manageResultCenters: false,
          manageBankAccounts: false,
          manageImportAliases: false,
          manageExpenseDescriptions: false,
        },
      };
      await Promise.all([
        setDoc(doc(db, "users/payer"), { active: true, isDefaultAdmin: false, permissions }),
        setDoc(doc(db, "users/editor"), {
          active: true,
          isDefaultAdmin: false,
          permissions: {
            ...permissions,
            expenses: { ...permissions.expenses, edit: true, pay: false },
          },
        }),
        setDoc(doc(db, "users/creator"), {
          active: true,
          isDefaultAdmin: false,
          permissions: {
            ...permissions,
            expenses: { ...permissions.expenses, create: true, pay: false },
          },
        }),
        setDoc(doc(db, "users/deleter"), {
          active: true, isDefaultAdmin: false,
          permissions: { ...permissions, expenses: { ...permissions.expenses, delete: true } },
        }),
        setDoc(doc(db, "users/card-importer"), {
          active: true,
          isDefaultAdmin: false,
          permissions: {
            ...permissions,
            expenses: { ...permissions.expenses, pay: false },
            cardStatements: { ...permissions.cardStatements, import: true, reconcile: false },
          },
        }),
        setDoc(doc(db, "users/card-closer"), {
          active: true,
          isDefaultAdmin: false,
          permissions: {
            ...permissions,
            expenses: { ...permissions.expenses, pay: false },
            cardStatements: { ...permissions.cardStatements, close: true, reconcile: false },
          },
        }),
        setDoc(doc(db, "users/personnel-editor"), {
          active: true,
          isDefaultAdmin: false,
          permissions: {
            ...permissions,
            expenses: { ...permissions.expenses, edit: true, pay: false },
            personnelCosts: { view: true, edit: true, export: false },
          },
        }),
        setDoc(doc(db, "accounts/active-leaf"), {
          name: "Conta ativa",
          active: true,
          isGroup: false,
        }),
        setDoc(doc(db, "accounts/inactive-leaf"), {
          name: "Conta inativa",
          active: false,
          isGroup: false,
        }),
        setDoc(doc(db, "accounts/group-account"), {
          name: "Grupo",
          active: true,
          isGroup: true,
        }),
        setDoc(doc(db, "accounts/group-child-a"), {
          name: "Subconta A",
          active: true,
          isGroup: false,
          parentId: "group-account",
        }),
        setDoc(doc(db, "accounts/group-child-b"), {
          name: "Subconta B",
          active: true,
          isGroup: false,
          parentId: "group-account",
        }),
        setDoc(doc(db, "expenses/expense-1"), {
          description: "Despesa",
          totalValue: 1000,
          status: "pending",
        }),
        setDoc(doc(db, "financialInboxMessages/message-1"), {
          workspaceId: "coala-shakes",
          status: "pending_review",
        }),
        setDoc(doc(db, "financialInboxSettings/coala-shakes"), {
          mode: "manual",
          policyVersion: 1,
        }),
        setDoc(doc(db, "bankPaymentRequests/request-1"), {
          status: "awaiting_financial_authorization",
          amount: 1000,
        }),
        setDoc(doc(db, "expectedBankDebits/debit-1"), {
          status: "active",
          amountCents: 100000,
        }),
      ]);
    });

    const payer = env.authenticatedContext("payer");
    const editor = env.authenticatedContext("editor");
    const creator = env.authenticatedContext("creator");
    const deleter = env.authenticatedContext("deleter");
    const cardImporter = env.authenticatedContext("card-importer");
    const cardCloser = env.authenticatedContext("card-closer");
    const personnelEditor = env.authenticatedContext("personnel-editor");
    await assertFails(setDoc(doc(payer.firestore(), "transactions/inter_expense_supplier_pix_forged"), {
      description: "Lançamento forjado", amount: 265, type: "expense_payment",
    }));
    await assertFails(setDoc(doc(payer.firestore(), "transactions/inter_supplier_pix_retry_forged"), {
      description: "Reenvio forjado", amount: 265, type: "expense_payment",
    }));
    await assertFails(setDoc(doc(payer.firestore(), "transactions/forged-credit-decision"), {
      amount: 10, type: "transfer_in", interCreditDecisionIds: ["fake"],
    }));
    for (const createdBy of ["inter-reconciliation", "bank-reconciliation", "system:inter-statement"]) {
      await assertFails(setDoc(doc(payer.firestore(), `transactions/forged-${createdBy}`), {
        createdBy, accountId: "inter", endToEndId: "fake", amount: 10, type: "expense_payment",
      }));
    }
    await assertFails(setDoc(doc(payer.firestore(), "transactions/cash_deposit_inter_forged"), {
      sourceId: "fake", amount: 10, type: "transfer_in",
    }));
    for (const collection of ["interStatementLedgerIndex", "interStatementLedgerCoverage", "bankStatementIdentities",
      "interStatementSyncRuns", "integrationState", "interStatementCreditControl", "interStatementCreditDecisions"]) {
      await assertFails(setDoc(doc(payer.firestore(), `${collection}/forged`), { complete: true, ready: true }));
      await assertFails(getDoc(doc(payer.firestore(), `${collection}/forged`)));
    }
    await assertSucceeds(setDoc(doc(payer.firestore(), "transactions/manual-allowed"), {
      description: "Pagamento manual", amount: 10, type: "expense_payment",
    }));
    await assertFails(setDoc(doc(creator.firestore(), "expenseCliBusinessClaims/forged"), {
      workspaceId: "coala", expenseId: "forged",
    }));
    const cardImportDraft = {
      description: "Compra no cartão",
      totalValue: 39.9,
      competenceDate: new Date("2026-08-17T15:00:00.000Z"),
      dueDate: new Date("2026-09-12T15:00:00.000Z"),
      paymentMethod: "single",
      plannedPaymentMethodType: "credit_card",
      accountPlan: "",
      accountId: "",
      accountPlanId: "",
      hasAccountAllocations: false,
      accountAllocations: [],
      hasPersonAllocations: false,
      personAllocations: [],
      status: "pending",
      cardReconciliationStatus: "pending",
      cardStatementKey: "inter:card-1127:2026-08",
      cardStatementImportFingerprint: "card-line-1",
      importedFrom: "card_statement",
      sourceType: "card_statement_import",
      createdAt: new Date(),
      createdBy: "card-importer",
      updatedAt: new Date(),
      updatedBy: "card-importer",
    };
    // O botão Registrar pagamento usa uma API autenticada. O cliente não pode
    // marcar a despesa como paga sem criar obrigação, vínculo e histórico.
    await assertFails(getDoc(doc(payer.firestore(), "financialInboxMessages/message-1")));
    await assertFails(getDoc(doc(payer.firestore(), "financialInboxSettings/coala-shakes")));
    await assertFails(setDoc(doc(payer.firestore(), "financialInboxSettings/coala-shakes"), {
      mode: "document_identity",
      policyVersion: 1,
    }));
    await assertFails(getDoc(doc(payer.firestore(), "bankPaymentRequests/request-1")));
    await assertFails(getDoc(doc(payer.firestore(), "expectedBankDebits/debit-1")));
    await assertFails(setDoc(doc(payer.firestore(), "expectedBankDebits/forged"), {
      status: "matched",
      statementTransactionId: "forged-transaction",
    }));
    await assertFails(updateDoc(doc(payer.firestore(), "expenses/expense-1"), {
      status: "paid",
      paidAt: new Date(),
    }));
    await assertSucceeds(setDoc(doc(cardImporter.firestore(), "cardStatements/inter__card__2026-08"), {
      key: "inter:card:2026-08",
      accountId: "inter",
      paymentMethodId: "card",
      status: "open",
    }));
    await assertFails(updateDoc(doc(cardImporter.firestore(), "cardStatements/inter__card__2026-08"), {
      status: "closed",
      officialTotal: 1000,
      allocations: [],
    }));
    await assertSucceeds(updateDoc(doc(cardCloser.firestore(), "cardStatements/inter__card__2026-08"), {
      status: "closed",
      officialTotal: 1000,
      allocations: [],
    }));
    // A reconciliação da fatura também é atômica e exclusiva da API do servidor.
    await assertFails(updateDoc(doc(payer.firestore(), "cardStatements/inter__card__2026-08"), {
      status: "paid",
      linkedBankTransactionId: "transaction-1",
      linkedBankTransactionIds: ["transaction-1"],
      settlements: [{ transactionId: "transaction-1", amount: 1000, paidAt: "2026-08-12" }],
      allocations: [],
      paidAt: new Date(),
      paidBy: "payer",
      updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(payer.firestore(), "expenses/expense-1"), {
      installments: [{ number: 1, value: 1000, status: "paid" }],
      paidByCardStatement: true,
      cardStatementKey: "inter:card:2026-08",
      cardStatementId: "inter__card__2026-08",
      linkedBankTransactionId: "transaction-1",
      updatedAt: new Date(),
    }));
    await assertFails(setDoc(doc(payer.firestore(), "payments/manual-forged"), {
      expenseId: "expense-1",
      status: "REPORTED",
      totalPaid: 1000,
    }));
    await assertFails(setDoc(doc(payer.firestore(), "financialObligations/obligation-forged"), {
      sourceId: "expense-1",
      status: "PAID",
    }));
    await assertFails(setDoc(doc(payer.firestore(), "obligationPaymentLinks/link-forged"), {
      obligationId: "obligation-forged",
      expenseId: "expense-1",
      status: "MATCHED",
    }));
    await assertFails(setDoc(doc(payer.firestore(), "paymentAdjustments/adjustment-forged"), {
      obligationId: "obligation-forged",
      type: "INTEREST",
      amount: 10,
    }));
    await assertFails(updateDoc(doc(payer.firestore(), "expenses/expense-1"), {
      status: "pending",
      paidAt: new Date(),
      paidByCardStatement: true,
      cardStatementKey: "inter:card:2026-08",
      cardStatementId: "inter__card__2026-08",
      linkedBankTransactionId: "transaction-1",
      updatedAt: new Date(),
    }));
    await assertFails(updateDoc(doc(payer.firestore(), "expenses/expense-1"), {
      totalValue: 1,
    }));
    await assertSucceeds(updateDoc(doc(editor.firestore(), "expenses/expense-1"), {
      totalValue: 900,
    }));
    await assertFails(updateDoc(doc(editor.firestore(), "expenses/expense-1"), {
      hasPersonAllocations: true,
      personAllocations: [{ employeeId: "employee-1", employeeName: "Colaborador", amount: 900 }],
    }));
    await assertSucceeds(updateDoc(doc(personnelEditor.firestore(), "expenses/expense-1"), {
      hasPersonAllocations: true,
      personAllocations: [{ employeeId: "employee-1", employeeName: "Colaborador", amount: 900 }],
    }));
    await assertSucceeds(setDoc(doc(creator.firestore(), "expenses/valid-account"), {
      description: "Despesa com conta ativa",
      totalValue: 100,
      status: "pending",
      accountPlan: "active-leaf",
      accountId: "active-leaf",
    }));
    await assertFails(setDoc(doc(creator.firestore(), "expenses/forged-pix-lock"), {
      description: "Despesa com trava forjada", totalValue: 100, status: "pending",
      accountPlan: "active-leaf", accountId: "active-leaf",
      supplierPixInstallmentLock: { version: 1, sourceFingerprint: "forged" },
    }));
    await assertFails(updateDoc(doc(editor.firestore(), "expenses/expense-1"), {
      supplierPixInstallmentLock: { version: 1, sourceFingerprint: "forged" },
    }));
    await env.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), "expenses/locked-pix-installments"), {
        description: "Parcela Pix protegida", status: "pending", totalValue: 530,
        paymentMethod: "installments", installments: [
          { number: 1, value: 265, status: "paid", paymentRequestId: "pix-1", paidAt: new Date() },
          { number: 2, value: 265, status: "pending" },
        ],
        supplierPixInstallmentLock: { version: 1, sourceFingerprint: "server-owned" },
      });
    });
    await assertFails(updateDoc(doc(editor.firestore(), "expenses/locked-pix-installments"), {
      installments: [{ number: 1, value: 265, status: "pending" }, { number: 2, value: 265, status: "pending" }],
    }));
    await assertFails(updateDoc(doc(editor.firestore(), "expenses/locked-pix-installments"), { totalValue: 1 }));
    await assertFails(updateDoc(doc(editor.firestore(), "expenses/locked-pix-installments"), { supplierPixInstallmentLock: null }));
    await assertFails(deleteDoc(doc(deleter.firestore(), "expenses/locked-pix-installments")));
    await assertSucceeds(updateDoc(doc(editor.firestore(), "expenses/locked-pix-installments"), { notes: "Conferido" }));
    await assertSucceeds(setDoc(doc(cardImporter.firestore(), "expenses/card-import-pending"), cardImportDraft));
    await assertFails(setDoc(doc(cardImporter.firestore(), "expenses/card-import-paid"), {
      ...cardImportDraft,
      status: "paid",
    }));
    await assertFails(setDoc(doc(cardImporter.firestore(), "expenses/card-import-forged-owner"), {
      ...cardImportDraft,
      createdBy: "creator",
    }));
    await assertFails(setDoc(doc(creator.firestore(), "expenses/unclassified-manual"), {
      ...cardImportDraft,
      importedFrom: "manual",
      sourceType: "manual",
      createdBy: "creator",
      updatedBy: "creator",
    }));
    await assertFails(setDoc(doc(creator.firestore(), "expenses/inactive-account"), {
      description: "Despesa com conta inativa",
      totalValue: 100,
      status: "pending",
      accountPlan: "inactive-leaf",
      accountId: "inactive-leaf",
    }));
    await assertFails(setDoc(doc(creator.firestore(), "expenses/group-account"), {
      description: "Despesa com grupo",
      totalValue: 100,
      status: "pending",
      accountPlan: "group-account",
      accountId: "group-account",
    }));
    await assertFails(setDoc(doc(creator.firestore(), "expenses/group-account-one-allocation"), {
      description: "Despesa com grupo e apropriação incompleta",
      totalValue: 100,
      status: "pending",
      accountPlan: "group-account",
      accountId: "group-account",
      hasAccountAllocations: true,
      accountAllocations: [{ accountPlanId: "group-child-a", amount: 100 }],
    }));
    await assertSucceeds(setDoc(doc(creator.firestore(), "expenses/group-account-allocated"), {
      description: "Despesa com grupo apropriadamente desmembrada",
      totalValue: 100,
      status: "pending",
      accountPlan: "group-account",
      accountId: "group-account",
      hasAccountAllocations: true,
      accountAllocations: [
        { accountPlanId: "group-child-a", accountPlanName: "Subconta A", amount: 40 },
        { accountPlanId: "group-child-b", accountPlanName: "Subconta B", amount: 60 },
      ],
    }));
    await assertFails(setDoc(doc(creator.firestore(), "expenses/mismatched-account"), {
      description: "Despesa com conta divergente",
      totalValue: 100,
      status: "pending",
      accountPlan: "active-leaf",
      accountId: "inactive-leaf",
    }));
    await assertFails(updateDoc(doc(editor.firestore(), "expenses/expense-1"), {
      accountPlan: "group-account",
      accountId: "group-account",
    }));
    await assertFails(updateDoc(doc(editor.firestore(), "expenses/expense-1"), {
      accountPlan: "inactive-leaf",
      accountId: "inactive-leaf",
    }));
    await assertSucceeds(updateDoc(doc(editor.firestore(), "expenses/expense-1"), {
      accountPlan: "active-leaf",
      accountId: "active-leaf",
    }));
  } finally {
    await env.cleanup();
  }
});

test("Financeiro permite auditar sincronização do Inter sem alterar a identidade bancária", async () => {
  const importedTransactionId = interStatementTransactionDocumentId("account-a", "event-1");
  assert.match(importedTransactionId, /^inter_[a-f0-9]{48}$/);
  const env = await initializeTestEnvironment({
    projectId: "demo-security-inter-statement",
    firestore: { rules: rules.financial },
  });

  try {
    const transactionDate = new Date("2026-08-15T15:00:00.000Z");
    const createdAt = new Date("2026-08-15T15:01:00.000Z");
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      const permissions = {
        view: true,
        dashboard: false,
        financialFlow: false,
        dre: false,
        cashFlow: { view: true, create: false },
        expenses: {
          view: true,
          create: false,
          edit: false,
          pay: false,
          import: true,
          delete: false,
        },
        audits: { view: true, import: true, edit: true, ignore: false, effectuate: false, manage: false },
        cardStatements: { view: false, import: false, audit: false, close: false, reconcile: false },
        personnelCosts: { view: false, edit: false, export: false },
        settings: { view: false },
      };
      await Promise.all([
        setDoc(doc(db, "users/importer"), { active: true, isDefaultAdmin: false, permissions }),
        setDoc(doc(db, "users/viewer"), {
          active: true,
          isDefaultAdmin: false,
          permissions: { ...permissions, audits: { ...permissions.audits, import: false, edit: false } },
        }),
        setDoc(doc(db, `transactions/${importedTransactionId}`), {
          importedFrom: "bank_statement",
          importSource: "inter_api",
          externalTransactionId: "event-1",
          direction: "in", type: "revenue",
          amount: 1200,
          date: transactionDate,
          description: "Pix enviado",
          auditStatus: "pending",
          createdBy: "system:inter-statement",
          createdAt,
        }),
        setDoc(doc(db, "transactions/proven-inter-deposit"), {
          importedFrom: "bank_statement", importSource: "inter_api", externalTransactionId: "event-2",
          amount: 1200, date: transactionDate, description: "Depósito", auditStatus: "resolved",
          createdBy: "inter-reconciliation", createdAt, accountId: "inter", codigoSolicitacao: "ref",
          interCreditDecisionIds: ["approved-pair"],
        }),
        setDoc(doc(db, "importDrafts/inter-2026-08"), {
          status: "open",
          syncSource: "inter_api",
          syncKey: "account:2026-08",
          createdBy: "system:inter-statement",
          items: [],
        }),
      ]);
    });

    const importer = env.authenticatedContext("importer");
    const viewer = env.authenticatedContext("viewer");
    await assertSucceeds(updateDoc(doc(importer.firestore(), `transactions/${importedTransactionId}`), {
      description: "Honorários advocatícios",
      auditStatus: "resolved",
      linkedExpenseId: "expense-1",
    }));
    await assertFails(updateDoc(doc(importer.firestore(), `transactions/${importedTransactionId}`), {
      amount: 1,
    }));
    await assertFails(updateDoc(doc(viewer.firestore(), `transactions/${importedTransactionId}`), {
      auditStatus: "resolved",
    }));
    const protectedLedger = doc(importer.firestore(), "transactions/proven-inter-deposit");
    for (const patch of [{ direction: "out" }, { type: "expense_payment" },
      { accountId: "other" }, { bankStatementData: { codigoAutenticacao: "other" } },
      { idTransacao: "other" }, { detalhes: { idTransacao: "other" } }]) {
      await assertFails(updateDoc(doc(importer.firestore(), `transactions/${importedTransactionId}`), patch));
    }
    await assertFails(updateDoc(doc(importer.firestore(), `transactions/${importedTransactionId}`), {
      interCreditDecisionIds: ["fake"],
    }));
    await assertFails(updateDoc(protectedLedger, { interCreditDecisionIds: [] }));
    await assertFails(updateDoc(protectedLedger, { interCreditDecisionIds: ["fake"] }));
    await assertSucceeds(updateDoc(protectedLedger, { description: "Depósito conferido" }));
    for (const patch of [{ accountId: "other" }, { endToEndId: "fake" }, { interRequestId: "fake" },
      { bankStatementData: { endToEndId: "fake" } }, { linkedExpenseId: "fake" }]) {
      await assertFails(updateDoc(protectedLedger, patch));
    }
    await assertSucceeds(getDoc(doc(importer.firestore(), "importDrafts/inter-2026-08")));
    await assertFails(updateDoc(doc(importer.firestore(), "importDrafts/inter-2026-08"), {
      items: [{ id: "event-1", status: "completed" }],
    }));
    await assertFails(updateDoc(doc(importer.firestore(), "importDrafts/inter-2026-08"), {
      syncKey: "forged",
    }));
  } finally {
    await env.cleanup();
  }
});

test("Fechamento restringe unidade, esperado, aprovação e depósitos ao backend", async () => {
  const env = await initializeTestEnvironment({
    projectId: "demo-security-cash-closures",
    firestore: { rules: rules.financial },
  });

  try {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      const financialPermissions = {
        view: true,
        cashClosures: { view: true, edit: true, approve: false, adjustExpected: false, reopen: false, resync: false },
        cashDeposits: { view: true, issue: false, cancel: false, adjust: false },
      };
      await Promise.all([
        setDoc(doc(db, "users/cash-operator"), {
          active: true,
          isDefaultAdmin: false,
          permissions: financialPermissions,
          unitAccessScope: "linked",
          unitIds: ["tirirical"],
          assignedKioskIds: [],
          unitAccessUnitIds: [],
        }),
        setDoc(doc(db, "users/other-unit"), {
          active: true,
          isDefaultAdmin: false,
          permissions: financialPermissions,
          unitAccessScope: "linked",
          unitIds: ["joao-paulo"],
          assignedKioskIds: [],
          unitAccessUnitIds: [],
        }),
        setDoc(doc(db, "users/all-session-units"), {
          active: true,
          isDefaultAdmin: false,
          permissions: financialPermissions,
          unitAccessScope: "linked",
          unitIds: ["tirirical", "joao-paulo"],
          assignedKioskIds: [],
          unitAccessUnitIds: [],
        }),
        setDoc(doc(db, "cashClosures/tirirical_2026-07-07"), {
          kioskId: "tirirical",
          status: "draft",
          expectedTotalCents: 10000,
        }),
        setDoc(doc(db, "cashClosures/tirirical_2026-07-07/lines/10_cash"), {
          kioskId: "tirirical",
          expectedCents: 10000,
          countedCents: null,
          note: null,
          status: "pending",
          differenceCents: null,
        }),
        setDoc(doc(db, "cashClosures/tirirical_2026-07-07/cashClosureOperators/10"), {
          kioskId: "tirirical",
          operatorId: "10",
          status: "draft",
        }),
        setDoc(doc(db, "cashClosures/tirirical_2026-07-06"), {
          kioskId: "tirirical",
          status: "approved",
          expectedTotalCents: 10000,
        }),
        setDoc(doc(db, "cashClosures/tirirical_2026-07-06/lines/10_cash"), {
          kioskId: "tirirical",
          expectedCents: 10000,
          countedCents: 10000,
          note: null,
          status: "matched",
          differenceCents: 0,
        }),
        setDoc(doc(db, "cashDepositBatches/batch-1"), {
          kioskId: "tirirical",
          status: "open",
          totalCents: 10000,
        }),
        setDoc(doc(db, "cashDepositBatches/session-batch"), {
          kioskId: "tirirical",
          kioskIds: ["tirirical", "joao-paulo"],
          status: "locked",
          totalCents: 20000,
        }),
        setDoc(doc(db, "cashCountingSessions/session-1"), {
          kioskIds: ["tirirical", "joao-paulo"],
          status: "open",
        }),
        setDoc(doc(db, "cashCountingSessions/session-1/operators/operator-1"), {
          kioskId: "tirirical",
          countedCashCents: 10000,
        }),
        setDoc(doc(db, "cashCountingOperatorKeys/demo-claim"), {
          workspaceId: "coala", kioskId: "tirirical", source: "manual_deposit", sessionId: "session-1",
        }),
        setDoc(doc(db, "cashCountingSessionLocks/tirirical_2026-07"), {
          sessionId: "session-1",
        }),
        setDoc(doc(db, "cashCountingSessionAuditLogs/audit-1"), {
          sessionId: "session-1",
          action: "created",
        }),
        setDoc(doc(db, "cashDepositPeriodPolicies/coala_2026-07"), {
          workspaceId: "coala",
          policy: "dre_only",
        }),
        setDoc(doc(db, "cashDepositPeriodPolicyAuditLogs/policy-audit-1"), {
          policyId: "coala_2026-07",
          action: "created",
        }),
      ]);
    });

    const operator = env.authenticatedContext("cash-operator");
    const outsider = env.authenticatedContext("other-unit");
    const allSessionUnits = env.authenticatedContext("all-session-units");
    await assertSucceeds(getDoc(doc(operator.firestore(), "cashClosures/tirirical_2026-07-07")));
    await assertFails(getDoc(doc(outsider.firestore(), "cashClosures/tirirical_2026-07-07")));
    await assertFails(updateDoc(doc(operator.firestore(), "cashClosures/tirirical_2026-07-07/lines/10_cash"), {
      countedCents: 9900,
      note: "Falta conferida",
    }));
    await assertFails(updateDoc(doc(operator.firestore(), "cashClosures/tirirical_2026-07-07/lines/10_cash"), {
      expectedCents: 1,
    }));
    await assertFails(updateDoc(doc(operator.firestore(), "cashClosures/tirirical_2026-07-07"), {
      status: "approved",
    }));
    await assertSucceeds(getDoc(doc(operator.firestore(), "cashClosures/tirirical_2026-07-07/cashClosureOperators/10")));
    await assertFails(updateDoc(doc(operator.firestore(), "cashClosures/tirirical_2026-07-07/cashClosureOperators/10"), {
      status: "approved",
    }));
    await assertFails(updateDoc(doc(operator.firestore(), "cashClosures/tirirical_2026-07-06/lines/10_cash"), {
      countedCents: 1,
    }));
    await assertSucceeds(getDoc(doc(operator.firestore(), "cashDepositBatches/batch-1")));
    await assertFails(getDoc(doc(operator.firestore(), "cashDepositBatches/session-batch")));
    await assertFails(getDoc(doc(allSessionUnits.firestore(), "cashDepositBatches/session-batch")));
    await assertFails(getDoc(doc(allSessionUnits.firestore(), "cashCountingSessions/session-1")));
    await assertFails(getDoc(doc(allSessionUnits.firestore(), "cashCountingSessions/session-1/operators/operator-1")));
    await assertFails(getDoc(doc(allSessionUnits.firestore(), "cashCountingOperatorKeys/demo-claim")));
    await assertFails(setDoc(doc(allSessionUnits.firestore(), "cashCountingOperatorKeys/forged"), { source: "manual_deposit" }));
    await assertFails(getDoc(doc(allSessionUnits.firestore(), "cashCountingSessionLocks/tirirical_2026-07")));
    await assertFails(getDoc(doc(allSessionUnits.firestore(), "cashCountingSessionAuditLogs/audit-1")));
    await assertFails(getDoc(doc(allSessionUnits.firestore(), "cashDepositPeriodPolicies/coala_2026-07")));
    await assertFails(getDoc(doc(allSessionUnits.firestore(), "cashDepositPeriodPolicyAuditLogs/policy-audit-1")));
    await assertFails(setDoc(doc(allSessionUnits.firestore(), "cashDepositPeriodPolicies/coala_2026-08"), {
      workspaceId: "coala",
      policy: "dre_only",
    }));
    await assertFails(updateDoc(doc(operator.firestore(), "cashDepositBatches/batch-1"), {
      status: "paid",
    }));
    await assertFails(setDoc(doc(operator.firestore(), "interCobrancas/forged"), {
      statusInterno: "paid",
    }));
    await assertFails(setDoc(doc(operator.firestore(), "interCobrancaEvents/forged"), {
      kind: "webhook",
    }));
    await assertFails(setDoc(doc(operator.firestore(), "interWebhookRawEvents/forged"), {
      rawBody: "[]",
    }));
    await assertFails(setDoc(doc(operator.firestore(), "cashDepositReconciliationRuns/forged"), {
      status: "success",
    }));
    await assertFails(setDoc(doc(operator.firestore(), "cashCoinBalances/forged"), {
      kioskId: "tirirical",
      pendingExchangeCents: 100,
    }));
    await assertFails(setDoc(doc(operator.firestore(), "cashCoinEvents/forged"), {
      kioskId: "tirirical",
      amountCents: 100,
    }));
  } finally {
    await env.cleanup();
  }
});

test("RH isola unidades, auditoria e recrutamento direto", async () => {
  const env = await initializeTestEnvironment({
    projectId: "demo-security-rh",
    firestore: { rules: rules.rh },
  });

  try {
    await env.withSecurityRulesDisabled(async (context) => {
      const db = context.firestore();
      await Promise.all([
        setDoc(doc(db, "rh_access_cache/manager"), {
          rh_role: "manager",
          unit_id: "unit-a",
          bizneo_employee_id: "employee-a",
          profile_compliance_status: "complete",
          profile_compliance_policy_version: 1,
          profile_compliance_next_review_at: new Date("2000-01-01T00:00:00.000Z"),
        }),
        setDoc(doc(db, "rh_access_cache/pending-manager"), {
          rh_role: "manager",
          unit_id: "unit-a",
          bizneo_employee_id: "employee-a",
          profile_compliance_status: "pending",
          profile_compliance_policy_version: 1,
          profile_compliance_next_review_at: new Date("2099-01-01T00:00:00.000Z"),
        }),
        setDoc(doc(db, "employees/employee-a"), { unit_id: "unit-a" }),
        setDoc(doc(db, "employees/employee-b"), { unit_id: "unit-b" }),
        setDoc(doc(db, "audit_log/a"), { employee_id: "employee-a" }),
        setDoc(doc(db, "audit_log/b"), { employee_id: "employee-b" }),
        setDoc(doc(db, "candidates/candidate-1"), { email: "candidate@example.com" }),
        setDoc(doc(db, "jobOpenings/paused"), { status: "paused" }),
      ]);
    });

    const manager = env.authenticatedContext("manager");
    const pendingManager = env.authenticatedContext("pending-manager");
    const anonymous = env.unauthenticatedContext();
    await assertSucceeds(getDoc(doc(manager.firestore(), "employees/employee-a")));
    await assertFails(getDoc(doc(manager.firestore(), "employees/employee-b")));
    await assertSucceeds(getDoc(doc(manager.firestore(), "audit_log/a")));
    await assertFails(getDoc(doc(manager.firestore(), "audit_log/b")));
    await assertFails(getDoc(doc(pendingManager.firestore(), "employees/employee-a")));
    await assertFails(getDoc(doc(pendingManager.firestore(), "audit_log/a")));
    await assertFails(getDoc(doc(manager.firestore(), "candidates/candidate-1")));
    await assertFails(getDoc(doc(anonymous.firestore(), "jobOpenings/paused")));
  } finally {
    await env.cleanup();
  }
});
