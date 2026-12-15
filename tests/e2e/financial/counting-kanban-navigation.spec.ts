import { expect, test, type Page } from "@playwright/test";
import { getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";

import { E2E_USER } from "../support/global-setup";
import { assertFirestoreEmulatorSafety } from "../../helpers/firestore-emulator-safety.mjs";
import { countCapabilities, countUnit, demoCountSession } from "../../helpers/deposit-count-ui-fixture";
import type { CashCountingSession } from "../../../src/features/financial/cash-counting-sessions/types";
import type { CashDepositBatch } from "../../../src/features/financial/cash-deposits/types";

const HUB = "/dashboard/financial/cash-counting-sessions";
const flowHref = (id: string) => `${HUB}?aba=depositos&sessionId=${id}`;
type Scenario = { session: CashCountingSession; batches: CashDepositBatch[]; incompleteGlobal?: boolean };
type HarnessOptions = {
  finishSessionId?: string;
  failingSessionIds?: Set<string>;
  pendingSession?: { id: string; wait: Promise<void> };
};

function scenario(sequence: number, name: string, status: CashCountingSession["status"], batchStatuses: CashDepositBatch["status"][] = []): Scenario {
  const now = new Date().toISOString(), id = `00000000-0000-4000-8000-${String(sequence).padStart(12, "0")}`;
  const batches = batchStatuses.map((batchStatus, index): CashDepositBatch => ({
    id: `${id}-bag-${index}`, workspaceId: "coala", kioskId: countUnit.id, kioskName: name, kioskIds: [countUnit.id], kioskNames: [name],
    sourceScope: "counting_session", countingSessionId: id, countingSessionBagId: `${id}-bag-${index}`, sequence: index + 1, status: batchStatus,
    denominations: [{ valueCents: 10000, kind: "note", quantity: 1, totalCents: 10000 }], reservedCoinDenominations: [],
    maxCents: 500000, grossTotalCents: 10000, totalCents: 10000, coinHoldCents: 0, coinPreparedAt: null, coinPreparedBy: null,
    assembledAt: now, assembledBy: "demo", remainingCapacityCents: 490000, periodStartDate: now.slice(0, 10), periodEndDate: now.slice(0, 10),
    closureIds: [], dates: [now.slice(0, 10)], itemCount: 1, lockReason: null, nextRejectedClosureId: null, nextRejectedCents: null,
    bankProvider: "inter", interCobrancaId: null, interCobrancaIds: [], bankWarning: null, lastBankSyncAt: null, ledgerTransactionId: null,
    createdAt: now, updatedAt: now, issuedAt: batchStatus === "issued" || batchStatus === "paid" ? now : null, issuedBy: null,
    paidAt: batchStatus === "paid" ? now : null, cancelledAt: null, cancelledBy: null, cancellationReason: null,
  }));
  return { session: { ...demoCountSession("another-counter-demo"), id, status, kioskNames: [name], openedAt: now, updatedAt: now,
    completedAt: status === "completed" ? now : null, depositEligibleCents: Math.max(1, batches.length) * 10000, noteTotalCents: batches.length * 10000,
    batchIds: batches.map(batch => batch.id), paidBatchCount: batches.filter(batch => batch.status === "paid").length }, batches };
}

async function navigationHarness(page: Page, scenarios: Scenario[], options: HarnessOptions = {}) {
  const reads: string[] = [], writes: string[] = [];
  await page.route("**/api/financial/**", async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname;
    expect(request.headers().authorization).toMatch(/^Bearer /);
    // Existing financial initialization, also simulated before mutation tracking in count-for-deposit.spec.ts.
    if (path === "/api/financial/bootstrap") return route.fulfill({ json: { ok: true } });
    if (request.method() !== "GET") {
      writes.push(path);
      const finishing = options.finishSessionId && scenarios.find(item => item.session.id === options.finishSessionId);
      if (request.method() === "POST" && finishing && path === `/api/financial/cash-counting-sessions/${finishing.session.id}/finish`) {
        expect(request.postDataJSON()).toEqual({});
        expect(finishing.session.status).toBe("open");
        finishing.session = { ...finishing.session, status: "counted", countingFinishedAt: new Date().toISOString() };
        return route.fulfill({ json: { session: finishing.session } });
      }
      return route.fulfill({ status: 405, json: { error: "Navigation must not mutate finance" } });
    }
    reads.push(path + url.search);
    if (path === "/api/financial/cash-counting-sessions") return route.fulfill({ json: { sessions: scenarios.map(item => item.session) } });
    const selected = scenarios.find(item => path === `/api/financial/cash-counting-sessions/${item.session.id}`);
    if (selected) {
      if (options.pendingSession?.id === selected.session.id) await options.pendingSession.wait;
      if (options.failingSessionIds?.has(selected.session.id)) return route.fulfill({ status: 503,
        json: { error: { code: "UNAVAILABLE", message: "INTERNAL_ONLY_TEST: technical failure must not be rendered" } } });
      return route.fulfill({ json: { session: selected.session, operators: [], nextOperatorCursor: null,
        capabilities: { ...countCapabilities, registrationEnabled: false } } });
    }
    if (path === "/api/financial/cash-deposits") {
      const focused = url.searchParams.get("sessionId");
      const batches = scenarios.filter(item => !focused || item.session.id === focused).flatMap(item =>
        !focused && item.incompleteGlobal ? item.batches.slice(0, 1) : item.batches);
      return route.fulfill({ json: { batches, adjustments: [], coinBalances: [], countingSessions: [],
        cobrancas: batches.filter(batch => batch.status === "issued" || batch.status === "paid").map(batch => ({
          id: `cobranca-${batch.id}`, batchId: batch.id, status: batch.status, codigoSolicitacao: `demo-${batch.id}`,
          dataVencimento: "2026-12-22", valorNominalCents: batch.totalCents,
        })), inter: { ready: true, environment: "sandbox", reason: null,
          issueSettings: { dueBusinessDays: 7, dueDate: "2026-12-22", minimumDueDate: "2026-12-15", maximumDueDate: "2027-01-15" } } } });
    }
    return route.fulfill({ json: {} });
  });
  return { reads, writes };
}

