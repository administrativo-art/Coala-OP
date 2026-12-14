import assert from "node:assert/strict";
import test from "node:test";
import * as zod from "zod";
import { serverModuleLoader } from "../helpers/load-server-module";

test("API exige sangria, atestação e permissão e diferencia captura de revisão company_payment", async () => {
  let allowed = true, attested = 0;
  const received: Array<Record<string, any>> = [];
  const load = serverModuleLoader({ zod,
    "next/server": { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } },
    "@/lib/auth-server": { requireUser: async () => ({ decoded: { uid: "operator" }, workspace_id: "demo", isDefaultAdmin: false, permissions: { app: { localPurchase: { register: allowed } } } }) },
    "@/lib/observability/app-error": { AppError: class extends Error { constructor(input: { code: string }) { super(input.code); } } },
    "@/lib/security/mobile-app-attestation.server": { assertMobileAppAttested: () => { attested++; } },
    "@/lib/security/route-contract": { defineSecurityContract: (value: unknown) => value },
    "@/lib/security/enforcer": { defineSecurityEnforcer: (value: unknown) => value },
    "@/lib/security/secure-route.server": { secureRoute: ({ enforcer }: any, handler: any) => async (request: Request) => handler({ security: await enforcer.enforce({ request }) }) },
    "@/features/financial/inbox/mobile-upload.server": { ingestFinancialMobileUpload: async (input: any) => { received.push(input); return input.metadata.fundingSource === "cash_withdrawal"
      ? { kind: "cash_withdrawal_evidence", id: "captured", status: "awaiting_audit", duplicate: false, evidence: { auditConfigured: false, ocrStatus: "unavailable" } }
      : { id: "review", status: "pending_review", duplicate: false, analysis: { supplierName: "Synthetic" } }; } },
  });
  const { POST } = load("src/app/api/financial/inbox/mobile-upload/route.ts") as { POST: (request: Request) => Promise<Response> };
  const send = (fundingSource: string, extra: Record<string, string> = {}) => {
    const form = new FormData();
    for (const [key, value] of Object.entries({ submissionId: "0d19a914-a602-453b-996e-61442e0b9e3d", fundingSource, ...extra })) form.set(key, value);
    form.set("receipt", new File([new Uint8Array([0xff, 0xd8, 0xff, 0x00])], "synthetic.jpg", { type: "image/jpeg" }));
    return POST(new Request("https://demo.invalid/api/financial/inbox/mobile-upload", { method: "POST", body: form }));
  };
  await assert.rejects(send("cash_withdrawal"), /METADATA_INVALID/);
  const source = { unitId: "u", withdrawalSourceId: "a".repeat(64), withdrawalDate: "2026-12-14" };
  const capture = await send("cash_withdrawal", source);
  assert.equal(capture.status, 201);
  assert.equal((await capture.json()).submission.kind, "cash_withdrawal_evidence");
  assert.equal(received[0]?.metadata.withdrawalSourceId, source.withdrawalSourceId);
  const company = await send("company_payment");
  assert.equal((await company.json()).submission.kind, "purchase_review");
  await assert.rejects(send("company_payment", source), /METADATA_INVALID/);
  await assert.rejects(send("cash_withdrawal", { ...source, expenseId: "controlled-by-client" }), /FIELDS_INVALID/);
  allowed = false;
  await assert.rejects(send("cash_withdrawal", source), /UPLOAD_FORBIDDEN/);
  assert.equal(received.length, 2); assert.equal(attested, 6);
});
