import assert from "node:assert/strict";
import test from "node:test";
import * as zod from "zod";
import * as preflight from "../../src/features/financial/payment-requests/barcode-bank-preflight";
import * as view from "../../src/features/financial/payment-requests/mobile-view";
import { serverModuleLoader } from "../helpers/load-server-module";

const base = { id: "p1", sourceType: "expense_boleto", paymentRail: "barcode", amount: 10.5, description: "d", createdAt: "2026-12-01",
  status: "awaiting_financial_authorization", barcodeSnapshot: { code: "34191790010104351004791020150008291070026000", dueDate: "2099-01-01" } };

function harness() {
  const state = { authorize: true, submit: true, attested: true, inter: true, fail: false, workspace: "w",
    resource: { ...base } as Record<string, unknown>, calls: [] as string[], changeDuringAction: false };
  type Guard = { expected: string; fingerprint: (request: Record<string, unknown>) => string };
  function checkAtWrite(guard: Guard | undefined) {
    if (state.changeDuringAction) state.resource = { ...state.resource, requestedSettlementAmount: 11.5 };
    if (!guard || guard.expected !== guard.fingerprint(state.resource)) throw new Error("A versão mudou antes da gravação.");
  }
  const load = serverModuleLoader({ zod,
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/security/route-access.server": { requireRouteUser: async () => ({ decoded: { uid: "u", email: "u@demo.invalid" }, userDoc: { username: "U" }, workspace_id: state.workspace,
      isDefaultAdmin: false, permissions: { financial: { view: true, paymentRequests: { view: true, authorize: state.authorize, submit: state.submit } } } }) },
    "@/lib/workspace": { WORKSPACE_ID: "w" },
    "@/lib/integrations/inter/config.server": { isInterConfigured: () => state.inter },
    "@/lib/observability": { AppError: class extends Error { constructor(input: { code: string }) { super(input.code); } } },
    "@/lib/security/mobile-app-attestation.server": { assertMobileAppAttested: () => { if (!state.attested) throw new Error("ATTESTATION"); } },
    "@/lib/security/route-contract": { defineSecurityContract: (value: unknown) => value },
    "@/lib/security/enforcer": { defineSecurityEnforcer: (value: unknown) => value },
    "@/lib/security/secure-route.server": { secureRoute: ({ enforcer }: any, handler: any) => async (request: Request, routeContext: unknown) =>
      handler({ security: await enforcer.enforce({ request, routeContext }) }) },
    "./mobile-view": view,
    "./barcode-bank-preflight": preflight,
    "@/features/financial/payment-requests/mobile-context.server": { loadMobileLinkedExpense: async () => null, loadMobilePayeeNames: async () => new Map() },
    "@/features/financial/payment-requests/mobile-boleto.server": { loadMobileBoletoDocument: async () => null,
      mobileBoletoAvailability: async () => ({ hasDocument: false, documentUnavailableReason: "PDF sem código correspondente" }),
      readMobileBoletoDocument: async () => null,
      checkMobileBoletoBank: async () => { state.calls.push("bank-check"); return { result: "clear", checkedAt: "2026-12-01T00:00:00Z" }; } },
    "./workspace-scope.server": { loadPaymentRequestForAction: async (id: string) => id === "p1" ? state.resource : null },
    "./service.server": {
      authorizePaymentRequest: async (_id: string, _actor: unknown, _send: unknown, guard: Guard) => {
        checkAtWrite(guard); state.calls.push("authorize");
        if (state.fail) throw new Error("banco");
        return { ...state.resource, status: "ready_to_submit" };
      },
      submitPaymentRequest: async (_id: string, _actor: unknown, _reserve: unknown, _send: unknown, options: { versionCheck: Guard; requireClearMobileBoleto?: true }) => {
        assert.equal(options.requireClearMobileBoleto, true);
        checkAtWrite(options.versionCheck); state.calls.push("submit");
        if (state.fail) throw new Error("banco");
        return { ...state.resource, status: "awaiting_bank_approval" };
      },
    },
  });
  const context = (id: string) => ({ params: Promise.resolve({ id }) });
  const module = (path: string) => load(`src/app/api/mobile/payments/[id]/${path}route.ts`) as Record<string, (request: Request, context: unknown) => Promise<Response>>;
  const read = async (id = "p1") => (await module("").GET(new Request("https://demo.invalid/x"), context(id))).json();
  const post = async (operation: "authorize" | "submit", body?: unknown) =>
    (await module(`${operation}/`).POST(new Request("https://demo.invalid/x", { method: "POST", body: JSON.stringify(body ?? { version: (await read()).version }) }), context("p1"))).json();
  const get = async (path: "bank-check/" | "document/") => (await module(path).GET(new Request("https://demo.invalid/x"), context("p1"))).json();
  return { state, read, post, get };
}

