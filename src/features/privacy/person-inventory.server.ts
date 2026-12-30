import { canManageDiarists, canViewDiaristCoverages } from "@/features/dp/diarists/access";
import { DIARIST_NAMESPACE } from "@/features/dp/diarists/core";
import { onboardingOrigin, readOnboardingPerson } from "./onboarding-person";
import { savePersonCursor, readPersonCursor, savePdvPersonCursor, readPdvPersonCursor } from "./person-cursor.server";
import { FieldPath, Filter } from "firebase-admin/firestore";
import type { ServerUserContext } from "@/lib/auth-server";
import { dbAdmin } from "@/lib/firebase-admin";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { repPDbAdmin } from "@/lib/firebase-rep-p-admin";
import { AppError } from "@/lib/observability/app-error";
import { canAccessUnit, canAccessUserByUnit, resolveUnitAccess } from "@/lib/unit-access";
import { hasFormalizationPermission } from "@/lib/hr-formalization-permissions";
import { firestorePersonLookup } from "./person-lookup.server";
import { matchesPersonWorkspace } from "./person-workspace";
import { decodeGroupPosition, encodeGroupPosition, isPersonSourceGroup, ownedGroupParent } from "./person-source-group";
import { pdvOperatorScopeKey } from "./pdv-operator-scope";
import { PERSON_SOURCES, SOURCE_VALUES, sourceById, type PdvCashSourceId, type Source } from "./person-inventory";
import { canReadSalaryHistory } from "@/features/hr/compensation/salary-history";
import { resolveStrictPersonRefs, subjectKey, type SubjectRef } from "./person-subject";

