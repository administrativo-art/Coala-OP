import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import * as nodeModule from "node:module";
import test from "node:test";
import { NextRequest } from "next/server";

type Value = string | number | boolean | null | undefined | Value[] | { [key: string]: Value };
type DocumentData = Record<string, Value>;
type Reference = { id: string; path: string; get: () => Promise<ReturnType<typeof snapshot>>; collection: typeof collection };
type Effect = [string, ...Array<string | undefined>];
type TransactionAccess = {
  get: (ref: Reference | { query: true }) => Promise<ReturnType<typeof snapshot> | { docs: never[] }>;
  set: (ref: Reference, data: DocumentData, options?: { merge: boolean }) => void;
};
type Actor = {
  decoded: { uid: string };
  workspace_id: string;
  isDefaultAdmin: boolean;
  userDoc: { username: string; unitAccessScope: string; unitAccessUnitIds: string[] };
  permissions: { financial: { view: boolean; paymentRequests: { view: boolean; viewProof: boolean; refresh: boolean };
    expenses: { pay: boolean } } };
};

const documents = new Map<string, DocumentData>();
const effects: Effect[] = [];
const pdf = Buffer.from("%PDF-sintético");
let proxy: string | undefined;
let beforeTransaction: (() => void) | undefined;
let user: Actor;
const originalFetch = globalThis.fetch;

function doc(path: string): Reference {
  const ref: Reference = {
    id: path.slice(path.lastIndexOf("/") + 1),
    path,
    get: async () => snapshot(ref),
    collection: (name: string) => collection(`${path}/${name}`),
  };
  return ref;
}

function collection(name: string): { doc: (id: string) => Reference; where: () => { limit: () => { query: true } } } {
  return {
    doc: (id: string) => doc(`${name}/${id}`),
    where: () => ({ limit: () => ({ query: true }) }),
  };
}

function snapshot(ref: Reference) {
  const data = documents.get(ref.path);
  return { ref, id: ref.id, exists: !!data, data: () => data, get: (field: string) =>
    field.split(".").reduce<Value>((value, key) => value && typeof value === "object" && !Array.isArray(value) ? value[key] : undefined, data) };
}

const database = {
  collection,
  async runTransaction(work: (transaction: TransactionAccess) => Promise<unknown>) {
    beforeTransaction?.();
    const writes: Array<[Reference, DocumentData, { merge: boolean } | undefined]> = [];
    const result = await work({
      get: async (ref) => "query" in ref ? { docs: [] } : snapshot(ref),
      set: (ref, data, options) => writes.push([ref, data, options]),
    });
    for (const [ref, data, options] of writes) {
      documents.set(ref.path, options?.merge ? { ...documents.get(ref.path), ...data } : data);
      effects.push(["write", ref.path]);
    }
    return result;
  },
};

const stub = (body: string) => `data:text/javascript,${encodeURIComponent(body)}`;
const get = (name: string) => `export const ${name} = globalThis.a81Fixtures.${name};`;
type ResolveContext = { parentURL?: string };
type ResolveResult = { url: string; shortCircuit?: boolean };
type ResolveHook = (specifier: string, context: ResolveContext,
  nextResolve: (specifier: string, context: ResolveContext) => ResolveResult) => ResolveResult;
const { registerHooks } = nodeModule as typeof nodeModule & {
  registerHooks: (options: { resolve: ResolveHook }) => { deregister: () => void };
};
const hooks = registerHooks({
  resolve(specifier, context, nextResolve) {
    let body;
    switch (specifier) {
      case "server-only": body = "export {};"; break;
      case "@/lib/auth-server": body = get("requireUser"); break;
      case "@/lib/firebase-admin": body = "export const adminApp = {};"; break;
      case "@/lib/firebase-client-config": body = "export const firebaseClientConfig = { storageBucket: 'synthetic' };"; break;
      case "@/lib/firebase-financial-admin": body = get("financialDbAdmin"); break;
      case "@/lib/firebase-rh-admin": body = get("hrDbAdmin"); break;
      case "firebase-admin/storage": body = get("getStorage"); break;
      case "@/lib/integrations/inter/config.server": body = get("getInterBankingStatusProxyUrl"); break;
      case "@/features/financial/payment-requests/service.server": body = get("refreshPaymentRequest"); break;
      case "@/features/financial/payment-requests/expense-supplier-pix.server": body = get("assertSupplierPixBankClosed"); break;
      case "./reporter": body = "export function reportSystemError() { return { eventId: 'synthetic-event' }; }"; break;
      case "./repository.server":
        if (context.parentURL?.includes("/payment-requests/workspace-scope.server.ts")) body = get("getPaymentRequest");
        break;
    }
    if (body !== undefined) return { url: stub(body), shortCircuit: true };
    return nextResolve(specifier, context);
  },
});