async function login(page: Page, credentials = E2E_USER) {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.getByLabel("E-mail").fill(credentials.email); await page.getByLabel("Senha").fill(credentials.password);
  await page.getByRole("button", { name: "Entrar no sistema" }).click();
  await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
}
async function board(page: Page) {
  await page.goto(HUB);
  await expect(page.getByRole("region", { name: "Contagens por fase" })).toBeVisible({ timeout: 120_000 });
}
async function returnToBoard(page: Page) {
  const link = page.getByRole("link", { name: "Voltar ao Kanban", exact: true });
  await expect(link).toHaveAttribute("href", HUB); await link.click();
  await expect(page).toHaveURL(new RegExp(`${HUB}$`));
  await expect(page.getByRole("region", { name: "Contagens por fase" })).toBeVisible();
}
async function openCard(page: Page, column: string, name: string) {
  const card = page.getByRole("group", { name: column, exact: true }).getByRole("link", { name: new RegExp(name) });
  const href = await card.getAttribute("href");
  if (!href) throw new Error("O cartão deve informar o destino da sessão.");
  const destination = new URL(href, page.url()).href;
  await card.click();
  // The first local visit may compile the detail route, as in count-for-deposit.spec.ts.
  await expect(page).toHaveURL(destination, { timeout: 120_000 });
}

