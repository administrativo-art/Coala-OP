import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import type { ServerUserContext } from "../../../src/lib/auth-server";
import type { BankPaymentRequest } from "../../../src/features/financial/payment-requests/types";
import { replacementPreflightContract, replacementPreflightEnforcer } from "../../../src/features/financial/payment-requests/replacement-preflight-access";

const actor = { workspace_id: "coala", isDefaultAdmin: false, permissions: { financial: { view: true, paymentRequests: { view: true, refresh: true } } } } as ServerUserContext;
const payment = { id: "request-fixture", workspaceId: "coala", sourceType: "expense_boleto", paymentRail: "barcode", interRequestId: "inter-fixture" } as BankPaymentRequest;
function execute(options: { user?: ServerUserContext; payment?: BankPaymentRequest | null; id?: string; query?: string; authenticationError?: boolean } = {}) {
  let reads = 0;
  const requestId = options.id ?? payment.id;
  const enforcer = replacementPreflightEnforcer({
    authenticate: async () => { if (options.authenticationError) throw new Error("secret auth error"); return options.user ?? actor; },
    getPayment: async (id) => {
      reads++; assert.equal(id, requestId);
      if (options.payment === null) throw new Error("fixture missing payment");
      return options.payment ?? payment;
    },
  });
  const result = enforcer.enforce({ request: new NextRequest(`https://example.invalid/api/financial/payment-requests/${requestId}/replacement-preflight?${options.query ?? "scheduledFor=2026-12-15"}`),
    routeContext: { params: Promise.resolve({ id: requestId }) }, contract: replacementPreflightContract, observation: undefined });
  return { result, reads: () => reads };
}

test("contrato e enforcer da prévia exigem sessão, leitura/refresh e workspace sem efeitos de escrita", async () => {
  assert.equal(replacementPreflightContract.surface.method, "GET");
  assert.equal(replacementPreflightContract.effects.mode, "read");
  assert.equal(replacementPreflightContract.effects.audit, "none");
  const outcome = await execute().result;
  assert.equal(outcome.resource.id, payment.id);
  assert.deepEqual(outcome.input, { scheduledFor: "2026-12-15" });
  const noSession = execute({ authenticationError: true });
  await assert.rejects(noSession.result, (error: { code?: string }) => error.code === "PAYMENT_REPLACEMENT_PREFLIGHT_AUTHENTICATION_REQUIRED");
  assert.equal(noSession.reads(), 0);
});

test("usuário sem refresh e pedido de outro workspace são recusados", async () => {
  const denied = { ...actor, permissions: { financial: { view: true, paymentRequests: { view: true, refresh: false } } } } as ServerUserContext;
  await assert.rejects(execute({ user: denied }).result, (error: { code?: string }) => error.code === "PAYMENT_REPLACEMENT_PREFLIGHT_FORBIDDEN");
  await assert.rejects(execute({ payment: { ...payment, workspaceId: "other" } }).result, (error: { code?: string }) => error.code === "PAYMENT_REPLACEMENT_PREFLIGHT_NOT_FOUND");
});

for (const scenario of [
  { id: "missing-order", payment: null },
  { id: "ineligible-order", payment: { ...payment, sourceType: "financial_inbox" } as BankPaymentRequest },
  { id: "eligible-order", payment },
]) {
  test(`nega todas as permissões ausentes antes de consultar ${scenario.id}`, async () => {
    for (const permission of ["financial.view", "paymentRequests.view", "paymentRequests.refresh"]) {
      const denied = { ...actor, permissions: { financial: { view: permission !== "financial.view", paymentRequests: {
        view: permission !== "paymentRequests.view", refresh: permission !== "paymentRequests.refresh",
      } } } } as ServerUserContext;
      const execution = execute({ ...scenario, user: denied });
      let bankCalls = 0;
      await assert.rejects(async () => {
        await execution.result;
        bankCalls++;
      }, (error: { code?: string; kind?: string }) => error.code === "PAYMENT_REPLACEMENT_PREFLIGHT_FORBIDDEN" && error.kind === "AUTHORIZATION");
      assert.equal(execution.reads(), 0);
      assert.equal(bankCalls, 0);
    }
  });
}

test("query estrita e origem/código bancário impedem consulta indevida", async () => {
  for (const query of ["scheduledFor=2026-12-15&other=1", "scheduledFor=2026-12-15&scheduledFor=2026-12-16", "scheduledFor=2026-02-30", ""]) {
    const invalid = execute({ query });
    await assert.rejects(invalid.result, (error: { code?: string }) => error.code === "PAYMENT_REPLACEMENT_PREFLIGHT_INPUT_INVALID");
    assert.equal(invalid.reads(), 0);
  }
  for (const patch of [{ sourceType: "financial_inbox" }, { paymentRail: "pix_copy_paste" }, { interRequestId: null }]) {
    await assert.rejects(execute({ payment: { ...payment, ...patch } as BankPaymentRequest }).result,
      (error: { code?: string }) => error.code === "PAYMENT_REPLACEMENT_PREFLIGHT_INELIGIBLE");
  }
});