const fixtureGlobals = globalThis as typeof globalThis & { a81Fixtures?: Record<string, unknown> };
fixtureGlobals.a81Fixtures = {
  financialDbAdmin: database,
  hrDbAdmin: { collection: (name: string) => collection(`hr/${name}`) },
  async requireUser(request: NextRequest) {
    if (!request.headers.has("authorization")) throw new Error("Authorization header ausente ou inválido.");
    return user;
  },
  async getPaymentRequest(id: string) {
    return documents.get(`bankPaymentRequests/${id}`);
  },
  getStorage: () => ({ bucket: () => ({ file: (path: string, options?: { generation?: string }) => ({ async download() {
    effects.push(["download", path, options?.generation]);
    return [pdf];
  } }) }) }),
  getInterBankingStatusProxyUrl: () => proxy,
  async refreshPaymentRequest(id: string, actor: { workspaceId: string }, _readBank: unknown, resource: { id: string }) {
    effects.push(["refresh", id, actor.workspaceId, resource.id]);
    return { ...resource, status: "scheduled" };
  },
  async assertSupplierPixBankClosed(request: { id: string }) {
    effects.push(["bank-status", request.id]);
  },
};
globalThis.fetch = async (url, options) => {
  const target = new URL(url instanceof Request ? url.url : String(url));
  assert.ok(proxy && target.origin === proxy, "Qualquer rede fora do stub é proibida");
  effects.push(["proxy", String(url), options?.method, new Headers(options?.headers).get("authorization") ?? undefined]);
  return Response.json({ request: { id: "order", status: "scheduled" } });
};

const { GET: proof } = await import("../../src/app/api/financial/payment-requests/[id]/proof/route");
const { POST: refresh } = await import("../../src/app/api/financial/payment-requests/[id]/refresh/route");
const { POST: report } = await import("../../src/app/api/financial/expenses/[expenseId]/payments/route");

test.after(() => {
  hooks.deregister();
  globalThis.fetch = originalFetch;
  delete fixtureGlobals.a81Fixtures;
});

const proofPath = "financial/payment-proofs/order/comprovante-pagamento.pdf";
const expense = { workspaceId: "coala", unitId: "unit-a", status: "pending", provisionType: "actual", totalValue: 40 };
const order = { id: "order", sourceType: "expense_boleto", sourceId: "expense", expenseId: "expense",
  installmentNumber: 1, status: "paid", workspaceId: "coala", proofStoragePath: proofPath };
const manualBody = { idempotencyKey: "synthetic-key-01", paidAt: "2026-12-19T09:00:00-03:00",
  splits: [{ accountId: "account", accountName: "Conta", paymentMethodId: "cash", paymentMethodLabel: "Dinheiro", amount: 10 }] };

test.beforeEach(() => {
  effects.length = 0;
  documents.clear();
  proxy = undefined;
  beforeTransaction = undefined;
  user = {
    decoded: { uid: "actor" }, workspace_id: "coala", isDefaultAdmin: false,
    userDoc: { username: "Pessoa sintética", unitAccessScope: "selected", unitAccessUnitIds: ["unit-a"] },
    permissions: { financial: { view: true, paymentRequests: { view: true, viewProof: true, refresh: true },
      expenses: { pay: true } } },
  };
  documents.set("expenses/expense", { ...expense, paymentRequestId: "order" });
  documents.set("bankPaymentRequests/order", order);
  documents.set("bankAccounts/account", { workspaceId: "coala", active: true, name: "Conta cadastrada",
    paymentMethods: [{ id: "cash", label: "Dinheiro cadastrado" }] });
});

