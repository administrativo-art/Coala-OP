import { createHash } from "node:crypto";
import { validContextArchiveBytes } from "../../../src/features/documents/central/context-archive-bytes";
import assert from "node:assert/strict";
import test from "node:test";
import { contextFileReference, isRegionalPayrollArchiveRecord } from "../../../src/features/documents/central/context-archive-reference";

test("foto de sangria referencia o original privado e rejeita redirecionamento, workspace e hash divergentes", () => {
  const bytes = Buffer.from("synthetic-photo"), hash = createHash("sha256").update(bytes).digest("hex"), sourceId = "a".repeat(64), id = "mobile_fixture";
  const record = { workspaceId: "w", sourceId, status: "stored", contentType: "image/png", size: bytes.byteLength, sha256: hash,
    storagePath: `financial/cash-withdrawal-evidence/w/${sourceId}/${id}/${hash}.png` };
  const reference = contextFileReference("cashWithdrawalEvidence", id, record, { workspaceId: "w" });
  assert.equal(reference?.path, record.storagePath);
  assert.equal(validContextArchiveBytes(bytes, reference!), true);
  assert.equal(validContextArchiveBytes(Buffer.from("different"), reference!), false);
  assert.equal(contextFileReference("cashWithdrawalEvidence", id, record, { workspaceId: "other" }), null);
  assert.equal(contextFileReference("cashWithdrawalEvidence", id, { ...record, status: "pending_storage" }, { workspaceId: "w" }), null);
  assert.equal(contextFileReference("cashWithdrawalEvidence", id, { ...record, storagePath: record.storagePath.replace(sourceId, "b".repeat(64)) }, { workspaceId: "w" }), null);
});
const scope = { workspaceId: "coala", parentId: "parent", fiscalBucket: "private-fiscal" };
const hash = "a".repeat(64);
test("documentos contextuais não podem redirecionar o leitor a bytes de outra origem", () => {
  const record = { kind: "aso_admission_referral", storagePath: "hr/onboarding/parent/generated/aso-guides/guide.pdf", hashSha256: hash };
  assert.ok(contextFileReference("aso", "guide", record, scope));
  assert.equal(contextFileReference("accountant", "guide", record, scope), null);
  assert.equal(contextFileReference("aso", "guide", record, { ...scope, parentId: "another" }), null);
  assert.equal(contextFileReference("aso", "guide", { ...record, hashSha256: "invalid" }, scope), null);
  assert.equal(contextFileReference("paymentProof", "a", { proofStoragePath: "financial/payment-proofs/b/comprovante-pagamento.pdf" }, scope), null);
  assert.equal(contextFileReference("uniforms", "a", { collaboratorUserId: "person", term: { storagePath: "hr/employee-documents/other/documents/a/versions/01/original.pdf", contentHash: hash } }, scope), null);
});
test("pacote fiscal fixa workspace, bucket, geração e tamanho da origem persistida", () => {
  const record = { status: "exported", workspaceId: "coala", establishmentId: "est", artifacts: { bundle: { storagePath: "time-recording/fiscal-exports/coala/afd/est/export/pacote-fiscal-afd.zip", storageBucket: "private-fiscal", generation: "123", sha256: hash, size: 42 } } };
  assert.equal(contextFileReference("afd", "export", record, scope)?.generation, "123");
  for (const patch of [{ storageBucket: "other" }, { generation: "latest" }, { generation: "0" }, { generation: "000" }, { generation: "9007199254740993" }, { size: 101 * 1024 * 1024 }, { sha256: "invalid" }]) {
    assert.equal(contextFileReference("afd", "export", { ...record, artifacts: { bundle: { ...record.artifacts.bundle, ...patch } } }, scope), null);
  }
  assert.equal(contextFileReference("aej", "export", record, scope), null);
  assert.equal(contextFileReference("afd", "export", { ...record, status: "archive_failed" }, scope), null);
});

 test("bytes de arquivo precisam corresponder ao formato, tamanho e hash confirmados", () => {
  const bytes = Buffer.from("%PDF-synthetic"), hash = createHash("sha256").update(bytes).digest("hex");
  assert.equal(validContextArchiveBytes(bytes, { hash, size: bytes.length, mimeType: "application/pdf" }), true);
  assert.equal(validContextArchiveBytes(Buffer.from("%PDF-corrupt"), { hash, mimeType: "application/pdf" }), false);
  assert.equal(validContextArchiveBytes(bytes, { size: bytes.length + 1, mimeType: "application/pdf" }), false);
  assert.equal(validContextArchiveBytes(bytes, { mimeType: "application/zip" }), false);
});

test("Folha regional mostra a reserva e só libera a referência armazenada no ciclo correto", () => {
  const cycleId = "c".repeat(64), versionId = "b".repeat(64), digest = "d".repeat(64);
  const id = "payroll-receipt-" + versionId;
  const scope = { workspaceId: "coala", parentId: cycleId };
  const bytesPath = `hr/payroll-cycles/coala/${cycleId}/receipts/${versionId}/${digest}.pdf`;
  const reservation = { workspaceId: "coala", payrollCycleId: cycleId, payrollReceiptVersionId: versionId,
    archiveContext: "regionalPayroll", accessPolicyId: "ADMIN_ONLY", status: "pending_storage",
    storagePath: bytesPath, contentHash: digest, size: 123, subjectKeys: [] };
  assert.equal(isRegionalPayrollArchiveRecord(reservation), true);
  assert.equal(contextFileReference("regionalPayroll", id, reservation, scope), null);
  const stored = { ...reservation, status: "stored" };
  assert.deepEqual(contextFileReference("regionalPayroll", id, stored, scope),
    { path: bytesPath, hash: digest, size: 123, filename: "folha-regional.pdf", mimeType: "application/pdf" });
  assert.equal(contextFileReference("regionalPayroll", id, stored, { ...scope, workspaceId: "other" }), null);
  assert.equal(contextFileReference("regionalPayroll", id, stored, { ...scope, parentId: "x".repeat(64) }), null);
  assert.equal(contextFileReference("regionalPayroll", id, { ...stored, storagePath: bytesPath.replace(versionId, hash) }, scope), null);
  assert.equal(isRegionalPayrollArchiveRecord({ ...stored, accessPolicyId: "EMPLOYEE_VISIBLE" }), false);
});