const LIMIT_MAX = 50;
const DP_ADMIN_POLICIES = new Set<Source["permissionPolicy"]>(["time-config-admin", "unit-structure-admin", "responsibility-admin", "payroll-admin", "shift-swap-inventory"]);
export function canViewPersonSource(actor: ServerUserContext, source: Source): boolean {
  // Existing personal legacy fields discovered by exact financial preflight are not generic inventory grants.
  if (["cash-count-preflight-policy-creators", "cash-count-preflight-closure-approvers", "cash-count-preflight-item-subjects", "cash-count-preflight-adjustment-actors", "cash-count-preflight-batch-issuers",
    "cash-withdrawal-mirror-updaters", "cash-withdrawal-mirror-subjects", "cash-withdrawal-settlement-subjects", "cash-app-prelink-confirmers"].includes(source.id)) return false;
  // Validate typed dispatch before the administrator shortcut.
  if (!SOURCE_VALUES.permissionPolicy.includes(source.permissionPolicy) || !SOURCE_VALUES.scopePolicy.includes(source.scopePolicy)) return false;
  if (source.permissionPolicy === "diarist-directory") return canManageDiarists(actor);
  if (source.permissionPolicy === "diarist-coverage") return canViewDiaristCoverages(actor)
    && resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin }).allUnits;
  if (source.permissionPolicy === "rep-p-location" && (actor.permissions.dp?.view !== true || actor.permissions.dp?.timeRecording?.readLocation !== true)) return false;
  if (source.database === "financial" && source.collection === "imports") return false;
  // Tasks remain a declared legacy gap until their per-record native ACL is integrated.
  if (source.permissionPolicy === "tasks" || source.permissionPolicy === "stock-reposition") return false;
  if (source.permissionPolicy === "cursor-private") return false;
  if (source.permissionPolicy === "payroll-private") return false;
  if (source.permissionPolicy === "payroll-reference") return !actor.viewAs && actor.permissions.dp?.view === true
    && actor.permissions.dp?.payroll?.view === true;
  if (source.permissionPolicy === "payroll-finance-review" && actor.viewAs) return false;
  if (source.permissionPolicy === "salary-catalog" && actor.viewAs) return false;
  if (DP_ADMIN_POLICIES.has(source.permissionPolicy) && actor.viewAs) return false;
  if (source.permissionPolicy === "responsibility-admin") return actor.permissions.dp?.view === true
    && actor.permissions.dp?.responsibilities?.manage === true && resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin }).allUnits;
  if (["payroll-regional-original-actors", "payroll-regional-original-participants"].includes(source.id)
    && !(actor.isDefaultAdmin || actor.permissions.settings?.manageUsers === true)) return false;
  if (source.permissionPolicy === "payroll-admin") return actor.permissions.dp?.view === true
    && actor.permissions.dp?.payroll?.view === true && resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin }).allUnits;
  if (source.permissionPolicy === "shift-swap-inventory") return actor.permissions.dp?.view === true
    && actor.permissions.dp?.schedules?.view === true && resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin }).allUnits;
  if (source.permissionPolicy === "cash-audit-config-admin") return actor.isDefaultAdmin && !actor.viewAs;
  if (source.permissionPolicy === "inter-credit-decision") return !actor.viewAs && (actor.isDefaultAdmin
    || (actor.permissions.financial?.view === true && actor.permissions.financial?.audits?.view === true
      && actor.permissions.financial?.audits?.effectuate === true && actor.permissions.financial?.cashDeposits?.view === true
      && resolveUnitAccess(actor.userDoc).allUnits));
  if (actor.isDefaultAdmin) return true;
  switch (source.permissionPolicy) {
    case "admissions": return hasFormalizationPermission(actor.permissions, "view");
    case "people": return actor.permissions.dp?.collaborators?.view === true || actor.permissions.settings?.manageUsers === true;
    case "salary-catalog": return canReadSalaryHistory(actor) && resolveUnitAccess(actor.userDoc).allUnits;
    // Document visibility has per-type ADMIN_ONLY/HEALTH rules. No aggregate grant can enumerate every type.
    // Actor/signer references may point to another unit's employee document.
    case "documents-admin": return false;
    case "consents": return hasFormalizationPermission(actor.permissions, "consents.view");
    case "assets": return actor.permissions.assets?.view === true;
    case "assets-history": return actor.permissions.assets?.view === true && actor.permissions.assets?.viewHistory === true;
    case "uniforms": return actor.permissions.stock?.uniforms?.view === true;
    case "stock-returns": return actor.permissions.stock?.returns?.view === true;
    case "rep-p": return actor.permissions.dp?.timeRecording?.view === true;
    case "rep-p-location": return actor.permissions.dp?.timeRecording?.view === true && actor.permissions.dp?.timeRecording?.readLocation === true;
    case "schedule-global": return actor.permissions.dp?.schedules?.view === true && resolveUnitAccess(actor.userDoc).allUnits;
    case "time-config-admin": return actor.permissions.dp?.settings?.manageTime === true && resolveUnitAccess(actor.userDoc).allUnits;
    case "unit-structure-admin": return Boolean(actor.permissions.settings?.manageUsers || actor.permissions.settings?.manageKiosks || actor.permissions.dp?.settings?.manageUnits) && resolveUnitAccess(actor.userDoc).allUnits;
    case "time-closure": return actor.permissions.dp?.timeClosure?.close === true || actor.permissions.dp?.timeClosure?.reopen === true;
    case "requests": return actor.permissions.dp?.requests?.view === true;
    case "vacations": return actor.permissions.dp?.vacation?.viewAll === true;
    case "terminations": return actor.permissions.dp?.collaborators?.terminate === true;
    case "payroll-finance-review": return actor.permissions.financial?.view === true && actor.permissions.financial?.expenses?.view === true && actor.permissions.financial?.personnelCosts?.view === true
      && actor.permissions.dp?.timeClosure?.close === true && actor.permissions.dp?.requests?.review === true && resolveUnitAccess(actor.userDoc).allUnits;
    case "financial-admin": return false;
    case "financial-counterparty": return actor.permissions.financial?.view === true
      && actor.permissions.financial?.expenses?.view === true
      && actor.permissions.financial?.paymentRequests?.view === true;
    case "cash-counting-session": return actor.permissions.financial?.view === true && actor.permissions.financial?.cashClosures?.view === true;
    case "cash-closures": return actor.permissions.financial?.view === true && actor.permissions.financial?.cashClosures?.view === true;
    case "financial": return actor.permissions.financial?.view === true && actor.permissions.financial?.personnelCosts?.view === true && (source.collection !== "bankPaymentRequests" || actor.permissions.financial?.paymentRequests?.view === true);
    case "audit-global": return actor.permissions.dashboard?.audit === true && resolveUnitAccess(actor.userDoc).allUnits;
    case "integrations": return hasFormalizationPermission(actor.permissions, "onboarding.manage");
    case "privacy": return true;
    case "service-provider-admin": return actor.permissions.dp?.timeClosure?.close === true
      && actor.permissions.dp?.requests?.review === true && resolveUnitAccess(actor.userDoc).allUnits;
    default: { const unknown: never = source.permissionPolicy; void unknown; return false; }
  }
}
/** Source-native scope fields; financial result centers never become operational units. */
export function canViewPersonRecord(actor: ServerUserContext, source: Source, data: Record<string, unknown> | undefined): boolean {
  if (source.id === "local-purchase-creators" && (data?.createdByNamespace === "system.executors"
    || String(data?.createdBy ?? "").startsWith("system:"))) return false;
  if (source.id === "day-off-operation-subjects" && data?.workspaceId !== actor.workspace_id) return false;
  if (source.id === "function-salary-history-actors" && data?.actorNamespace !== "main.users") return false;
  if (source.id === "asset-history-correction-actors") {
    const person = data?.actor as { namespace?: unknown; userId?: unknown } | undefined;
    if (data?.workspaceId !== actor.workspace_id || person?.namespace !== "main.users" || typeof person.userId !== "string") return false;
  }
  if (source.id.startsWith("asset-maintenance-")) {
    const key = source.id === "asset-maintenance-creators" ? "createdBy"
      : source.id === "asset-maintenance-completers" ? "completedBy" : "assignee";
    const person = data?.[key] as { namespace?: unknown; type?: unknown; userId?: unknown; id?: unknown } | undefined;
    if (data?.workspaceId !== actor.workspace_id || person?.namespace !== "main.users"
      || (key === "assignee" ? person.type !== "user" || typeof person.id !== "string" : typeof person.userId !== "string")) return false;
  }
  if (DP_ADMIN_POLICIES.has(source.permissionPolicy) && !matchesPersonWorkspace(data, actor.workspace_id)) return false;
  if (["fiscal-afd-export-actors", "fiscal-aej-export-actors"].includes(source.id) && data?.workspaceId !== actor.workspace_id) return false;
  // Existing cash-withdrawal claims own their tenant under source, not at the root.
  if (source.id === "financial-source-settlement-updaters") {
    const native = (data?.source as { workspaceId?: unknown } | undefined)?.workspaceId;
    if (native !== actor.workspace_id || !matchesPersonWorkspace(data, actor.workspace_id, true)) return false;
    data = { ...data, workspaceId: native };
  }
  if (source.namespace === "main.entities" && source.id !== "entity-persons" && source.id !== "supplier-payment-profile-entity-persons"
    && !matchesPersonWorkspace(data, actor.workspace_id)) return false;
  // candidateId also holds manual/PJ routing aliases. Check origin before admin bypass.
  if (source.permissionPolicy === "inter-credit-decision" && data?.workspaceId !== actor.workspace_id) return false;
  if (source.id === "onboarding-candidates" && (!data || onboardingOrigin(data) !== "recruitment")) return false;
  if (source.permissionPolicy === "diarist-directory" || source.permissionPolicy === "diarist-coverage") {
    if (data?.workspaceId !== actor.workspace_id) return false;
    if (source.collection === "dp_diarist_events" && (source.permissionPolicy === "diarist-directory"
      ? typeof data.directoryDiaristId !== "string" : typeof data.coverageId !== "string")) return false;
  }
  if (!canViewPersonSource(actor, source) || !matchesPersonWorkspace(data, actor.workspace_id, source.scopePolicy !== "finance-workspace")) return false;
  const unit = (value: unknown) => typeof value === "string" && value.length > 0 && canAccessUnit(actor.userDoc, value, { isDefaultAdmin: actor.isDefaultAdmin });
  switch (source.scopePolicy) {
    case "finance-workspace": case "admin-global": case "parent-employee": case "person-workspace-unit": case "record-workspace": return true;
    case "cash-counting-session": return Array.isArray(data?.kioskIds) && data.kioskIds.length > 0
      ? data.kioskIds.every(value => typeof value === "string" && unit(value)) : unit(data?.kioskId);
    case "cash-closure-unit": return unit(data?.kioskId);
    case "receipt-execution-unit": return unit((data?.snapshot as Record<string, unknown> | undefined)?.executionUnitId);
    case "execution-unit": return unit(data?.executionUnitId);
    case "payroll-record-units": return data?.workspaceId === actor.workspace_id && Array.isArray(data.unitIds)
      && data.unitIds.length > 0 && data.unitIds.every(unit);
    case "adjustment-units": {
      const units = data?.unitIds;
      return Array.isArray(units) && units.length > 0 ? units.every(unit) : unit(data?.unitId);
    }
    case "record-workspace-unit": return unit(data?.unitId);
    case "onboarding-person": return Boolean(data && readOnboardingPerson(data, String(data.id))) && (actor.isDefaultAdmin || typeof data?.unitId === "string" && unit(data.unitId));
    case "cursor-protocol": case "classification-receipt": return false;
    default: { const unknown: never = source.scopePolicy; void unknown; return false; }
  }
}
/** Classification rows carry a receipt ID, not a copy of its execution unit. */
function coherentPurchasePixExpense(expense: FirebaseFirestore.DocumentData | undefined) {
  const indication = expense?.purchasePixIndication;
  return expense?.originModule === "purchasing" && expense.purchaseExpenseRole === "goods"
    && typeof expense.purchaseOrderId === "string" && Boolean(expense.purchaseOrderId)
    && typeof expense.supplierId === "string" && Boolean(expense.supplierId)
    && typeof expense.unitId === "string" && Boolean(expense.unitId)
    && typeof indication?.beneficiaryEntityId === "string" && Boolean(indication.beneficiaryEntityId)
    && indication.beneficiaryEntityId !== expense.supplierId
    && indication.purchaseOrderId === expense.purchaseOrderId
    && indication.supplierEntityId === expense.supplierId
    && indication.unitId === expense.unitId
    && indication.supplierTaxId === expense.billingIdentity?.supplierTaxId
    && indication.invoiceAccessKey === expense.purchaseInvoiceAccessKey
    && /^\d{44}$/.test(indication.invoiceAccessKey)
    && indication.amountCents === Math.round(Number(expense.totalValue) * 100)
    && typeof indication.orderFingerprint === "string" && Boolean(indication.orderFingerprint)
    && typeof indication.confirmedBy === "string" && Boolean(indication.confirmedBy)
    && typeof indication.confirmedAt === "string" && Boolean(indication.confirmedAt)
    && typeof indication.reason === "string" && indication.reason.length >= 10
    && typeof indication.evidence === "string" && indication.evidence.length >= 10;
}

