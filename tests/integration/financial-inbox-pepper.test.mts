import assert from "node:assert/strict";
import { deleteApp } from "firebase-admin/app";
import { registerHooks } from "node:module";

if (process.env.FIREBASE_PROJECT_ID !== "demo-coala-pepper"
  || !/^127\.0\.0\.1:\d{2,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? "")
  || process.env.FIREBASE_SERVICE_ACCOUNT || process.env.FIREBASE_SERVICE_ACCOUNT_PATH
  || process.env.DP_FIREBASE_PRIVATE_KEY) throw new Error("Este ensaio requer somente o emulador demo-coala-pepper.");

// Resolve the server-only marker as Next does on the server without changing React's export conditions.
const hook = registerHooks({
  resolve(specifier, context, next) {
    return next(specifier, specifier === "server-only"
      ? { ...context, conditions: [...context.conditions, "react-server"] } : context);
  },
});
const { adminApp, dbAdmin } = await import("../../src/lib/firebase-admin");
const { financialDbAdmin } = await import("../../src/lib/firebase-financial-admin");
const { executePepperInbox, retryPepperNotices } = await import("../../src/features/financial/inbox/pepper-execution.server");
const { runPepperInbox, resumePepperReview } = await import("../../src/features/financial/inbox/pepper-job.server");
const { pepperCase, pepperRulesSchema } = await import("../../src/features/financial/inbox/pepper-policy");
const { financialDateKey } = await import("../../src/features/financial/lib/financial-dates");
const { WORKSPACE_ID: workspaceId } = await import("../../src/lib/workspace");
const { answerPepperReview, openPepperAllocationReview } = await import("../../src/features/financial/inbox/pepper-review.server");
const { normalizedBankSlipLine } = await import("../../src/features/financial/inbox/parser");
const { authorizePaymentRequest, submitPaymentRequest } = await import("../../src/features/financial/payment-requests/service.server");
const { mobilePaymentVersion } = await import("../../src/features/financial/payment-requests/mobile-actions.server");
const now = new Date();
const today = financialDateKey(now)!;
const due = financialDateKey(new Date(now.getTime() + 14 * 86_400_000))!;
const competence = today.slice(0, 7);
const barcode = "10491158171700010004400014406375415900000146798";
const id = "pepper_demo_charge";
const expenseId = "pepper_demo_expense";
const payerCnpj = "00000000000191";
const supplierCnpj = "11222333000181";
function syntheticBoleto(amountCents: number, referenceDigit: string) {
  const withoutDigit = `10491590${String(amountCents).padStart(10, "0")}${referenceDigit.repeat(25)}`;
  let sum = 0, weight = 2;
  for (const digit of [...withoutDigit].reverse()) {
    sum += Number(digit) * weight;
    weight = weight === 9 ? 2 : weight + 1;
  }
  const remainder = 11 - sum % 11;
  const check = [0, 10, 11].includes(remainder) ? 1 : remainder;
  const line = normalizedBankSlipLine(withoutDigit.slice(0, 4) + check + withoutDigit.slice(4));
  assert.ok(line);
  return line;
}
const [rule] = pepperRulesSchema.parse([{
  id: "pepper-demo-rule", unitId: "demo_unit", supplierEntityId: "demo_supplier", senderDomain: "example.com",
  supplierCnpj, customerAccount: "123456", payer: { entityId: "demo_payer", cnpj: payerCnpj, legalName: "Pagador de teste" },
  accountPlanId: "demo_account", description: "Cobrança sintética", schedulePayment: "due_date",
  referenceResultCenterId: "demo_center", apportionments: [], operations: ["prepare_linked"],
  maxAmountCents: 150000, validFrom: today, validUntil: due, approvedBy: "demo-finance",
}]);
const message = {
  id, workspaceId, status: "linked", updatedAt: now.toISOString(), receivedAt: now.toISOString(), subject: "Cobrança sintética",
  linkedExpenseId: expenseId, linkedExpenseInstallmentNumber: 1,
  provider: "resend", senderDomain: "example.com", senderAuthentication: { status: "pass" },
  classification: { documentType: "charge", financeLikely: true, amountCents: 146798, barcode, competence,
    dueDate: due, billingIdentity: { supplierTaxId: supplierCnpj, customerAccount: "123456" } },
  attachments: [{ archiveStatus: "stored", sha256: "d".repeat(64), extractedHints: { barcode, amountCents: 146798,
    dueDate: due, supplierTaxId: supplierCnpj, customerAccount: "123456" } }],
  resolution: { status: "identified", kind: "new_charge", targetType: "expense", targetId: expenseId },
} as unknown as import("../../src/features/financial/inbox/types").FinancialInboxMessage;