function invoke(action: typeof proof | typeof refresh | typeof report,
  { authorized = true, body, paymentRequestId = "order" }:
    { authorized?: boolean; body?: unknown; paymentRequestId?: string } = {}) {
  const isReport = action === report;
  const suffix = isReport ? "expenses/expense/payments" : `payment-requests/${paymentRequestId}/${action === proof ? "proof" : "refresh"}`;
  const request = new NextRequest(`http://localhost/api/financial/${suffix}`, {
    method: action === proof ? "GET" : "POST",
    headers: authorized ? { authorization: "Bearer synthetic" } : {},
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (isReport) return report(request, { params: Promise.resolve({ expenseId: "expense" }) });
  const paymentAction = action === proof ? proof : refresh;
  return paymentAction(request, { params: Promise.resolve({ id: paymentRequestId }) });
}

async function assertDenied(response: Response, status: number) {
  assert.equal(response.status, status);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  const payload = await response.json();
  assert.deepEqual(Object.keys(payload), ["error"]);
  assert.equal(typeof payload.error.code, "string");
  assert.doesNotMatch(JSON.stringify(payload), /synthetic-key|payment-proofs|unit-a|beneficiarySnapshot/);
  assert.deepEqual(effects, []);
  return payload;
}

test("autenticação, permissão pai e permissão de cada ação precedem efeitos", async () => {
  for (const action of [proof, refresh, report]) await assertDenied(await invoke(action, { authorized: false }), 401);
  const permissions = user.permissions.financial;
  permissions.view = false;
  for (const action of [proof, refresh, report]) await assertDenied(await invoke(action), 403);
  permissions.view = true;
  permissions.paymentRequests.viewProof = false;
  await assertDenied(await invoke(proof), 403);
  permissions.paymentRequests.refresh = false;
  await assertDenied(await invoke(refresh), 403);
  permissions.expenses.pay = false;
  await assertDenied(await invoke(report), 403);
});

test("isolamento por workspace, unidade e vínculo antecede a leitura e o refresh local ou remoto", async () => {
  for (const denied of [
    { ...expense, workspaceId: "other", paymentRequestId: "order" },
    { ...expense, unitId: "unit-b", paymentRequestId: "order" },
    { ...expense, paymentRequestId: "other-order" },
  ]) {
    documents.set("expenses/expense", denied);
    await assertDenied(await invoke(proof), 404);
    await assertDenied(await invoke(refresh), 404);
    proxy = "https://synthetic.invalid";
    await assertDenied(await invoke(refresh), 404);
    proxy = undefined;
  }
  user.isDefaultAdmin = true;
  documents.set("bankPaymentRequests/order", { ...order, workspaceId: "other" });
  await assertDenied(await invoke(proof), 404);
});

test("PDF vinculado preserva bytes e cache, inclusive legado sem pins", async () => {
  const response = await invoke(proof);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("content-type"), "application/pdf");
  assert.equal(response.headers.get("cache-control"), "private, no-store");
  assert.deepEqual(Buffer.from(await response.arrayBuffer()), pdf);
  assert.deepEqual(effects.splice(0), [["download", proofPath, undefined]]);

  documents.set("bankPaymentRequests/order", { ...order, proofGeneration: "42",
    proofSha256: createHash("sha256").update(pdf).digest("hex") });
  assert.equal((await invoke(proof)).status, 200);
  assert.deepEqual(effects.splice(0), [["download", proofPath, "42"]]);
  documents.set("bankPaymentRequests/order", { ...order, proofStoragePath: "unrelated-object" });
  await assertDenied(await invoke(proof), 404);
});

test("refresh preserva o envelope da CLI local e pelo proxy", async () => {
  for (const useProxy of [false, true]) {
    proxy = useProxy ? "https://synthetic.invalid" : undefined;
    const response = await invoke(refresh);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal((await response.json()).request.id, "order");
  }
  assert.deepEqual(effects, [
    ["refresh", "order", "coala", "order"],
    ["proxy", "https://synthetic.invalid/api/financial/payment-requests/order/refresh", "POST", "Bearer synthetic"],
  ]);
});

test("baixa verifica escopo antes da consulta bancária e novamente na transação", async () => {
  const pix = { ...order, sourceType: "expense_supplier_pix", status: "rejected", interRequestId: "synthetic-bank-id" };
  documents.set("bankPaymentRequests/order", pix);
  documents.set("expenses/expense", { ...expense, unitId: "unit-b", paymentRequestId: "order" });
  await assertDenied(await invoke(report, { body: manualBody }), 404);

  documents.set("expenses/expense", expense);
  documents.set("expenses/forecast", { ...expense, unitId: "unit-b", provisionType: "forecast" });
  await assertDenied(await invoke(report, { body: { ...manualBody, forecastExpenseId: "forecast" } }), 404);

  beforeTransaction = () => documents.set("expenses/expense", { ...expense, workspaceId: "other" });
  await assertDenied(await invoke(report, { body: manualBody }), 404);
});

for (const target of ["expense", "forecast"]) {
  test(`baixa com Pix elegível recusa ${target} sem workspace antes de consultar a ordem ou iniciar a transação`, async () => {
    documents.set("bankPaymentRequests/order", { ...order, sourceType: "expense_supplier_pix", status: "rejected",
      interRequestId: "synthetic-bank-id", updatedAt: "2026-12-19T12:00:00Z" });
    documents.set("expenses/forecast", { ...expense, provisionType: "forecast" });
    const key = "expenses/" + target;
    documents.set(key, { ...documents.get(key), workspaceId: undefined });
    const original = structuredClone(documents);
    let started = false;
    beforeTransaction = () => { started = true; };
    await assertDenied(await invoke(report, { body: { ...manualBody, forecastExpenseId: "forecast" } }), 400);
    assert.equal(started, false);
    assert.deepEqual(documents, original);
  });

  for (const phase of ["antes da", "durante a"]) {
    test(`baixa recusa ${target} sem workspace explícito ${phase} transação com previsão`, async () => {
      documents.set("expenses/expense", expense);
      documents.set("expenses/forecast", { ...expense, provisionType: "forecast" });
      const key = "expenses/" + target;
      const removeWorkspace = () => documents.set(key, { ...documents.get(key), workspaceId: undefined });
      if (phase === "antes da") removeWorkspace();
      const expected = structuredClone(documents);
      expected.set(key, { ...expected.get(key), workspaceId: undefined });
      if (phase === "durante a") beforeTransaction = removeWorkspace;
      await assertDenied(await invoke(report, { body: { ...manualBody, forecastExpenseId: "forecast" } }), 400);
      assert.deepEqual(documents, expected);
      assert.equal(documents.get("expenses/expense")?.status, "pending");
    });
  }
}

test("baixa grava atomicamente e repetir a chave retorna a baixa existente", async () => {
  documents.set("expenses/expense", expense);
  const created = await invoke(report, { body: manualBody });
  assert.equal(created.status, 201);
  const payload = await created.json();
  assert.equal(payload.idempotent, false);
  const written = snapshot(doc(`payments/${payload.payment.id}`));
  assert.deepEqual(written.get("splits"), [{ ...manualBody.splits[0],
    accountName: "Conta cadastrada", paymentMethodLabel: "Dinheiro cadastrado" }]);
  assert.ok(effects.some(([effect, path]) => effect === "write" && path?.startsWith("payments/")));
  const prior = effects.slice();
  const repeated = await invoke(report, { body: manualBody });
  assert.equal(repeated.status, 200);
  assert.equal((await repeated.json()).idempotent, true);
  assert.deepEqual(effects, prior);
});

test("refresh admite vínculo recíproco da caixa, ASO e rescisão sem ampliar unidades", async () => {
  documents.set("bankPaymentRequests/order", { ...order, sourceType: "financial_inbox", sourceId: "inbox" });
  documents.set("expenses/expense", expense);
  documents.set("financialInboxMessages/inbox", { workspaceId: "coala", linkedExpenseId: "expense", paymentRequestId: "order" });
  assert.equal((await invoke(refresh)).status, 200);
  effects.length = 0;

  for (const [sourceType, collectionPath, link] of [
    ["aso", "onboardingProcesses", { asoWorkflow: { paymentRequestId: "order" } }],
    ["termination", "terminationProcesses", { payment: { requestId: "order" } }],
  ] as const) {
    documents.set("bankPaymentRequests/order", { id: "order", sourceType, sourceId: "process", status: "scheduled" });
    documents.set(`hr/${collectionPath}/process`, { unitId: "unit-a", ...link });
    assert.equal((await invoke(refresh)).status, 200);
    effects.length = 0;
    documents.set(`hr/${collectionPath}/process`, { unitId: "unit-b", ...link });
    await assertDenied(await invoke(refresh), 404);
  }
});

test("baixa de Pix encerrado consulta apenas a ordem validada e mantém a baixa transacional", async () => {
  const pix = { ...order, sourceType: "expense_supplier_pix", status: "rejected",
    interRequestId: "synthetic-bank-id", updatedAt: "2026-12-19T12:00:00Z" };
  documents.set("bankPaymentRequests/order", { ...pix, expenseId: "other-expense" });
  await assertDenied(await invoke(report, { body: manualBody }), 400);

  documents.set("bankPaymentRequests/order", pix);
  const result = await invoke(report, { body: manualBody });
  assert.equal(result.status, 201);
  assert.deepEqual(effects[0], ["bank-status", "order"]);
  assert.ok(effects.some(([effect, path]) => effect === "write" && path?.startsWith("payments/")));
});

test("origens globais enumeradas exigem perfil de todas as unidades e origens desconhecidas são recusadas", async () => {
  for (const sourceType of ["generated_receipt", "document_receipt", "vacation"]) {
    documents.set("bankPaymentRequests/order", { id: "order", sourceType, sourceId: "source", workspaceId: "coala" });
    user.userDoc.unitAccessScope = "selected";
    await assertDenied(await invoke(refresh), 404);
    user.userDoc.unitAccessScope = "all";
    assert.equal((await invoke(refresh)).status, 200);
    effects.length = 0;
  }
  documents.set("bankPaymentRequests/order", { ...order, sourceType: "unknown" });
  await assertDenied(await invoke(proof), 404);
  documents.set("bankPaymentRequests/order", { id: "order", sourceType: "unknown", sourceId: "source" });
  await assertDenied(await invoke(refresh), 404);
});

test("baixa exige obrigação compatível e vinculada à despesa antes de gravar", async () => {
  documents.set("expenses/expense", { ...expense, obligationId: "declared" });
  for (const obligation of [
    { workspaceId: "other", sourceId: "expense" },
    { workspaceId: "coala", sourceId: "different-expense" },
    { workspaceId: "coala", unitId: "unit-b", sourceId: "expense" },
  ]) {
    documents.set("financialObligations/declared", { ...obligation, sourceType: "EXPENSE" });
    await assertDenied(await invoke(report, { body: manualBody }), 400);
  }
  // Obrigações antigas eram gravadas sem workspace, mas mantêm a origem explícita.
  documents.set("financialObligations/declared", { sourceType: "EXPENSE", sourceId: "expense" });
  assert.equal((await invoke(report, { body: manualBody })).status, 201);
  assert.equal(documents.get("financialObligations/declared")?.workspaceId, "coala");
});

test("baixa recusa conta, unidade ou forma de pagamento incompatível sem gravar", async () => {
  documents.set("expenses/expense", expense);
  const account = documents.get("bankAccounts/account")!;
  for (const invalid of [
    { ...account, active: false },
    { ...account, workspaceId: "other" },
    { ...account, unitId: "unit-b" },
    { ...account, paymentMethods: [{ id: "different", label: "Outro método" }] },
  ]) {
    documents.set("bankAccounts/account", invalid);
    await assertDenied(await invoke(report, { body: manualBody }), 400);
  }
  documents.delete("bankAccounts/account");
  await assertDenied(await invoke(report, { body: manualBody }), 400);
});

test("encargos da baixa preservam o workspace e a unidade da despesa de origem", async () => {
  documents.set("expenses/expense", { ...expense, workspaceId: undefined });
  documents.set("accounts/charges", { workspaceId: "coala", name: "Juros e multas", active: true, isGroup: false });
  const result = await invoke(report, { body: { ...manualBody, interest: 2, chargesAccountPlanId: "charges" } });
  assert.equal(result.status, 201);
  const { payment } = await result.json();
  const paymentDocument = snapshot(doc(`payments/${payment.id}`));
  const chargeId = paymentDocument.get("manualChargeExpenseId");
  assert.equal(typeof chargeId, "string");
  const charge = snapshot(doc(`expenses/${chargeId}`));
  assert.equal(charge.get("originExpenseId"), "expense");
  assert.equal(charge.get("workspaceId"), "coala");
  assert.equal(charge.get("unitId"), "unit-a");
  assert.equal(charge.get("totalValue"), 2);
});

test("baixa reutiliza a obrigação preexistente da fatura de cartão", async () => {
  documents.set("expenses/expense", { ...expense, cardStatementId: "statement", obligationId: "card-obligation" });
  documents.set("financialObligations/card-obligation", { sourceType: "CARD_STATEMENT", sourceId: "statement" });

  const response = await invoke(report, { body: manualBody });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).payment.obligationId, "card-obligation");
  assert.equal(documents.get("financialObligations/card-obligation")?.sourceId, "statement");
});