function coherentPurchasePixIndication(request: FirebaseFirestore.DocumentData, expense: FirebaseFirestore.DocumentData | undefined) {
  if (!coherentPurchasePixExpense(expense) || request.sourceType !== "expense_supplier_pix"
    || request.beneficiaryReference?.sourceType !== "entity"
    || request.workspaceId !== expense?.workspaceId
    || request.expenseId !== request.sourceId
    || request.beneficiaryReference.sourceId !== expense?.purchasePixIndication?.beneficiaryEntityId) return false;
  const indication = request.purchasePixIndication;
  const saved = expense!.purchasePixIndication;
  const source = request.purchasePixSource;
  if (!indication || !source || !request.expenseId || request.purchasePixIndication?.confirmedBy !== saved.confirmedBy) return false;
  for (const field of ["purchaseOrderId", "supplierEntityId", "supplierTaxId", "beneficiaryEntityId",
    "unitId", "amountCents", "invoiceAccessKey", "orderFingerprint", "reason", "evidence", "confirmedBy", "confirmedAt"]) {
    if (indication[field] !== saved[field]) return false;
  }
  return source.purchaseOrderId === saved.purchaseOrderId && source.supplierEntityId === saved.supplierEntityId
    && source.supplierTaxId === saved.supplierTaxId && source.unitId === saved.unitId
    && source.amountCents === saved.amountCents && source.orderFingerprint === saved.orderFingerprint
    && Math.round(Number(request.amount) * 100) === saved.amountCents;
}

function cashAuditConfigNamespaceField(source: Source) {
  return source.field === "updatedBy" ? "updatedByNamespace" : "actorNamespace";
}

