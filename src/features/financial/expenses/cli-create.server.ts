import { createHash, randomUUID } from "node:crypto";
import { Timestamp } from "firebase-admin/firestore";
import { dbAdmin } from "@/lib/firebase-admin";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { matchesPersonWorkspace } from "@/features/privacy/person-workspace";
import { hasNoDeclaredEntityDocument, normalizeBrazilianDocument, validBrazilianTaxId } from "../beneficiaries/normalization";
import { createBeneficiarySnapshot, resolveDeclaredEntityPixBeneficiary } from "../beneficiaries/resolver.server";
import { supplierPixSourceFingerprint } from "../payment-requests/expense-supplier-pix.server";
import { financialExpenseAccountingFields, financialExpenseCompetenceMonth } from "../lib/expense-accounting-contract";
import type { CliExpenseCreateInput, CliExpenseRateioInput } from "./cli-create-contract";

const dueTimestamp = (date: string) => Timestamp.fromDate(new Date(`${date}T12:00:00-03:00`));
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
export class CliExpenseConflict extends Error {}
const dateKey = (value: unknown) => value && typeof value === "object" && "toDate" in value
  ? (value as Timestamp).toDate().toISOString().slice(0, 10)
  : typeof value === "string" ? value.slice(0, 10) : "";

function businessKey(input: CliExpenseCreateInput, workspaceId: string) {
  if (input.forecast) {
    return hash({ workspaceId, seriesKey: input.forecast.seriesKey, competenceMonth: input.competenceMonth });
  }
  return hash({ workspaceId, supplierId: input.supplierEntityId, unitId: input.unitId,
    competenceMonth: input.competenceMonth, totalCents: input.totalCents,
    ...(input.operatorDeclaredPerson ? { dueDate: input.installments[0].dueDate,
      referenceResultCenterId: input.referenceResultCenterId, accountPlanId: input.accountPlanId,
      apportionments: input.apportionments ?? null, identity: input.operatorDeclaredPerson } : {}) });
}

async function declaredIdentity(input: CliExpenseCreateInput) {
  if (!input.operatorDeclaredPerson) return null;
  const resolved = await resolveDeclaredEntityPixBeneficiary(input.supplierEntityId);
  if (resolved.identityKind !== "operator_declared_person" || !resolved.personRef
    || resolved.declarationFingerprint !== input.operatorDeclaredPerson.declarationFingerprint) {
    throw new CliExpenseConflict("A identidade declarada mudou após a confirmação do manifesto.");
  }
  const snapshot = createBeneficiarySnapshot(resolved);
  if (snapshot.destinationHash !== input.operatorDeclaredPerson.destinationHash) {
    throw new CliExpenseConflict("O destino Pix declarado mudou após a confirmação do manifesto.");
  }
  return snapshot;
}

function sameBusinessExpense(data: FirebaseFirestore.DocumentData, input: CliExpenseCreateInput, workspaceId: string) {
  if (input.forecast) {
    return (data.workspaceId === workspaceId || (!data.workspaceId && data.sourceType === "recurring_expense_forecast"))
      && data.provisionSeriesKey === input.forecast.seriesKey
      && financialExpenseCompetenceMonth(data) === input.competenceMonth
      && data.status !== "cancelled";
  }
  if (data.provisionType === "forecast" && data.cliCreationFingerprint) return false;
  return data.workspaceId === workspaceId && data.supplierId === input.supplierEntityId
    && data.unitId === input.unitId && financialExpenseCompetenceMonth(data) === input.competenceMonth
    && Math.round(Number(data.totalValue) * 100) === input.totalCents;
}

function expenseCandidates(input: CliExpenseCreateInput, workspaceId: string) {
  if (input.forecast) {
    return [financialDbAdmin.collection("expenses")
      .where("provisionSeriesKey", "==", input.forecast.seriesKey)
      .where("provisionCompetence", "==", input.competenceMonth).limit(11)];
  }
  const base = financialDbAdmin.collection("expenses")
    .where("supplierId", "==", input.supplierEntityId)
    .where("workspaceId", "==", workspaceId)
    .where("unitId", "==", input.unitId)
    .where("totalValue", "==", input.totalCents / 100);
  return [base.where("competenceMonth", "==", input.competenceMonth).limit(101), base.limit(101)] as const;
}

