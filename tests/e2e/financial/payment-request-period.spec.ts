import { expect, test } from "@playwright/test";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { recentRequestPeriod } from "../../../src/features/financial/payment-requests/request-period";
import { assertFirestoreEmulatorSafety } from "../../helpers/firestore-emulator-safety.mjs";
import { E2E_USER } from "../support/global-setup";

test("histórico pagina solicitações com mesma data, respeita os limites civis e o workspace", async ({ request }) => {
  test.setTimeout(420_000);
  const projectId = "demo-coala-e2e";
  assertFirestoreEmulatorSafety({ projectId });
  const authHost = process.env.FIREBASE_AUTH_EMULATOR_HOST;
  expect(authHost).toMatch(/^(?:127\.0\.0\.1|localhost):\d+$/);
  const login = await request.post(`http://${authHost}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake-api-key`, {
    data: { email: E2E_USER.email, password: E2E_USER.password, returnSecureToken: true },
  });
  expect(login.ok()).toBe(true);
  const { idToken } = await login.json();
  const headers = { Authorization: `Bearer ${idToken}` };
  const endpoint = "/api/financial/payment-requests";
  const testApp = getApps().find((app) => app.name === "payment-period-e2e") ?? initializeApp({ projectId }, "payment-period-e2e");
  const db = getFirestore(testApp, "coala-financeiro");
  const collection = db.collection("bankPaymentRequests");
  const batch = db.batch();
  const createdAt = "2021-02-01T03:00:00.000Z";
  const ids = Array.from({ length: 102 }, (_, index) => `period-e2e-${String(index).padStart(3, "0")}`);
  for (const [index, id] of ids.entries()) {
    batch.set(collection.doc(id), { createdAt, ...(index ? { workspaceId: "coala" } : {}) });
  }
  const excluded = [
    ...Array.from({ length: 306 }, (_, index) => ({ id: `period-e2e-other-${index}`, createdAt, workspaceId: "outro" })),
    { id: "period-e2e-before", createdAt: "2021-02-01T02:59:59.999Z", workspaceId: "coala" },
    { id: "period-e2e-after", createdAt: "2021-02-02T03:00:00.000Z", workspaceId: "coala" },
  ];
  for (const { id, ...data } of excluded) batch.set(collection.doc(id), data);
  await batch.commit();
  try {
    const params = { history: "1", from: "2021-02-01", to: "2021-02-01" };
    const first = await request.get(endpoint, { headers, params });
    expect(first.ok()).toBe(true);
    const firstPage = await first.json();
    expect(firstPage.requests).toEqual([]);
    expect(firstPage.nextCursor).toEqual(expect.any(String));
    const outsidePeriod = await request.get(endpoint, {
      headers, params: { ...params, to: "2021-02-02", cursor: firstPage.nextCursor },
    });
    expect(outsidePeriod.status()).toBe(400);
    const second = await request.get(endpoint, {
      headers, params: { ...params, cursor: firstPage.nextCursor },
    });
    expect(second.ok()).toBe(true);
    const page = await second.json();
    expect(page.requests.map(({ id }: { id: string }) => id)).toEqual(ids.slice(2).reverse());
    expect(page.nextCursor).toEqual(expect.any(String));

    const third = await request.get(endpoint, { headers, params: { ...params, cursor: page.nextCursor } });
    expect(third.ok()).toBe(true);
    const next = await third.json();
    expect(next.requests.map(({ id }: { id: string }) => id)).toEqual(ids.slice(0, 2).reverse());
    expect(next.nextCursor).toBeNull();
    const legacy = await request.get(endpoint, { headers });
    expect(legacy.ok()).toBe(true);
    const legacyList = await legacy.json();
    expect(legacyList.requests.length).toBeLessThanOrEqual(100);
    expect(legacyList.requests.some(({ workspaceId }: { workspaceId?: string }) => workspaceId === "outro")).toBe(false);
    expect(legacyList).not.toHaveProperty("nextCursor");
  } finally {
    const cleanup = db.batch();
    for (const id of [...ids, ...excluded.map((doc) => doc.id)]) cleanup.delete(collection.doc(id));
    await cleanup.commit();
  }
});

