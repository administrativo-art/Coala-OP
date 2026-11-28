import { createHash } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { dbAdmin } from "@/lib/firebase-admin";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { matchesPersonWorkspace } from "@/features/privacy/person-workspace";
import { normalizeBrazilianDocument, validBrazilianTaxId } from "../beneficiaries/normalization";
import { financialExpenseAccountingFields, financialExpenseCompetenceMonth } from "../lib/expense-accounting-contract";
import type { CliExpenseCreateInput } from "./cli-create-contract";

const dueTimestamp = (date: string) => Timestamp.fromDate(new Date(`${date}T12:00:00-03:00`));
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export class CliExpenseConflict extends Error {}
const dateKey = (value: unknown) => value && typeof value === "object" && "toDate" in value
  ? (value as Timestamp).toDate().toISOString().slice(0, 10)
  : typeof value === "string" ? value.slice(0, 10) : "";

function businessKey(input: CliExpenseCreateInput, workspaceId: string) {
  return hash({ workspaceId, supplierId: input.supplierEntityId, unitId: input.unitId,
    competenceMonth: input.competenceMonth, totalCents: input.totalCents });
}

function sameBusinessExpense(data: FirebaseFirestore.DocumentData, input: CliExpenseCreateInput, workspaceId: string) {
  return data.workspaceId === workspaceId && data.supplierId === input.supplierEntityId
    && data.unitId === input.unitId && financialExpenseCompetenceMonth(data) === input.competenceMonth
    && Math.round(Number(data.totalValue) * 100) === input.totalCents;
}

function expenseCandidates(input: CliExpenseCreateInput, workspaceId: string) {
  const base = financialDbAdmin.collection("expenses")
    .where("supplierId", "==", input.supplierEntityId)
    .where("workspaceId", "==", workspaceId)
    .where("unitId", "==", input.unitId)
    .where("totalValue", "==", input.totalCents / 100);
  return [base.where("competenceMonth", "==", input.competenceMonth).limit(101), base.limit(101)] as const;
}

function candidateRows(rows: FirebaseFirestore.QuerySnapshot[], input: CliExpenseCreateInput, workspaceId: string, ownId: string) {
  if (rows.some(row => row.size >= 101)) throw new CliExpenseConflict("Histórico equivalente excede o limite de conferência; revise manualmente.");
  const unique = new Map(rows.flatMap(row => row.docs).map(row => [row.id, row]));
  return [...unique.values()].filter(row => row.id !== ownId && sameBusinessExpense(row.data(), input, workspaceId));
}