const fetchOriginal = globalThis.fetch;
const keyOriginal = process.env.OPENAI_API_KEY;
process.env.OPENAI_API_KEY = "test-only";
let modelCalls = 0;
globalThis.fetch = async (url, options) => {
  if (String(url) !== "https://api.openai.com/v1/responses") return fetchOriginal(url, options);
  modelCalls++;
  const { input } = JSON.parse(String(options?.body));
  const { actionSupportedByEvidence } = JSON.parse(input);
  return Response.json({
    status: "completed", model: "pepper-test-model", output: [
      { type: "message", content: [{ type: "output_text", text: JSON.stringify({ decision: actionSupportedByEvidence }) }] },
    ],
  });
};

try {
  await Promise.all([
    dbAdmin.collection("entities").doc("demo_supplier").set({ workspaceId, cnpj: supplierCnpj, name: "Fornecedor de teste" }),
    dbAdmin.collection("entities").doc("demo_payer").set({ workspaceId, cnpj: payerCnpj, name: "Pagador de teste" }),
    financialDbAdmin.collection("financialInboxSettings").doc(workspaceId).set({ pepperPreparationRules: [rule], pepperExecutionEnabled: false }),
    financialDbAdmin.collection("financialInboxMessages").doc(id).set(message),
    financialDbAdmin.collection("expenses").doc(expenseId).set({
      workspaceId, unitId: "demo_unit", supplierId: "demo_supplier", accountPlan: "demo_account",
      referenceResultCenterId: "demo_center", competenceMonth: competence, dueDate: due, totalValue: 1467.98,
      status: "pending", installments: [{ number: 1, status: "pending", value: 1467.98 }],
    }),
  ]);
  const candidate = pepperCase(message, today, [rule]);
  assert.ok(candidate);
  await assert.rejects(executePepperInbox(message, candidate, today), /PEPPER_EXECUTION_DISABLED/);
  assert.equal((await runPepperInbox(now)).results[0]?.outcome, "would_execute");
  assert.equal((await runPepperInbox(now)).agentCalls, 0);
  assert.equal(modelCalls, 1);
  assert.equal((await financialDbAdmin.collection("bankPaymentRequests").limit(2).get()).size, 0);

  await financialDbAdmin.collection("financialInboxSettings").doc(workspaceId).update({ pepperExecutionEnabled: true });
  const attempts = await Promise.allSettled([executePepperInbox(message, candidate, today), executePepperInbox(message, candidate, today)]);
  const successes = attempts.flatMap(item => item.status === "fulfilled" ? [item.value] : []);
  assert.equal(successes.length, 1);
  const [result] = successes;
  assert.deepEqual(result.confirmedSteps, ["order_prepared"]);
  const order = await financialDbAdmin.collection("bankPaymentRequests").doc(result.orderId).get();
  assert.equal(order.get("status"), "awaiting_financial_authorization");
  assert.equal(order.get("expenseId"), expenseId);
  assert.equal(order.get("legalEntitySnapshot.cnpj"), payerCnpj);
  assert.equal(order.get("interRequestId"), undefined);
  await assert.rejects(executePepperInbox(message, candidate, today), /PEPPER_REVIEW_REQUIRED/);
  assert.equal((await financialDbAdmin.collection("bankPaymentRequests").limit(2).get()).size, 1);

  const amountCents = 120_000;
  const secondBarcode = syntheticBoleto(amountCents, "5");
  const second = {
    ...message, id: "pepper_demo_allocation", status: "suggestion_available",
    linkedExpenseId: null, linkedExpenseInstallmentNumber: null,
    classification: { ...message.classification, amountCents, barcode: secondBarcode },
    attachments: [{ ...message.attachments[0], extractedHints: { ...message.attachments[0].extractedHints!, amountCents, barcode: secondBarcode } }],
    resolution: { ...message.resolution!, status: "pending", targetId: null },
    existingExpenseSuggestion: { status: "not_found" }, provisionSuggestion: { status: "not_found" },
    creationSuggestion: { status: "suggested", missingFields: [] },
  } as unknown as import("../../src/features/financial/inbox/types").FinancialInboxMessage;
  const [allocationRule] = pepperRulesSchema.parse([{
    ...rule, operations: ["create_expense"], allocationReviewCenterIds: ["demo_center", "other_center"],
  }]);
  await Promise.all([
    financialDbAdmin.collection("financialInboxSettings").doc(workspaceId).update({ pepperPreparationRules: [allocationRule] }),
    financialDbAdmin.collection("financialInboxMessages").doc(second.id).set(second),
    dbAdmin.collection("kiosks").doc("demo_unit").set({ workspaceId, active: true, name: "Unidade de teste" }),
    financialDbAdmin.collection("accounts").doc("demo_account").set({ workspaceId, active: true, isGroup: false }),
    financialDbAdmin.collection("resultCenters").doc("demo_center").set({ workspaceId, active: true, name: "Centro A" }),
    financialDbAdmin.collection("resultCenters").doc("other_center").set({ workspaceId, active: true, name: "Centro B" }),
  ]);
  const proposed = pepperCase(second, today, [allocationRule]);
  assert.ok(proposed?.rule);
  await assert.rejects(executePepperInbox(second, proposed, today), /PEPPER_ALLOCATION_REQUIRED/);
  const initiallyOpen = await openPepperAllocationReview(second, proposed);
  assert.equal(initiallyOpen?.status, "open");
  const changedRule = { ...allocationRule, description: "Classificação alterada" };
  const settings = financialDbAdmin.collection("financialInboxSettings").doc(workspaceId);
  await settings.update({ pepperPreparationRules: [changedRule] });
  const changed = await openPepperAllocationReview(second, pepperCase(second, today, [changedRule])!);
  assert.ok(changed && changed.version === initiallyOpen!.version + 1);
  await settings.update({ pepperPreparationRules: [allocationRule] });
  const review = await openPepperAllocationReview(second, proposed);
  assert.equal(review?.status, "open");
  const operator = {
    workspace_id: workspaceId, decoded: { uid: "demo-operator" }, isDefaultAdmin: true, userDoc: {},
  } as unknown as import("../../src/lib/auth-server").ServerUserContext;
  const answer = { version: review!.version, apportionments: [
    { resultCenterId: "demo_center", percentageBasisPoints: 3000 },
    { resultCenterId: "other_center", percentageBasisPoints: 7000 },
  ] };
  await assert.rejects(answerPepperReview(operator, second.id, { ...answer, version: initiallyOpen!.version }), /A pendência mudou/);
  await assert.rejects(answerPepperReview(operator, second.id, { ...answer, version: 0 }), /A pendência mudou/);
  await answerPepperReview(operator, second.id, answer);

  const source = financialDbAdmin.collection("financialInboxMessages").doc(second.id);
  const originalRunTransaction = financialDbAdmin.runTransaction;
  const runTransaction = originalRunTransaction.bind(financialDbAdmin) as typeof originalRunTransaction;
  let pausedBetweenLinkAndPreparation = false;
  financialDbAdmin.runTransaction = async (fn, options) => {
    if (!pausedBetweenLinkAndPreparation && (await source.get()).get("pepperLinkedCheckpoint")) {
      pausedBetweenLinkAndPreparation = true;
      await settings.update({ pepperExecutionEnabled: false });
    }
    return runTransaction(fn, options);
  };
  try {
    await assert.rejects(resumePepperReview(second.id), /PEPPER_REVIEW_REQUIRED/);
  } finally {
    financialDbAdmin.runTransaction = originalRunTransaction;
  }
  assert.ok(pausedBetweenLinkAndPreparation);
  const linked = await source.get();
  assert.equal(linked.get("status"), "linked");
  assert.ok(!linked.get("paymentRequestId"));
  assert.equal((await financialDbAdmin.collection("bankPaymentRequests").limit(3).get()).size, 1);
  await settings.update({ pepperExecutionEnabled: true });
  assert.deepEqual(await resumePepperReview(second.id), { status: "prepared" });
  assert.equal(modelCalls, 3);
  const execution = await financialDbAdmin.collection("financialSystemState").doc(`pepper-inbox_${second.id}`).get();
  assert.deepEqual(execution.get("confirmedSteps"), ["expense_registered", "allocation_registered", "expense_linked", "order_prepared"]);
  const actualOrder = await financialDbAdmin.collection("bankPaymentRequests").doc(execution.get("orderId")).get();
  const expense = await financialDbAdmin.collection("expenses").doc(actualOrder.get("expenseId")).get();
  assert.deepEqual((expense.get("apportionments") as { percentage: number }[]).map(row => row.percentage), [30, 70]);
  assert.equal(actualOrder.get("status"), "awaiting_financial_authorization");
  assert.equal(actualOrder.get("interRequestId"), undefined);
  assert.equal((await runPepperInbox(now)).agentCalls, 0);

  const forecastCents = 110_000;
  const forecastBarcode = syntheticBoleto(forecastCents, "6");
  const provisionId = "pepper_demo_forecast";
  const billingIdentity = { supplierTaxId: supplierCnpj, customerAccount: "123456", serviceNumbers: [] };
  const forecastMessage = {
    ...second, id: "pepper_demo_forecast_inbox",
    classification: { ...second.classification, supplierName: "Fornecedor de teste", amountCents: forecastCents, barcode: forecastBarcode, billingIdentity },
    attachments: [{ ...second.attachments[0], extractedHints: { ...second.attachments[0].extractedHints!,
      amountCents: forecastCents, barcode: forecastBarcode } }],
    provisionSuggestion: { status: "suggested", confidence: "high",
      provisionExpenseId: provisionId, provisionedAmountCents: forecastCents, billingIdentity },
  } as unknown as import("../../src/features/financial/inbox/types").FinancialInboxMessage;
  const [forecastRule] = pepperRulesSchema.parse([{ ...rule, operations: ["reconcile_forecast"] }]);
  const provision = financialDbAdmin.collection("expenses").doc(provisionId);
  await Promise.all([
    settings.update({ pepperPreparationRules: [forecastRule] }),
    financialDbAdmin.collection("financialInboxMessages").doc(forecastMessage.id).set(forecastMessage),
    provision.set({
      workspaceId, unitId: "demo_unit", supplierId: "demo_supplier", supplier: "Fornecedor de teste",
      accountPlan: "demo_account", referenceResultCenterId: "demo_center", provisionType: "forecast",
      provisionCompetence: competence, competenceMonth: competence, dueDate: due, totalValue: forecastCents / 100,
      status: "provisioned", billingIdentity, description: "Cobrança sintética",
      installments: [{ number: 1, status: "provisioned", value: forecastCents / 100 }],
    }),
  ]);
  const forecastCase = pepperCase(forecastMessage, today, [forecastRule]);
  assert.ok(forecastCase?.rule);
  const reconciled = await executePepperInbox(forecastMessage, forecastCase, today);
  assert.deepEqual(reconciled.confirmedSteps, ["forecast_reconciled", "expense_linked", "order_prepared"]);
  const savedForecast = await provision.get();
  assert.equal(savedForecast.get("status"), "reconciled");
  const forecastOrder = await financialDbAdmin.collection("bankPaymentRequests").doc(reconciled.orderId).get();
  assert.equal(forecastOrder.get("expenseId"), savedForecast.get("replacedByExpenseId"));
  const forecastExpense = await financialDbAdmin.collection("expenses").doc(forecastOrder.get("expenseId")).get();
  assert.equal(forecastExpense.get("unitId"), "demo_unit");
  assert.equal(forecastExpense.get("supplierId"), "demo_supplier");
  assert.equal(forecastOrder.get("status"), "awaiting_financial_authorization");
  assert.equal(forecastOrder.get("interRequestId"), undefined);

  await Promise.all([
    dbAdmin.collection("profiles").doc("demo_finance").set({
      workspaceId, permissions: { financial: { view: true, paymentRequests: { view: true, authorize: true } } },
    }),
    dbAdmin.collection("users").doc("demo_recipient").set({
      workspaceId, isActive: true, profileId: "demo_finance", unitAccessScope: "selected", unitAccessUnitIds: ["demo_unit"],
    }),
    settings.update({ pepperInterRecipientUid: "demo_recipient", pepperInterRecipientVersion: 1 }),
  ]);
  const notices = settings.collection("pepperNotices");
  const otherWorkspace = financialDbAdmin.collection("financialInboxSettings").doc("other_workspace").collection("pepperNotices");
  const foreignNotice = otherWorkspace.doc("00_foreign_notice");
  const batch = financialDbAdmin.batch();
  for (const id of [order.id, actualOrder.id]) batch.update(notices.doc(id), { pending: false });
  batch.set(foreignNotice, { unitId: "other_unit", pending: true });
  for (let index = 0; index < 10; index++) {
    const id = `00_blocked_notice_${index}`;
    batch.set(financialDbAdmin.collection("bankPaymentRequests").doc(id), { workspaceId, status: "awaiting_financial_authorization" });
    batch.set(notices.doc(id), { unitId: "other_unit", pending: true });
  }
  const allowedNotice = notices.doc(forecastOrder.id);
  await batch.commit();
  await retryPepperNotices();
  assert.equal((await allowedNotice.get()).get("pending"), true);
  await retryPepperNotices();
  assert.equal((await allowedNotice.get()).get("pending"), false);
  assert.equal((await foreignNotice.get()).get("pending"), true);
  const delivered = await dbAdmin.collection("userNotifications").where("sourceEventId", "==", `pepper-inter:${forecastOrder.id}`).get();
  assert.equal(delivered.size, 1);
  assert.equal(delivered.docs[0].get("ownerUid"), "demo_recipient");

  const mobilePayment = financialDbAdmin.collection("bankPaymentRequests").doc("aso_demo_version_check");
  const mobileActor = { uid: "demo-operator", name: "Operador de teste", workspaceId };
  let bankCalls = 0;
  const bankStub = async () => {
    bankCalls++;
    throw new Error("O banco de teste não deve ser acionado.");
  };
  for (const status of ["awaiting_financial_authorization", "ready_to_submit"]) {
    const orderData = { sourceType: "aso", sourceId: "demo-aso", workspaceId, amount: 65, paymentRail: "pix", status };
    await mobilePayment.set(orderData);
    const versionCheck = {
      expected: mobilePaymentVersion({ ...orderData, id: mobilePayment.id } as import("../../src/features/financial/payment-requests/types").BankPaymentRequest),
      fingerprint: mobilePaymentVersion,
    };
    let changed = false;
    financialDbAdmin.runTransaction = async (fn, options) => {
      if (!changed) {
        changed = true;
        await mobilePayment.update({ requestedSettlementAmount: 66 });
      }
      return runTransaction(fn, options);
    };
    try {
      const result = status === "ready_to_submit"
        ? submitPaymentRequest(mobilePayment.id, mobileActor, undefined, bankStub, { versionCheck })
        : authorizePaymentRequest(mobilePayment.id, mobileActor, bankStub, versionCheck);
      await assert.rejects(result, /A solicitação mudou depois da conferência/);
    } finally {
      financialDbAdmin.runTransaction = originalRunTransaction;
    }
    assert.ok(changed);
    assert.equal((await mobilePayment.get()).get("status"), status);
  }
  assert.equal(bankCalls, 0);
  console.log("Emulador: concorrência, rateio versionado, retomada, conciliação, avisos sem bloqueio e ordem alterada bloqueada antes do banco.");
} finally {
  globalThis.fetch = fetchOriginal;
  if (keyOriginal === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = keyOriginal;
  await deleteApp(adminApp);
  hook.deregister();
}
