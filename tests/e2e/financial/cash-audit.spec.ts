import { expect, test } from "@playwright/test";
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { createHash } from "node:crypto";
import { assertFirestoreEmulatorSafety } from "../../helpers/firestore-emulator-safety.mjs";
import { E2E_USER } from "../support/global-setup";

test("admin cadastra rotina suspensa, consulta períodos paginados e mantém exceção pendente", async ({ page }) => {
  test.setTimeout(300_000);
  const projectId = "demo-coala-e2e";
  assertFirestoreEmulatorSafety({ projectId });
  const app = getApps().find(item => item.name === "coala-cash-audit-e2e") ?? initializeApp({ projectId }, "coala-cash-audit-e2e");
  const db = getFirestore(app, "coala-financeiro");
  const stock = getFirestore(app, "coala");
  const runIds = Array.from({ length: 31 }, (_, index) => (index + 1).toString(16).padStart(64, "0"));
  const sourceId = "a".repeat(64);
  const newest = db.collection("cashAuditWindows").doc(runIds[0]);
  const configRef = db.collection("cashAuditConfigs").doc("coala");
  const closure = db.collection("cashClosures").doc("kiosk-e2e_2026-12-13");
  const movementId = "cash-audit-e2e-withdrawal";
  const provenSource = createHash("sha256").update(JSON.stringify(["cash_withdrawal", "coala", "kiosk-e2e", "kiosk-e2e", movementId])).digest("hex");
  const fingerprint = createHash("sha256").update(JSON.stringify([provenSource, closure.id, "operator-cash-e2e", 1234, "2026-12-13", "2026-12-13T12:00:00-03:00", "terminal-e2e", "cash"])).digest("hex");
  const accountDirect = db.collection("accounts").doc("cash-audit-e2e-direct");
  const accountStock = db.collection("accounts").doc("cash-audit-e2e-stock");
  const center = db.collection("resultCenters").doc("cash-audit-e2e-center");
  const sagaRef = db.collection("cashAuditSagas").doc(sourceId);
  const productRefs = Array.from({ length: 32 }, (_, index) => stock.collection("products").doc(`cash-audit-e2e-product-${String(index).padStart(2, "0")}`));
  const batch = db.batch();
  for (const [index, id] of runIds.entries()) batch.set(db.collection("cashAuditWindows").doc(id), {
    workspaceId: "coala", unitId: "kiosk-e2e", from: index === 0 ? "2026-12-01" : "2026-11-29", through: index === 0 ? "2026-12-16" : "2026-12-14",
    runDate: new Date(Date.UTC(2026, 11, 16 - index)).toISOString().slice(0, 10), status: "needs_review",
    scanId: "e2e-scan", pending: 1, pendingDays: 1, processed: 1, visits: 1, modelReservations: 2,
    reason: "MISSING_EVIDENCE", updatedAt: "2026-12-14T07:00:00.000Z",
  });
  batch.set(newest.collection("decisions").doc(sourceId), {
    sourceId, scanId: "e2e-scan", workspaceId: "coala", unitId: "kiosk-e2e", closureId: "kiosk-e2e_2026-12-13", day: "2026-12-13",
    state: "needs_review", reason: "MISSING_EVIDENCE", operatorId: "operator-cash-e2e", amountCents: 1234,
    originLiteral: "Compra informada no PDV", treatedName: "Fornecedor conferido", treatedDescription: "Nota conferida",
  });
  batch.set(db.collection("cashAuditPendingDays").doc("e2e-cash-pending"), {
    runId: runIds[0], workspaceId: "coala", unitId: "kiosk-e2e", day: "2026-12-13", reason: "MISSING_EVIDENCE",
    attempts: 1, nextRetryAt: "2026-12-15T07:00:00.000Z",
  });
  batch.set(closure, { workspaceId: "coala", kioskId: "kiosk-e2e", pdvFilialId: "kiosk-e2e", date: "2026-12-13", source: { unassignedMovementCount: 0 } });
  batch.set(closure.collection("lines").doc("cash"), { operatorId: "operator-cash-e2e", channel: "cash", metadata: { withdrawalCents: 1234, cashMovements: [{ id: movementId, identitySource: "provider", kind: "withdrawal", amountCents: 1234, date: "2026-12-13", occurredAt: "2026-12-13T12:00:00-03:00", operatorId: "operator-cash-e2e", terminalId: "terminal-e2e", paymentMethodId: "cash", pdvReason: "Compra comprovada", isCash: true, cancelled: false }] } });
  batch.set(db.collection("cashWithdrawalEvidence").doc(provenSource), { workspaceId: "coala", unitId: "kiosk-e2e", businessDate: "2026-12-13", source: { fingerprint } });
  batch.set(accountDirect, { name: "Despesa comprovada E2E", active: true, isGroup: false, dre_position: "despesas_operacionais", is_dre_account: true });
  batch.set(accountStock, { name: "Compra de insumos E2E", active: true, isGroup: false, parentId: "estoque_compras_insumos_v2", is_dre_account: false });
  batch.set(center, { name: "Centro exclusivo E2E", active: true, unitIds: ["kiosk-e2e"] });
  const stockBatch = stock.batch();
  for (const [index, ref] of productRefs.entries()) stockBatch.set(ref, { workspaceId: "coala", baseName: `Produto auditoria ${String(index).padStart(2, "0")}`, baseProductId: `base-${index}`, packageSize: 1, packageType: "cx", unit: "cx", operationalDestination: "stock", defaultCountingUnit: "package", isArchived: false });
  await batch.commit();
  await stockBatch.commit();
  try {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await page.getByLabel("E-mail", { exact: true }).fill(E2E_USER.email);
    await page.getByLabel("Senha", { exact: true }).fill(E2E_USER.password);
    await page.getByRole("button", { name: "Entrar no sistema" }).click();
    await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
    const initialWindows = page.waitForResponse(response => response.url().includes("/api/financial/cash-audit/windows?unitId=") && response.request().method() === "GET", { timeout: 90_000 });
    await page.goto("/dashboard/financial/cash-closures/fortnightly", { waitUntil: "domcontentloaded" });
    expect((await initialWindows).status()).toBe(200);
    await expect(page.getByRole("heading", { name: "Auditoria quinzenal" })).toBeVisible();
    await expect(page.getByLabel("Unidade", { exact: true }).locator('option[value="kiosk-e2e"]')).toHaveText("Quiosque E2E");
    await page.getByLabel("Unidade", { exact: true }).selectOption("kiosk-e2e");
    await expect(page.getByText("Nenhum período registrado nesta unidade.")).toHaveCount(0);
    const firstPeriod = page.getByRole("button", { name: "Abrir período de 01/12/2026 a 15/12/2026" });
    await expect(firstPeriod).toBeVisible();
    await expect(firstPeriod).toContainText("01/12/2026 a 15/12/2026");
    await expect(page.getByRole("button", { name: "Executar lote agora" })).toBeDisabled();
    await expect(page.getByText("A rotina ainda não foi configurada.", { exact: false })).toBeVisible();
    await page.getByRole("button", { name: "Preparar configuração" }).click();
    await expect(page.getByLabel("Rotina habilitada", { exact: true })).toBeDisabled();
    await page.getByLabel("Primeira execução da auditoria", { exact: true }).fill("2026-12-16");
    await expect(page.getByText("Período inicial coberto: 01/12/2026 a 15/12/2026.", { exact: false })).toBeVisible();
    await page.getByLabel("Quiosque E2E", { exact: true }).check();
    const initialSave = page.waitForResponse(response => response.url().endsWith("/api/financial/cash-audit/config") && response.request().method() === "PUT");
    await page.getByRole("button", { name: "Salvar configuração" }).click();
    expect((await initialSave).status()).toBe(200);
    expect((await configRef.get()).get("config.enabled")).toBe(false);
    expect((await configRef.get()).get("revision")).toBe(1);
    await page.getByRole("button", { name: "Adicionar regra" }).click();
    await page.getByLabel("Descrição da decisão", { exact: true }).fill("Despesa comprovada");
    await page.getByLabel("CNPJ do emissor", { exact: true }).fill("12345678000190");
    await page.getByLabel("Dia da sangria comprovada", { exact: true }).fill("2026-12-13");
    await expect(page.getByLabel("Sangria comprovada", { exact: true }).locator(`option[value="${provenSource}"]`)).toBeAttached();
    await page.getByLabel("Sangria comprovada", { exact: true }).selectOption(provenSource);
    await expect(page.getByLabel("Conta contábil", { exact: true }).locator(`option[value="${accountDirect.id}"]`)).toBeAttached();
    await page.getByLabel("Conta contábil", { exact: true }).selectOption(accountDirect.id);
    await expect(page.getByLabel("Centro de resultado exclusivo da unidade", { exact: true }).locator(`option[value="${center.id}"]`)).toBeAttached();
    await page.getByLabel("Centro de resultado exclusivo da unidade", { exact: true }).selectOption(center.id);
    await page.getByLabel("Referência da aprovação", { exact: true }).fill("Aprovação E2E direta");
    await page.getByRole("button", { name: "Guardar regra no rascunho" }).click();
    const directSave = page.waitForResponse(response => response.url().endsWith("/api/financial/cash-audit/config") && response.request().method() === "PUT");
    await page.getByRole("button", { name: "Salvar configuração" }).click();
    expect((await directSave).status()).toBe(200);
    expect((await configRef.get()).get("config.approvedRules").length).toBe(1);
    await page.getByRole("button", { name: "Adicionar regra" }).click();
    await page.getByLabel("Tipo de regra", { exact: true }).selectOption("stock_purchase");
    await page.getByLabel("Descrição da decisão", { exact: true }).fill("Compra comprovada para estoque");
    await page.getByLabel("CNPJ do emissor", { exact: true }).fill("12345678000190");
    await page.getByLabel("CNPJ do destinatário", { exact: true }).fill("98765432000110");
    await expect(page.getByLabel("Conta contábil", { exact: true }).locator(`option[value="${accountStock.id}"]`)).toBeAttached();
    await page.getByLabel("Conta contábil", { exact: true }).selectOption(accountStock.id);
    await expect(page.getByLabel("Centro de resultado exclusivo da unidade", { exact: true }).locator(`option[value="${center.id}"]`)).toBeAttached();
    await page.getByLabel("Centro de resultado exclusivo da unidade", { exact: true }).selectOption(center.id);
    await page.getByRole("button", { name: "Adicionar item da nota" }).click();
    await page.getByLabel("Texto exato do item na nota", { exact: true }).fill("Produto auditoria 31");
    await page.getByLabel("Unidade escrita na nota", { exact: true }).fill("cx");
    await page.getByLabel("Buscar produto existente", { exact: true }).fill("Produto auditoria");
    await page.getByRole("button", { name: "Buscar", exact: true }).click();
    await page.getByRole("button", { name: "Carregar mais produtos" }).click();
    await expect(page.getByLabel("Produto existente", { exact: true }).locator(`option[value="${productRefs[31].id}"]`)).toBeAttached();
    await page.getByLabel("Produto existente", { exact: true }).selectOption(productRefs[31].id);
    await page.getByLabel("Multiplicador da unidade da nota para a contagem", { exact: true }).fill("2");
    await page.getByLabel("Referência da aprovação", { exact: true }).fill("Aprovação E2E estoque");
    await page.getByRole("button", { name: "Guardar regra no rascunho" }).click();
    const stockSave = page.waitForResponse(response => response.url().endsWith("/api/financial/cash-audit/config") && response.request().method() === "PUT");
    await page.getByRole("button", { name: "Salvar configuração" }).click();
    expect((await stockSave).status()).toBe(200);
    expect((await configRef.get()).get("config.approvedRules").length).toBe(2);
    await page.getByLabel("Rotina habilitada", { exact: true }).check();
    const enableSave = page.waitForResponse(response => response.url().endsWith("/api/financial/cash-audit/config") && response.request().method() === "PUT");
    await page.getByRole("button", { name: "Salvar configuração" }).click();
    expect((await enableSave).status()).toBe(200);
    expect((await configRef.get()).get("config.enabled")).toBe(true);
    await expect(page.getByRole("button", { name: "Carregar mais períodos" })).toBeVisible();
    await page.getByRole("button", { name: "Carregar mais períodos" }).click();
    await expect(page.getByRole("button", { name: /Abrir período/ })).toHaveCount(31);
    await page.getByRole("button", { name: /Abrir período/ }).first().click();
    await expect(page.getByRole("heading", { name: "Dias pendentes" })).toBeVisible();
    await expect(page.getByText("Foto ou documento ausente", { exact: false }).first()).toBeVisible();
    await expect(page.getByText("Despesa: não registrada", { exact: false })).toBeVisible();
    await expect(page.getByText("R$ 12,34")).toBeVisible();
    await expect(page.getByText("Compra informada no PDV")).toBeVisible();
    await expect(page.getByText("Fornecedor conferido", { exact: false })).toBeVisible();
    await page.getByRole("dialog", { name: "Detalhe do período" }).getByRole("button", { name: "Fechar" }).click();
    await expect(page.getByRole("dialog", { name: "Detalhe do período" })).toHaveCount(0);
    await configRef.update({ revision: 5 });
    await page.getByLabel("Visitas por ciclo", { exact: true }).fill("1100");
    const staleSave = page.waitForResponse(response => response.url().endsWith("/api/financial/cash-audit/config") && response.request().method() === "PUT");
    await page.getByRole("button", { name: "Salvar configuração" }).click();
    expect((await staleSave).status()).toBe(409);
    await expect(page.getByRole("alert").filter({ hasText: "Os dados mudaram" })).toContainText("Os dados mudaram");
    expect((await configRef.get()).get("config.maxCycleVisits")).toBe(1000);
    await newest.collection("decisions").doc(sourceId).update({ state: "uncertain", reason: "COUNT_RECHECK_UNCERTAIN" });
    const refreshedWindows = page.waitForResponse(response => response.url().includes("/api/financial/cash-audit/windows?unitId=kiosk-e2e") && response.request().method() === "GET");
    await page.getByRole("button", { name: "Atualizar períodos" }).click();
    expect((await refreshedWindows).status()).toBe(200);
    await page.getByRole("button", { name: /Abrir período/ }).first().click();
    await expect(page.getByRole("dialog", { name: "Detalhe do período" })).toBeVisible();
    await expect(page.getByText("Entrada da contagem ainda não comprovada").first()).toBeVisible();
    let recheckBody: { expectedVersion: number; reason: string } | null = null;
    await sagaRef.set({ workspaceId: "coala", unitId: "kiosk-e2e", sourceId, status: "uncertain", reason: "COUNT_RECHECK_UNCERTAIN", version: 3, expenseId: "missing-purchase-e2e" });
    page.on("request", request => { if (request.url().endsWith(`/api/financial/cash-audit/sagas/${sourceId}`) && request.method() === "POST") recheckBody = request.postDataJSON(); });
    await page.getByRole("button", { name: "Rever prova da contagem" }).click();
    await expect(page.getByRole("heading", { name: "Revalidar prova da contagem" })).toBeVisible();
    await expect(page.getByRole("alert").filter({ hasText: "Os dados mudaram" })).toHaveCount(0);
    await page.getByLabel("Justificativa da rechecagem", { exact: true }).fill("Contagem corrigida pelo responsável");
    const deniedRecheck = page.waitForResponse(response => response.url().endsWith(`/api/financial/cash-audit/sagas/${sourceId}`) && response.request().method() === "POST");
    await page.getByRole("button", { name: "Revalidar prova" }).click();
    expect((await deniedRecheck).status()).toBe(409);
    await expect(page.getByRole("alert").filter({ hasText: "Os dados mudaram" })).toContainText("Os dados mudaram");
    expect(recheckBody).toEqual({ expectedVersion: 3, reason: "Contagem corrigida pelo responsável" });
    expect((await sagaRef.get()).get("status")).toBe("uncertain");
  } finally {
    const cleanup = db.batch();
    for (const id of runIds) cleanup.delete(db.collection("cashAuditWindows").doc(id));
    cleanup.delete(newest.collection("decisions").doc(sourceId));
    cleanup.delete(db.collection("cashAuditPendingDays").doc("e2e-cash-pending"));
    cleanup.delete(configRef);
    cleanup.delete(closure); cleanup.delete(closure.collection("lines").doc("cash"));
    cleanup.delete(db.collection("cashWithdrawalEvidence").doc(provenSource));
    cleanup.delete(accountDirect); cleanup.delete(accountStock); cleanup.delete(center);
    cleanup.delete(sagaRef);
    for (const revision of [1, 2, 3, 4]) cleanup.delete(db.collection("cashAuditConfigAuditLogs").doc(createHash("sha256").update(JSON.stringify(["coala", revision])).digest("hex")));
    await cleanup.commit();
    const stockCleanup = stock.batch(); for (const ref of productRefs) stockCleanup.delete(ref); await stockCleanup.commit();
  }
});