function candidateRows(rows: FirebaseFirestore.QuerySnapshot[], input: CliExpenseCreateInput, workspaceId: string, ownId: string) {
  if (rows.some(row => row.size >= (input.forecast ? 11 : 101))) {
    throw new CliExpenseConflict("Histórico equivalente excede o limite de conferência; revise manualmente.");
  }
  const unique = new Map(rows.flatMap(row => row.docs).map(row => [row.id, row]));
  return [...unique.values()].filter(row => row.id !== ownId && sameBusinessExpense(row.data(), input, workspaceId));
}

type RateioInput = CliExpenseRateioInput["apportionments"];

function rateioReferences(rows: RateioInput = []) {
  return rows.map(row => financialDbAdmin.collection("resultCenters").doc(row.resultCenterId));
}

function rateioRows(rows: RateioInput, centers: FirebaseFirestore.DocumentSnapshot[], workspaceId: string) {
  const stored = rows.map((row, index) => {
    const center = centers[index];
    const name = String(center.get("name") ?? "").trim();
    if (!center.exists || center.id !== row.resultCenterId || !name
      || center.get("active") === false || center.get("status") === "inactive"
      || (center.get("workspaceId") ?? workspaceId) !== workspaceId) {
      throw new CliExpenseConflict("O rateio contém um centro indisponível.");
    }
    return { resultCenterId: center.id, resultCenter: name, resultCenterName: name, percentage: row.percentageBasisPoints / 100 };
  });
  if (new Set(stored.map(row => row.resultCenter)).size !== stored.length) {
    throw new CliExpenseConflict("Os centros do rateio devem ter nomes distintos.");
  }
  return stored;
}

function rateioFields(rows: ReturnType<typeof rateioRows>, competenceMonth: string) {
  const effectiveFrom = `${competenceMonth}-01`;
  const rateioVersionId = randomUUID();
  return {
    isApportioned: true, apportionments: rows, resultCenterId: null, resultCenterName: null, resultCenter: null,
    rateioCriterion: "fixed", rateioFirstMonthMode: "full", rateioEffectiveFrom: dueTimestamp(effectiveFrom), rateioVersionId,
    rateioPolicy: {
      criterion: "fixed", firstMonthMode: "full", effectiveFrom, versionId: rateioVersionId,
      participants: rows.map(({ resultCenter, percentage }) => ({ resultCenter, percentage })),
    },
  };
}