test("baixa reutiliza a obrigação da caixa de entradas ligada à despesa e à previsão", async () => {
  documents.set("expenses/expense", { ...expense, obligationId: "inbox-obligation", reconciledProvisionId: "forecast" });
  documents.set("expenses/forecast", { ...expense, provisionType: "forecast", status: "reconciled", replacedByExpenseId: "expense" });
  documents.set("financialObligations/inbox-obligation", { sourceType: "financial_inbox", sourceId: "message",
    primaryInboxMessageId: "message", actualExpenseId: "expense", forecastExpenseId: "forecast" });

  const response = await invoke(report, { body: manualBody });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).payment.obligationId, "inbox-obligation");
  assert.equal(documents.get("financialObligations/inbox-obligation")?.primaryInboxMessageId, "message");
});

test("baixa reutiliza a obrigação preexistente da previsão da mesma série e competência", async () => {
  const series = { provisionSeriesKey: "synthetic-series", provisionCompetence: "2026-12" };
  documents.set("expenses/expense", { ...expense, ...series });
  documents.set("expenses/forecast", { ...expense, ...series, provisionType: "forecast", status: "provisioned", obligationId: "forecast-obligation" });
  documents.set("financialObligations/forecast-obligation", { sourceType: "EXPENSE", sourceId: "forecast" });

  const response = await invoke(report, { body: { ...manualBody, forecastExpenseId: "forecast" } });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).payment.obligationId, "forecast-obligation");
  assert.equal(documents.get("expenses/forecast")?.replacedByExpenseId, "expense");
});

