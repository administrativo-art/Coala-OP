import assert from "node:assert/strict";
import test from "node:test";
import * as zod from "zod";
import * as view from "../../src/features/financial/payment-requests/mobile-view";
import { serverModuleLoader } from "../helpers/load-server-module";

const request = (id: string, extra: Record<string, unknown> = {}) => ({ id, sourceType: "expense_boleto", paymentRail: "barcode", amount: 10,
  description: id, status: "ready_to_submit", createdAt: "2026-12-01",
  barcodeSnapshot: { code: "34191790010104351004791020150008291070026000", dueDate: "2026-12-30", beneficiaryDocument: "22222222000122" }, ...extra });

test("rota de pagamentos do app exige atestação e permissão, valida o escopo, inclui revisão de favorecido e avisa corte", async () => {
  let allowed = true, attested = true, openCount = 1, recentReads = 0;
  const load = serverModuleLoader({ zod,
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/auth-server": { requireUser: async () => ({ decoded: { uid: "u" }, workspace_id: "w", isDefaultAdmin: false,
      permissions: { financial: { view: true, paymentRequests: { view: allowed } } } }) },
    "@/lib/workspace": { WORKSPACE_ID: "w" },
    "@/lib/observability": { AppError: class extends Error { constructor(input: { code: string }) { super(input.code); } } },
    "@/lib/security/mobile-app-attestation.server": { assertMobileAppAttested: () => { if (!attested) throw new Error("ATTESTATION"); } },
    "@/lib/security/route-contract": { defineSecurityContract: (value: unknown) => value },
    "@/lib/security/enforcer": { defineSecurityEnforcer: (value: unknown) => value },
    "@/lib/security/secure-route.server": { secureRoute: ({ enforcer }: any, handler: any) => async (input: Request) => {
      const next = Object.assign(input, { nextUrl: new URL(input.url) });
      return handler({ security: await enforcer.enforce({ request: next }) });
    } },
    "@/features/financial/payment-requests/mobile-view": view,
    "@/features/financial/payment-requests/mobile-context.server": { loadMobileExpenseContexts: async () => new Map(), loadMobilePayeeNames: async () => new Map() },
    "@/features/financial/payment-requests/repository.server": {
      listPaymentRequestsInStatuses: async (statuses: string[]) => {
        if (statuses.includes("ready_to_submit")) return Array.from({ length: openCount }, (_, index) => request(`open-${index}`));
        if (statuses.includes("awaiting_bank_approval")) return [request("approval", { status: "awaiting_bank_approval", createdAt: "2026-09-01" })];
        return [];
      },
      listPaymentRequestsForBeneficiaryReview: async () => ({ truncated: false, requests: [request("review", { status: "paid", beneficiaryVerificationStatus: "divergent" }),
        request("alheio", { workspaceId: "outro", status: "paid", beneficiaryVerificationStatus: "divergent" })] }),
      listPaymentRequests: async () => { recentReads++; return [request("open-0"), request("old", { status: "paid" })]; },
    },
  });
  const { GET } = load("src/app/api/mobile/payments/route.ts") as { GET: (input: Request) => Promise<Response> };
  const get = async (query = "") => (await GET(new Request(`https://demo.invalid/api/mobile/payments${query}`))).json();

  const home = await get("?scope=open");
  assert.deepEqual(home.payments.map((item: any) => [item.id, item.group]), [
    ["open-0", "send"], ["approval", "bank"], ["review", "attention"],
  ]);
  assert.equal(home.truncated, false);
  assert.equal(recentReads, 0);
  assert.doesNotMatch(JSON.stringify(home), /34191790/);

  const screen = await get();
  assert.deepEqual(screen.payments.map((item: any) => item.id), ["open-0", "old", "approval", "review"]);

  openCount = 500;
  assert.equal((await get("?scope=open")).truncated, true);
  await assert.rejects(get("?scope=all"), /INPUT_INVALID/);
  await assert.rejects(get("?workspace=outro"), /INPUT_INVALID/);
  allowed = false;
  await assert.rejects(get(), /FORBIDDEN/);
  allowed = true; attested = false;
  await assert.rejects(get(), /ATTESTATION/);
});