export async function preflightCliExpense(input: CliExpenseCreateInput, workspaceId: string) {
  const declared = await declaredIdentity(input);
  const expenseId = `expense_cli_${createHash("sha256").update(input.idempotencyKey).digest("hex").slice(0, 40)}`;
  const refs = rateioReferences(input.apportionments);
  const [rows, entity, unit, account, children, center, allocationCenters] = await Promise.all([
    Promise.all(expenseCandidates(input, workspaceId).map(query => query.get())),
    dbAdmin.collection("entities").doc(input.supplierEntityId).get(),
    dbAdmin.collection("kiosks").doc(input.unitId).get(),
    financialDbAdmin.collection("accounts").doc(input.accountPlanId).get(),
    financialDbAdmin.collection("accounts").where("parentId", "==", input.accountPlanId).limit(1).get(),
    financialDbAdmin.collection("resultCenters").doc(input.referenceResultCenterId).get(),
    refs.length ? financialDbAdmin.getAll(...refs) : [],
  ]);
  const document = normalizeBrazilianDocument(entity.get("document") ?? entity.get("cnpj"));
  const person = document.length === 11;
  if (!unit.exists || unit.get("active") === false || unit.get("status") === "inactive"
    || (unit.get("workspaceId") && unit.get("workspaceId") !== workspaceId)
    || !entity.exists || entity.get("status") === "inactive" || (!declared && !validBrazilianTaxId(document))
    || (declared && (!hasNoDeclaredEntityDocument(entity.data()) || entity.get("type") !== "pessoa_fisica"))
    || (person && entity.get("type") !== "pessoa_fisica")
    || (!person && !declared && entity.get("type") != null && entity.get("type") !== "pessoa_juridica")
    || !matchesPersonWorkspace(entity.data(), workspaceId, !person && !declared)
    || !account.exists || account.get("active") !== true || account.get("isGroup") === true
    || String(account.get("dre_position") ?? "").startsWith("receita")
    || !children.empty || (account.get("workspaceId") ?? workspaceId) !== workspaceId
    || !center.exists || center.get("active") === false || (center.get("workspaceId") ?? workspaceId) !== workspaceId
    || !String(center.get("name") ?? "").trim()
    || (Array.isArray(center.get("unitIds")) && !center.get("unitIds").includes(input.unitId))) {
    throw new CliExpenseConflict("Fornecedor, unidade, conta ou centro indisponível para esta despesa.");
  }
  if (input.apportionments) rateioRows(input.apportionments, allocationCenters, workspaceId);
  const candidates = candidateRows(rows, input, workspaceId, expenseId);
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

export async function createCliExpense(
  input: CliExpenseCreateInput,
  workspaceId: string,
  actor: { uid: string },
  inboxSource?: { id: string; updatedAt: string; authorize: (transaction: FirebaseFirestore.Transaction) => Promise<void> },
) {
  const declared = await declaredIdentity(input);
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
    || !entity.exists || entity.get("status") === "inactive" || (!declared && !validBrazilianTaxId(document))
    || (declared && (!hasNoDeclaredEntityDocument(entity.data()) || entity.get("type") !== "pessoa_fisica"))
    || (person && entity.get("type") !== "pessoa_fisica")
    || (!person && !declared && entity.get("type") != null && entity.get("type") !== "pessoa_juridica")
    || !matchesPersonWorkspace(entity.data(), workspaceId, !person && !declared)) {
    throw new CliExpenseConflict("Fornecedor cadastrado inválido ou fora do workspace.");
  }
  const supplier = String(entity.get("name") ?? entity.get("razao_social") ?? "").trim();
  if (supplier.length < 3) throw new CliExpenseConflict("Fornecedor cadastrado sem nome válido.");
  const expenseRef = financialDbAdmin.collection("expenses").doc(expenseId);
  const accountRef = financialDbAdmin.collection("accounts").doc(input.accountPlanId);
  const centerRef = financialDbAdmin.collection("resultCenters").doc(input.referenceResultCenterId);
  const refs = rateioReferences(input.apportionments);
  return financialDbAdmin.runTransaction(async transaction => {
    await inboxSource?.authorize(transaction);
    const [existing, claim, rows, account, accountChildren, center, allocationCenters, declaredProfile, inbox] = await Promise.all([
      transaction.get(expenseRef),
      transaction.get(claimRef),
      Promise.all(expenseCandidates(input, workspaceId).map(query => transaction.get(query))),
      transaction.get(accountRef),
      transaction.get(financialDbAdmin.collection("accounts").where("parentId", "==", input.accountPlanId).limit(1)),
      transaction.get(centerRef),
      refs.length ? transaction.getAll(...refs) : [],
      declared ? transaction.get(financialDbAdmin.collection("supplierPaymentProfiles").doc(input.supplierEntityId)) : Promise.resolve(null),
      inboxSource ? transaction.get(financialDbAdmin.collection("financialInboxMessages").doc(inboxSource.id)) : Promise.resolve(null),
    ]);
    if (inboxSource && (!inbox?.exists || inbox.get("workspaceId") !== workspaceId
      || inbox.get("updatedAt") !== inboxSource.updatedAt || inbox.get("status") !== "suggestion_available"
      || inbox.get("linkedExpenseId") || inbox.get("paymentRequestId"))) {
      throw new CliExpenseConflict("A cobrança mudou antes do lançamento da despesa.");
    }
    if (declared && (!declaredProfile?.exists || declaredProfile.get("active") !== true
      || declaredProfile.get("identityKind") !== "operator_declared_person"
      || declaredProfile.get("declarationFingerprint") !== declared.declarationFingerprint
      || declaredProfile.get("destinationHash") !== declared.destinationHash)) {
      throw new CliExpenseConflict("O perfil da pessoa declarada mudou durante a criação da despesa.");
    }
    if (existing.exists) {
      if (existing.get("workspaceId") !== workspaceId || existing.get("cliCreationFingerprint") !== fingerprint
        || existing.get("supplierId") !== input.supplierEntityId) throw new CliExpenseConflict("Chave de idempotência usada com outros dados.");
      return { expenseId, duplicate: true };
    }
    const likelyDuplicates = candidateRows(rows, input, workspaceId, expenseId).map(row => row.id);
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
      number: item.number, dueDate: dueTimestamp(item.dueDate), value: item.amountCents / 100,
      status: input.forecast ? "provisioned" : "pending",
    }));
    const centerName = String(center.get("name"));
    const expenseData = {
      ...financialExpenseAccountingFields({ competenceDate, provisionCompetence: input.competenceMonth }),
      workspaceId, description: input.description, supplier, supplierId: input.supplierEntityId,
      billingIdentity: declared ? { supplierTaxId: "" } : { supplierTaxId: document }, unitId: input.unitId,
      ...(declared ? { supplierIdentity: { identityKind: "operator_declared_person",
        personRef: declared.personRef, declarationFingerprint: declared.declarationFingerprint,
        destinationHash: declared.destinationHash }, cliBusinessClaimId: claimId } : {}),
      totalValue: input.totalCents / 100, competenceDate, provisionCompetence: input.competenceMonth,
      dueDate: installments[0].dueDate, paymentMethod: installments.length > 1 ? "installments" : "single",
      installmentType: installments.length > 1 ? "varied" : null,
      installments, status: input.forecast ? "provisioned" : "pending",
      provisionType: input.forecast ? "forecast" : "actual",
      ...(declared ? { originModule: "manual", sourceType: "cli_manual_expense" } : {}),
      ...(input.forecast ? {
        provisionSeriesKey: input.forecast.seriesKey, sourceType: "recurring_expense_forecast",
      } : {}),
      accountPlan: input.accountPlanId, accountId: input.accountPlanId,
      accountPlanName: String(account.get("name") ?? input.accountPlanId),
      referenceResultCenterId: input.referenceResultCenterId, referenceResultCenterName: centerName,
      resultCenterId: input.referenceResultCenterId, resultCenterName: centerName, resultCenter: centerName,
      isApportioned: false, apportionments: null, hasAccountAllocations: false, accountAllocations: null,
      ...(input.apportionments ? rateioFields(rateioRows(input.apportionments, allocationCenters, workspaceId), input.competenceMonth) : {}),
      hasPersonAllocations: false, personAllocations: null,
      obligationId: `obl_${expenseId}`, cliCreationFingerprint: fingerprint,
      ...(input.overrideDuplicate ? { duplicateOverride: { ...input.overrideDuplicate, actorId: actor.uid, at: now } } : {}),
      createdAt: now, createdBy: actor.uid, updatedAt: now,
    };
    transaction.create(expenseRef, expenseData);
    transaction.create(claimRef, { workspaceId, expenseId, createdAt: now,
      ...(declared ? { cliCreationFingerprint: fingerprint,
        declaredSourceFingerprint: supplierPixSourceFingerprint(expenseData) } : {}) });
    return { expenseId, duplicate: false };
  });
}