export async function canViewPersonSourceRow(actor: ServerUserContext, source: Source, doc: FirebaseFirestore.QueryDocumentSnapshot) {
  if (source.permissionPolicy === "cash-audit-config-admin") {
    const data = doc.data();
    const actorId = data[source.field];
    return doc.ref.parent.id === source.collection && doc.ref.path.split("/").length === 2
      && (source.field !== "updatedBy" || doc.id === actor.workspace_id)
      && data.workspaceId === actor.workspace_id && data[cashAuditConfigNamespaceField(source)] === source.namespace
      && typeof actorId === "string" && actorId.length > 0 && !actorId.startsWith("system:")
      && canViewPersonRecord(actor, source, data);
  }
  if (source.permissionPolicy === "cash-counting-session") {
    if (!canViewPersonSource(actor, source) || doc.get("workspaceId") !== actor.workspace_id) return false;
    if (doc.ref.parent.id === "cashCountingSessions" && doc.ref.path.split("/").length === 2) return canViewPersonRecord(actor, source, doc.data());
    const grouped = isPersonSourceGroup(source), parent = grouped ? ownedGroupParent(source, doc.ref) : null;
    if (grouped && (!parent || parent.parent.id !== "cashCountingSessions")) return false;
    if (!grouped && (doc.ref.path.split("/").length !== 2 || !["cashCountingOperatorKeys", "cashCountingSessionAuditLogs"].includes(doc.ref.parent.id))) return false;
    const sessionId = parent?.id ?? doc.get("sessionId");
    if (!sessionId) return doc.ref.parent.id === "cashCountingOperatorKeys" && doc.get("source") === "legacy_approval"
      && canViewPersonRecord(actor, source, doc.data());
    if (typeof sessionId !== "string" || sessionId.includes("/") || sessionId.length > 180) return false;
    const session = await financialDbAdmin.collection("cashCountingSessions").doc(sessionId).get();
    const data = session.data();
    if (!data || data.workspaceId !== actor.workspace_id || !Array.isArray(data.kioskIds) || !data.kioskIds.length) return false;
    if (doc.get("kioskId") && !data.kioskIds.includes(doc.get("kioskId"))) return false;
    if (grouped && doc.get("sessionId") !== sessionId) return false;
    if (source.namespace === "main.users" && String(doc.get(source.field) ?? "").startsWith("system:")) return false;
    return canViewPersonRecord(actor, source, { ...doc.data(), kioskIds: data.kioskIds });
  }
  if (source.id === "cash-closure-audit-actors") {
    const data = doc.data();
    if (doc.ref.path.split("/").length !== 2 || doc.ref.parent.id !== "cashClosureAuditLogs"
      || !canViewPersonSource(actor, source) || data.workspaceId !== actor.workspace_id
      || typeof data.userId !== "string" || data.userId.startsWith("system:")
      || typeof data.closureId !== "string" || !data.closureId || data.closureId.includes("/") || data.closureId.length > 300) return false;
    const parentCollection = sourceById("cash-closure-line-counters")?.parentCollection;
    if (parentCollection !== "cashClosures") return false;
    const closure = await financialDbAdmin.collection(parentCollection).doc(data.closureId).get();
    const parent = closure.data();
    if (!closure.exists || !parent || parent.workspaceId !== data.workspaceId) return false;
    return canViewPersonRecord(actor, source, { ...data, kioskId: parent.kioskId });
  }
  if (["payroll-regional-original-actors", "payroll-regional-original-participants"].includes(source.id))
    return doc.get("archiveContext") === "regionalPayroll" && doc.get("accessPolicyId") === "ADMIN_ONLY"
      && canViewPersonRecord(actor, source, doc.data());
  if (source.id === "financial-entity-person-pix-requests" || source.id === "financial-purchase-pix-request-confirmers") {
    const data = doc.data();
    const expenseId = data.expenseId;
    if (data.sourceType !== "expense_supplier_pix" || data.beneficiaryReference?.sourceType !== "entity"
      || typeof expenseId !== "string" || !expenseId || data.sourceId !== expenseId
      || !matchesPersonWorkspace(data, actor.workspace_id)) return false;
    const expense = await financialDbAdmin.collection("expenses").doc(expenseId).get();
    const indicated = coherentPurchasePixIndication(data, expense.data());
    return expense.exists && matchesPersonWorkspace(expense.data(), actor.workspace_id)
      && (expense.get("supplierId") === data.beneficiaryReference.sourceId || indicated)
      && (source.id !== "financial-purchase-pix-request-confirmers" || indicated)
      && canViewPersonRecord(actor, source, { ...data, unitId: expense.get("unitId"),
        workspaceId: expense.get("workspaceId"), workspace_id: expense.get("workspace_id") });
  }
  if (source.id === "financial-purchase-pix-receivers" || source.id === "financial-purchase-pix-expense-confirmers") {
    const data = doc.data();
    return coherentPurchasePixExpense(data)
      && canViewPersonRecord(actor, source, { ...data, id: doc.id });
  }
  if (source.id === "financial-purchase-pix-event-confirmers") {
    const parent = ownedGroupParent(source, doc.ref);
    if (!parent) return false;
    const request = await parent.get();
    const data = request.data();
    const expenseId = data?.expenseId;
    if (!data || doc.get("type") !== "PAYMENT_REQUEST_CREATED"
      || !matchesPersonWorkspace(data, actor.workspace_id)
      || typeof expenseId !== "string" || !expenseId
      || doc.get("purchasePixIndication.confirmedBy") !== data.purchasePixIndication?.confirmedBy) return false;
    const expense = await financialDbAdmin.collection("expenses").doc(expenseId).get();
    return coherentPurchasePixIndication(data, expense.data())
      && doc.get("purchasePixIndication.confirmedAt") === data.purchasePixIndication?.confirmedAt
      && canViewPersonRecord(actor, source, { ...data, unitId: expense.get("unitId"),
        workspaceId: expense.get("workspaceId"), workspace_id: expense.get("workspace_id") });
  }
  if (isPersonSourceGroup(source)) {
    // Collection group: reject any same-named subcollection outside the declared parent, then
    // require the parent's own workspace (subcollection rows carry none). Missing workspace denies.
    const parent = ownedGroupParent(source, doc.ref);
    if (!parent) return false;
    const parentData = (await parent.get()).data();
    if (!parentData || parentData.workspaceId === undefined || !matchesPersonWorkspace(parentData, actor.workspace_id)) return false;
    if (source.id === "cash-audit-decision-operators"
      && (parentData.unitId !== doc.get("unitId") || parentData.workspaceId !== actor.workspace_id
        || doc.get("workspaceId") !== actor.workspace_id || doc.get("operatorNamespace") !== "pdvlegal.usuariopdv"
        || doc.get("pdvFilialId") !== parentData.unitId)) return false;
    return canViewPersonRecord(actor, source, { ...doc.data(), id: doc.id, workspaceId: parentData.workspaceId, ...(source.parentCollection === "cashClosures" ? { kioskId: parentData.kioskId } : {}) });
  }
  if (source.scopePolicy !== "classification-receipt") return canViewPersonRecord(actor, source, { ...doc.data(), id: doc.id });
  if (!canViewPersonSource(actor, source) || !matchesPersonWorkspace(doc.data(), actor.workspace_id, true)
    || typeof doc.get("receiptId") !== "string" || doc.get("receiptId") !== doc.id) return false;
  const receipt = (await repPDbAdmin.collection("repP_receipts").where(FieldPath.documentId(), "==", doc.id).limit(1).select("workspaceId", "workspace_id", "employeeId", "snapshot.executionUnitId").get()).docs[0];
  if (!receipt) return false;
  const unitId = receipt.get("snapshot.executionUnitId");
  return receipt.exists && matchesPersonWorkspace(receipt.data(), actor.workspace_id) && receipt.get("employeeId") === doc.get("employeeId")
    && typeof unitId === "string" && Boolean(unitId) && canAccessUnit(actor.userDoc, unitId, { isDefaultAdmin: actor.isDefaultAdmin });
}
export const PERSON_SOURCE_READ_BUDGET = 100;
export const PERSON_SOURCE_QUERY_BUDGET = 5;
function invalid(code: string) { return new AppError({ code, kind: "VALIDATION", safeMessage: "Consulta pessoal inválida." }); }