test("as cinco colunas abrem a etapa correta e o retorno nomeado ignora o histórico", async ({ page }, info) => {
  test.setTimeout(480_000);
  const rows = [scenario(1, "Demo em contagem", "open"), scenario(2, "Demo composição", "counted"),
    scenario(3, "Demo montagem", "deposit_ready", ["locked"]), scenario(4, "Demo pagamento", "deposit_ready", ["issued"]),
    scenario(5, "Demo concluída", "completed", ["paid"])];
  const model = await navigationHarness(page, rows); await login(page); await board(page);
  const columns = ["Em contagem", "Composição física", "Montagem e emissão", "Aguardando pagamento", "Concluída"];
  const titles = ["Sessão de contagem", "Composição física", "Montagem e emissão", "Pagamento", "Pagamento"];
  for (const [index, row] of rows.entries()) {
    await openCard(page, columns[index], row.session.kioskNames[0]);
    await expect(page).toHaveURL(new RegExp(index === 0 ? `${HUB}/${row.session.id}$` : `sessionId=${row.session.id}$`));
    await expect(page.getByRole("heading", { name: titles[index], level: 1, exact: true })).toBeVisible();
    if (index === 4) {
      await expect(page.getByText("Todos os malotes foram pagos. A contagem desta sessão foi concluída.", { exact: true })).toBeVisible();
      const address = page.url();
      await page.getByRole("button", { name: "Etapa anterior", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Montagem e emissão", level: 1, exact: true })).toBeVisible();
      await expect(page.getByText("Boleto pago", { exact: true })).toBeVisible();
      await expect(page.getByText("Boleto emitido · aguardando pagamento", { exact: true })).toHaveCount(0);
      expect(page.url()).toBe(address);
      await page.getByRole("button", { name: "Etapa anterior", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Composição física", level: 1, exact: true })).toBeVisible();
      await expect(page.getByRole("button", { name: "Etapa anterior", exact: true })).toHaveCount(0);
      await page.getByRole("list", { name: "Etapas do depósito" }).getByRole("button", { name: /^Pagamento/ }).click();
      expect(page.url()).toBe(address);
      await page.screenshot({ path: info.outputPath("completed-desktop.png"), fullPage: true });
      await page.setViewportSize({ width: 390, height: 844 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)).toBe(true);
      await page.screenshot({ path: info.outputPath("completed-mobile.png"), fullPage: true });
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.getByRole("link", { name: "Ver contagem", exact: true }).click();
      await expect(page.getByRole("heading", { name: "Sessão de contagem", level: 1 })).toBeVisible();
    }
    await returnToBoard(page);
  }
  await page.goto(`${HUB}/${rows[4].session.id}`);
  await page.getByRole("link", { name: "Ir para depósitos", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Pagamento", level: 1 })).toBeVisible();
  await returnToBoard(page);
  expect(model.writes).toEqual([]);
});

test("montagem parcial e lista incompleta usam os malotes atuais sem fixar a etapa pela coluna", async ({ page }) => {
  test.setTimeout(300_000);
  const assembly = scenario(6, "Demo montagem parcial", "deposit_ready", ["paid", "locked"]);
  const payment = scenario(7, "Demo pagamento parcial", "deposit_ready", ["paid", "issued"]);
  const incomplete = { ...scenario(8, "Demo lista incompleta", "deposit_ready", ["paid", "locked"]), incompleteGlobal: true };
  const updated = scenario(9, "Demo sessão atualizada", "counted");
  const model = await navigationHarness(page, [assembly, payment, incomplete, updated]); await login(page); await board(page);
  await openCard(page, "Montagem e emissão", assembly.session.kioskNames[0]);
  await expect(page.getByRole("heading", { name: "Montagem e emissão", level: 1 })).toBeVisible(); await returnToBoard(page);
  await openCard(page, "Aguardando pagamento", payment.session.kioskNames[0]);
  await expect(page.getByRole("heading", { name: "Pagamento", level: 1 })).toBeVisible();
  await expect(page.getByText("Todos os malotes foram pagos.", { exact: false })).toHaveCount(0); await returnToBoard(page);
  const provisional = page.getByRole("group", { name: "Aguardando pagamento", exact: true }).getByRole("link", { name: /Demo lista incompleta/ });
  await expect(provisional).toContainText("Situação dos malotes não confirmada nesta lista."); await provisional.click();
  await expect(page.getByRole("heading", { name: "Montagem e emissão", level: 1 })).toBeVisible(); await returnToBoard(page);
  const fresh = scenario(9, "Demo sessão atualizada", "deposit_ready", ["issued"]);
  Object.assign(updated, fresh);
  await openCard(page, "Composição física", updated.session.kioskNames[0]);
  await expect(page.getByRole("heading", { name: "Pagamento", level: 1 })).toBeVisible();
  expect(model.writes).toEqual([]);
});

async function seedReader(kind: "deposit-reader" | "count-only" | "bank-only" | "counter-only" | "counter-deposit-reader") {
  const projectId = "demo-coala-e2e";
  assertFirestoreEmulatorSafety({ projectId });
  const app = getApps().find(item => item.name === "kanban-navigation-reader") ?? initializeApp({ projectId }, "kanban-navigation-reader");
  const auth = getAuth(app), main = getFirestore(app, "coala"), uid = `e2e-kanban-${kind}`;
  const credentials = { uid, email: `${uid}@coala.test`, password: "coala-e2e-reader-2026" };
  const user = main.collection("users").doc(uid), profile = main.collection("profiles").doc(uid);
  const admin = (await main.collection("users").doc(E2E_USER.uid).get()).data()!;
  await auth.createUser({ ...credentials, emailVerified: true });
  await auth.setCustomUserClaims(uid, { profileId: uid, isDefaultAdmin: false });
  await profile.set({ name: `Kanban ${kind} E2E`, isDefaultAdmin: false,
    permissions: { financial: { view: true, cashClosures: { view: kind !== "bank-only", approve: kind === "counter-only" || kind === "counter-deposit-reader" },
      cashDeposits: { view: kind === "deposit-reader" || kind === "bank-only" || kind === "counter-deposit-reader" } } } });
  await user.set({ ...admin, email: credentials.email, username: `Leitor ${kind} E2E`, profileId: uid, assignedKioskIds: [countUnit.id] });
  return { credentials, cleanup: async () => { await user.delete(); await profile.delete(); await auth.deleteUser(uid); } };
}

test("consulta sem emissão abre depósitos de outra responsabilidade e mantém a escrita bloqueada", async ({ page }) => {
  test.setTimeout(300_000);
  const reader = await seedReader("deposit-reader"), composition = scenario(10, "Demo leitura composição", "counted");
  const assembly = scenario(11, "Demo leitura montagem", "deposit_ready", ["locked"]);
  const model = await navigationHarness(page, [composition, assembly]);
  try {
    await login(page, reader.credentials); await page.goto(`${HUB}/${assembly.session.id}`);
    await page.getByRole("link", { name: "Ir para depósitos", exact: true }).first().click();
    await expect(page.getByRole("heading", { name: "Montagem e emissão", level: 1 })).toBeVisible();
    await expect(page.getByRole("button", { name: "Emitir boleto", exact: true })).toBeDisabled();
    await expect(page.getByText(/é necessária a permissão de emissão/)).toBeVisible(); await returnToBoard(page);
    await openCard(page, "Composição física", composition.session.kioskNames[0]);
    await expect(page.getByRole("button", { name: "Confirmar composição", exact: true })).toBeDisabled();
    await expect(page.getByLabel(/Quantidade de cédulas de/).first()).toBeDisabled();
    expect(model.writes).toEqual([]);
  } finally { await reader.cleanup(); }
});

test("sem consulta bancária o card abre a ficha e a entrada direta explica o bloqueio sem consultar depósitos", async ({ page }) => {
  test.setTimeout(300_000);
  const reader = await seedReader("count-only"), done = scenario(12, "Demo contagem sem banco", "completed", ["paid"]);
  const model = await navigationHarness(page, [done]);
  try {
    await login(page, reader.credentials); await board(page); await openCard(page, "Concluída", done.session.kioskNames[0]);
    await expect(page).toHaveURL(new RegExp(`${HUB}/${done.session.id}$`));
    await expect(page.getByRole("heading", { name: "Sessão de contagem", level: 1 })).toBeVisible();
    await expect(page.getByRole("link", { name: "Ir para depósitos", exact: true })).toHaveCount(0); await returnToBoard(page);
    await page.goto(flowHref(done.session.id));
    await expect(page.getByRole("alert", { name: "Acesso aos depósitos" })).toContainText("não possui permissão para consultar depósitos e boletos");
    await expect(page.getByRole("link", { name: "Ver contagem", exact: true })).toHaveAttribute("href", `${HUB}/${done.session.id}`);
    await returnToBoard(page);
    expect(model.reads.filter(path => path.includes("cash-deposits"))).toEqual([]); expect(model.writes).toEqual([]);
  } finally { await reader.cleanup(); }
});

test("perfil exclusivamente bancário conserva lista global sem montar a contagem", async ({ page }) => {
  test.setTimeout(300_000);
  const reader = await seedReader("bank-only"), done = scenario(13, "Demo consulta bancária", "completed", ["paid"]);
  const model = await navigationHarness(page, [done]);
  try {
    await login(page, reader.credentials); await page.goto(flowHref(done.session.id));
    await expect(page.getByRole("heading", { name: "Depósitos e boletos", level: 1, exact: true })).toBeVisible();
    await expect(page.getByRole("region", { name: "Contagens por fase" })).toHaveCount(0);
    await expect.poll(() => model.reads.filter(path => path.includes("cash-deposits")).length).toBeGreaterThan(0);
    expect(model.reads.filter(path => path.includes("cash-counting-sessions"))).toEqual([]); expect(model.writes).toEqual([]);
  } finally { await reader.cleanup(); }
});

for (const canReadDeposits of [false, true]) {
  test(`continuidade da ficha: finalização ${canReadDeposits ? "com consulta abre a composição" : "sem consulta permanece atualizada"}`, async ({ page }) => {
    test.setTimeout(300_000);
    const counter = await seedReader(canReadDeposits ? "counter-deposit-reader" : "counter-only");
    const row = scenario(canReadDeposits ? 15 : 14, "Demo finalização autorizada", "open");
    row.session.openedBy = counter.credentials.uid;
    row.session.finalizedOperatorCount = 1;
    const model = await navigationHarness(page, [row], { finishSessionId: row.session.id });
    const detailPath = `/api/financial/cash-counting-sessions/${row.session.id}`;
    try {
      await login(page, counter.credentials); await board(page); await openCard(page, "Em contagem", row.session.kioskNames[0]);
      await page.getByRole("button", { name: "Finalizar sessão de contagem", exact: true }).click();
      const confirmation = page.getByRole("alertdialog", { name: "Confirmar finalização" });
      await confirmation.getByRole("button", { name: canReadDeposits ? "Finalizar e ir para Depósitos" : "Finalizar contagem", exact: true }).click();
      if (canReadDeposits) {
        await expect(page).toHaveURL(new RegExp(`sessionId=${row.session.id}$`), { timeout: 120_000 });
        await expect(page.getByRole("heading", { name: "Composição física", level: 1 })).toBeVisible();
      } else {
        await expect(page.getByRole("status", { name: "Resultado da finalização" })).toContainText("Contagem finalizada. A sessão continua disponível para consulta.");
        await expect.poll(() => model.reads.filter(path => path === detailPath).length).toBeGreaterThan(1);
        await expect(page).toHaveURL(new RegExp(`${HUB}/${row.session.id}$`));
        await expect(page.getByRole("button", { name: "Finalizar sessão de contagem", exact: true })).toHaveCount(0);
        await expect(page.getByRole("link", { name: "Ir para depósitos", exact: true })).toHaveCount(0);
        expect(model.reads.filter(path => path.includes("cash-deposits"))).toEqual([]);
      }
      expect(row.session.status).toBe("counted");
      expect(model.writes).toEqual([`${detailPath}/finish`]);
      await returnToBoard(page);
    } finally { await counter.cleanup(); }
  });
}

test("continuidade da ficha: URL direta mantém retorno no carregamento e erro, permite tentar novamente", async ({ page }, info) => {
  test.setTimeout(300_000);
  const row = scenario(16, "Demo falha de leitura", "completed", ["paid"]);
  const failingSessionIds = new Set([row.session.id]);
  let release!: () => void;
  const wait = new Promise<void>(resolve => { release = resolve; });
  const model = await navigationHarness(page, [row], { failingSessionIds, pendingSession: { id: row.session.id, wait } });
  try {
    await login(page); await board(page);
    await page.goto(`${HUB}/${row.session.id}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("status", { name: "Carregamento da sessão" })).toContainText("Carregando a sessão");
    await expect(page.getByRole("link", { name: "Voltar ao Kanban", exact: true })).toHaveAttribute("href", HUB);
    release();
    await expect(page.getByRole("alert", { name: "Carregamento da sessão" })).toContainText("Não foi possível carregar a sessão. Tente novamente.");
    await expect(page.getByText(/INTERNAL_ONLY_TEST/)).toHaveCount(0);
    await page.screenshot({ path: info.outputPath("session-read-error.png"), fullPage: true });
    await returnToBoard(page);
    await page.goto(`${HUB}/${row.session.id}`, { waitUntil: "domcontentloaded" });
    await expect(page.getByRole("alert", { name: "Carregamento da sessão" })).toBeVisible();
    failingSessionIds.delete(row.session.id);
    await page.getByRole("button", { name: "Tentar novamente", exact: true }).click();
    await expect(page.getByRole("button", { name: "Atualizar sessão", exact: true })).toBeVisible();
    await expect(page.getByRole("alert", { name: "Carregamento da sessão" })).toHaveCount(0);
    expect(model.writes).toEqual([]);
  } finally { release(); }
});