test("refresh preserva produtores legados com despesa e recibo documental sem despesa", async () => {
  const source = { id: "order", expenseId: "expense", status: "scheduled" };
  const records = [
    { order: { ...source, sourceType: "generated_receipt", sourceId: "receipt" },
      expense: { ...expense, generatedReceiptId: "receipt", paymentRequestId: "order" } },
    { order: { ...source, sourceType: "consultancy_provision", sourceId: "forecast" },
      expense: { ...expense, sourceType: "consultancy_contract_payment", reconciledProvisionId: "forecast", paymentRequestId: "order" } },
    { order: { ...source, sourceType: "vacation", sourceId: "vacation" },
      expense: { ...expense, unitId: null, originModule: "hr_vacation", referenceResultCenterId: "unit-a",
        sourceType: "vacation", sourceId: "vacation", paymentRequestId: "order" } },
  ];
  for (const record of records) {
    documents.set("bankPaymentRequests/order", record.order);
    documents.set("expenses/expense", record.expense);
    const response = await invoke(refresh);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).request.id, "order");
  }

  const receiptId = "generated-document";
  const paymentRequestId = `document_receipt_${createHash("sha256").update(receiptId).digest("hex").slice(0, 40)}`;
  documents.set(`bankPaymentRequests/${paymentRequestId}`, { id: paymentRequestId, workspaceId: "coala",
    sourceType: "document_receipt", sourceId: receiptId, status: "scheduled" });
  user.userDoc.unitAccessScope = "all";
  const response = await invoke(refresh, { paymentRequestId });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).request.id, paymentRequestId);
});