async function ownsPdvCashRow(actor: ServerUserContext, source: Source, row: FirebaseFirestore.QueryDocumentSnapshot,
  unitId: string, pdvFilialId: string, operatorId: string) {
  if (source.id === "cash-audit-decision-operators") return canViewPersonSourceRow(actor, source, row);
  const hasId = (field: string) => {
    const values = row.get(field);
    return Array.isArray(values) && values.includes(operatorId);
  };
  if (source.id === "cash-sync-unit-open-operators" || source.id === "cash-sync-attempt-open-operators") {
    const history = source.id === "cash-sync-attempt-open-operators";
    if (row.get("kioskId") !== unitId) return false;
    const parent = history ? ownedGroupParent(source, row.ref) : row.ref;
    if (!parent || parent.path.split("/").length !== 2 || typeof row.get("date") !== "string") return false;
    if (history) {
      const [match] = await parent.firestore.getAll(parent, { fieldMask: ["workspaceId", "kioskId", "date"] });
      if (match.get("workspaceId") !== actor.workspace_id || match.get("kioskId") !== unitId || match.get("date") !== row.get("date")) return false;
      return row.get("pdvFilialId") === pdvFilialId && hasId("result.openRegisterOperatorIds");
    }
    return row.get("openRegisterPdvFilialId") === pdvFilialId && hasId("openRegisterOperatorIds")
      || row.get("resultPdvFilialId") === pdvFilialId && hasId("result.openRegisterOperatorIds");
  }
  const staged = source.id === "cash-pdv-review-operators";
  let closureRef: FirebaseFirestore.DocumentReference | null;
  if (staged) closureRef = ownedGroupParent(source, row.ref);
  else {
    const id = row.get("closureId");
    closureRef = typeof id === "string" && !!id && !id.includes("/") ? row.ref.firestore.collection("cashClosures").doc(id) : null;
  }
  if (!closureRef) return false;
  const [closure] = await closureRef.firestore.getAll(closureRef, { fieldMask: ["workspaceId", "kioskId", "date", "pdvFilialId"] });
  return closure.get("workspaceId") === actor.workspace_id && closure.get("kioskId") === unitId && closure.get("pdvFilialId") === pdvFilialId
    && closure.get("date") === row.get(staged ? "projection.date" : "day")
    && (!staged || row.get("projection.workspaceId") === actor.workspace_id
      && row.get("projection.kioskId") === unitId && row.get("projection.pdvFilialId") === pdvFilialId);
}

/** Exact external identity, with the unit independent from the provider filial. */
export async function collectPdvCashAuditDecisions(params: { actor: ServerUserContext; unitId: string; operatorId: string;
  sourceId?: PdvCashSourceId; pdvFilialId?: string; limit: number; cursor?: string; sourceDb?: FirebaseFirestore.Firestore }) {
  const { actor, unitId, operatorId, pdvFilialId, sourceId = "cash-audit-decision-operators" } = params;
  const source = sourceById(sourceId)!;
  if (!canViewPersonSource(actor, source)) return { source: { id: source.id }, status: "restricted" as const, items: [], nextCursor: null };
  if (!unitId || !operatorId || unitId.includes("/") || operatorId.includes("/")
    || unitId.length > 200 || operatorId.length > 180 || !canAccessUnit(actor.userDoc, unitId, { isDefaultAdmin: actor.isDefaultAdmin }))
    throw new AppError({ code: "PERSON_UNIT_FORBIDDEN", kind: "AUTHORIZATION" });
  if (sourceId === "cash-audit-decision-operators" ? pdvFilialId !== undefined : !pdvFilialId || !/^\d{1,30}$/.test(pdvFilialId))
    throw invalid("PERSON_INVENTORY_QUERY_INVALID");
  const limit = Math.min(LIMIT_MAX, Math.max(1, Math.trunc(params.limit)));
  const database = params.sourceDb ?? financialDbAdmin;
  const stored = params.cursor ? await readPdvPersonCursor(params.cursor, actor, unitId, operatorId, limit, sourceId, pdvFilialId) : null;
  const group = isPersonSourceGroup(source);
  const position = stored && group ? decodeGroupPosition(source, stored) : stored;
  if (stored && !position) throw invalid("PERSON_CURSOR_INVALID");
  const query = sourceId === "cash-audit-decision-operators" ? database.collectionGroup("decisions")
    : sourceId === "cash-electronic-closure-operators" ? database.collection("cashAuditElectronicClosures")
    : sourceId === "cash-sync-unit-open-operators" ? database.collection("cashClosureSyncUnits")
    : sourceId === "cash-sync-attempt-open-operators" ? database.collectionGroup("attempts")
    : database.collectionGroup("pdvOperatorReviewSources");
  let scoped = query.where("workspaceId", "==", actor.workspace_id);
  if (source.queryMode === "array-contains") {
    scoped = scoped.where("kioskId", "==", unitId).where("pdvOperatorScopeKeys", "array-contains", pdvOperatorScopeKey(pdvFilialId!, operatorId));
  } else {
    scoped = scoped.where("unitId", "==", unitId).where("operatorNamespace", "==", "pdvlegal.usuariopdv").where("operatorId", "==", operatorId);
    if (pdvFilialId !== undefined) scoped = scoped.where("pdvFilialId", "==", pdvFilialId);
  }
  scoped = scoped.orderBy(FieldPath.documentId());
  if (position) scoped = scoped.startAfter(group ? database.doc(position) : position);
  if (sourceId !== "cash-audit-decision-operators") scoped = scoped.select("workspaceId", "kioskId", "date", "day", "closureId",
    "version", "pdvFilialId", "projection.workspaceId", "projection.kioskId", "projection.pdvFilialId", "projection.date",
    "openRegisterPdvFilialId", "openRegisterOperatorIds", "resultPdvFilialId", "result.openRegisterOperatorIds");
  const snapshot = await scoped.limit(limit + 1).get();
  const rows = snapshot.docs.slice(0, limit);
  const items = [];
  for (const row of rows) if (await ownsPdvCashRow(actor, source, row, unitId, pdvFilialId ?? unitId, operatorId)) items.push(referenceItem(row, source));
  const last = rows.at(-1);
  const nextCursor = snapshot.size > limit && last
    ? await savePdvPersonCursor(actor, unitId, operatorId, limit, group ? encodeGroupPosition(last.ref.path) : last.id, sourceId, pdvFilialId) : null;
  return { source, status: nextCursor ? "partial" as const : "complete" as const, items, nextCursor };
}

