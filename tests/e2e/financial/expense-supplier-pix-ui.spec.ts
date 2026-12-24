import { expect, test } from "@playwright/test";
import { getApps, initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore, Timestamp } from "firebase-admin/firestore";
import { E2E_USER } from "../support/global-setup";
import { assertFirestoreEmulatorSafety } from "../../helpers/firestore-emulator-safety.mjs";

test("registra a conferência do Pix sem protocolo e mantém o envio bloqueado", async ({ page }) => {
  test.setTimeout(420_000);
  const projectId = "demo-coala-e2e";
  assertFirestoreEmulatorSafety({ projectId });
  const app = getApps().find((candidate) => candidate.name === "supplier-pix-bank-check-e2e")
    ?? initializeApp({ projectId }, "supplier-pix-bank-check-e2e");
  const db = getFirestore(app, "coala-financeiro");
  const expense = db.collection("expenses").doc("supplier-pix-bank-check-e2e");
  const request = db.collection("bankPaymentRequests").doc(`expense_supplier_pix_${expense.id}`);
  const description = "Pix de teste sem protocolo";
  const at = new Date().toISOString();
  try {
    await expense.set({ workspaceId: "coala", unitId: "loja-e2e", status: "pending", paymentRequestId: request.id });
    await request.set({
      workspaceId: "coala", sourceType: "expense_supplier_pix", sourceId: expense.id, expenseId: expense.id,
      paymentRail: "pix", status: "failed", amount: 50, description,
      beneficiaryReference: { sourceType: "entity", sourceId: "pix-check-e2e" },
      beneficiarySnapshot: { name: "Fornecedor sintético", pixKeyMasked: "***" },
      createdAt: at, updatedAt: at, submissionStartedAt: at, submissionAttemptCount: 1,
      lastError: { code: "INTER_HTTP_503", safeMessage: "Serviço temporariamente indisponível.", occurredAt: at },
    });

    await page.goto("/login");
    await page.getByLabel("E-mail").fill(E2E_USER.email);
    await page.getByLabel("Senha").fill(E2E_USER.password);
    await page.getByRole("button", { name: "Entrar no sistema" }).click();
    await expect(page.getByRole("button", { name: "Entrar no sistema" })).toBeHidden();
    await page.goto("/dashboard/financial/expenses/authorizations", { waitUntil: "domcontentloaded" });
    await page.getByRole("button", { name: description }).click();
    const details = page.getByRole("dialog", { name: description });
    await details.getByRole("button", { name: "Registrar conferência no Inter" }).click();
    const confirmation = page.getByRole("alertdialog", { name: "Registrar conferência no Inter?" });
    await expect(confirmation).toContainText("O envio permanece bloqueado");
    await confirmation.getByRole("button", { name: "Registrar que não localizei o Pix" }).click();
    await expect(details.getByText("Conferência registrada em", { exact: false })).toBeVisible();
    await expect(details.getByRole("button", { name: /enviar ao Inter/i })).toHaveCount(0);
    const recorded = await request.get();
    expect(recorded.get("supplierPixBankCheck.outcome")).toBe("not_found_in_app");
    expect(recorded.get("submissionAttemptCount")).toBe(1);
    expect(recorded.get("status")).toBe("failed");
  } finally {
    await db.recursiveDelete(request);
    await expense.delete();
  }
});

