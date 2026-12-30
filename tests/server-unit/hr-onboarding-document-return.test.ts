import assert from "node:assert/strict";
import test from "node:test";

test("devolução: e-mail que falha não lança e reenvio sem número e série é recusado", async context => {
  const { hrDbAdmin } = await import("../../src/lib/firebase-rh-admin");
  const writes: Array<Record<string, unknown>> = [];
  context.mock.method(hrDbAdmin, "collection", () => ({
    doc: (id: string) => ({ id, set: async (value: Record<string, unknown>) => { writes.push(value); } }),
  }));
  context.mock.method(globalThis, "fetch", async () => { throw new Error("rede indisponível"); });
  process.env.RESEND_API_KEY = "teste-sintetico";

  const { sendOnboardingDocumentReturnEmail } = await import("../../src/lib/email/onboarding-document-return");
  const result = await sendOnboardingDocumentReturnEmail({
    onboardingId: "proc", subjectKeys: [], recipient: "pessoa@example.test", candidateName: "Pessoa Sintética",
    token: "token-sintetico-1234567890", expiresAt: "2026-12-30T20:00:00.000Z", items: ["PIS / NIS"],
  });
  assert.equal(result.status, "failed");
  assert.equal(writes.at(-1)?.status, "failed");

  let acceptedVersion = "1.0";
  context.mock.method(hrDbAdmin, "runTransaction", async (run: (tx: unknown) => unknown) => run({
    get: async () => ({ data: () => ({
      publicToken: "token-sintetico-1234567890", documentResubmissionIds: ["pis"],
      publicTokenExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
      publicFormSubmittedAt: "2026-12-29T18:00:00.000Z", currentStage: "document_review",
      employmentRelationshipType: "clt", publicFormAnswers: {},
      documents: [{ id: "pis", label: "PIS", status: "rejected", required: true }],
      publicPrivacyAcceptance: { noticeVersion: acceptedVersion },
    }) }),
    update: () => assert.fail("não deveria gravar"),
    create: () => assert.fail("não deveria gravar"),
  }));
  const { submitOnboardingDocumentReplacements } = await import("../../src/lib/hr/onboarding-document-resubmission.server");
  const attempt = (code: string) => assert.rejects(
    submitOnboardingDocumentReplacements({ sanitizeAnswers: answers => answers, documentsForAnswers: (_answers, documents) => documents,
      ref: { id: "proc", collection: () => ({ doc: () => ({}) }) } as never,
      token: "token-sintetico-1234567890", bucket: "bucket", files: { pis: {} }, extractions: new Map(),
    }),
    (error: { code?: string }) => error.code === code,
  );
  // Com o aviso antigo nada é gravado; com o vigente, ainda falta número e série.
  await attempt("ONBOARDING_RESUBMISSION_PRIVACY_REQUIRED");
  acceptedVersion = "1.1";
  await attempt("ONBOARDING_RESUBMISSION_CTPS_REQUIRED");
});