test("leitor consulta pendência e não recebe ações administrativas", async ({ page }) => {
  const projectId = "demo-coala-e2e";
  assertFirestoreEmulatorSafety({ projectId });
  const app = getApps().find(item => item.name === "coala-cash-audit-reader-e2e") ?? initializeApp({ projectId }, "coala-cash-audit-reader-e2e");
  const auth = getAuth(app);
  const main = getFirestore(app, "coala");
  const finance = getFirestore(app, "coala-financeiro");
  const uid = "e2e-cash-audit-reader";
  const email = "cash-audit-reader@coala.test";
  const profile = main.collection("profiles").doc("e2e-cash-audit-reader");
  const user = main.collection("users").doc(uid);
  const runId = "b".repeat(64);
  const run = finance.collection("cashAuditWindows").doc(runId);
  const readerSource = "c".repeat(64);
  const admin = (await main.collection("users").doc(E2E_USER.uid).get()).data()!;
  await auth.createUser({ uid, email, password: "coala-e2e-reader-2026", emailVerified: true });
  await auth.setCustomUserClaims(uid, { profileId: profile.id, isDefaultAdmin: false });
  await profile.set({ name: "Leitor de caixa E2E", isDefaultAdmin: false, permissions: { financial: { view: true, cashClosures: { view: true } } } });
  await user.set({ ...admin, email, username: "Leitor E2E", profileId: profile.id, assignedKioskIds: ["kiosk-e2e"] });
  await run.set({ workspaceId: "coala", unitId: "kiosk-e2e", from: "2026-12-01", through: "2026-12-16", runDate: "2026-12-16", scanId: "reader-scan", status: "needs_review", pending: 1, pendingDays: 1, processed: 1, visits: 1, modelReservations: 0, reason: "MISSING_EVIDENCE" });
  await run.collection("decisions").doc(readerSource).set({ workspaceId: "coala", unitId: "kiosk-e2e", closureId: "kiosk-e2e_2026-12-13", sourceId: readerSource, scanId: "reader-scan", day: "2026-12-13", state: "needs_review", reason: "MISSING_EVIDENCE", operatorId: "reader-operator", amountCents: 1234, originLiteral: "Texto original", treatedName: "Tratado", treatedDescription: "Descrição conferida", evidenceId: "reader-archive", evidenceSha256: "a".repeat(64) });
  try {
    await page.goto("/login", { waitUntil: "domcontentloaded" });
    await page.getByLabel("E-mail").fill(email);
    await page.getByLabel("Senha").fill("coala-e2e-reader-2026");
    await page.getByRole("button", { name: "Entrar no sistema" }).click();
    await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
    const initialWindows = page.waitForResponse(response => response.url().includes("/api/financial/cash-audit/windows?unitId=kiosk-e2e") && response.request().method() === "GET", { timeout: 90_000 });
    await page.goto("/dashboard/financial/cash-closures/fortnightly", { waitUntil: "domcontentloaded" });
    expect((await initialWindows).status()).toBe(200);
    await expect(page.getByText("Carregando auditoria…")).toHaveCount(0);
    await expect(page.getByLabel("Unidade", { exact: true }).locator('option[value="kiosk-e2e"]')).toHaveText("Quiosque E2E");
    await page.getByLabel("Unidade", { exact: true }).selectOption("kiosk-e2e");
    await expect(page.getByRole("button", { name: /Abrir período/ })).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Abrir período de 01/12/2026 a 15/12/2026" })).toContainText("01/12/2026 a 15/12/2026");
    await expect(page.getByRole("button", { name: "Executar lote agora" })).toHaveCount(0);
    await expect(page.getByRole("region", { name: "Configuração da auditoria" })).toHaveCount(0);
    await page.getByRole("button", { name: /Abrir período/ }).click();
    await expect(page.getByText("Documento: sem permissão para consultar", { exact: false })).toBeVisible();
    await expect(page.getByRole("button", { name: "Abrir arquivo autorizado" })).toHaveCount(0);
  } finally {
    await run.collection("decisions").doc(readerSource).delete(); await run.delete(); await user.delete(); await profile.delete(); await auth.deleteUser(uid);
  }
});
