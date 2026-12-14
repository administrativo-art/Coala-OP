import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { cashEvidenceHarness } from "../helpers/cash-evidence-harness";
import { mobileInboxDocumentId } from "../../src/features/financial/inbox/mobile-upload";

test("commit interrompido retoma a origem já validada após a janela, mas novo envio continua limitado", async () => {
  const f = cashEvidenceHarness(), id = mobileInboxDocumentId("demo", f.input.metadata.submissionId);
  f.state.failFinalCommitOnce = true;
  await assert.rejects(f.capture.ingestCashWithdrawalEvidence(f.input), /synthetic-final-commit-failure/);
  const original = structuredClone(f.records.get(`cashWithdrawalDocuments/${id}`));
  f.state.sourceWindowOpen = false;
  f.records.delete(`mobileInboxUploadReservations/${id}`);
  const resumed = await f.capture.ingestCashWithdrawalEvidence(f.input);
  assert.equal(resumed.status, "awaiting_audit"); assert.equal(resumed.submissionId, f.input.metadata.submissionId);
  assert.equal(f.state.sourceReads, 1, "recovery não reaplica a janela de uma nova captura");
  const archive = f.records.get(`cashWithdrawalDocuments/${id}`)!;
  assert.deepEqual(archive.source, original!.source); assert.deepEqual(archive.captureSnapshot, original!.captureSnapshot);
  await assert.rejects(f.capture.ingestCashWithdrawalEvidence({ ...f.input, metadata: { ...f.input.metadata, submissionId: "0d19a914-a602-453b-996e-61442e0b9e3e" } }), /OUT_OF_WINDOW/);
});

test("arquivo, origem, ator e OCR não mudam com o mesmo UUID após expiração/remoção da reserva", async () => {
  const f = cashEvidenceHarness(), id = mobileInboxDocumentId("demo", f.input.metadata.submissionId);
  f.state.failFinalCommitOnce = true;
  await assert.rejects(f.capture.ingestCashWithdrawalEvidence(f.input), /synthetic-final-commit-failure/);
  f.records.delete(`mobileInboxUploadReservations/${id}`);
  const original = structuredClone(f.records.get(`cashWithdrawalDocuments/${id}`));
  for (const changed of [
    { ...f.input, receipts: [{ ...f.input.receipts[0]!, buffer: Buffer.from("another-photo") }] },
    { ...f.input, metadata: { ...f.input.metadata, withdrawalSourceId: "b".repeat(64) } },
    { ...f.input, metadata: { ...f.input.metadata, ocrText: "OCR alterado" } },
    { ...f.input, actor: { ...f.input.actor, userDoc: { ...f.input.actor.userDoc, id: "other" } } },
  ]) await assert.rejects(f.capture.ingestCashWithdrawalEvidence(changed), /REPLAY_CONFLICT/);
  assert.deepEqual(f.records.get(`cashWithdrawalDocuments/${id}`), original);
  const results = await Promise.allSettled([f.capture.ingestCashWithdrawalEvidence(f.input), f.capture.ingestCashWithdrawalEvidence({ ...f.input, receipts: [{ ...f.input.receipts[0]!, buffer: Buffer.from("racing-photo") }] })]);
  assert.equal(results.filter(row => row.status === "fulfilled").length, 1);
  const archive = f.records.get(`cashWithdrawalDocuments/${id}`)!;
  const bytes = f.stored.get(archive.storagePath)!;
  assert.equal(createHash("sha256").update(bytes).digest("hex"), archive.sha256);
  assert.deepEqual(bytes, f.input.receipts[0]!.buffer);
  assert.deepEqual(archive.captureSnapshot, original!.captureSnapshot);
});

test("commit revalida o vínculo permanente e não aceita Acervo alterado durante o Storage", async () => {
  const f = cashEvidenceHarness(), id = mobileInboxDocumentId("demo", f.input.metadata.submissionId);
  f.state.beforeSave = async () => { f.records.get(`cashWithdrawalDocuments/${id}`)!.sha256 = "b".repeat(64); };
  await assert.rejects(f.capture.ingestCashWithdrawalEvidence(f.input), /REPLAY_CONFLICT/);
  assert.equal(f.records.has(`financialInboxMessages/${id}`), false);
});