function assessRateio(input: CliExpenseRateioInput, workspaceId: string, snapshot: FirebaseFirestore.DocumentSnapshot,
  centers: FirebaseFirestore.DocumentSnapshot[]) {
  const expense = snapshot.data();
  if (!expense || expense.workspaceId !== workspaceId || expense.unitId !== input.unitId
    || expense.provisionType !== "actual" || expense.status !== "pending"
    || expense.accountPlan !== input.accountPlanId || expense.referenceResultCenterId !== input.referenceResultCenterId
    || financialExpenseCompetenceMonth(expense) !== input.competenceMonth
    || Math.round(Number(expense.totalValue) * 100) !== input.totalCents
    || expense.sourceSettlement || expense.sourceSettlementReversal || expense.supplierPixInstallmentLock
    || expense.paidAt || expense.linkedBankTransactionId || expense.hasPersonAllocations === true
    || expense.competenceClosed === true || expense.periodStatus === "closed") {
    throw new CliExpenseConflict("A despesa não está aberta ou diverge da identificação confirmada.");
  }
  const next = rateioRows(input.apportionments, centers, workspaceId);
  const before = Array.isArray(expense.apportionments) ? expense.apportionments : [];
  const changed = expense.isApportioned !== true || expense.resultCenter != null || expense.resultCenterId != null
    || before.length !== next.length
    || next.some(row => !before.some(current => current.resultCenterId === row.resultCenterId
      && current.percentage === row.percentage && current.resultCenter === row.resultCenter));
  const preflightToken = hash({ input, workspaceId, next, changed, before, rateioVersionId: expense.rateioVersionId ?? null,
    directCenter: expense.resultCenterId ?? expense.resultCenter ?? null });
  return {
    expenseId: input.expenseId, preflightToken, changed, next, before,
    previousCenterId: expense.resultCenterId ?? expense.resultCenter ?? null,
  };
}