test("unidade do snapshot de compra exige ID de pedido válido e coincidente", async () => {
  const purchaseExpense = { ...expense, unitId: null, originModule: "purchasing", paymentRequestId: "order" };
  const purchaseOrder = { ...order, sourceType: "expense_supplier_pix", installmentNumber: undefined };

  for (const [expenseOrderId, snapshotOrderId] of [
    [undefined, undefined],
    ["invalid/id", "invalid/id"],
    ["order-a", "order-b"],
  ]) {
    documents.set("expenses/expense", { ...purchaseExpense, purchaseOrderId: expenseOrderId });
    documents.set("bankPaymentRequests/order", { ...purchaseOrder,
      purchasePixSource: { purchaseOrderId: snapshotOrderId, unitId: "unit-a" } });
    await assertDenied(await invoke(proof), 404);
    await assertDenied(await invoke(refresh), 404);
  }

  documents.set("expenses/expense", { ...purchaseExpense, purchaseOrderId: "order-a" });
  documents.set("bankPaymentRequests/order", { ...purchaseOrder,
    purchasePixSource: { purchaseOrderId: "order-a", unitId: "unit-a" } });
  assert.equal((await invoke(proof)).status, 200);
  assert.equal((await invoke(refresh)).status, 200);
});

test("entrada direta da baixa interrompe a transação se a despesa mudar de workspace", async () => {
  const { registerReportedPayment } = await import("../../src/features/financial/obligations/service.server");
  documents.set("expenses/expense", expense);
  beforeTransaction = () => documents.set("expenses/expense", { ...expense, workspaceId: "other" });

  await assert.rejects(registerReportedPayment("expense", { ...manualBody, notes: "", interest: 0, fine: 0 },
    { uid: "operator" }), { code: "EXPENSE_NOT_FOUND" });
  assert.deepEqual(effects, []);
});