export async function preparePersonInventory(actor: ServerUserContext, ref: SubjectRef) {
  subjectKey(ref);
  if (ref.namespace === DIARIST_NAMESPACE) {
    const anchor = sourceById("diarist-directory")!;
    if (!canViewPersonSource(actor, anchor)) throw new AppError({ code: "PERSON_ANCHOR_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem permissão para consultar este cadastro." });
    const record = await dbAdmin.collection("dp_diarists").doc(ref.id).get();
    if (!record.exists || record.get("namespace") !== DIARIST_NAMESPACE || record.get("workspaceId") !== actor.workspace_id) {
      throw new AppError({ code: "PERSON_SCOPE_UNCONFIRMED", kind: "AUTHORIZATION" });
    }
    const resolution = await resolveStrictPersonRefs(ref, { ...firestorePersonLookup, diarist: async () => ({ id: record.id }) });
    return { resolution, sources: PERSON_SOURCES.map((source) => canViewPersonSource(actor, source) ? source : { id: source.id, coverage: "restricted" as const }) };
  }
  const anchorSource = sourceById(ref.namespace === "main.providerMembers" ? "provider-members" : ref.namespace === "main.entities" ? "entity-persons" : ref.namespace === "main.users" ? "accounts" : ref.namespace === "hr.employees" ? "employees" : ref.namespace === "hr.onboardingPersons" ? "onboarding-persons" : "candidates");
  // Privacy visibility does not authorize discovering identities or their equivalents.
  // Deny before any lookup so existing and missing IDs have the same response.
  if (!anchorSource || !canViewPersonSource(actor, anchorSource)) throw new AppError({ code: "PERSON_ANCHOR_FORBIDDEN", kind: "AUTHORIZATION", safeMessage: "Sem permissão para consultar este cadastro." });
  if (ref.namespace === "main.entities") {
    const entity = await dbAdmin.collection("entities").doc(ref.id).get();
    if (!entity.exists || entity.get("type") !== "pessoa_fisica" || !matchesPersonWorkspace(entity.data(), actor.workspace_id))
      throw new AppError({ code: "PERSON_SCOPE_UNCONFIRMED", kind: "AUTHORIZATION" });
  }
  if (ref.namespace === "hr.onboardingPersons") {
    const owned = await firestorePersonLookup.onboardingPerson?.(ref.id);
    if (!owned || !canViewPersonRecord(actor, anchorSource, owned.process)) throw new AppError({ code: "PERSON_SCOPE_UNCONFIRMED", kind: "AUTHORIZATION" });
  }
  const resolution = await resolveStrictPersonRefs(ref, firestorePersonLookup);
  const visibleRefs: SubjectRef[] = [];
  for (const candidate of resolution.refs) {
    if (candidate.namespace === "hr.onboardingPersons") {
      const owned = await firestorePersonLookup.onboardingPerson?.(candidate.id);
      if (!owned || !canViewPersonRecord(actor, sourceById("onboarding-persons")!, owned.process)) {
        if (ref.namespace === "hr.onboardingPersons") throw new AppError({ code: "PERSON_SCOPE_UNCONFIRMED", kind: "AUTHORIZATION" });
        continue; // An inaccessible admission alias does not revoke the account/HR domain.
      }
      visibleRefs.push(candidate);
      continue;
    }
    visibleRefs.push(candidate);
    const anchor = candidate.namespace === "main.providerMembers" ? await dbAdmin.collection("providerMembers").doc(candidate.id).get()
      : candidate.namespace === "main.users" ? await dbAdmin.collection("users").doc(candidate.id).get()
      : candidate.namespace === "main.entities" ? await dbAdmin.collection("entities").doc(candidate.id).get()
      : candidate.namespace === "hr.employees" ? await hrDbAdmin.collection("employees").doc(candidate.id).get()
        : await hrDbAdmin.collection("candidates").doc(candidate.id).get();
    if (!matchesPersonWorkspace(anchor.data(), actor.workspace_id, true)) throw new AppError({ code: "PERSON_WORKSPACE_FORBIDDEN", kind: "AUTHORIZATION" });
    if (candidate.namespace === "hr.candidates") {
      const processes = await hrDbAdmin.collection("onboardingProcesses").where("candidateId", "==", candidate.id).limit(21).get();
      if (processes.size === 21 || processes.docs.some((process) => {
        return !matchesPersonWorkspace(process.data(), actor.workspace_id, true);
      })) throw new AppError({ code: "PERSON_WORKSPACE_FORBIDDEN", kind: "AUTHORIZATION" });
    }
  }
  resolution.refs = visibleRefs;
  const userRef = resolution.refs.find((candidate) => candidate.namespace === "main.users");
  const user = userRef ? await dbAdmin.collection("users").doc(userRef.id).get() : null;
  if (!actor.isDefaultAdmin && !user?.exists && ref.namespace !== "hr.onboardingPersons" && ref.namespace !== "main.providerMembers" && ref.namespace !== "main.entities") throw new AppError({ code: "PERSON_SCOPE_UNCONFIRMED", kind: "AUTHORIZATION" });
  if (user?.exists) {
    if (!matchesPersonWorkspace(user.data(), actor.workspace_id, true)) throw new AppError({ code: "PERSON_WORKSPACE_FORBIDDEN", kind: "AUTHORIZATION" });
    if (!canAccessUserByUnit(actor.userDoc, user.data() ?? {}, { isDefaultAdmin: actor.isDefaultAdmin })) {
      throw new AppError({ code: "PERSON_UNIT_FORBIDDEN", kind: "AUTHORIZATION" });
    }
  }
  return { resolution, sources: PERSON_SOURCES.map((source) => canViewPersonSource(actor, source) ? source : { id: source.id, coverage: "restricted" as const }) };
}