test("autorizações filtram períodos e enviam férias autorizadas com um único clique", async ({ page }) => {
  test.setTimeout(420_000);
  const now = new Date().toISOString();
  const vacation = {
    id: "vacation-period-e2e",
    sourceType: "vacation",
    status: "ready_to_submit",
    createdAt: now,
    updatedAt: now,
    scheduledFor: recentRequestPeriod().dateTo,
    paymentRail: "pix",
    amount: 200,
    description: "Férias de teste",
    beneficiarySnapshot: { name: "Colaboradora de teste" },
  };
  const settled = {
    ...vacation, id: "boleto-period-e2e", description: "Boleto já pago no banco", sourceType: "expense_boleto",
    paymentRail: "barcode", status: "awaiting_statement", bankStatus: "REALIZADO", bankLiquidationObservedAt: now,
  };
  let submissions = 0;
  let loadedQuery: URLSearchParams | undefined;
  const cursor = "fake-page-token";
  const dispatch = Promise.withResolvers<void>();

  await page.route(/\/api\/financial\/payment-requests\?history=1(?:&|$)/, async (route) => {
    loadedQuery = new URL(route.request().url()).searchParams;
    const nextPage = loadedQuery.has("cursor");
    const requests = nextPage ? [{ ...settled, id: "historical-boleto", description: "Boleto da próxima página" }]
      : [{ ...vacation, status: submissions ? "scheduled" : vacation.status }, settled];
    await route.fulfill({ json: { requests, submissionAvailable: true, nextCursor: nextPage ? null : cursor } });
  });
  await page.route(`**/api/financial/payment-requests/${vacation.id}/submit`, async (route) => {
    expect(route.request().method()).toBe("POST");
    submissions++;
    await dispatch.promise;
    await route.fulfill({ json: { request: { ...vacation, status: "scheduled" } } });
  });

  await page.goto("/login");
  await page.getByLabel("E-mail").fill(E2E_USER.email);
  await page.getByLabel("Senha").fill(E2E_USER.password);
  await page.getByRole("button", { name: "Entrar no sistema" }).click();
  await page.waitForURL((url) => url.pathname !== "/login", { timeout: 180_000 });
  await page.goto("/dashboard/financial/expenses/authorizations", { waitUntil: "domcontentloaded" });

  const row = page.getByRole("listitem").filter({ has: page.getByRole("button", { name: vacation.description }) });
  await expect(row).toBeVisible();
  const recent = recentRequestPeriod();
  expect(loadedQuery?.get("from")).toBe(recent.dateFrom);
  expect(loadedQuery?.get("to")).toBe(recent.dateTo);
  const send = row.getByRole("button", { name: "Enviar ao Inter" });
  try {
    await send.click();
    await expect.poll(() => submissions).toBe(1);
    await expect(send).toBeDisabled();
    await expect(page.getByRole("alertdialog")).toHaveCount(0);
  } finally {
    dispatch.resolve();
  }
  await expect(row.getByText("Agendado no Inter", { exact: true }).filter({ visible: true })).toBeVisible();
  expect(submissions).toBe(1);

  const period = page.getByTestId("payment-request-period");
  await period.click();
  await page.getByLabel("Ano da solicitação").selectOption("2025");
  await page.getByRole("button", { name: "Ano inteiro" }).click();
  await page.getByRole("button", { name: "Aplicar", exact: true }).click();
  await expect.poll(() => loadedQuery?.get("from")).toBe("2025-01-01");
  expect(loadedQuery?.get("to")).toBe("2025-12-31");

  await period.click();
  await page.getByRole("button", { name: /^Selecionar .* de 2025 inteiro$/ }).click();
  await page.getByRole("button", { name: "Aplicar", exact: true }).click();
  await expect.poll(() => loadedQuery?.get("to")).not.toBe("2025-12-31");
  expect(loadedQuery?.get("from")).toMatch(/^2025-\d{2}-01$/);

  await period.click();
  await page.getByRole("button", { name: "Desde sempre", exact: true }).click();
  await page.getByRole("button", { name: "Aplicar", exact: true }).click();
  await expect.poll(() => loadedQuery?.get("from")).toBeNull();
  expect(loadedQuery?.get("to")).toBeNull();
  await page.getByRole("button", { name: "Carregar mais solicitações" }).click();
  await expect.poll(() => loadedQuery?.get("cursor")).toBe(cursor);
  await expect(page.getByRole("button", { name: "Carregar mais solicitações" })).toHaveCount(0);
});