test("checkpoint legado sem prova de atribuição não é adotado nem regravado", async () => {
  const f = cashEvidenceHarness(), id = mobileInboxDocumentId("demo", f.input.metadata.submissionId);
  f.state.failFinalCommitOnce = true;
  await assert.rejects(f.capture.ingestCashWithdrawalEvidence(f.input), /synthetic-final-commit-failure/);
  delete f.records.get(`cashWithdrawalDocuments/${id}`)!.source.unitAttribution;
  f.records.delete(`mobileInboxUploadReservations/${id}`);
  const original = structuredClone(f.records.get(`cashWithdrawalDocuments/${id}`)), saved = new Map(f.stored);
  await assert.rejects(f.capture.ingestCashWithdrawalEvidence(f.input), /ARCHIVE_CHECKPOINT_CHANGED|UNIT_ATTRIBUTION_UNVERIFIED/);
  assert.deepEqual(f.records.get(`cashWithdrawalDocuments/${id}`), original);
  assert.deepEqual(f.stored, saved); assert.equal(f.records.has(`financialInboxMessages/${id}`), false);
});

test("POST, GET e cancelamento após resposta perdida devolvem o mesmo UUID e preservam aceite e vínculo", async () => {
  const f = cashEvidenceHarness();
  const received = await f.capture.ingestCashWithdrawalEvidence(f.input);
  assert.equal(received.submissionId, f.input.metadata.submissionId);
  const cancelled = await f.service.cancelFinancialMobileUpload({ actor: f.input.actor, submissionId: f.input.metadata.submissionId });
  assert.equal(cancelled.status, "awaiting_audit");
  assert.equal("cancellation" in cancelled && cancelled.cancellation, "already_received");
  assert.equal("submissionId" in cancelled && cancelled.submissionId, f.input.metadata.submissionId);
  const status = await f.service.getFinancialMobileUploadStatus({ actor: f.input.actor, submissionId: f.input.metadata.submissionId });
  assert.equal("submissionId" in status && status.submissionId, f.input.metadata.submissionId);
  assert.equal(f.records.get(`financialInboxMessages/${received.id}`)?.status, "pending_review");
  assert.deepEqual(f.records.get(`cashWithdrawalEvidence/${f.input.metadata.withdrawalSourceId}`)?.submissionIds, [received.id]);
  assert.equal(f.records.get(`cashWithdrawalDocuments/${received.id}`)?.status, "stored");
});

test("cancelamento concorrente em processing não remove foto/ledger e captura ainda conclui", async () => {
  const f = cashEvidenceHarness(), id = mobileInboxDocumentId("demo", f.input.metadata.submissionId);
  let entered!: () => void, release!: () => void;
  const arrived = new Promise<void>(resolve => { entered = resolve; }), gate = new Promise<void>(resolve => { release = resolve; });
  f.state.beforeSave = async () => { entered(); await gate; };
  const pending = f.capture.ingestCashWithdrawalEvidence(f.input);
  await arrived;
  try {
    const cancelled = await f.service.cancelFinancialMobileUpload({ actor: f.input.actor, submissionId: f.input.metadata.submissionId });
    assert.equal(cancelled.status, "processing"); assert.equal("cancellation" in cancelled && cancelled.cancellation, "preserved");
    assert.equal("submissionId" in cancelled && cancelled.submissionId, f.input.metadata.submissionId);
    f.records.delete(`mobileInboxUploadReservations/${id}`);
    const expired = await f.service.getFinancialMobileUploadStatus({ actor: f.input.actor, submissionId: f.input.metadata.submissionId });
    assert.equal(expired.status, "expired"); assert.equal("submissionId" in expired && expired.submissionId, f.input.metadata.submissionId);
    const afterExpiry = await f.service.cancelFinancialMobileUpload({ actor: f.input.actor, submissionId: f.input.metadata.submissionId });
    assert.equal(afterExpiry.status, "expired"); assert.equal("cancellation" in afterExpiry && afterExpiry.cancellation, "preserved");
  } finally { release(); }
  const received = await pending;
  assert.equal(received.status, "awaiting_audit"); assert.equal(received.submissionId, f.input.metadata.submissionId);
  assert.equal(f.records.get(`cashWithdrawalDocuments/${id}`)?.status, "stored");
  assert.deepEqual(f.records.get(`cashWithdrawalEvidence/${f.input.metadata.withdrawalSourceId}`)?.submissionIds, [id]);
});