function sourceRef(source: Source, refs: SubjectRef[], selected: SubjectRef) {
  if (source.namespace === "subjectKeys") return subjectKey(selected);
  return refs.find((ref) => ref.namespace === source.namespace)?.id ?? null;
}

function referenceItem(doc: FirebaseFirestore.DocumentSnapshot, source: Source) {
  const processFields = ["payrollCycleId", "payrollStatementVersionId", "payrollReceiptVersionId", "payrollStatementSourceId", "onboardingId", "signatureRequestId", "sourceGeneratedDocumentId", "sourceOnboardingId", "sourceCustodyTransferId", "sourceAssetId"];
  const links = Object.fromEntries(processFields.flatMap((field) => {
    const value = doc.get(field);
    return typeof value === "string" && value && !value.includes("/") ? [[field, value]] : [];
  }));
  const version = doc.get("version") ?? (source.permissionPolicy === "payroll-reference" ? doc.get("revision") : undefined);
  if (source.permissionPolicy === "payroll-reference") return { id: doc.id, recordPath: doc.ref.path, database: source.database,
    collection: source.collection, role: source.role, links: Object.fromEntries(["currentPreviewId", "previewId", "cycleId", "receiptId"]
      .flatMap((field) => /^[a-f0-9]{64}$/.test(doc.get(field)) ? [[field, doc.get(field)]] : [])),
    version: Number.isSafeInteger(version) ? version : null, storageReferences: [] };
  const storageReferences = ["storagePath", "pdfStoragePath", "signedStoragePath"].flatMap((field) => {
    const path = doc.get(field);
    if (typeof path !== "string" || !path) return [];
    const safe = /^(generated-documents|hr\/employee-documents|signed-documents|signature-documents)\/[a-zA-Z0-9/_-]+\.[a-zA-Z0-9]+$/.test(path);
    const payrollPath = doc.get("archiveContext") === "regionalPayroll" && doc.get("accessPolicyId") === "ADMIN_ONLY"
      && ["payroll-regional-original-actors", "payroll-regional-original-participants"].includes(source.id)
      && typeof doc.get("workspaceId") === "string" && typeof doc.get("payrollCycleId") === "string"
      && path.startsWith(`hr/payroll-cycles/${doc.get("workspaceId")}/${doc.get("payrollCycleId")}/`)
      && /^hr\/payroll-cycles\/[A-Za-z0-9_-]+\/[a-f0-9]{64}\/[A-Za-z0-9/_-]+\.pdf$/.test(path);
    return [{ field, path: safe || payrollPath ? path : null, available: true }];
  });
  return { id: doc.id, recordPath: doc.ref.path, database: source.database, collection: source.collection, role: source.role,
    links, version: typeof version === "number" || typeof version === "string" ? version : null, storageReferences };
}