export async function preflightCliExpense(input: CliExpenseCreateInput, workspaceId: string) {
  const expenseId = `expense_cli_${createHash("sha256").update(input.idempotencyKey).digest("hex").slice(0, 40)}`;
  const [modernQuery, legacyQuery] = expenseCandidates(input, workspaceId);
  const [modernRows, legacyRows, entity, unit, account, children, center] = await Promise.all([
    modernQuery.get(), legacyQuery.get(),
    dbAdmin.collection("entities").doc(input.supplierEntityId).get(),
    dbAdmin.collection("kiosks").doc(input.unitId).get(),
    financialDbAdmin.collection("accounts").doc(input.accountPlanId).get(),
    financialDbAdmin.collection("accounts").where("parentId", "==", input.accountPlanId).limit(1).get(),
    financialDbAdmin.collection("resultCenters").doc(input.referenceResultCenterId).get(),
  ]);
  const document = normalizeBrazilianDocument(entity.get("document") ?? entity.get("cnpj"));
  const person = document.length === 11;
  if (!unit.exists || unit.get("active") === false || unit.get("status") === "inactive"
    || (unit.get("workspaceId") && unit.get("workspaceId") !== workspaceId)
    || !entity.exists || entity.get("status") === "inactive" || !validBrazilianTaxId(document)
    || (person && entity.get("type") !== "pessoa_fisica")
    || (!person && entity.get("type") != null && entity.get("type") !== "pessoa_juridica")
    || !matchesPersonWorkspace(entity.data(), workspaceId, !person)
    || !account.exists || account.get("active") !== true || account.get("isGroup") === true
    || String(account.get("dre_position") ?? "").startsWith("receita")
    || !children.empty || (account.get("workspaceId") ?? workspaceId) !== workspaceId
    || !center.exists || center.get("active") === false || (center.get("workspaceId") ?? workspaceId) !== workspaceId
    || !String(center.get("name") ?? "").trim()
    || (Array.isArray(center.get("unitIds")) && !center.get("unitIds").includes(input.unitId))) {
    throw new CliExpenseConflict("Fornecedor, unidade, conta ou centro indisponível para esta despesa.");
  }
  const candidates = candidateRows([modernRows, legacyRows], input, workspaceId, expenseId);
  const likelyDuplicates = candidates.map(row => row.id);
  const duplicateDetails = candidates.map(row => ({
    expenseId: row.id, description: String(row.get("description") ?? "").slice(0, 140),
    installments: (Array.isArray(row.get("installments")) ? row.get("installments") : []).map((item: FirebaseFirestore.DocumentData) => ({
      number: item.number, dueDate: dateKey(item.dueDate), amountCents: Math.round(Number(item.value) * 100),
    })),
  }));
  const override = input.overrideDuplicate;
  return { expenseId, preflightToken: hash({ input, workspaceId }), likelyDuplicates, duplicateDetails,
    canCreate: likelyDuplicates.length === 0 || Boolean(override && likelyDuplicates.includes(override.expenseId)) };
}

