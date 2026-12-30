import assert from "node:assert/strict";
import test from "node:test";

test("reenvio por campo: página desatualizada é recusada e alergia retirada não deixa dado", async context => {
  const { hrDbAdmin } = await import("../../src/lib/firebase-rh-admin");
  const requested = (id: string) => ({ id, status: "requested", reason: "Informação incorreta", note: null, markedAt: null, markedBy: null });
  let written: Record<string, unknown> | null = null;
  const data = {
    publicToken: "token-sintetico-1234567890", documentResubmissionIds: [],
    publicTokenExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    publicFormSubmittedAt: "2026-12-29T18:00:00.000Z", currentStage: "document_review", employmentRelationshipType: "clt",
    publicPrivacyAcceptance: { noticeVersion: "1.1" }, documents: [],
    publicFormAnswers: { pixKey: "antiga@example.test", ctpsNumber: "1", ctpsSeries: "2", hasFoodRestriction: "yes", foodRestrictions: ["Soja"] },
    fieldCorrections: [requested("pix"), requested("food")],
  };
  context.mock.method(hrDbAdmin, "runTransaction", async (run: (tx: unknown) => unknown) => run({
    get: async (ref: { id?: string }) => ({ data: () => ref.id === "proc" ? data : {} }),
    update: (ref: { id?: string }, value: Record<string, unknown>) => { if (ref.id === "proc") written = value; },
    create: () => undefined,
    set: () => undefined,
  }));
  const { submitOnboardingDocumentReplacements } = await import("../../src/lib/hr/onboarding-document-resubmission.server");
  const send = (fields: Record<string, unknown>) => submitOnboardingDocumentReplacements({
    ref: { id: "proc", collection: () => ({ doc: () => ({ id: "outro" }) }) } as never,
    token: data.publicToken, bucket: "bucket", files: {}, extractions: new Map(), fields,
    sanitizeAnswers: answers => answers.hasFoodRestriction === "yes" ? answers : { ...answers, foodRestrictions: [] },
    documentsForAnswers: (_answers, documents) => documents,
  });

  await assert.rejects(send({ pix: { pixKey: "nova@example.test" } }), (error: { code?: string }) => error.code === "ONBOARDING_RESUBMISSION_FIELDS_CHANGED");
  assert.equal(written, null);

  await send({ pix: { pixKey: "nova@example.test" }, food: { hasFoodRestriction: "no", foodRestrictions: ["Soja"] } });
  const answers = (written as unknown as { publicFormAnswers: Record<string, unknown> }).publicFormAnswers;
  assert.equal(answers.pixKey, "nova@example.test");
  assert.deepEqual(answers.foodRestrictions, []);
});