test("replay preserva 200 e o identificador da baixa sem devolver dados de conta persistidos", async () => {
  documents.set("expenses/expense", expense);
  const first = await invoke(report, { body: manualBody });
  assert.equal(first.status, 201);
  const created = await first.json();
  const priorEffects = effects.slice();

  documents.set("bankAccounts/account", { workspaceId: "other", active: true, name: "Conta fora do escopo" });
  const response = await invoke(report, { body: manualBody });
  assert.equal(response.status, 200);
  const replay = await response.json();
  assert.deepEqual(replay, { payment: { id: created.payment.id }, summary: created.summary, idempotent: true });
  assert.doesNotMatch(JSON.stringify(replay), /splits|Conta cadastrada|Dinheiro cadastrado|Conta fora do escopo/);
  assert.deepEqual(effects, priorEffects);
});

const deniedReplayCases = [
  {
    name: "operador perdeu a permissão de baixa",
    status: 403,
    change: () => { user.permissions.financial.expenses.pay = false; },
  },
  {
    name: "despesa está em outra unidade",
    status: 404,
    change: () => {
      documents.set("expenses/expense", { ...documents.get("expenses/expense"), unitId: "unit-b" });
    },
  },
  {
    name: "pagamento persistido pertence a outro workspace",
    status: 400,
    change: (paymentPath: string) => {
      documents.set(paymentPath, { ...documents.get(paymentPath), workspaceId: "other-workspace" });
    },
  },
  {
    name: "pagamento persistido pertence a outra despesa",
    status: 400,
    change: (paymentPath: string) => {
      documents.set(paymentPath, { ...documents.get(paymentPath), expenseId: "other-expense" });
    },
  },
];

for (const { name, status, change } of deniedReplayCases) {
  test(`replay recusa sem revelar dados quando ${name}`, async () => {
    documents.set("expenses/expense", expense);
    const first = await invoke(report, { body: manualBody });
    assert.equal(first.status, 201);
    const { payment } = await first.json();
    const paymentPath = `payments/${payment.id}`;
    assert.equal(documents.get(paymentPath)?.expenseId, "expense");

    change(paymentPath);
    const beforeReplay = structuredClone(documents);
    effects.length = 0;
    const payload = await assertDenied(await invoke(report, { body: manualBody }), status);
    const body = JSON.stringify(payload);
    assert.ok(!body.includes(payment.id));
    assert.doesNotMatch(body, /summary|splits|accountId|Conta cadastrada|Dinheiro cadastrado|other-workspace|other-expense/);
    assert.deepEqual(structuredClone(documents), beforeReplay);
  });
}
