import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { deleteApp } from "firebase-admin/app";
import { getStorage } from "firebase-admin/storage";
import { registerHooks } from "node:module";
import { PDFDocument, StandardFonts } from "pdf-lib";

if (process.env.FIREBASE_PROJECT_ID !== "demo-coala-pepper"
  || !/^127\.0\.0\.1:\d{2,5}$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? "")
  || !/^127\.0\.0\.1:\d{2,5}$/.test(process.env.FIREBASE_STORAGE_EMULATOR_HOST ?? "")
  || process.env.STORAGE_EMULATOR_HOST && !/^http:\/\/127\.0\.0\.1:\d{2,5}$/.test(process.env.STORAGE_EMULATOR_HOST)
  || process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET !== "demo-coala-pepper.appspot.com"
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
const { pepperAmountDocument, pepperCase, pepperRuleFingerprint, pepperRulesSchema } = await import("../../src/features/financial/inbox/pepper-policy");
const { financialDateKey } = await import("../../src/features/financial/lib/financial-dates");
const { WORKSPACE_ID: workspaceId } = await import("../../src/lib/workspace");
const { answerPepperReview, listPepperReviews, openPepperAllocationReview, openPepperAmountReview, readPepperAmountDocument, verifyPepperDocumentComposition } = await import("../../src/features/financial/inbox/pepper-review.server");
const { classifyFinancialEmail, normalizedBankSlipLine } = await import("../../src/features/financial/inbox/parser");
const { chooseProvisionSuggestion } = await import("../../src/features/financial/inbox/provision-suggestions");
const { itemizedPepperFixedAmountMatches } = await import("../../src/features/financial/inbox/pepper-amount-review.server");
const { approvePepperAmountReview } = await import("../../src/features/financial/inbox/pepper-review-approval.server");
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
async function syntheticPdf(lines: string[]) {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const page = pdf.addPage();
  lines.forEach((line, index) => page.drawText(line, { x: 20, y: 750 - index * 20, font, size: 10 }));
  return Buffer.from(await pdf.save());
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
  provider: "resend", senderDomain: "example.com", senderAuthentication: { status: "pass", method: "dmarc", authenticatedDomain: "example.com", source: "resend" },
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
let rejectDocumentAnalysis = false;
let documentHistory: unknown;
let ocrFixture: Record<string, unknown> | null = null;
let beforeDocumentReply: (() => Promise<unknown>) | null = null;
globalThis.fetch = async (url, options) => {
  if (String(url) === "https://api.openai.com/v1/files") {
    assert.ok(ocrFixture && options?.body instanceof FormData);
    assert.ok((options.body.get("file") as File).size);
    return Response.json({ id: "test-only-scan" });
  }
  if (String(url) === "https://api.openai.com/v1/files/test-only-scan") {
    assert.equal(options?.method, "DELETE");
    return Response.json({ deleted: true });
  }
  if (String(url) !== "https://api.openai.com/v1/responses") return fetchOriginal(url, options);
  const { model, input } = JSON.parse(String(options?.body));
  if (model === "gpt-6.3-astra") {
    if (Array.isArray(input)) {
      assert.ok(ocrFixture);
      assert.deepEqual(input[0].content[0], { type: "input_file", file_id: "test-only-scan" });
      return Response.json({ output_text: JSON.stringify(ocrFixture) });
    }
    const data = JSON.parse(input);
    documentHistory = data.history;
    if (beforeDocumentReply) await beforeDocumentReply();
    assert.deepEqual(Object.keys(data).sort(), ["billedCents", "competence", "demonstrative", "history"]);
    return Response.json({ status: "completed", model, output: [{ type: "message", content: [{
      type: "output_text", text: JSON.stringify({ status: "review", lines: rejectDocumentAnalysis
        ? [{ label: "COND", cents: 55_000 }, { label: "ENERG", cents: 97_110 }]
        : data.demonstrative, historicalComparison: data.history.map(({ competence }: { competence: string }) => ({ competence, layout: "separate" })) }),
    }] }] });
  }
  modelCalls++;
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
  const prepared = await resumePepperReview(second.id);
  assert.deepEqual(prepared, { status: "prepared", paymentRequestId: (await source.get()).get("paymentRequestId") });
  assert.equal(await resumePepperReview(second.id).then(result => result.status), "pending");
  assert.equal(modelCalls, 3);
  const execution = await financialDbAdmin.collection("financialSystemState").doc(`pepper-inbox_${second.id}`).get();
  assert.deepEqual(execution.get("confirmedSteps"), ["expense_registered", "allocation_registered", "expense_linked", "order_prepared"]);
  const actualOrder = await financialDbAdmin.collection("bankPaymentRequests").doc(execution.get("orderId")).get();
  const expense = await financialDbAdmin.collection("expenses").doc(actualOrder.get("expenseId")).get();
  assert.deepEqual((expense.get("apportionments") as { percentage: number }[]).map(row => row.percentage), [30, 70]);
  assert.equal(actualOrder.get("status"), "awaiting_financial_authorization");
  assert.equal(actualOrder.get("interRequestId"), undefined);
  assert.equal((await runPepperInbox(now)).agentCalls, 0);

  // The second lookup is simulated. Neither an existing entry nor a failed lookup can adopt or send an order.
  const operatorOnMobile = { uid: "demo-finance", name: "Operador de teste", workspaceId };
  await source.update({ rawSha256: createHash("sha256").update("eml sintetico").digest("hex") });
  await authorizePaymentRequest(actualOrder.id, operatorOnMobile);
  const versionedOrder = await actualOrder.ref.get();
  const originalCheck = versionedOrder.get("duplicateCheck");
  const originalAttempts = versionedOrder.get("submissionAttemptCount");
  for (const found of [true, false]) {
    const before = await actualOrder.ref.get();
    let checked = false;
    await assert.rejects(submitPaymentRequest(actualOrder.id, operatorOnMobile, undefined, undefined, {
      requireClearMobileBoleto: true,
      versionCheck: {
        expected: mobilePaymentVersion({ ...before.data(), id: before.id } as import("../../src/features/financial/payment-requests/types").BankPaymentRequest),
        fingerprint: mobilePaymentVersion,
      },
      lookupBoletoAtInter: async (code, strict) => {
        assert.equal(code, before.get("barcodeSnapshot.code"));
        assert.equal(strict, true);
        checked = true;
        if (!found) throw new Error("consulta inconclusiva simulada");
        return [{ codigoTransacao: "existing-demo", statusPagamento: "AGENDADO", valorNominal: before.get("amount"),
          cpfCnpjBeneficiario: before.get("barcodeSnapshot.beneficiaryDocument") }];
      },
    }), found ? /já tem um pagamento/ : /consulta final ao Inter/);
    assert.equal(checked, true);
    const restored = await actualOrder.ref.get();
    assert.equal(restored.get("status"), "ready_to_submit");
    assert.equal(restored.get("interRequestId"), undefined);
    assert.equal(restored.get("submissionAttemptCount"), originalAttempts);
    assert.deepEqual(restored.get("duplicateCheck"), originalCheck);
  }
  const mobileBlocked = await actualOrder.ref.collection("events")
    .where("type", "==", "MOBILE_BOLETO_BANK_CHECK_BLOCKED_BEFORE_SUBMISSION").get();
  assert.equal(mobileBlocked.size, 2);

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
  assert.equal(itemizedPepperFixedAmountMatches("Condomínio: R$ 600,00", "Condomínio", 60_000), true);
  assert.equal(itemizedPepperFixedAmountMatches("Condomínio e energia - total 600,00", "Condomínio", 60_000), false);
  assert.equal(itemizedPepperFixedAmountMatches("Condomínio desconto 600,00", "Condomínio", 60_000), false);
  assert.equal(itemizedPepperFixedAmountMatches("Condomínio (-) 600,00", "Condomínio", 60_000), false);
  const nextDue = financialDateKey(new Date(now.getTime() + 50 * 86_400_000))!;
  const futureMonth = nextDue.slice(0, 7);
  const plannedCents = 144_527;
  const billedCents = 152_110;
  const fixedCents = 55_000;
  const varianceIdentity = { supplierTaxId: supplierCnpj, customerAccount: null, serviceNumbers: [] };
  await Promise.all([
    financialDbAdmin.collection("accounts").doc("energy_account").set({ workspaceId, name: "Energia", active: true, isGroup: false }),
    financialDbAdmin.collection("accounts").doc("condo_account").set({ workspaceId, name: "Condomínio", active: true, isGroup: false }),
    financialDbAdmin.collection("accounts").doc("propaganda_account").set({ name: "Publicidade", active: true, isGroup: false }),
  ]);
  for (const suffix of ["monthly", "recurring", "document_components"]) {
    const changeFuture = suffix === "recurring";
    const documentComponents = suffix === "document_components";
    const seriesKey = `synthetic-condominium:${suffix}`;
    const amountBarcode = syntheticBoleto(billedCents, changeFuture ? "4" : documentComponents ? "5" : "3");
    const varianceId = `pepper_variance_${suffix}`;
    const documentPath = `financial-inbox/${workspaceId}/${varianceId}/attachments/test.pdf`;
    const noticeId = `variance_notice_${suffix}`;
    const noticePath = `financial-inbox/${workspaceId}/${noticeId}/attachments/test-notice.pdf`;
    const pdfBytes = await syntheticPdf([
      "Demonstrativo de condomínio e energia elétrica", "Quiosque Sintético A12", `Vencimento: ${due.split("-").reverse().join("/")}`,
      "Valor do documento: R$ 1.521,10",
      ...(documentComponents ? ["COND. 500,00 ENERG. 971,10", "TAXA FPP 50,00"] : ["Condomínio: 550,00; Energia: 971,10"]),
      "Beneficiário CNPJ: 11.222.333/0001-81", amountBarcode,
    ]);
    const noticeBytes = await syntheticPdf(["Comunicado de reajuste de teste"]);
    const sha = (file: Buffer) => createHash("sha256").update(file).digest("hex");
    const bucket = getStorage(adminApp).bucket("demo-coala-pepper.appspot.com");
    const [amountRule] = pepperRulesSchema.parse([{ ...forecastRule, customerAccount: null,
      maxAmountCents: 170_000, amountReview: { seriesKey, fixedAccountPlanId: "condo_account",
        variableAccountPlanId: "energy_account", maxDifferenceCents: 10_000,
        identityAnchor: { kind: "unit_on_document", text: "Quiosque Sintetico A12" },
        ...(changeFuture ? { fixedChangeEvidence: { reference: "AVISO-01", competence: futureMonth,
          fixedCents: 60_000, messageId: noticeId, fileId: "notice", sha256: sha(noticeBytes) } } : {}) } }]);
    const current = financialDbAdmin.collection("expenses").doc(`variance_current_${suffix}`);
    const currentObligation = financialDbAdmin.collection("financialObligations").doc(changeFuture
      ? `variance_current_obligation_${suffix}` : `obl_${current.id}`);
    const future = financialDbAdmin.collection("expenses").doc(`variance_future_${suffix}`);
    const futureObligation = financialDbAdmin.collection("financialObligations").doc(`variance_obligation_${suffix}`);
    const closed = financialDbAdmin.collection("expenses").doc(`variance_closed_${suffix}`);
    const amounts = (month: string, date: string, total: number) => ({
      workspaceId, unitId: "demo_unit", supplier: "Fornecedor de teste", referenceResultCenterId: "demo_center",
      totalValue: total / 100, accountPlan: "demo_account", billingIdentity: varianceIdentity,
      provisionSeriesKey: seriesKey, provisionType: "forecast", status: "provisioned", description: "Condomínio e energia de teste",
      provisionCompetence: month, competenceMonth: month, dueDate: date, hasAccountAllocations: true,
      accountAllocations: [{ accountPlanId: "condo_account", accountPlanName: "Condomínio", amount: fixedCents / 100 },
        { accountPlanId: "energy_account", accountPlanName: "Energia", amount: (total - fixedCents) / 100 }],
      installments: [{ number: 1, status: "provisioned", value: total / 100 }],
    });
    const hints = { documentText: "Demonstrativo de condomínio e energia elétrica\nQuiosque Sintético A12", supplierName: "Fornecedor de teste",
      supplierTaxId: supplierCnpj, competence, dueDate: due, amountCents: billedCents, barcode: amountBarcode,
      customerAccount: null, contractNumber: null, serviceType: null, serviceNumbers: [] };
    const { classification } = classifyFinancialEmail({ subject: "Demonstrativo de condomínio e energia", documentHints: [hints] });
    assert.equal(classification.documentType, "utility_bill");
    const currentForecast = { ...amounts(competence, due, plannedCents), obligationId: currentObligation.id };
    const suggestion = chooseProvisionSuggestion(classification, [{ ...currentForecast, id: current.id,
      billingIdentity: { ...varianceIdentity, serviceType: null, contractNumber: null } }]);
    assert.equal(suggestion.status, "suggested");
    const toReview = {
      ...forecastMessage, id: varianceId, classification,
      attachments: [{ ...forecastMessage.attachments[0], contentType: "application/pdf", size: pdfBytes.length,
        storagePath: documentPath, sha256: sha(pdfBytes), extractionStatus: changeFuture || documentComponents ? "ocr_extracted" : "extracted",
        extractedHints: changeFuture || documentComponents ? hints : null }],
      provisionSuggestion: suggestion,
    } as unknown as typeof forecastMessage;
    await Promise.all([
      current.set(currentForecast), ...(changeFuture ? [currentObligation.set({
        workspaceId, unitId: "demo_unit", seriesKey, competenceKey: competence, forecastExpenseId: current.id, status: "OPEN",
        summary: { forecastAmountCents: plannedCents, actualAmountCents: null, paymentEvidenceStatus: "NONE" },
      })] : []),
      future.set({ ...amounts(futureMonth, nextDue, 135_000), obligationId: futureObligation.id }),
      futureObligation.set({ workspaceId, unitId: "demo_unit", seriesKey, competenceKey: futureMonth, forecastExpenseId: future.id, status: "OPEN",
        summary: { forecastAmountCents: 135_000, actualAmountCents: null, paymentEvidenceStatus: "NONE" } }),
      closed.set({ ...amounts(futureMonth, nextDue, 135_000), periodStatus: "closed" }),
      settings.update({ pepperPreparationRules: [amountRule], pepperExecutionEnabled: false }),
      financialDbAdmin.collection("financialInboxMessages").doc(toReview.id).set(toReview),
      bucket.file(documentPath).save(pdfBytes, { resumable: false, contentType: "application/pdf" }),
      ...(changeFuture ? [bucket.file(noticePath).save(noticeBytes, { resumable: false, contentType: "application/pdf" }),
        financialDbAdmin.collection("financialInboxMessages").doc(noticeId).set({ workspaceId, unitId: "demo_unit",
          attachments: [{ id: "notice", storagePath: noticePath, contentType: "application/pdf", archiveStatus: "stored",
            size: noticeBytes.length, sha256: sha(noticeBytes) }] })] : []),
    ]);
    const simulation = await runPepperInbox(now);
    assert.equal(simulation.results.find(item => item.inboxId === toReview.id)?.reason, "amount_confirmation_required");
    assert.equal((await settings.collection("pepperReviews").doc(toReview.id).get()).exists, false);
    let activeRules = [amountRule];
    if (changeFuture) {
      await settings.update({ pepperExecutionEnabled: true });
    } else {
      const expected = { provisionId: current.id, documentSha256: sha(pdfBytes) };
      const approvalInput = { ...amountRule, maxAmountCents: billedCents };
      const yesterday = financialDateKey(new Date(now.getTime() - 86_400_000))!;
      const [expiredRule] = pepperRulesSchema.parse([{ ...approvalInput, id: `charge-${toReview.id}`,
        validFrom: yesterday, validUntil: yesterday, inboxApproval: { messageId: toReview.id, ...expected } }]);
      const expiredRules = [expiredRule, ...Array.from({ length: 29 }, (_, index) => ({
        ...expiredRule, id: `expired_${index}`, inboxApproval: { ...expiredRule.inboxApproval!, messageId: `past_${index}` },
      }))];
      await settings.update({ pepperPreparationRules: expiredRules });
      assert.equal(pepperCase(toReview, today, [expiredRule, amountRule])?.rule?.id, amountRule.id);
      await assert.rejects(approvePepperAmountReview(workspaceId, "demo-finance", toReview.id,
        { ...expected, documentSha256: "b".repeat(64) }, approvalInput), /identidade da cobrança/);
      await current.update({ obligationId: "missing_noncanonical_obligation" });
      await assert.rejects(approvePepperAmountReview(workspaceId, "demo-finance", toReview.id, expected, approvalInput), /provisão e suas parcelas/);
      await current.update({ obligationId: currentObligation.id });
      const strayLink = financialDbAdmin.collection("obligationPaymentLinks").doc("legacy_orphan_payment_link");
      await strayLink.set({ obligationId: currentObligation.id });
      await assert.rejects(approvePepperAmountReview(workspaceId, "demo-finance", toReview.id, expected, approvalInput), /provisão e suas parcelas/);
      await strayLink.delete();
      if (!documentComponents) {
        const result = { status: "open", id: toReview.id };
        assert.deepEqual(await approvePepperAmountReview(workspaceId, "demo-finance", toReview.id, expected, approvalInput), result);
        assert.equal((await currentObligation.get()).exists, false);
        assert.deepEqual(await approvePepperAmountReview(workspaceId, "demo-finance", toReview.id, expected, approvalInput), result);
        const [approvedRule] = pepperRulesSchema.parse((await settings.get()).get("pepperPreparationRules"));
        const fingerprint = pepperRuleFingerprint(approvedRule);
        const approval = settings.collection("events").doc(`pepper-approval_${fingerprint}`);
        const firstProof = await approval.get();
        assert.ok(firstProof.exists);
        await settings.update({ pepperPreparationRules: [] });
        assert.deepEqual(await approvePepperAmountReview(workspaceId, "demo-finance", toReview.id, expected, approvalInput), result);
        assert.equal((await approval.get()).get("at"), firstProof.get("at"));
        assert.equal((await settings.collection("events").where("ruleFingerprint", "==", fingerprint).get()).size, 1);

        const legacyApproval = settings.collection("events").doc();
        const originalTimestamp = `${today}T00:00:00.000Z`;
        const legacySetup = financialDbAdmin.batch();
        legacySetup.delete(approval);
        legacySetup.create(legacyApproval, { ...firstProof.data(), at: originalTimestamp });
        legacySetup.delete(financialDbAdmin.collection("integrationState").doc(`pepper-rule-versions_${workspaceId}`)
          .collection("versions").doc(fingerprint));
        legacySetup.update(settings, { pepperPreparationRules: [] });
        await legacySetup.commit();
        assert.deepEqual(await approvePepperAmountReview(workspaceId, "demo-finance", toReview.id, expected, approvalInput), result);
        const proofs = await settings.collection("events").where("ruleFingerprint", "==", fingerprint).get();
        assert.deepEqual(proofs.docs.map(proof => [proof.id, proof.get("at")]), [[legacyApproval.id, originalTimestamp]]);
      } else {
        await assert.rejects(approvePepperAmountReview(workspaceId, "demo-finance", toReview.id, expected, approvalInput), /leitura das vias/);
        const [oldRule] = pepperRulesSchema.parse([{ ...approvalInput, id: `charge-${toReview.id}`,
          approvedBy: "demo-finance", inboxApproval: { messageId: toReview.id, ...expected } }]);
        const reviewRef = settings.collection("pepperReviews").doc(toReview.id);
        await Promise.all([
          settings.update({ pepperPreparationRules: [oldRule, ...expiredRules.slice(1)] }),
          reviewRef.set({ status: "open", version: 1, workspaceId, unitId: "demo_unit",
            ruleFingerprint: pepperRuleFingerprint(oldRule), pendingField: "amount",
            messageUpdatedAt: toReview.updatedAt, documentSha256: expected.documentSha256 }),
        ]);
        const existing = await reviewRef.get();
        const previousMonth = financialDateKey(new Date(now.getTime() - 35 * 86_400_000))!.slice(0, 7);
        const oldForecast = financialDbAdmin.collection("expenses").doc("document_components_prior_forecast");
        const oldExpense = financialDbAdmin.collection("expenses").doc("document_components_prior_expense");
        await Promise.all([
          oldForecast.set({ workspaceId, unitId: "demo_unit", referenceResultCenterId: "demo_center", status: "reconciled", provisionSeriesKey: seriesKey,
            provisionCompetence: previousMonth, replacedByExpenseId: oldExpense.id }),
          oldExpense.set({ workspaceId, unitId: null, resultCenterId: "demo_center", status: "paid", reconciledProvisionId: oldForecast.id, accountAllocations: [
            { accountPlanId: "condo_account", amount: 500 }, { accountPlanId: "energy_account", amount: 917.98 },
            { accountPlanId: "propaganda_account", amount: 50 },
          ] }),
        ]);
        toReview.attachments[0]!.extractedHints = {
          ...hints, documentText: hints.documentText + "\nCOND. 500,00 ENERG. 971,10; TAXA FPP 50,00",
        };
        await financialDbAdmin.collection("financialInboxMessages").doc(toReview.id).update({ attachments: toReview.attachments });
        const revisedInput = { ...approvalInput, amountReview: { ...approvalInput.amountReview,
          documentComponents: { fixedAliases: ["COND"], variableAliases: ["ENERG"], additional: [
            { label: "Fundo de Propaganda", aliases: ["TAXA FPP"], cents: 5000, accountPlanId: "propaganda_account" },
          ] },
        } };
        const scanned = await syntheticPdf([]);
        const scanPath = `financial-inbox/${workspaceId}/${varianceId}/attachments/scanned.pdf`;
        const scanFile = bucket.file(scanPath);
        await scanFile.save(scanned, { contentType: "application/pdf" });
        const archive = pepperAmountDocument(toReview);
        assert.ok(archive);
        const alternate = { storagePath: scanPath, sha256: sha(scanned), text: archive.text };
        const sourcedRule = { ...amountRule, amountReview: revisedInput.amountReview };
        const ocrInput = { ...hints, documentText: toReview.attachments[0]!.extractedHints!.documentText, confidence: "high" };
        try {
          ocrFixture = { ...ocrInput, documentText: ocrInput.documentText.replace("TAXA FPP 50,00", "TAXA FPP 51,00") };
          assert.equal(await verifyPepperDocumentComposition(toReview, { ...archive, equivalents: [alternate] },
            sourcedRule, billedCents), null);
          ocrFixture = ocrInput;
          assert.deepEqual(await verifyPepperDocumentComposition(toReview, { ...archive, equivalents: [alternate] },
            sourcedRule, billedCents), [archive.sha256, alternate.sha256]);
          assert.equal(await verifyPepperDocumentComposition(toReview, {
            ...archive, equivalents: [{ ...alternate, sha256: "a".repeat(64) }],
          }, sourcedRule, billedCents), null);
        } finally {
          ocrFixture = null;
          await scanFile.delete();
        }
        await assert.rejects(approvePepperAmountReview(workspaceId, "demo-finance", toReview.id,
          { ...expected, replaceOpenReviewVersion: existing.get("version") },
          { ...revisedInput, amountReview: { ...revisedInput.amountReview, seriesKey: "outra-serie" } }), /A provisão/);
        assert.equal(documentHistory, undefined);
        await oldExpense.update({ unitId: "another_unit" });
        await assert.rejects(approvePepperAmountReview(workspaceId, "demo-finance", toReview.id,
          { ...expected, replaceOpenReviewVersion: existing.get("version") }, revisedInput), /não confirmou todas as rubricas/);
        assert.equal(documentHistory, undefined);
        await oldExpense.update({ unitId: null });
        const goodAllocations = (await oldExpense.get()).get("accountAllocations");
        await oldExpense.update({ accountAllocations: [{ accountPlanId: "condo_account", amount: 550 },
          { accountPlanId: "energy_account", amount: 917.98 }, { accountPlanId: "propaganda_account", amount: null }] });
        await assert.rejects(approvePepperAmountReview(workspaceId, "demo-finance", toReview.id,
          { ...expected, replaceOpenReviewVersion: existing.get("version") }, revisedInput), /não confirmou todas as rubricas/);
        assert.equal(documentHistory, undefined);
        await oldExpense.update({ accountAllocations: goodAllocations });
        beforeDocumentReply = () => oldExpense.update({ reviewedAt: new Date().toISOString() });
        try {
          await assert.rejects(approvePepperAmountReview(workspaceId, "demo-finance", toReview.id,
            { ...expected, replaceOpenReviewVersion: existing.get("version") }, revisedInput), /histórico usado pela Pepper mudou/);
          assert.equal((await reviewRef.get()).get("version"), existing.get("version"));
        } finally {
          beforeDocumentReply = null;
        }
        rejectDocumentAnalysis = true;
        await assert.rejects(approvePepperAmountReview(workspaceId, "demo-finance", toReview.id,
          { ...expected, replaceOpenReviewVersion: existing.get("version") }, revisedInput), /não confirmou todas as rubricas/);
        assert.equal((await reviewRef.get()).get("version"), existing.get("version"));
        rejectDocumentAnalysis = false;
        assert.deepEqual(await approvePepperAmountReview(workspaceId, "demo-finance", toReview.id,
          { ...expected, replaceOpenReviewVersion: existing.get("version") }, revisedInput),
        { status: "open", id: toReview.id, documentaryModel: "gpt-6.3-astra" });
        assert.deepEqual(documentHistory, [{ competence: previousMonth, centsByRubric: [50_000, 91_798, 5000] }]);
        assert.equal((await reviewRef.get()).get("version"), existing.get("version") + 1);
        await assert.rejects(answerPepperReview(operator, toReview.id, {
          version: existing.get("version"), fixedCents: 55_000, variableCents: 97_110, identityEvidence: "unit_on_document",
        }), /A pendência mudou/);
      }
      const configured = await settings.get();
      assert.equal(configured.get("pepperExecutionEnabled"), false);
      activeRules = pepperRulesSchema.parse(configured.get("pepperPreparationRules"));
      assert.equal(activeRules.length, 1);
      const scopedRule = activeRules.find(item => item.inboxApproval?.messageId === toReview.id);
      assert.ok(scopedRule);
      assert.equal(pepperCase({ ...toReview, id: "other_charge" }, today, [scopedRule])?.rule ?? null, null);
      assert.equal(pepperCase({ ...toReview, provisionSuggestion: { ...suggestion, provisionExpenseId: "other_forecast" } },
        today, activeRules), null);
      const approvals = await settings.collection("events").where("type", "==", "PEPPER_INBOX_AMOUNT_RULE_APPROVED").get();
      const thisCharge = approvals.docs.filter(item => item.get("messageId") === toReview.id);
      assert.equal(thisCharge.length, 1);
      assert.ok(thisCharge.some(item => item.get("expiredRuleFingerprints").length === (documentComponents ? 29 : 30)));
      const old = financialDbAdmin.batch();
      for (let index = 0; index < 50; index++) {
        old.set(settings.collection("pepperReviews").doc(`archived_${index}`), { status: "open", workspaceId });
      }
      await old.commit();
    }
    const candidate = pepperCase(toReview, today, activeRules);
    assert.ok(candidate?.rule);
    await assert.rejects(executePepperInbox(toReview, candidate, today), /PEPPER_AMOUNT_CONFIRMATION_REQUIRED/);
    await runPepperInbox(now);
    const first = await openPepperAmountReview(toReview, candidate, today);
    assert.ok(first?.amount);
    assert.equal(first.amount.future.length, changeFuture ? 1 : 0);
    assert.equal((await listPepperReviews(operator)).some(item => item.id === toReview.id), false);
    assert.equal(Boolean((await listPepperReviews(operator, true)).find(item => item.id === toReview.id)?.amount), !documentComponents);
    const shown = (await listPepperReviews(operator, true, true)).find(item => item.id === toReview.id)?.amount;
    assert.ok(shown);
    if (documentComponents) {
      assert.deepEqual(shown.documentComponents?.map(item => item.cents), [50_000, 97_110, 5000]);
      assert.equal(first.amount.documentBreakdown?.decision, "review");
    } else if (!changeFuture) {
      assert.deepEqual(shown.documentComponents?.map(item => item.cents), [55_000, 97_110]);
    }
    if (!changeFuture) assert.equal(shown.current.fixedCents + shown.current.variableCents, plannedCents);
    if (!changeFuture) {
      const cleanup = financialDbAdmin.batch();
      for (let index = 0; index < 50; index++) cleanup.delete(settings.collection("pepperReviews").doc(`archived_${index}`));
      await cleanup.commit();
    }
    assert.equal(await readPepperAmountDocument({ ...operator, workspace_id: "another_workspace" }, toReview.id, first.version), null);
    assert.equal(await readPepperAmountDocument(operator, toReview.id, first.version + 1), null);
    assert.deepEqual(await readPepperAmountDocument(operator, toReview.id, first.version), pdfBytes);
    const restrictedOperator = { ...operator, isDefaultAdmin: false, userDoc: { unitAccessScope: "selected", unitAccessUnitIds: ["demo_unit"] },
      permissions: { app: { pepperReviews: { respond: true } }, financial: { view: true, inbox: { view: true, link: true },
        expenses: { view: true, edit: true, create: true }, paymentRequests: { view: true, create: true } } } } as typeof operator;
    assert.deepEqual(await readPepperAmountDocument(restrictedOperator, toReview.id, first.version), pdfBytes);
    assert.equal(await readPepperAmountDocument({ ...restrictedOperator,
      userDoc: { ...restrictedOperator.userDoc, unitAccessUnitIds: ["other_unit"] } }, toReview.id, first.version), null);
    const input = { version: first.version, fixedCents: changeFuture ? 60_000 : documentComponents ? 50_000 : fixedCents,
      variableCents: changeFuture ? 92_110 : 97_110, identityEvidence: "unit_on_document" as const,
      ...(documentComponents ? { documentComponentsConfirmed: true as const } : {}),
      ...(changeFuture ? { futureFrom: futureMonth, futureEvidence: "contract_or_notice" as const, futureEvidenceReference: "AVISO-01" } : {}) };
    await assert.rejects(answerPepperReview(operator, toReview.id, { ...input, fixedCents: 1 }), /Confira a composição/);
    await assert.rejects(answerPepperReview(operator, toReview.id, { ...input, identityEvidence: null }), /Confira a composição/);
    if (documentComponents) await assert.rejects(answerPepperReview(operator, toReview.id, {
      ...input, documentComponentsConfirmed: undefined,
    }), /Confira a composição/);
    if (!changeFuture) {
      await assert.rejects(answerPepperReview(operator, toReview.id, {
        ...input, fixedCents: input.fixedCents + 1, variableCents: input.variableCents - 1,
      }), /Confira a composição/);
      await assert.rejects(answerPepperReview(operator, toReview.id, {
        ...input, fixedCents: 60_000, variableCents: 92_110,
        futureFrom: futureMonth, futureEvidence: "itemized_bill",
      }), /Confira a composição/);
    }
    await bucket.file(documentPath).delete();
    await assert.rejects(answerPepperReview(operator, toReview.id, input), /boleto arquivado está indisponível/);
    await bucket.file(documentPath).save(pdfBytes, { resumable: false, contentType: "application/pdf" });
    if (changeFuture) {
      await assert.rejects(answerPepperReview(operator, toReview.id, { ...input, futureEvidenceReference: "NAO-EXISTE" }), /documento aprovados/);
      await assert.rejects(answerPepperReview(operator, toReview.id, { ...input, futureEvidence: "itemized_bill", futureEvidenceReference: null }), /não comprova o valor/);
      const paid = financialDbAdmin.collection("payments").doc("variance_detached_payment");
      await paid.set({ obligationId: currentObligation.id, status: "REPORTED" });
      await assert.rejects(answerPepperReview(operator, toReview.id, input), /As provisões mudaram/);
      await paid.delete();
      await currentObligation.update({ status: "PAID" });
      await assert.rejects(answerPepperReview(operator, toReview.id, input), /As provisões mudaram/);
      await currentObligation.update({ status: "OPEN", unitId: "different_unit" });
      await assert.rejects(answerPepperReview(operator, toReview.id, input), /As provisões mudaram/);
      await currentObligation.update({ unitId: "demo_unit" });
      const scopedObligation = (await currentObligation.get()).data()!;
      await currentObligation.delete();
      await assert.rejects(answerPepperReview(operator, toReview.id, input), /As provisões mudaram/);
      await currentObligation.set(scopedObligation);
      await future.update({ notes: "Revisão concorrente" });
      await assert.rejects(answerPepperReview(operator, toReview.id, input), /As provisões mudaram/);
      const newReview = await openPepperAmountReview(toReview, candidate, today);
      assert.equal(newReview?.version, first.version + 1);
      input.version = newReview!.version;
    }
    await answerPepperReview(operator, toReview.id, input);
    if (!changeFuture) assert.equal((await currentObligation.get()).exists, false);
    if (changeFuture) {
      let pausedAfterLink = false;
      const sourceRef = financialDbAdmin.collection("financialInboxMessages").doc(toReview.id);
      financialDbAdmin.runTransaction = async (fn, options) => {
        if (!pausedAfterLink && (await sourceRef.get()).get("pepperLinkedCheckpoint")) {
          pausedAfterLink = true;
          await settings.update({ pepperExecutionEnabled: false });
        }
        return runTransaction(fn, options);
      };
      try {
        await assert.rejects(resumePepperReview(toReview.id), /PEPPER_REVIEW_REQUIRED/);
      } finally {
        financialDbAdmin.runTransaction = originalRunTransaction;
      }
      assert.equal((await future.get()).get("totalValue"), 1400);
      await settings.update({ pepperExecutionEnabled: true });
    }
    const prepared = await resumePepperReview(toReview.id);
    const preparedSource = await financialDbAdmin.collection("financialInboxMessages").doc(toReview.id).get();
    assert.deepEqual(prepared, { status: "prepared", paymentRequestId: preparedSource.get("paymentRequestId") });
    assert.equal((await current.get()).get("status"), "reconciled");
    const actual = await financialDbAdmin.collection("expenses").doc(`inbox_${toReview.id}`).get();
    if (!changeFuture) {
      const obligation = await currentObligation.get();
      assert.equal(obligation.get("forecastExpenseId"), current.id);
      assert.equal(obligation.get("actualExpenseId"), actual.id);
      assert.equal(obligation.get("summary.forecastAmountCents"), plannedCents);
    }
    assert.equal(actual.get("totalValue"), billedCents / 100);
    assert.deepEqual((actual.get("accountAllocations") as { amount: number }[]).map(row => row.amount),
      [input.fixedCents / 100, input.variableCents / 100, ...(documentComponents ? [50] : [])]);
    const newFuture = await future.get();
    assert.equal(newFuture.get("totalValue"), changeFuture ? 1400 : 1350);
    assert.equal(newFuture.get("accountAllocations")[1].amount, 800);
    assert.equal((await futureObligation.get()).get("summary.forecastAmountCents"), changeFuture ? 140_000 : 135_000);
    assert.equal((await closed.get()).get("totalValue"), 1350);
    await runPepperInbox(now);
    const orders = await financialDbAdmin.collection("bankPaymentRequests").where("expenseId", "==", actual.id).get();
    assert.equal(orders.size, 1);
    assert.equal(orders.docs[0].get("status"), "awaiting_financial_authorization");
    assert.equal(orders.docs[0].get("interRequestId"), undefined);
    if (!changeFuture) {
      const notices = settings.collection("pepperNotices");
      await Promise.all([
        notices.doc("synthetic_individual").set({ pending: true, pendingIndividual: true, unitId: "demo_unit" }),
        notices.doc("synthetic_general").set({ pending: true, unitId: "demo_unit" }),
      ]);
      await retryPepperNotices(true);
      assert.equal((await notices.doc("synthetic_individual").get()).get("pending"), false);
      assert.equal((await notices.doc("synthetic_general").get()).get("pending"), true);
    }
  }
  console.log("Emulador: revisão de condomínio e energia, confirmação versionada, ajuste mensal e reajuste da série em aberto.");
  console.log("Emulador: concorrência, rateio versionado, retomada, conciliação, avisos sem bloqueio e ordem alterada bloqueada antes do banco.");
} finally {
  globalThis.fetch = fetchOriginal;
  if (keyOriginal === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = keyOriginal;
  await deleteApp(adminApp);
  hook.deregister();
}