export async function createCliExpense(input: CliExpenseCreateInput, workspaceId: string, actor: { uid: string }) {
  const expenseId = `expense_cli_${createHash("sha256").update(input.idempotencyKey).digest("hex").slice(0, 40)}`;
  const fingerprint = hash(input);
  const key = businessKey(input, workspaceId);
  const claimId = input.overrideDuplicate ? hash({ key, override: input.overrideDuplicate }) : key;
  const claimRef = financialDbAdmin.collection("expenseCliBusinessClaims").doc(claimId);
  const [entity, unit] = await Promise.all([
    dbAdmin.collection("entities").doc(input.supplierEntityId).get(),
    dbAdmin.collection("kiosks").doc(input.unitId).get(),
  ]);
  const document = normalizeBrazilianDocument(entity.get("document") ?? entity.get("cnpj"));
  const person = document.length === 11;
  if (!unit.exists || unit.get("active") === false || unit.get("status") === "inactive"
    || (unit.get("workspaceId") && unit.get("workspaceId") !== workspaceId)
    || !entity.exists || entity.get("status") === "inactive" || !validBrazilianTaxId(document)
    || (person && entity.get("type") !== "pessoa_fisica")
    || (!person && entity.get("type") != null && entity.get("type") !== "pessoa_juridica")
    || !matchesPersonWorkspace(entity.data(), workspaceId, !person)) {
    throw new CliExpenseConflict("Fornecedor cadastrado inválido ou fora do workspace.");
  }
  const supplier = String(entity.get("name") ?? entity.get("razao_social") ?? "").trim();
  if (supplier.length < 3) throw new CliExpenseConflict("Fornecedor cadastrado sem nome válido.");
  const expenseRef = financialDbAdmin.collection("expenses").doc(expenseId);
  const accountRef = financialDbAdmin.collection("accounts").doc(input.accountPlanId);
  const centerRef = financialDbAdmin.collection("resultCenters").doc(input.referenceResultCenterId);
  const [modernQuery, legacyQuery] = expenseCandidates(input, workspaceId);
  return financialDbAdmin.runTransaction(async transaction => {
    const [existing, claim, modernRows, legacyRows, account, accountChildren, center] = await Promise.all([
      transaction.get(expenseRef),
      transaction.get(claimRef),
      transaction.get(modernQuery), transaction.get(legacyQuery),
      transaction.get(accountRef),
      transaction.get(financialDbAdmin.collection("accounts").where("parentId", "==", input.accountPlanId).limit(1)),
      transaction.get(centerRef),
    ]);
    if (existing.exists) {
      if (existing.get("workspaceId") !== workspaceId || existing.get("cliCreationFingerprint") !== fingerprint
        || existing.get("supplierId") !== input.supplierEntityId) throw new CliExpenseConflict("Chave de idempotência usada com outros dados.");
      return { expenseId, duplicate: true };
    }
    const likelyDuplicates = candidateRows([modernRows, legacyRows], input, workspaceId, expenseId).map(row => row.id);
    if (claim.exists) throw new CliExpenseConflict("Reserva de despesa equivalente já existe; confira o ID anterior.");
    if (likelyDuplicates.length > 0 && (!input.overrideDuplicate || !likelyDuplicates.includes(input.overrideDuplicate.expenseId))) {
      throw new CliExpenseConflict("Despesa equivalente encontrada; confira antes de criar outra.");
    }
    if (input.overrideDuplicate && !likelyDuplicates.includes(input.overrideDuplicate.expenseId)) {
      throw new CliExpenseConflict("A justificativa não corresponde a uma despesa duplicada conferida.");
    }
    if (!account.exists || account.get("active") !== true || account.get("isGroup") === true
      || String(account.get("dre_position") ?? "").startsWith("receita")
      || !accountChildren.empty || (account.get("workspaceId") ?? workspaceId) !== workspaceId
      || !center.exists || center.get("active") === false
      || (center.get("workspaceId") ?? workspaceId) !== workspaceId || !String(center.get("name") ?? "").trim()
      || (Array.isArray(center.get("unitIds")) && !center.get("unitIds").includes(input.unitId))) {
      throw new CliExpenseConflict("Conta ou centro de resultado inválido para esta despesa.");
    }
    const now = Timestamp.now();
    const competenceDate = dueTimestamp(`${input.competenceMonth}-01`);
    const installments = input.installments.map(item => ({
      number: item.number, dueDate: dueTimestamp(item.dueDate), value: item.amountCents / 100, status: "pending",
    }));
    const centerName = String(center.get("name"));
    transaction.create(expenseRef, {
      ...financialExpenseAccountingFields({ competenceDate, provisionCompetence: input.competenceMonth }),
      workspaceId, description: input.description, supplier, supplierId: input.supplierEntityId,
      billingIdentity: { supplierTaxId: document }, unitId: input.unitId,
      totalValue: input.totalCents / 100, competenceDate, provisionCompetence: input.competenceMonth,
      dueDate: installments[0].dueDate, paymentMethod: installments.length > 1 ? "installments" : "single",
      installmentType: installments.length > 1 ? "varied" : null,
      installments, status: "pending", provisionType: "actual",
      accountPlan: input.accountPlanId, accountId: input.accountPlanId,
      accountPlanName: String(account.get("name") ?? input.accountPlanId),
      referenceResultCenterId: input.referenceResultCenterId, referenceResultCenterName: centerName,
      resultCenterId: input.referenceResultCenterId, resultCenterName: centerName, resultCenter: centerName,
      isApportioned: false, apportionments: null, hasAccountAllocations: false, accountAllocations: null,
      hasPersonAllocations: false, personAllocations: null,
      obligationId: `obl_${expenseId}`, cliCreationFingerprint: fingerprint,
      ...(input.overrideDuplicate ? { duplicateOverride: { ...input.overrideDuplicate, actorId: actor.uid, at: now } } : {}),
      createdAt: now, createdBy: actor.uid, updatedAt: now,
    });
    transaction.create(claimRef, { workspaceId, expenseId, createdAt: now });
    return { expenseId, duplicate: false };
  });
}