test("despesa real prepara Pix separado da baixa manual e mostra erro seguro", async ({ page }) => {
  test.setTimeout(420_000);
  assertFirestoreEmulatorSafety({ projectId: "demo-coala-e2e" });
  const app = getApps().find((item) => item.name === "expense-supplier-pix-ui-e2e")
    ?? initializeApp({ projectId: "demo-coala-e2e" }, "expense-supplier-pix-ui-e2e");
  const db = getFirestore(app, "coala-financeiro");
  const financialUser = db.collection("users").doc(E2E_USER.uid);
  const previousFinancialUser = await financialUser.get();
  const expense = db.collection("expenses").doc("expense-supplier-pix-ui-e2e");
  const account = db.collection("accounts").doc("pix-ui-account-e2e");
  const now = new Date();
  const due = new Date(now.getFullYear(), now.getMonth(), Math.min(now.getDate() + 1, 27), 12);
  const competence = new Date(now.getFullYear(), now.getMonth(), 1, 12);
  let calls = 0;
  try {
    await financialUser.set({ active: true, permissions: { view: true, expenses: { view: true, edit: true, create: true, pay: true } } });
    await account.set({ name: "Serviços E2E", active: true, isGroup: false, group: "administrativo" });
    await expense.set({
      workspaceId: "coala", description: "Serviço Pix de teste E2E", supplier: "Pessoa fictícia E2E",
      supplierId: "pix-ui-entity-e2e", billingIdentity: { supplierTaxId: "52998224725" },
      unitId: "loja-e2e", accountPlan: "pix-ui-account-e2e", referenceResultCenterId: "loja-e2e",
      competenceDate: Timestamp.fromDate(competence), dueDate: Timestamp.fromDate(due),
      status: "pending", provisionType: "actual", paymentMethod: "single", totalValue: 50,
      installments: [{ number: 1, dueDate: Timestamp.fromDate(due), value: 50, status: "pending" }],
      createdAt: Timestamp.now(),
    });
    await page.route(`**/api/financial/expenses/${expense.id}/supplier-pix`, async (route) => {
      calls += 1;
      expect(route.request().postDataJSON()).toEqual({ supplierEntityId: "pix-ui-entity-e2e", amountCents: 5000 });
      await route.fulfill(calls === 1
        ? { status: 409, contentType: "application/json", body: JSON.stringify({ error: "Revise o perfil Pix do favorecido." }) }
        : { status: 200, contentType: "application/json", body: JSON.stringify({ request: { id: "demo-request", status: "awaiting_financial_authorization" } }) });
    });
    await page.goto("/login");
    await page.getByLabel("E-mail").fill(E2E_USER.email);
    await page.getByLabel("Senha").fill(E2E_USER.password);
    await page.getByRole("button", { name: "Entrar no sistema" }).click();
    await expect(page.getByRole("button", { name: "Entrar no sistema" })).toBeHidden();
    await page.goto(`/dashboard/financial/expenses?expense=${expense.id}&competence=all`);
    await page.getByRole("button", { name: "Registrar pagamento" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("button", { name: "Solicitar Pix de R$ 50,00" })).toBeVisible();
    await expect(dialog.getByText("A data acima vale apenas para a baixa manual", { exact: false })).toBeVisible();
    await dialog.screenshot({ path: ".ai-work/development-technology/2026-11-23-pix-favorecido/pay-expense-pix-e2e.png" });
    await dialog.getByRole("spinbutton", { name: "Juros" }).fill("1");
    await expect(dialog.getByRole("button", { name: "Solicitar Pix de R$ 50,00" })).toBeDisabled();
    await dialog.getByRole("spinbutton", { name: "Juros" }).fill("0");
    await dialog.getByRole("button", { name: "Solicitar Pix de R$ 50,00" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Revise o perfil Pix");
    await dialog.getByRole("button", { name: "Solicitar Pix de R$ 50,00" }).click();
    await expect(page.getByRole("button", { name: "Solicitar Pix de R$ 50,00" })).toBeHidden();
    expect(calls).toBe(2);
    expect((await expense.get()).get("status")).toBe("pending");
    await page.goto(`/dashboard/financial/expenses/new?edit=${expense.id}`);
    await expect(page.locator('[data-supplier-id="pix-ui-entity-e2e"]')).toBeVisible({ timeout: 60_000 });
    await page.locator('button[role="combobox"]').filter({ hasText: "Pessoa fictícia E2E" }).click();
    await page.getByPlaceholder("Buscar ou digitar...").fill("Fornecedor em texto livre");
    await expect(page.getByText("Texto livre não vincula um cadastro", { exact: false })).toBeVisible();
    await page.getByRole("navigation", { name: "Etapas do cadastro" }).getByRole("button", { name: /Revisão/ }).click();
    await page.getByRole("button", { name: "Atualizar despesa" }).click();
    await expect.poll(async () => (await expense.get()).get("supplierId")).toBeNull();
    const saved = (await expense.get()).data()!;
    expect(saved.billingIdentity.supplierTaxId).toBeNull();
    expect(saved.unitId).toBe("loja-e2e");
    expect(saved.supplier).toBe("Fornecedor em texto livre");

    await expense.update({
      supplierId: "pix-ui-entity-e2e", billingIdentity: { supplierTaxId: "52998224725" },
      netPayableValue: 45,
    });
    await page.goto(`/dashboard/financial/expenses?expense=${expense.id}&competence=all`);
    await page.getByRole("button", { name: "Registrar pagamento" }).click();
    await expect(page.getByRole("dialog").getByText("Pix indisponível: o valor líquido", { exact: false })).toContainText("R$ 45,00");
    await expect(page.getByRole("dialog").getByRole("button", { name: "Solicitar Pix de R$ 50,00" })).toHaveCount(0);
    expect(calls).toBe(2);
    expect((await expense.get()).get("status")).toBe("pending");

    await expense.update({ netPayableValue: 50, paymentRequestId: "active-request-e2e" });
    await page.goto(`/dashboard/financial/expenses?expense=${expense.id}&competence=all`);
    await page.getByRole("button", { name: "Registrar pagamento" }).click();
    const linkedDialog = page.getByRole("dialog");
    await linkedDialog.getByRole("spinbutton", { name: "Valor" }).fill("50");
    await expect(linkedDialog.getByRole("button", { name: "Confirmar pagamento manual" })).toBeDisabled();
    await expect(linkedDialog.getByText("Esta despesa tem uma solicitação bancária vinculada", { exact: false })).toBeVisible();
    await expect(linkedDialog.getByRole("button", { name: "Solicitar Pix de R$ 50,00" })).toHaveCount(0);
    await linkedDialog.screenshot({ path: ".ai-work/development-technology/2026-11-23-pix-favorecido/pay-expense-pix-linked-e2e.png" });
    expect((await expense.get()).get("status")).toBe("pending");

    await expense.update({
      paymentRequestId: FieldValue.delete(), netPayableValue: FieldValue.delete(),
      originModule: "financial_inbox", financialInboxMessageId: "synthetic-inbox-e2e",
      supplierId: "canonical-inbox-entity", billingIdentity: { supplierTaxId: null },
    });
    await page.goto(`/dashboard/financial/expenses/new?edit=${expense.id}`);
    await expect(page.getByText("Fornecedor e documento fiscal mantidos conforme a origem", { exact: false })).toBeVisible({ timeout: 60_000 });
    await expect(page.locator('button[role="combobox"]').filter({ hasText: "Fornecedor em texto livre" })).toBeDisabled();
    await page.getByRole("navigation", { name: "Etapas do cadastro" }).getByRole("button", { name: /Revisão/ }).click();
    await page.getByRole("button", { name: "Atualizar despesa" }).click();
    await expect(page.getByText("Despesa atualizada.")).toBeVisible();
    const protectedSaved = (await expense.get()).data()!;
    expect(protectedSaved.supplierId).toBe("canonical-inbox-entity");
    expect(protectedSaved.billingIdentity.supplierTaxId).toBeNull();

    await expense.update({
      financialInboxMessageId: FieldValue.delete(), originModule: "generated_receipt",
      generatedReceiptId: "synthetic-receipt-e2e",
      beneficiaryReference: { sourceType: "entity", sourceId: "canonical-inbox-entity" },
      netPayableValue: 45,
    });
    await page.goto(`/dashboard/financial/expenses?expense=${expense.id}&competence=all`);
    await page.getByRole("button", { name: "Registrar pagamento" }).click();
    const legacyDialog = page.getByRole("dialog");
    await expect(legacyDialog.getByRole("button", { name: "Solicitar Pix via Banco Inter" })).toBeDisabled();
    await expect(legacyDialog.getByText("Pix indisponível: o valor líquido", { exact: false })).toContainText("R$ 45,00");
    await expense.update({ netPayableValue: 50 });
    await page.goto(`/dashboard/financial/expenses?expense=${expense.id}&competence=all`);
    await page.getByRole("button", { name: "Registrar pagamento" }).click();
    const legacyEqualDialog = page.getByRole("dialog");
    await expect(legacyEqualDialog.getByRole("button", { name: "Solicitar Pix via Banco Inter" })).toBeEnabled();
    await legacyEqualDialog.getByRole("spinbutton", { name: "Juros" }).fill("1");
    await expect(legacyEqualDialog.getByRole("button", { name: "Solicitar Pix via Banco Inter" })).toBeDisabled();
  } finally {
    await Promise.all([expense.delete(), account.delete()]);
    if (previousFinancialUser.exists) await financialUser.set(previousFinancialUser.data()!);
    else await financialUser.delete();
  }
});

test("compra confirmada exige indicação explícita para Pix de outra entidade", async ({ page }) => {
  test.setTimeout(420_000);
  assertFirestoreEmulatorSafety({ projectId: "demo-coala-e2e" });
  const app = getApps().find(item => item.name === "expense-supplier-pix-ui-e2e")
    ?? initializeApp({ projectId: "demo-coala-e2e" }, "expense-supplier-pix-ui-e2e");
  const main = getFirestore(app, "coala");
  const financial = getFirestore(app, "coala-financeiro");
  const supplier = main.collection("entities").doc("pix-ui-purchase-supplier-e2e");
  const receiver = main.collection("entities").doc("pix-ui-purchase-receiver-e2e");
  const order = main.collection("purchase_orders").doc("pix-ui-purchase-order-e2e");
  const expense = financial.collection("expenses").doc("pix-ui-purchase-goods-e2e");
  const key = `35261111222333000181550010000000011000000012`;
  const now = new Date();
  const due = new Date(now.getFullYear(), now.getMonth(), 24, 12);
  const competence = new Date(now.getFullYear(), now.getMonth(), 1, 12);
  try {
    await Promise.all([
      supplier.set({ workspaceId: "coala", name: "Fornecedor Fictício E2E", type: "pessoa_juridica", document: "11222333000181", status: "active" }),
      receiver.set({ workspaceId: "coala", name: "Recebedora Fictícia E2E", type: "pessoa_fisica", document: "52998224725", status: "active" }),
      order.set({ workspaceId: "coala", status: "confirmed", supplierId: supplier.id, supplierName: "Fornecedor Fictício E2E",
        destinationKioskId: "loja-e2e", invoiceAccessKey: key, invoiceNumber: "1", fiscal: { number: "1", issuerCnpj: "11222333000181", totalCents: 5950 },
        linkedExpenseId: expense.id, totalEstimated: 79.5, deliveryFee: 20, freightPaymentMode: "separate", createdAt: now.toISOString() }),
      expense.set({ workspaceId: "coala", originModule: "purchasing", purchaseOrderId: order.id, purchaseExpenseRole: "goods",
        description: "Mercadoria fictícia E2E", supplier: "Fornecedor Fictício E2E", supplierId: supplier.id,
        billingIdentity: { supplierTaxId: "11222333000181" }, unitId: "loja-e2e", accountPlan: "pix-ui-account-e2e",
        referenceResultCenterId: "loja-e2e", competenceDate: Timestamp.fromDate(competence), dueDate: Timestamp.fromDate(due),
        status: "pending", provisionType: "actual", paymentMethod: "single", totalValue: 59.5, createdAt: Timestamp.now() }),
    ]);
    let sentBody: Record<string, unknown> | null = null;
    await page.route(`**/api/financial/expenses/${expense.id}/supplier-pix`, async route => {
      sentBody = route.request().postDataJSON();
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ request: { id: "synthetic-request" } }) });
    });
    await page.goto("/login");
    await page.getByLabel("E-mail").fill(E2E_USER.email);
    await page.getByLabel("Senha").fill(E2E_USER.password);
    await page.getByRole("button", { name: "Entrar no sistema" }).click();
    await expect(page.getByRole("button", { name: "Entrar no sistema" })).toBeHidden();
    await page.goto(`/dashboard/financial/expenses?expense=${expense.id}&competence=all`);
    await page.getByRole("button", { name: "Registrar pagamento" }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("Fornecedor da nota/compra", { exact: true })).toBeVisible();
    await expect(dialog.getByLabel("Quem recebe o Pix").locator(`option[value="${receiver.id}"]`)).toHaveCount(1);
    await dialog.getByLabel("Quem recebe o Pix").selectOption(receiver.id);
    await expect(dialog.getByText("NF 1", { exact: false })).toBeVisible();
    const prepare = dialog.getByRole("button", { name: "Solicitar Pix de R$ 59,50" });
    await expect(prepare).toBeDisabled();
    await dialog.getByLabel("Motivo da indicação").fill("Recebedora indicada expressamente para esta mercadoria fictícia.");
    await dialog.getByLabel("Evidência da NF").fill("NF fictícia número 1, chave fiscal sintética conferida no pedido.");
    await dialog.getByRole("checkbox").check();
    await expect(prepare).toBeEnabled();
    await dialog.screenshot({ path: ".ai-work/development-technology/2026-11-23-pix-favorecido/purchase-pix-indication-desktop.png" });
    await page.setViewportSize({ width: 390, height: 844 });
    await dialog.screenshot({ path: ".ai-work/development-technology/2026-11-23-pix-favorecido/purchase-pix-indication-mobile.png" });
    const scrollArea = dialog.locator(".overflow-y-auto");
    const scrollBefore = await scrollArea.evaluate(element => element.scrollTop);
    await scrollArea.hover();
    await page.mouse.wheel(0, 700);
    await expect.poll(() => scrollArea.evaluate(element => element.scrollTop)).toBeGreaterThan(scrollBefore);
    await expect(dialog.getByRole("checkbox")).toBeInViewport();
    await expect(dialog.getByRole("button", { name: "Cancelar" })).toBeInViewport();
    await expect(prepare).toBeInViewport();
    await dialog.screenshot({ path: ".ai-work/development-technology/2026-11-23-pix-favorecido/purchase-pix-indication-mobile-scrolled.png" });
    await prepare.click();
    await expect.poll(() => sentBody).toMatchObject({ supplierEntityId: receiver.id, amountCents: 5950,
      purchaseBeneficiaryIndication: { confirmed: true, invoiceAccessKey: key } });
    expect((await expense.get()).get("supplierId")).toBe(supplier.id);
  } finally {
    await Promise.all([supplier.delete(), receiver.delete(), order.delete(), expense.delete()]);
  }
});