export async function preflightCliRateio(input: CliExpenseRateioInput, workspaceId: string) {
  const [expense, centers] = await Promise.all([
    financialDbAdmin.collection("expenses").doc(input.expenseId).get(),
    financialDbAdmin.getAll(...rateioReferences(input.apportionments)),
  ]);
  const { expenseId, preflightToken, changed, next } = assessRateio(input, workspaceId, expense, centers);
  return { expenseId, preflightToken, changed, apportionments: next };
}

export async function updateCliRateio(input: CliExpenseRateioInput, preflightToken: string, workspaceId: string, actor: { uid: string }) {
  const ref = financialDbAdmin.collection("expenses").doc(input.expenseId);
  return financialDbAdmin.runTransaction(async transaction => {
    const [expense, centers] = await Promise.all([transaction.get(ref), transaction.getAll(...rateioReferences(input.apportionments))]);
    const assessment = assessRateio(input, workspaceId, expense, centers);
    if (assessment.changed && assessment.preflightToken !== preflightToken) {
      throw new CliExpenseConflict("O rateio mudou desde a prévia. Confira a despesa novamente.");
    }
    if (assessment.changed) {
      const now = Timestamp.now();
      const rateioPatch = rateioFields(assessment.next, input.competenceMonth);
      const declared = expense.get("supplierIdentity.identityKind") === "operator_declared_person";
      if (declared) {
        const claimId = String(expense.get("cliBusinessClaimId") ?? "");
        const claim = claimId ? await transaction.get(financialDbAdmin.collection("expenseCliBusinessClaims").doc(claimId)) : null;
        if (!claim?.exists || claim.get("workspaceId") !== workspaceId || claim.get("expenseId") !== input.expenseId
          || claim.get("cliCreationFingerprint") !== expense.get("cliCreationFingerprint")
          || claim.get("declaredSourceFingerprint") !== supplierPixSourceFingerprint(expense.data())) {
          throw new CliExpenseConflict("A origem da despesa declarada diverge da reserva de criação.");
        }
        transaction.update(claim.ref, { declaredSourceFingerprint: supplierPixSourceFingerprint({ ...expense.data(), ...rateioPatch }), updatedAt: now });
      }
      transaction.update(ref, { ...rateioPatch, updatedAt: now, updatedBy: actor.uid });
      transaction.create(ref.collection("events").doc(), {
        type: "EXPENSE_RATEIO_UPDATED", at: now, actorId: actor.uid,
        previousCenterId: assessment.previousCenterId, before: assessment.before, after: assessment.next,
      });
    }
    return { expenseId: input.expenseId, changed: assessment.changed, apportionments: assessment.next };
  });
}