test("autorizar e enviar são dois passos, e cada um exige a própria permissão", async () => {
  const { state, read, post } = harness();
  assert.deepEqual((await read()).actions, ["authorize"]);
  assert.equal((await post("authorize")).payment.statusLabel.length > 0, true);
  assert.deepEqual(state.calls, ["authorize"]);
  state.resource = { ...base, status: "ready_to_submit" };
  assert.deepEqual((await read()).actions, ["submit"]);
  await post("submit");
  assert.deepEqual(state.calls, ["authorize", "submit"]);
  state.submit = false;
  assert.deepEqual((await read()).actions, []);
  await assert.rejects(post("submit"), /FORBIDDEN/);
  state.authorize = false; state.resource = { ...base };
  await assert.rejects(post("authorize"), /FORBIDDEN/);
  assert.equal(state.calls.length, 2);
});

test("Pix de ASO sem vencimento continua disponível para autorização após o dia de emissão", async () => {
  const { state, read, post } = harness();
  state.resource = { id: "p1", sourceType: "aso", paymentRail: "pix", amount: 65, description: "ASO",
    createdAt: "2026-12-02T02:30:00.000Z", status: "awaiting_financial_authorization" };
  const detail = await read();
  assert.equal(detail.requestedOn, "2026-12-01");
  assert.equal(detail.payment.dueDate, null);
  assert.equal(detail.payment.scheduledFor, null);
  assert.deepEqual(detail.actions, ["authorize_and_submit"]);
  await post("authorize", { version: detail.version });
  assert.deepEqual(state.calls, ["authorize"]);
});

test("nada é enviado quando o pedido mudou, é de outro ambiente ou o app não é confiável", async () => {
  const { state, read, post } = harness();
  const seen = (await read()).version;
  for (const change of [{ amount: 10.51 }, { requestedSettlementAmount: 11.5 }, { beneficiarySnapshot: { name: "Outro" } },
    { barcodeSnapshot: { ...base.barcodeSnapshot, dueDate: "2099-02-01" } }]) {
    state.resource = { ...base, ...change };
    await assert.rejects(post("authorize", { version: seen }), /CHANGED/);
  }
  state.resource = { ...base };
  await assert.rejects(post("authorize", {}), /INPUT_INVALID/);
  await assert.rejects(post("submit", { version: seen }), /CHANGED/);
  await assert.rejects(read("outro"), /NOT_FOUND/);
  state.workspace = "outro";
  await assert.rejects(read(), /NOT_FOUND/);
  state.workspace = "w"; state.attested = false;
  await assert.rejects(post("authorize", { version: seen }), /ATTESTATION/);
  state.attested = true; state.inter = false; state.resource = { ...base, status: "ready_to_submit" };
  await assert.rejects(post("submit"), /CHANGED/);
  assert.deepEqual(state.calls, []);
});

test("a versão do pagamento no app acompanha autorização e envio até a gravação transacional", async () => {
  const { state, post } = harness();
  state.changeDuringAction = true;
  await assert.rejects(post("authorize"), /AUTHORIZATION_CONFLICT/);
  state.resource = { ...base, status: "ready_to_submit" };
  await assert.rejects(post("submit"), /SUBMISSION_FAILED/);
  assert.deepEqual(state.calls, []);
});

test("rescisão autoriza e envia num passo só; vencido, rejeitado, substituído e recibo ficam na web", async () => {
  const { state, read } = harness();
  state.resource = { ...base, sourceType: "termination" };
  assert.deepEqual((await read()).actions, ["authorize_and_submit"]);
  state.submit = false;
  assert.deepEqual((await read()).actions, []);
  state.submit = true;
  for (const change of [{ barcodeSnapshot: { code: "1", dueDate: "2020-01-01" } }, { status: "failed" }, { supersededByPaymentRequestId: "p2" },
    { sourceType: "document_receipt" }, { bankInstructionOrigin: "inter_dda" }]) {
    state.resource = { ...base, ...change };
    assert.deepEqual((await read()).actions, [], JSON.stringify(change));
  }
});

test("falha depois de chamar o banco vira resultado desconhecido", async () => {
  const { state, post } = harness();
  state.fail = true; state.resource = { ...base, status: "ready_to_submit" };
  await assert.rejects(post("submit"), /SUBMISSION_FAILED/);
  assert.deepEqual(state.calls, ["submit"]);
});

test("consulta ao Inter exige a permissão de envio e vale só para boleto; PDF ausente é recusado", async () => {
  const { state, get } = harness();
  state.resource = { ...base, status: "ready_to_submit" };
  assert.equal((await get("bank-check/")).result, "clear");
  state.submit = false;
  await assert.rejects(get("bank-check/"), /FORBIDDEN/);
  state.submit = true; state.resource = { ...base, paymentRail: "pix" };
  await assert.rejects(get("bank-check/"), /NOT_BOLETO/);
  await assert.rejects(get("document/"), /DOCUMENT_NOT_FOUND/);
  assert.deepEqual(state.calls, ["bank-check"]);
});
