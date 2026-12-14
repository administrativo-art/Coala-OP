import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { assertFirestoreEmulatorSafety } from "../../helpers/firestore-emulator-safety.mjs";
import { todayInClosureTimezone, shiftClosureDate } from "../../../src/features/financial/cash-closures/date";
import { applyNativeConference, missingNativeConference } from "../../../src/features/financial/cash-closures/native-conference";
import { cashSupplyMovementFingerprint } from "../../../src/features/financial/cash-closures/supply-classification";
import { buildCashClosureOperators } from "../../../src/features/financial/cash-closures/operators";
import { recalculateCountedLine } from "../../../src/features/financial/cash-closures/persistence";
import { STONE_COUNT_ACTOR, stoneCashHash, stoneNativeFingerprint } from "../../../src/features/financial/cash-closures/stone-count-proof";
import type { CashClosure, CashClosureLine } from "../../../src/features/financial/cash-closures/types";
import { conferenceUiFixture } from "../../helpers/cash-conference-ui-fixture";
import { conferenceTime } from "../../../src/features/financial/cash-closures/conference-presentation";

import { E2E_CASH_COUNTING, E2E_USER, resetFinancialE2EFixtures } from "../support/global-setup";

test.beforeEach(async () => {
  await resetFinancialE2EFixtures();
});

async function login(page: Page) {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.getByLabel("E-mail").fill(E2E_USER.email);
  await page.getByLabel("Senha").fill(E2E_USER.password);
  await page.getByRole("button", { name: "Entrar no sistema" }).click();
  await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
}

test("percorre o modal redesenhado da data até a conferência do operador", async ({ page }) => {
  test.setTimeout(420_000);
  await login(page);
  await page.goto(`/dashboard/financial/cash-closures/sessions/${E2E_CASH_COUNTING.sessionId}`, {
    waitUntil: "domcontentloaded",
  });

  await page.getByRole("button", { name: new RegExp(E2E_CASH_COUNTING.kioskName) }).last().click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("Contar malote", { exact: true }).last()).toBeVisible();
  await expect(dialog.getByRole("navigation", { name: "Etapas para contar e finalizar o malote" }).getByRole("button")).toHaveCount(4);
  await expect(dialog.getByText("ETAPA 1 DE 4 · IDENTIFICAÇÃO")).toBeVisible();

  await dialog.getByRole("button", { name: /Ontem/ }).click();
  const chooseOperator = dialog.getByRole("button", { name: "Escolher operador" });
  await expect(chooseOperator).toBeEnabled({ timeout: 180_000 });
  await chooseOperator.click();

  await expect(dialog.getByText("ETAPA 2 DE 4 · OPERADOR")).toBeVisible();
  await expect(dialog.getByRole("list", { name: "Operadores do malote" }).getByText(E2E_CASH_COUNTING.operatorName)).toBeVisible();
  await dialog.getByRole("button", { name: "Começar contagem" }).click();

  await expect(dialog.getByText("ETAPA 3 DE 4 · CONFERÊNCIA")).toBeVisible();
  await expect(dialog.getByText("Canal manual")).toBeVisible();
  await expect(dialog.getByLabel(`Valor informado pelo Caixa em Dinheiro para ${E2E_CASH_COUNTING.operatorName}`)).toBeVisible();
  await expect(dialog.getByLabel(`Valor contado agora em Dinheiro para ${E2E_CASH_COUNTING.operatorName}`)).toBeVisible();
});


