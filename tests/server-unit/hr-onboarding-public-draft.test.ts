import assert from "node:assert/strict";
import test from "node:test";

const token = "token-sintetico-1234567890";

test("rascunho: exige ciência do aviso e não guarda saúde sem a ciência específica", async context => {
  const { hrDbAdmin } = await import("../../src/lib/firebase-rh-admin");
  const { saveOnboardingDraft } = await import("../../src/lib/hr/onboarding-public-draft.server");
  const writes: Array<Record<string, unknown>> = [];
  const process = { publicToken: token, publicTokenExpiresAt: new Date(Date.now() + 3_600_000).toISOString() };
  const processRef = { id: "proc", collection: () => ({ doc: () => ({ kind: "filho" }) }) };
  context.mock.method(hrDbAdmin, "runTransaction", async (run: (tx: unknown) => unknown) => run({
    get: async (ref: unknown) => ref === processRef ? { exists: true, data: () => process } : { data: () => undefined },
    set: (_ref: unknown, value: Record<string, unknown>) => { writes.push(value); },
    create: () => undefined,
    update: () => undefined,
  }));

  await assert.rejects(
    saveOnboardingDraft(processRef as never, token, { answers: { fullName: "Pessoa" }, tokenHash: "h" }),
    (error: { code?: string }) => error.code === "ONBOARDING_DRAFT_PRIVACY_REQUIRED",
  );
  await saveOnboardingDraft(processRef as never, token, {
    notice: { version: "1.1", hash: "h", allergyAcknowledged: false },
    answers: { fullName: "Pessoa", hasFoodRestriction: "yes", foodRestrictions: ["Ovos"] },
    tokenHash: "h",
  });
  const saved = writes.at(-1)?.answers as Record<string, unknown>;
  assert.equal(saved.fullName, "Pessoa");
  assert.equal(Array.isArray(saved.foodRestrictions), false, "sem ciência, a informação de saúde é apagada");
  assert.notEqual(saved.hasFoodRestriction, "yes");
  await assert.rejects(
    saveOnboardingDraft(processRef as never, "outro-token", { tokenHash: "h" }),
    (error: { code?: string }) => error.code === "ONBOARDING_DRAFT_CLOSED",
  );
});

test("rascunho: a referência do arquivo salvo vem só do registro do mesmo processo e item", async () => {
  const { storedDraftFile } = await import("../../src/lib/hr/onboarding-public-draft.server");
  const scope = { onboardingId: "proc", slotId: "pis", bucket: "bucket" };
  const record = { status: "stored", slotId: "pis", onboardingId: "proc", path: "hr/onboarding/link-anterior/a.pdf", sha256: "a".repeat(64), downloadToken: "d" };
  assert.equal(storedDraftFile(record, scope)?.filePath, record.path);
  for (const changed of [{ status: "uploading" }, { slotId: "cnh" }, { onboardingId: "outro" }, { path: "financial/a.pdf" }, { downloadToken: null }]) {
    assert.equal(storedDraftFile({ ...record, ...changed }, scope), null);
  }
});

test("devolução: aceita o arquivo salvo, grava número e série e esvazia o rascunho", async context => {
  const { hrDbAdmin } = await import("../../src/lib/firebase-rh-admin");
  const { submitOnboardingDocumentReplacements } = await import("../../src/lib/hr/onboarding-document-resubmission.server");
  const process = {
    publicToken: token, documentResubmissionIds: ["pis"], publicTokenExpiresAt: new Date(Date.now() + 3_600_000).toISOString(),
    publicFormSubmittedAt: "2026-12-29T18:00:00.000Z", currentStage: "document_review", employmentRelationshipType: "clt",
    publicFormAnswers: {}, documents: [{ id: "pis", label: "PIS", status: "rejected", required: true }],
    publicPrivacyAcceptance: { noticeVersion: "1.1" },
  };
  const record = { status: "stored", slotId: "pis", onboardingId: "proc", path: "hr/onboarding/link-anterior/a.pdf", sha256: "a".repeat(64), downloadToken: "d" };
  const updates: Array<Record<string, unknown>> = [], sets: Array<Record<string, unknown>> = [];
  const snapshot = (value: Record<string, unknown>) => ({ data: () => value, get: (key: string) => value[key] });
  context.mock.method(hrDbAdmin, "runTransaction", async (run: (tx: unknown) => unknown) => run({
    get: async (ref: { kind?: string }) => snapshot(ref.kind === "publicDrafts" ? { files: { pis: { fileKey: "k" } } } : ref.kind === "documentFiles" ? record : process),
    update: (_ref: unknown, value: Record<string, unknown>) => { updates.push(value); },
    set: (_ref: unknown, value: Record<string, unknown>) => { sets.push(value); },
    create: () => undefined,
  }));
  await submitOnboardingDocumentReplacements({ sanitizeAnswers: answers => answers, documentsForAnswers: (_answers, documents) => documents,
    ref: { id: "proc", collection: (kind: string) => ({ doc: () => ({ kind }) }) } as never,
    token, bucket: "bucket", files: {}, extractions: new Map(), ctps: { number: "1234567", series: "8909" },
  });
  const update = updates.at(-1)!;
  assert.equal((update.documents as Array<{ filePath: string; status: string }>)[0].filePath, record.path);
  assert.equal(update["publicFormAnswers.ctpsNumber"], "1234567");
  assert.equal(update.publicDraftProgress, null);
  assert.deepEqual(sets.at(-1)?.files, {});
});

test("ciência do aviso vale só na versão vigente", async () => {
  const { onboardingNoticeAccepted } = await import("../../src/lib/hr/onboarding-public-draft.server");
  assert.equal(onboardingNoticeAccepted({ publicFormSubmittedAt: "2026-10-01", publicPrivacyAcceptance: { noticeVersion: "1.0" } }, {}), false);
  assert.equal(onboardingNoticeAccepted({ publicPrivacyAcceptance: { noticeVersion: "1.1" } }, {}), true);
  assert.equal(onboardingNoticeAccepted({}, { noticeVersion: "1.1" }), true);
});