export async function collectPersonSource(params: {
  actor: ServerUserContext; sourceId: string; ref: SubjectRef; limit: number; cursor?: string; sourceDb?: FirebaseFirestore.Firestore;
}) {
  const { actor, ref, sourceId } = params;
  const source = sourceById(sourceId);
  if (!source) throw invalid("PERSON_SOURCE_INVALID");
  if (!canViewPersonSource(actor, source)) return { source: { id: source.id }, status: "restricted" as const, items: [], nextCursor: null };
  if (source.permissionPolicy === "cash-audit-config-admin" && (ref.namespace !== source.namespace || ref.id.startsWith("system:")))
    return { source, status: "unlinked" as const, items: [], nextCursor: null };
  const prepared = await preparePersonInventory(actor, ref);
  if (source.coverage !== "live") return { source, status: "unavailable" as const, items: [], nextCursor: null, reason: source.reason };
  const value = sourceRef(source, prepared.resolution.refs, ref);
  if (!value) return { source, status: "unlinked" as const, items: [], nextCursor: null, conflicts: prepared.resolution.conflicts };
  const limit = Math.min(LIMIT_MAX, Math.max(1, Math.trunc(params.limit)));
  const db = params.sourceDb ?? (source.database === "main" ? dbAdmin : source.database === "hr" ? hrDbAdmin : source.database === "financial" ? financialDbAdmin : repPDbAdmin);
  try {
    if (source.field === "__name__") {
      const snapshot = await db.collection(source.collection).doc(value).get();
      if (snapshot.exists && !matchesPersonWorkspace(snapshot.data(), actor.workspace_id, source.id === "supplier-payment-profile-entity-persons" || source.namespace !== "main.entities")) throw new AppError({ code: "PERSON_WORKSPACE_FORBIDDEN", kind: "AUTHORIZATION" });
      const allowed = snapshot.exists && (source.id === "entity-persons" ? snapshot.get("type") === "pessoa_fisica"
        : source.id === "supplier-payment-profile-entity-persons" ? snapshot.get("entityId") === value
        : true);
      return { source, status: "complete" as const, items: allowed ? [referenceItem(snapshot, source)] : [], nextCursor: null, conflicts: prepared.resolution.conflicts };
    }
    const group = isPersonSourceGroup(source);
    const storedCursor = params.cursor ? await readPersonCursor(params.cursor, actor, sourceId, ref, limit) : null;
    const cursorId = storedCursor && group ? decodeGroupPosition(source, storedCursor) : storedCursor;
    if (params.cursor && !cursorId) throw invalid("PERSON_CURSOR_INVALID");
    const collection = source.field === "__parent__"
      ? db.collection("employees").doc(value).collection(source.collection)
      : group ? db.collectionGroup(source.collection) : db.collection(source.collection);
    let query: FirebaseFirestore.Query = collection;
    if (source.field !== "__parent__") query = source.namespace === "subjectKeys" ? query.where(source.field, "array-contains-any", prepared.resolution.refs.map(subjectKey)) : query.where(source.field, source.queryMode === "array-contains" ? "array-contains" : "==", value);
    if (source.id === "day-off-operation-subjects" || source.id === "cash-closure-audit-actors" || source.permissionPolicy === "cash-counting-session" || ["responsibility-admin", "payroll-admin", "payroll-reference", "shift-swap-inventory"].includes(source.permissionPolicy)) query = query.where("workspaceId", "==", actor.workspace_id);
    else if (DP_ADMIN_POLICIES.has(source.permissionPolicy)) query = query.where(Filter.or(
      Filter.where("workspaceId", "==", actor.workspace_id), Filter.where("workspace_id", "==", actor.workspace_id),
    ));
    if (source.permissionPolicy === "cash-counting-session" && source.namespace === "pdvlegal.usuariopdv" && source.collection !== "cashCountingSessionAuditLogs") query = query.where("operatorNamespace", "==", "pdvlegal.usuariopdv");
    if (source.scopePolicy === "finance-workspace") query = query.where(source.id === "financial-source-settlement-updaters" ? "source.workspaceId" : "workspaceId", "==", actor.workspace_id);
    if (source.permissionPolicy === "diarist-directory" || source.permissionPolicy === "diarist-coverage") query = query.where("workspaceId", "==", actor.workspace_id);
    if (source.permissionPolicy === "cash-audit-config-admin") query = query.where("workspaceId", "==", actor.workspace_id).where(cashAuditConfigNamespaceField(source), "==", source.namespace);
    if (source.id.startsWith("financial-") && source.id.endsWith("-payments")) query = query.where("beneficiaryReference.sourceType", "==", "employee").where("sourceType", "==", source.id.split("-")[1]);
    // The entity reference is exact; source type and expense linkage are checked per row.
    if (source.id === "financial-vacation-expenses") query = query.where("sourceType", "==", "vacation");
    if (["financial-payroll-actual-expenses", "financial-payroll-actual-user-subjects"].includes(source.id)) query = query.where("payrollEarningType", "==", "salary").where("provisionType", "==", "actual");
    if (source.id === "asset-custody") query = query.where("toHolder.holderType", "==", "employee");
    if (source.id === "asset-former-custody") query = query.where("fromHolder.holderType", "==", "employee");
    if (source.id === "asset-current-custody") query = query.where("custody.holderType", "==", "employee");
    // Use native single-unit predicates when the operator's complete scope fits one query.
    // All-units adjustment authorization still needs row checks for every unitIds member.
    const units = resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin });
    const unitField = ["financial-entity-person-pix-requests", "financial-purchase-pix-request-confirmers",
      "financial-purchase-pix-event-confirmers"].includes(source.id) ? null
      : source.scopePolicy === "receipt-execution-unit" ? "snapshot.executionUnitId" : source.scopePolicy === "execution-unit" ? "executionUnitId" : source.scopePolicy === "record-workspace-unit" ? "unitId" : null;
    if (unitField && !units.allUnits && units.unitIds.length > 0 && units.unitIds.length <= 30) query = query.where(unitField, "in", units.unitIds);
    query = query.orderBy(FieldPath.documentId());
    let position = cursorId;
    let reads = 0, queries = 0, denied = 0, eof = false;
    const items: ReturnType<typeof referenceItem>[] = [];
    while (reads < PERSON_SOURCE_READ_BUDGET && queries < PERSON_SOURCE_QUERY_BUDGET && items.length < limit) {
      const costPerRow = source.id === "financial-purchase-pix-event-confirmers" ? 3
        : source.id === "cash-closure-audit-actors" ? 2
        : source.scopePolicy === "classification-receipt" || group || ["financial-entity-person-pix-requests", "financial-purchase-pix-request-confirmers"].includes(source.id) ? 2 : 1;
      const batchSize = Math.min(Math.floor((PERSON_SOURCE_READ_BUDGET - reads) / costPerRow), Math.max(20, limit));
      if (!batchSize) break;
      const pageQuery = position ? query.startAfter(group ? db.doc(position) : position) : query;
      const snapshot = await pageQuery.limit(batchSize).get();
      queries++; reads += Math.max(1, snapshot.size);
      let processed = 0;
      for (const doc of snapshot.docs) {
        position = group ? doc.ref.path : doc.id; processed++;
        reads += costPerRow - 1; // reserve related record reads conservatively
        // Same-named subcollection of another module: never exposed and not a scope denial (cursor still advances).
        if (group && !ownedGroupParent(source, doc.ref)) continue;
        if (await canViewPersonSourceRow(actor, source, doc)) items.push(referenceItem(doc, source)); else denied++;
        if (items.length === limit) break;
      }
      if (processed === snapshot.size && snapshot.size < batchSize) { eof = true; break; }
    }
    const nextCursor = !eof && position ? await savePersonCursor(actor, sourceId, ref, limit, group ? encodeGroupPosition(position) : position) : null;
    return { source, status: source.reason || denied > 0 || nextCursor ? "partial" as const : "complete" as const,
      items, nextCursor, conflicts: prepared.resolution.conflicts,
      reason: source.reason ?? (nextCursor ? "A consulta tem continuação; carregue mais referências." : denied > 0 ? "Algumas referências não possuem escopo confirmado ou não estão autorizadas nesta consulta." : undefined) };
  } catch (error) {
    if (error instanceof AppError) throw error;
    return { source, status: "failed" as const, items: [], nextCursor: null, reason: "Falha ao consultar a origem; tente novamente.", conflicts: prepared.resolution.conflicts };
  }
}