async function nativeHydrationFixture(page: Page, manualSync: boolean) {
  assertFirestoreEmulatorSafety({ projectId: "demo-coala-e2e" });
  const app = getApps().find(item => item.name === "native-cash-e2e") ?? initializeApp({ projectId: "demo-coala-e2e" }, "native-cash-e2e");
  const db = getFirestore(app, "coala-financeiro");
  const date = shiftClosureDate(todayInClosureTimezone(), -1);
  const closureId = `${E2E_CASH_COUNTING.kioskId}_${date}`;
  const closureRef = db.collection("cashClosures").doc(closureId);
  // These subcollections belong only to this guarded demo fixture.
  for (const collection of ["cashClosureOperators", "operators"]) {
    const previous = await closureRef.collection(collection).get();
    for (const row of previous.docs) await row.ref.delete();
  }
  const ref = db.collection("cashClosures").doc(closureId).collection("lines").doc(`${E2E_CASH_COUNTING.operatorId}_cash`);
  const movement = { id: "e2e-fund", kind: "supply" as const, amountCents: 4000, occurredAt: `${date}T15:00:00`, date, operatorId: E2E_CASH_COUNTING.operatorId, terminalId: "TERM-A", paymentMethodId: "0", paymentMethodName: null, isCash: true, cancelled: false };
  const now = new Date().toISOString();
  await ref.update({ expectedCents: 12000, calculatedExpectedCents: 12000, pdvSales: { version: 1, amountCents: 8000 },
    reportedCents: 12000, countedCents: 8000, countedBy: E2E_USER.uid, countedAt: now,
    metadata: { grossCashCents: 10000, changeCents: 2000, supplyCents: 4000, cashMovements: [movement], supplyClassifications: [{ movementId: movement.id, movementFingerprint: cashSupplyMovementFingerprint(movement), kind: "cash_fund", classifiedAt: now, classifiedBy: E2E_USER.uid, classifiedByName: "Teste" }] } });
  const cash = (await ref.get()).data() as CashClosureLine;
  const absentRef = ref.parent.doc(`${E2E_CASH_COUNTING.operatorId}_debit_card`);
  await absentRef.set({ ...cash, id: absentRef.id, channel: "debit_card", channelLabel: "Cartão débito", expectedCents: 20000, calculatedExpectedCents: 20000,
    reportedCents: 20000, countedCents: 20000, pdvSales: { version: 1, amountCents: 20000 }, metadata: {} });
  const secondOperatorId = "operator-second-e2e";
  if (manualSync) {
    const second = ref.parent.doc(`${secondOperatorId}_cash`);
    await second.set({ ...cash, id: second.id, operatorId: secondOperatorId, operatorName: "Operador Segundo E2E", expectedCents: 4000, calculatedExpectedCents: 4000,
      reportedCents: 4000, countedCents: 4000, pdvSales: { version: 1, amountCents: 4000 }, metadata: {} });
  }
  await ref.parent.parent!.update({ lineCount: manualSync ? 3 : 2, operatorCount: manualSync ? 2 : 1 });
  const fixtureOperators = buildCashClosureOperators({ closure: (await closureRef.get()).data() as CashClosure,
    lines: (await ref.parent.get()).docs.map(row => row.data() as CashClosureLine), now }).operators;
  for (const operator of fixtureOperators) await closureRef.collection("cashClosureOperators").doc(operator.id).set(operator);
  let calls = 0;
  const pageAttempts: Array<{ operatorId: string; phase: string }> = [];
  let manualStarted = false;
  let releaseHydration!: () => void;
  const hydrationGate = new Promise<void>(resolve => { releaseHydration = resolve; });
  async function readPageFixture(requestUrl: string, authorization: string, timeout = 20_000) {
    const endpoint = new URL(`/api/financial/cash-closures/${closureId}`, requestUrl);
    expect(["127.0.0.1", "localhost"]).toContain(endpoint.hostname);
    const response = await fetch(endpoint, { headers: { Authorization: authorization }, signal: AbortSignal.timeout(timeout) });
    expect(response.status).toBe(200);
    const payload = await response.json();
    process.stdout.write(`[cash-page-fixture] ${JSON.stringify({ status: response.status, kioskId: payload.closure?.kioskId, closureStatus: payload.closure?.status,
      operators: payload.operators?.map((item: { operatorId: string; status: string }) => ({ operatorId: item.operatorId, status: item.status })), attempts: pageAttempts })}\n`);
    expect(payload.closure.kioskId).toBe(E2E_CASH_COUNTING.kioskId);
    return payload;
  }
  await page.route(`**/api/financial/cash-closures/${closureId}/native-conference`, async route => {
    expect(route.request().method()).toBe("POST");
    const operatorId = route.request().postDataJSON().operatorId;
    expect([E2E_CASH_COUNTING.operatorId, secondOperatorId]).toContain(operatorId);
    calls++;
    if (manualSync) pageAttempts.push({ operatorId, phase: manualStarted ? "manual" : "auto" });
    if (manualSync && !manualStarted) {
      const payload = await readPageFixture(route.request().url(), route.request().headers().authorization);
      expect(payload.operators.map((item: { operatorId: string }) => item.operatorId).sort()).toEqual([E2E_CASH_COUNTING.operatorId, secondOperatorId].sort());
      expect(payload.operators.every((item: { status: string }) => item.status === "draft")).toBe(true);
      return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...payload, available: false, changed: false }) });
    }
    if (manualSync && operatorId === secondOperatorId) return route.fulfill({ status: 503, json: { error: "Falha de teste na segunda origem" } });
    await hydrationGate;
    const current = (await ref.get()).data() as CashClosureLine;
    await ref.set(applyNativeConference(current, { version: 1, fetchedAt: now, expectedCents: 13200, reportedCents: 12000,
      entries: [{ conferenceId: "e2e-native-1", operatorNamespace: "pdvlegal.usuariopdv", filialId: "e2e-filial", operatorId: E2E_CASH_COUNTING.operatorId,
        terminalId: "TERM-A", startedAt: `${date}T15:00:00`, endedAt: `${date}T22:00:00`, paymentMethodId: "1", paymentName: "DINHEIRO", expectedCents: 13200, reportedCents: 12000, differenceCents: -1200 }] }, now));
    await absentRef.set(missingNativeConference((await absentRef.get()).data() as CashClosureLine, now));
    if (manualSync) {
      const payload = await readPageFixture(route.request().url(), route.request().headers().authorization);
      return route.fulfill({ status: 200, json: payload });
    }
    const response = await page.request.get(new URL(`/api/financial/cash-closures/${closureId}`, route.request().url()).toString(), { headers: { Authorization: route.request().headers().authorization } });
    expect(response.ok()).toBe(true);
    await route.fulfill({ response });
  });
  return { date, closureId, calls: () => calls, releaseHydration, beginManualSync: () => { manualStarted = true; },
    preparePage: async () => {
      const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
      expect(authHost).toBeTruthy();
      const authUrl = new URL(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`);
      expect(["127.0.0.1", "localhost"]).toContain(authUrl.hostname);
      const login = await fetch(authUrl, { method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: E2E_USER.email, password: E2E_USER.password, returnSecureToken: true }), signal: AbortSignal.timeout(10_000) });
      expect(login.status).toBe(200);
      const auth = await login.json();
      const initial = await readPageFixture(page.url(), `Bearer ${auth.idToken}`, 60_000);
      expect(initial.operators.map((item: { operatorId: string }) => item.operatorId).sort()).toEqual([E2E_CASH_COUNTING.operatorId, secondOperatorId].sort());
      expect(initial.operators.every((item: { status: string }) => item.status === "draft")).toBe(true);
    },
    originalCountedAt: now, readLine: async () => (await ref.get()).data() as CashClosureLine,
    makeLegacyReadonly: async () => {
      const legacy = (await ref.get()).data() as CashClosureLine;
      delete legacy.nativeConference; delete legacy.nativeConferenceMissing;
      await ref.set(legacy);
      const parent = ref.parent.parent!;
      const operators = await parent.collection("cashClosureOperators").get();
      expect(operators.empty).toBe(false);
      for (const operator of operators.docs) await operator.ref.update({ status: "approved", approvedAt: now, approvedBy: E2E_USER.uid });
      await parent.update({ status: "approved", approvedAt: now, approvedBy: E2E_USER.uid });
    } };
}

for (const surface of ["modal", "página"] as const) {
  test(`hidrata PDV e Caixa nativos e salva somente Financeiro no ${surface}`, async ({ page }) => {
    test.setTimeout(420_000);
    const source = await nativeHydrationFixture(page, surface === "página");
    await login(page);
    let area = page.locator("body");
    if (surface === "modal") {
      await page.goto(`/dashboard/financial/cash-closures/sessions/${E2E_CASH_COUNTING.sessionId}`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: new RegExp(E2E_CASH_COUNTING.kioskName) }).last().click();
      area = page.getByRole("dialog");
      await area.getByRole("button", { name: /Ontem/ }).click();
      await area.getByRole("button", { name: "Escolher operador" }).click();
      await area.getByRole("button", { name: "Começar contagem" }).click();
    } else {
      await source.preparePage();
      const initialGet = page.waitForResponse(response => response.request().method() === "GET"
        && new URL(response.url()).pathname === `/api/financial/cash-closures/${source.closureId}`, { timeout: 60_000 });
      await page.goto(`/dashboard/financial/cash-closures/${E2E_CASH_COUNTING.kioskId}/${source.date.replaceAll("-", "/")}?sessionId=${E2E_CASH_COUNTING.sessionId}`, { waitUntil: "domcontentloaded" });
      const response = await initialGet;
      expect(response.status()).toBe(200);
      const initial = await response.json();
      expect(initial.closure.kioskId).toBe(E2E_CASH_COUNTING.kioskId);
      expect(initial.operators.map((item: { operatorId: string }) => item.operatorId).sort()).toEqual([E2E_CASH_COUNTING.operatorId, "operator-second-e2e"].sort());
      expect(initial.operators.every((item: { status: string }) => item.status === "draft")).toBe(true);
      process.stdout.write(`[cash-page-ready] ${JSON.stringify({ status: response.status(), kioskId: initial.closure.kioskId, operators: initial.operators.map((item: { operatorId: string; status: string }) => ({ operatorId: item.operatorId, status: item.status })) })}\n`);
    }
    const channel = surface === "modal" ? "Dinheiro" : "Dinheiro líquido";
    const reported = area.getByLabel(`Valor informado pelo Caixa em ${channel} para ${E2E_CASH_COUNTING.operatorName}`);
    const physical = area.getByLabel(`${surface === "modal" ? "Valor contado agora" : "Valor conferido pelo Financeiro"} em ${channel} para ${E2E_CASH_COUNTING.operatorName}`);
    await expect.poll(source.calls, { timeout: 30_000 }).toBe(surface === "página" ? 2 : 1);
    if (surface === "página") {
      await expect(physical).toBeEnabled();
      await expect(reported).toBeEnabled();
      await expect(reported).toHaveValue("120,00"); // legacy editable input is still gross
      await expect(area.getByText(/Valor editável inclui fundo; sem fundo: R\$\s*80,00/).first()).toBeVisible();
      const legacyRequest = page.waitForRequest(request => request.method() === "PATCH" && request.url().endsWith(`/cash-closures/${source.closureId}`), { timeout: 30_000 });
      const legacySaved = page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith(`/cash-closures/${source.closureId}`), { timeout: 30_000 });
      await reported.fill("121,00");
      const legacyPayload = (await legacyRequest).postDataJSON();
      expect(legacyPayload.lines.find((line: { id: string }) => line.id === `${E2E_CASH_COUNTING.operatorId}_cash`).reportedCents).toBe(12100);
      expect((await legacySaved).ok()).toBe(true);
      source.beginManualSync();
      await area.getByRole("button", { name: "Ressincronizar", exact: true }).click();
      await expect.poll(source.calls, { timeout: 30_000 }).toBe(3);
    }
    await expect(physical).toHaveValue("80,00");
    await expect(physical).toBeDisabled();
    source.releaseHydration();
    await expect(reported).toHaveValue("80,00", { timeout: 180_000 });
    await expect(reported).toBeDisabled();
    await expect(physical).toHaveValue("80,00");
    await expect(physical).toBeEnabled();
    if (surface === "página") {
      await expect(area.getByText("Falha de teste na segunda origem", { exact: true }).last()).toBeVisible();
      await expect(area.getByText("Comparação parcial", { exact: true })).toBeVisible();
      await expect(area.getByText("1 sem declaração na origem", { exact: true })).toBeVisible();
    } else {
      await area.getByRole("button", { name: "Voltar", exact: true }).click();
      const expected = area.getByText("Esperado no PDV parcial", { exact: true }).locator("..");
      await expect(expected.getByText("R$ 92,00", { exact: true })).toBeVisible();
      await expect(expected.getByText("R$ 332,00", { exact: true })).toHaveCount(0);
      await area.getByRole("button", { name: "Começar contagem", exact: true }).click();
    }
    await expect(area.getByText("R$ 92,00", { exact: true }).first()).toBeVisible();
    await expect(area.getByText("Declarado sem fundo · cálculo Coala", { exact: true }).first()).toBeVisible();
    await expect(area.getByText(/Fundo R\$\s*40,00 permanece no caixa\. Origem PDV R\$\s*132,00; declarado R\$\s*120,00/).first()).toBeVisible();
    const rawAfterHydration = await source.readLine();
    expect(rawAfterHydration.expectedCents).toBe(13200); expect(rawAfterHydration.reportedCents).toBe(12000);
    expect(rawAfterHydration.countedCents).toBe(8000); expect(rawAfterHydration.countedAt).toBe(source.originalCountedAt);
    expect(rawAfterHydration.countedBy).toBe(E2E_USER.uid);
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const patches: Array<{ lines: Array<Record<string, unknown>> }> = [];
    await page.route(`**/api/financial/cash-closures/${source.closureId}`, async route => {
      if (route.request().method() !== "PATCH") return route.continue();
      patches.push(route.request().postDataJSON());
      const response = await route.fetch();
      await gate;
      await route.fulfill({ response });
    });
    await physical.fill("81,00");
    await expect.poll(() => patches.length, { timeout: 30_000 }).toBeGreaterThan(0);
    // Hold the server response: these values must be calculated by the local editor.
    await expect(area.getByText(/11,00/).first()).toBeVisible();
    await expect(area.getByText(/(?:Sobra|\+)\s*(?:R\$\s*)?1,00|R\$\s*1,00/).first()).toBeVisible();
    const saved = page.waitForResponse(response => response.request().method() === "PATCH" && response.url().endsWith(`/cash-closures/${source.closureId}`));
    release();
    const savedResponse = await saved;
    expect(savedResponse.ok()).toBe(true);
    for (const patch of patches) for (const line of patch.lines) {
      if (String(line.id).startsWith(`${E2E_CASH_COUNTING.operatorId}_`)) expect(Object.hasOwn(line, "reportedCents")).toBe(false);
      expect(Object.hasOwn(line, "expectedCents")).toBe(false);
      expect(line.countedCents).toBeDefined();
    }
    await expect.poll(source.calls).toBe(surface === "página" ? 4 : 1);
    await expect(physical).toHaveValue("81,00");
    const rawGet = await page.request.get(savedResponse.url(), { headers: { Authorization: savedResponse.request().headers().authorization } });
    expect(rawGet.ok()).toBe(true);
    const raw = (await rawGet.json()).lines.find((line: { id: string }) => line.id === `${E2E_CASH_COUNTING.operatorId}_cash`);
    expect(raw.expectedCents).toBe(13200); expect(raw.reportedCents).toBe(12000); expect(raw.countedCents).toBe(8100);
    expect(raw.countedBy).toBe(E2E_USER.uid);
    // The same gross legacy origin is also displayed net when approval makes it read-only.
    await source.makeLegacyReadonly();
    const approvedResponse = await page.request.get(savedResponse.url(), { headers: { Authorization: savedResponse.request().headers().authorization }, timeout: 20_000 });
    expect(approvedResponse.ok()).toBe(true);
    const approved = await approvedResponse.json();
    expect(approved.operators.find((item: { operatorId: string }) => item.operatorId === E2E_CASH_COUNTING.operatorId).status).toBe("approved");
    await page.reload({ waitUntil: "domcontentloaded" });
    if (surface === "modal") {
      await page.getByRole("button", { name: new RegExp(E2E_CASH_COUNTING.kioskName) }).last().click();
      area = page.getByRole("dialog");
      await area.getByRole("button", { name: /Ontem/ }).click();
      await area.getByRole("button", { name: "Escolher operador" }).click();
      const review = area.getByRole("button", { name: "Revisar operador" });
      await expect(review).toBeEnabled({ timeout: 15_000 });
      await review.click();
    }
    const legacyReported = area.getByLabel(`Valor informado pelo Caixa em ${channel} para ${E2E_CASH_COUNTING.operatorName}`);
    const legacyPhysical = area.getByLabel(`${surface === "modal" ? "Valor contado agora" : "Valor conferido pelo Financeiro"} em ${channel} para ${E2E_CASH_COUNTING.operatorName}`);
    await expect(legacyReported).toHaveValue("80,00", { timeout: 30_000 });
    await expect(legacyReported).toBeDisabled();
    await expect(legacyPhysical).toHaveValue("81,00"); await expect(legacyPhysical).toBeDisabled();
    await expect(area.getByText("R$ 92,00", { exact: true }).first()).toBeVisible();
    await expect(area.getByText("Declarado sem fundo · cálculo Coala", { exact: true }).first()).toBeVisible();
    await expect(area.getByText(/Valor editável inclui fundo/)).toHaveCount(0);
    const readonlyRaw = await source.readLine();
    expect(readonlyRaw.nativeConference).toBeUndefined();
    expect(readonlyRaw.expectedCents).toBe(13200); expect(readonlyRaw.reportedCents).toBe(12000); expect(readonlyRaw.countedCents).toBe(8100);
    expect(readonlyRaw.countedBy).toBe(raw.countedBy); expect(readonlyRaw.countedAt).toBe(raw.countedAt);
  });
}

async function stoneCountFixture(page: Page) {
  const source = await nativeHydrationFixture(page, false);
  assertFirestoreEmulatorSafety({ projectId: "demo-coala-e2e" });
  const app = getApps().find(item => item.name === "native-cash-e2e")!;
  const db = getFirestore(app, "coala-financeiro");
  const parent = db.collection("cashClosures").doc(source.closureId);
  const now = new Date().toISOString();
  const original = await source.readLine();
  const native = (channel: CashClosureLine["channel"], cents: number, reported: number) => ({ version: 1 as const, fetchedAt: now, expectedCents: cents, reportedCents: reported,
    entries: [{ conferenceId: `e2e-stone-${channel}`, operatorNamespace: "pdvlegal.usuariopdv" as const, filialId: "e2e-filial", operatorId: E2E_CASH_COUNTING.operatorId,
      terminalId: "TERM-A", startedAt: `${source.date}T15:00:00`, endedAt: `${source.date}T22:00:00`, paymentMethodId: channel,
      paymentName: channel, expectedCents: cents, reportedCents: reported, differenceCents: reported - cents }] });
  const cash = recalculateCountedLine(applyNativeConference(original, native("cash", 13200, 12000), now), 8100, null, E2E_USER.uid, now);
  await parent.collection("lines").doc(cash.id).set(cash);
  for (const [channel, label, cents] of [["credit_card", "Cartão crédito", 5700], ["debit_card", "Cartão débito", 20100], ["pix", "Pix", 21300]] as const) {
    const template = { ...cash, id: `${cash.operatorId}_${channel}`, channel, channelLabel: label, metadata: {}, pdvSales: { version: 1 as const, amountCents: cents },
      countedCents: null, countedBy: null, countedAt: null, nativeConference: undefined, nativeConferenceMissing: undefined };
    const line = recalculateCountedLine(applyNativeConference(template, native(channel, cents, 0), now), cents, null, STONE_COUNT_ACTOR, now);
    const fingerprint = stoneCashHash(["demo-stone-source", channel]);
    line.stoneCountProof = { version: 1, provider: "stone", status: "valid", operatorNamespace: "pdvlegal.usuariopdv", operatorField: "operatorId", channel,
      reviewId: "demo-stone-review", reviewRevision: 1, reviewFingerprint: fingerprint, pdvFactsFingerprint: fingerprint, pdvAttributionFingerprint: fingerprint,
      pdvProjectionFingerprint: stoneCashHash(line.pdvSales), mappingFingerprint: fingerprint, nativeFingerprint: stoneNativeFingerprint(line),
      pdvFactIds: [`demo-pdv-${channel}`], stoneSaleIds: [`demo-stone-${channel}`], grossAmountCents: cents, evidenceHash: fingerprint, checkedAt: now, actor: STONE_COUNT_ACTOR };
    if (channel === "debit_card") {
      line.countedCents = null; line.countedBy = null; line.countedAt = null; line.status = "pending";
      line.differenceCents = null; line.conferenceDifferenceCents = null;
      line.stoneCountProof = { ...line.stoneCountProof, status: "stale", staleAt: now, staleReason: "stone_evidence_changed" };
    }
    await parent.collection("lines").doc(line.id).set(line);
  }
  const lines = (await parent.collection("lines").get()).docs.map(row => row.data() as CashClosureLine);
  expect(lines).toHaveLength(4);
  await parent.update({ lineCount: 4, operatorCount: 1 });
  for (const operator of buildCashClosureOperators({ closure: (await parent.get()).data() as CashClosure, lines, now }).operators) {
    await parent.collection("cashClosureOperators").doc(operator.id).set(operator);
  }
  return { ...source, read: async (channel: string) => (await parent.collection("lines").doc(`${cash.operatorId}_${channel}`).get()).data() as CashClosureLine,
    makeApproved: async () => {
      const operators = await parent.collection("cashClosureOperators").get();
      for (const operator of operators.docs) await operator.ref.update({ status: "approved", approvedAt: now, approvedBy: E2E_USER.uid });
      await parent.update({ status: "approved", approvedAt: now, approvedBy: E2E_USER.uid });
    } };
}

for (const surface of ["modal", "página"] as const) {
  test(`identifica origem Stone e assume contagem manual explícita no ${surface}`, async ({ page }, testInfo) => {
    test.setTimeout(420_000);
    const fixture = await stoneCountFixture(page);
    const evidence = process.env.CASH_CONFERENCE_EVIDENCE_DIR ?? testInfo.outputDir;
    await mkdir(evidence, { recursive: true });
    const imagePath = (name: string) => `${evidence}/conference-${surface === "modal" ? "modal" : "page"}-${name}.png`;
    const dto = conferenceUiFixture({ date: fixture.date, closureId: fixture.closureId, kioskId: E2E_CASH_COUNTING.kioskId, operatorId: E2E_CASH_COUNTING.operatorId, windowedCredit: true });
    let conferenceGets = 0, conferencePosts = 0;
    let releaseConference!: () => void;
    const conferenceGate = new Promise<void>(resolve => { releaseConference = resolve; });
    await page.route(`**/api/financial/cash-closures/${fixture.closureId}/daily-conference`, async route => {
      if (route.request().method() === "GET") { conferenceGets++; await conferenceGate; return route.fulfill({ status: 200, json: dto }); }
      expect(route.request().method()).toBe("POST"); expect(route.request().postDataJSON()).toEqual({});
      conferencePosts++;
      if (conferencePosts > 1) return route.fulfill({ status: 503, json: { error: "Fonte indisponível no teste" } });
      return route.fulfill({ status: 200, json: { status: "source_unavailable", dto,
        attempt: { state: "failed", attemptedAt: `${fixture.date}T23:45:00-03:00`, code: "SOURCE_UNAVAILABLE" } } });
    });
    const cashBefore = await fixture.read("cash");
    await login(page);
    async function openSurface(approved = false) {
      if (surface === "página") {
        await page.goto(`/dashboard/financial/cash-closures/${E2E_CASH_COUNTING.kioskId}/${fixture.date.replaceAll("-", "/")}?sessionId=${E2E_CASH_COUNTING.sessionId}`, { waitUntil: "domcontentloaded" });
        return page.locator("body");
      }
      await page.goto(`/dashboard/financial/cash-closures/sessions/${E2E_CASH_COUNTING.sessionId}`, { waitUntil: "domcontentloaded" });
      await page.getByRole("button", { name: new RegExp(E2E_CASH_COUNTING.kioskName) }).last().click();
      const area = page.getByRole("dialog");
      await area.getByRole("button", { name: /Ontem/ }).click();
      await area.getByRole("button", { name: "Escolher operador" }).click();
      await area.getByRole("button", { name: approved ? "Revisar operador" : "Começar contagem" }).click();
      return area;
    }
    let area = await openSurface();
    const countLabel = surface === "modal" ? "Valor contado agora" : "Valor conferido pelo Financeiro";
    const field = (channel: string) => area.getByLabel(`${countLabel} em ${channel} para ${E2E_CASH_COUNTING.operatorName}`);
    const cashChannel = surface === "modal" ? "Dinheiro" : "Dinheiro líquido";
    await expect(field("Cartão crédito")).toHaveValue("57,00", { timeout: 60_000 });
    await expect(field("Cartão crédito")).toBeDisabled();
    await expect(field("Cartão débito")).toBeDisabled();
    await expect(area.getByText("Conferido pela Stone · bruto capturado", { exact: true })).toHaveCount(2);
    await expect(area.getByText("Prova Stone desatualizada · conferir novamente", { exact: true })).toBeVisible();
    await expect(field(cashChannel)).toHaveValue("81,00");
    await expect(area.getByText("Carregando ficha…", { exact: true })).toBeVisible();
    expect(conferencePosts).toBe(0);

    const endpoint = `/api/financial/cash-closures/${fixture.closureId}`;
    const regularSave = page.waitForResponse(response => response.request().method() === "PATCH" && new URL(response.url()).pathname === endpoint, { timeout: 60_000 });
    await field(cashChannel).fill("81");
    await field(cashChannel).blur();
    const regular = await regularSave;
    expect(regular.status()).toBe(200);
    expect(regular.request().postDataJSON().lines.every((line: { manualOverride?: boolean }) => line.manualOverride === undefined)).toBe(true);
    expect((await fixture.read("credit_card")).countedBy).toBe(STONE_COUNT_ACTOR);

    const manualSave = page.waitForResponse(response => response.request().method() === "PATCH" && new URL(response.url()).pathname === endpoint
      && response.request().postDataJSON().lines.some((line: { id: string; manualOverride?: boolean }) => line.id.endsWith("_credit_card") && line.manualOverride), { timeout: 60_000 });
    await area.getByRole("button", { name: `Usar contagem manual em Cartão crédito para ${E2E_CASH_COUNTING.operatorName}`, exact: true }).click();
    const response = await manualSave;
    expect(response.status()).toBe(200);
    const updates = response.request().postDataJSON().lines;
    expect(updates.filter((line: { manualOverride?: boolean }) => line.manualOverride)).toEqual([{ id: `${E2E_CASH_COUNTING.operatorId}_credit_card`, countedCents: 5700, manualOverride: true }]);
    for (const update of updates) { expect(update.stoneCountProof).toBeUndefined(); expect(update.countedBy).toBeUndefined(); expect(update.reportedCents).toBeUndefined(); }
    await expect(area.getByText("Conferência humana", { exact: true })).toBeVisible();
    await expect(field("Cartão crédito")).toBeEnabled();
    const credit = await fixture.read("credit_card");
    expect(credit.countedCents).toBe(5700); expect(credit.reportedCents).toBe(0); expect(credit.countedBy).toBe(E2E_USER.uid);
    expect(credit.stoneCountProof?.status).toBe("stale"); expect(credit.stoneCountProof?.staleReason).toBe("manual_count");
    expect((await fixture.read("pix")).countedBy).toBe(STONE_COUNT_ACTOR);

    const laterDraft = page.waitForResponse(item => item.request().method() === "PATCH" && new URL(item.url()).pathname === endpoint
      && item.request().postDataJSON().lines.some((line: { id: string; countedCents: number }) => line.id.endsWith("_credit_card") && line.countedCents === 5800), { timeout: 60_000 });
    await field("Cartão crédito").fill("58");
    releaseConference();
    const paper = area.getByTestId("cash-conference-sheet");
    await expect(paper.getByText("Base mista · inclui agregados legados", { exact: true })).toBeVisible();
    await expect(field("Cartão crédito")).toHaveValue("58,00");
    expect((await laterDraft).status()).toBe(200);
    await expect(paper.getByText("Coleta atual consultada · não aplicada", { exact: true }).first()).toBeVisible();
    await expect(paper.getByText("Horário de importação indisponível em 1 canal.", { exact: true })).toBeVisible();
    await expect(paper.getByText("Horário de importação deste canal não comprovado.", { exact: true })).toBeVisible();
    await expect(paper.getByText(`Importação comprovada deste canal: ${conferenceTime(dto.operators[0].dailyChannels[1].imported.committedAt)}.`, { exact: true })).toBeVisible();
    await expect(paper.getByText("Consolidado diário · sem recorte de janela comprovado.", { exact: true })).toBeVisible();
    const creditWindows = dto.operators[0].importedComparison.filter(row => row.channel === "credit_card");
    for (const comparison of creditWindows) {
      const window = comparison.window!;
      const card = paper.getByTestId("conference-comparison").filter({ hasText: `Terminal ${window.terminalId}` });
      await expect(card).toContainText(`${conferenceTime(window.startedAt)} → ${conferenceTime(window.endedAt)} · horário de Belém`);
    }
    await expect(paper.getByText(/Total do fundo não comprovado/)).toBeVisible();
    await expect(paper.getByText(/classificado como fundo de caixa/)).toBeVisible();
    await expect(paper.getByText("PDV sem fundo", { exact: true })).toHaveCount(0);
    await expect(paper.getByText("Declarado sem fundo", { exact: true })).toHaveCount(0);
    const expectedCash = area.getByLabel(`Valor informado pelo Caixa em ${cashChannel} para ${E2E_CASH_COUNTING.operatorName}`);
    await expect(expectedCash).toHaveValue("80,00");
    await expect(area.getByText("R$ 92,00", { exact: true }).first()).toBeVisible();
    const loadedGets = conferenceGets;
    expect(loadedGets).toBeGreaterThan(0); expect(conferencePosts).toBe(0);
    const restoreCredit = page.waitForResponse(item => item.request().method() === "PATCH" && new URL(item.url()).pathname === endpoint
      && item.request().postDataJSON().lines.some((line: { id: string; countedCents: number }) => line.id.endsWith("_credit_card") && line.countedCents === 5700), { timeout: 60_000 });
    await field("Cartão crédito").fill("57"); expect((await restoreCredit).status()).toBe(200);
    expect(conferenceGets).toBe(loadedGets);
    const split = area.getByTestId("cash-conference-split");
    const panel = area.getByTestId("cash-financial-panel");
    const paperBox = await paper.boundingBox(), panelBox = await panel.boundingBox();
    expect(paperBox).not.toBeNull(); expect(panelBox).not.toBeNull();
    expect(panelBox!.x).toBeGreaterThan(paperBox!.x + paperBox!.width - 1);
    await paper.getByRole("heading", { name: E2E_CASH_COUNTING.operatorName, exact: true }).scrollIntoViewIfNeeded();
    await page.screenshot({ path: imagePath("desktop") });
    const firstCreditWindow = paper.getByTestId("conference-comparison").filter({ hasText: "Terminal TERM-B" });
    await firstCreditWindow.scrollIntoViewIfNeeded();
    await page.screenshot({ path: imagePath("desktop-windows") });

    for (let index = 1; index <= 2; index++) {
      const observation = page.waitForResponse(item => item.request().method() === "POST" && new URL(item.url()).pathname === `${endpoint}/daily-conference`);
      await area.getByRole("button", { name: "Conferir fontes", exact: true }).click();
      expect((await observation).status()).toBe(index === 1 ? 200 : 503);
      await expect(area.getByRole("status").filter({ hasText: "Resultado anterior" })).toBeVisible();
      await expect(area.getByText(`Comparação de ${conferenceTime(dto.diagnostic!.observedAt)}`, { exact: false }).first()).toBeVisible();
      await expect(field(cashChannel)).toHaveValue("81,00");
    }
    expect(conferencePosts).toBe(2);
    await page.setViewportSize({ width: 390, height: 844 });
    await paper.getByRole("heading", { name: E2E_CASH_COUNTING.operatorName, exact: true }).scrollIntoViewIfNeeded();
    const stackedPaper = await paper.boundingBox(), stackedPanel = await panel.boundingBox();
    expect(stackedPanel!.y).toBeGreaterThanOrEqual(stackedPaper!.y + stackedPaper!.height - 1);
    expect(await split.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    expect(await panel.evaluate(element => element.scrollWidth <= element.clientWidth + 1)).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
    await page.screenshot({ path: imagePath("mobile-source") });
    await firstCreditWindow.scrollIntoViewIfNeeded();
    await page.screenshot({ path: imagePath("mobile-windows") });
    await field(cashChannel).scrollIntoViewIfNeeded();
    await expect(field(cashChannel)).toHaveValue("81,00"); await expect(field(cashChannel)).toBeEnabled();
    await page.screenshot({ path: imagePath("mobile-count") });
    await page.setViewportSize({ width: 1280, height: 720 });

    const debitSave = page.waitForResponse(item => item.request().method() === "PATCH" && new URL(item.url()).pathname === endpoint
      && item.request().postDataJSON().lines.some((line: { id: string; countedCents: number }) => line.id.endsWith("_debit_card") && line.countedCents === 20100), { timeout: 60_000 });
    await area.getByRole("button", { name: `Usar contagem manual em Cartão débito para ${E2E_CASH_COUNTING.operatorName}`, exact: true }).click();
    await field("Cartão débito").fill("201");
    await field("Cartão débito").blur();
    expect((await debitSave).status()).toBe(200);
    await expect(field("Cartão débito")).toHaveValue("201,00");
    const cashAfter = await fixture.read("cash");
    expect([cashAfter.expectedCents, cashAfter.reportedCents, cashAfter.countedCents]).toEqual([13200, 12000, 8100]);
    expect([cashAfter.countedBy, cashAfter.countedAt]).toEqual([cashBefore.countedBy, cashBefore.countedAt]);

    await fixture.makeApproved();
    await page.reload({ waitUntil: "domcontentloaded" });
    area = await openSurface(true);
    await expect(field("Pix")).toHaveValue("213,00", { timeout: 60_000 });
    await expect(field("Pix")).toBeDisabled();
    await expect(field(cashChannel)).toHaveValue("81,00");
    await expect(field(cashChannel)).toBeDisabled();
    await expect(area.getByRole("button", { name: /Usar contagem manual em/ })).toHaveCount(0);
    await expect(area.getByText("Conferido pela Stone · bruto capturado", { exact: true })).toBeVisible();
    expect((await fixture.read("pix")).stoneCountProof?.status).toBe("valid");
    expect(conferencePosts).toBe(2);
  });
}

test("entrada natural em reais mantém cursor, colagem e limpeza no caixa", async ({ page }) => {
  test.setTimeout(420_000);
  const fixture = await stoneCountFixture(page);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page);
  await page.goto(`/dashboard/financial/cash-closures/${E2E_CASH_COUNTING.kioskId}/${fixture.date.replaceAll("-", "/")}?sessionId=${E2E_CASH_COUNTING.sessionId}`, { waitUntil: "domcontentloaded" });
  const cash = page.getByLabel(`Valor conferido pelo Financeiro em Dinheiro líquido para ${E2E_CASH_COUNTING.operatorName}`);
  await expect(cash).toHaveValue("81,00", { timeout: 60_000 });
  await expect(cash).toHaveAttribute("inputmode", "decimal");
  await cash.fill("");
  await cash.pressSequentially("100");
  await expect(cash).toHaveValue("100,00");
  await cash.pressSequentially("0");
  await expect(cash).toHaveValue("1.000,00");
  expect(await cash.evaluate(element => { const input = element as HTMLInputElement; return input.selectionStart === input.value.indexOf(","); })).toBe(true);
  // Native mobile input arrives without keydown; retain its semantic insertion point.
  await cash.evaluate(element => {
    const input = element as HTMLInputElement, at = input.selectionStart!;
    const next = input.value.slice(0, at) + "0" + input.value.slice(input.selectionEnd!);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, next);
    input.setSelectionRange(at + 1, at + 1);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: "0" }));
  });
  await expect(cash).toHaveValue("10.000,00");
  expect(await cash.evaluate(element => { const input = element as HTMLInputElement; return input.selectionStart === input.value.indexOf(","); })).toBe(true);
  await cash.evaluate(element => (element as HTMLInputElement).setSelectionRange(1, 1));
  await cash.pressSequentially("2");
  await expect(cash).toHaveValue("120.000,00");
  for (const [pasted, expected] of [["1.000", "1.000,00"], ["1.234,56", "1.234,56"]]) {
    await cash.evaluate((element, text) => {
      const input = element as HTMLInputElement;
      input.focus(); input.select();
      const clipboardData = new DataTransfer(); clipboardData.setData("text", text);
      input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    }, pasted);
    await expect(cash).toHaveValue(expected);
  }
  await cash.fill("");
  await cash.pressSequentially("81,25");
  await expect(cash).toHaveValue("81,25");
  const endpoint = `/api/financial/cash-closures/${fixture.closureId}`;
  const typedReplacement = page.waitForResponse(response => response.request().method() === "PATCH" && new URL(response.url()).pathname === endpoint
    && response.request().postDataJSON().lines.some((line: { id: string; countedCents: number }) => line.id.endsWith("_cash") && line.countedCents === 8325), { timeout: 60_000 });
  await cash.evaluate(element => (element as HTMLInputElement).setSelectionRange(1, 3));
  await cash.pressSequentially("3");
  await expect(cash).toHaveValue("83,25");
  expect((await typedReplacement).status()).toBe(200);
  expect((await fixture.read("cash")).countedCents).toBe(8325);
  await cash.fill("81,25");
  const wholeReplacement = page.waitForResponse(response => response.request().method() === "PATCH" && new URL(response.url()).pathname === endpoint
    && response.request().postDataJSON().lines.some((line: { id: string; countedCents: number }) => line.id.endsWith("_cash") && line.countedCents === 300), { timeout: 60_000 });
  await cash.evaluate(element => { const input = element as HTMLInputElement; input.setSelectionRange(0, input.value.length); });
  await cash.pressSequentially("3");
  await expect(cash).toHaveValue("3,00");
  expect((await wholeReplacement).status()).toBe(200);
  expect((await fixture.read("cash")).countedCents).toBe(300);
  await cash.fill("81,25");
  const pastedReplacement = page.waitForResponse(response => response.request().method() === "PATCH" && new URL(response.url()).pathname === endpoint
    && response.request().postDataJSON().lines.some((line: { id: string; countedCents: number }) => line.id.endsWith("_cash") && line.countedCents === 8325), { timeout: 60_000 });
  await cash.evaluate(element => {
    const input = element as HTMLInputElement;
    input.setSelectionRange(1, 3);
    const clipboardData = new DataTransfer(); clipboardData.setData("text", "3");
    input.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
  });
  await expect(cash).toHaveValue("83,25");
  expect((await pastedReplacement).status()).toBe(200);
  expect((await fixture.read("cash")).countedCents).toBe(8325);
  await cash.fill("81,25");
  await cash.evaluate(element => {
    const input = element as HTMLInputElement;
    input.setSelectionRange(1, 3);
    input.dispatchEvent(new InputEvent("beforeinput", { bubbles: true, cancelable: true, inputType: "insertReplacementText", data: "3" }));
    const start = input.selectionStart!, end = input.selectionEnd!;
    const next = input.value.slice(0, start) + "3" + input.value.slice(end);
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, next);
    input.setSelectionRange(start + 1, start + 1);
    input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertReplacementText", data: "3" }));
  });
  await expect(cash).toHaveValue("83,25");
  await cash.fill("81,25");
  await cash.evaluate(element => (element as HTMLInputElement).setSelectionRange(3, 3));
  await cash.press("Backspace");
  await expect(cash).toHaveValue("81,25");
  await cash.evaluate(element => (element as HTMLInputElement).setSelectionRange(1, 3));
  await cash.press("Backspace");
  await expect(cash).toHaveValue("8,25");
  await cash.fill("0");
  await expect(cash).toHaveValue("0,00");
  const clearedSave = page.waitForResponse(response => response.request().method() === "PATCH" && new URL(response.url()).pathname === endpoint
    && response.request().postDataJSON().lines.some((line: { id: string; countedCents: number | null }) => line.id.endsWith("_cash") && line.countedCents === null), { timeout: 60_000 });
  await cash.fill("");
  await expect(cash).toHaveValue("");
  expect((await clearedSave).status()).toBe(200);
  expect((await fixture.read("cash")).countedCents).toBeNull();
  const restoredSave = page.waitForResponse(response => response.request().method() === "PATCH" && new URL(response.url()).pathname === endpoint
    && response.request().postDataJSON().lines.some((line: { id: string; countedCents: number }) => line.id.endsWith("_cash") && line.countedCents === 8100), { timeout: 60_000 });
  await cash.fill("81");
  await expect(cash).toHaveValue("81,00");
  expect((await restoredSave).status()).toBe(200);
  expect((await fixture.read("cash")).countedCents).toBe(8100);
});
