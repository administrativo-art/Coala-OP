import { createHash } from "node:crypto";
import { getStorage } from "firebase-admin/storage";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { adminApp } from "@/lib/firebase-admin";
import { firebaseClientConfig } from "@/lib/firebase-client-config";
import { AppError } from "@/lib/observability/app-error";

export type ExpenseInvoiceRef = {
  key: string; messageId: string; fileId: string; sha256: string; docType: "invoice";
  invoiceNumber: string | null; dpsNumber: string | null; fiscalCompetence: string | null;
  linkedAt: string; linkedBy: string; linkedByNamespace: "main.users"; storageGeneration: string;
};

const limit = 20;
const conflict = () => new AppError({ code: "EXPENSE_INVOICE_LINK_CONFLICT", kind: "CONFLICT", safeMessage: "O documento ou a despesa mudou. Atualize e confira o vínculo." });
const missing = () => new AppError({ code: "EXPENSE_INVOICE_LINK_NOT_FOUND", kind: "NOT_FOUND" });
function rethrowStorageFailure(cause: unknown): never {
  if (typeof cause === "object" && cause !== null && "code" in cause && cause.code === 404) throw missing();
  throw cause;
}
type InvoiceCounterpart = Pick<ExpenseInvoiceRef, "key" | "sha256" | "storageGeneration" | "docType"> & { expenseId: string };
const asRefs = (value: unknown): InvoiceCounterpart[] => Array.isArray(value) ? value as InvoiceCounterpart[] : [];
const keyFor = (messageId: string, fileId: string) => `${messageId}:${fileId}`;

function validFile(file: Record<string, unknown> | undefined, sha256: string, workspaceId: string, messageId: string) {
  return !!file && file.archiveStatus === "stored" && file.contentType === "application/pdf"
    && typeof file.storagePath === "string" && file.storagePath.length > 0
    && file.storagePath.startsWith(`financial-inbox/${workspaceId}/${messageId}/`) && !file.storagePath.includes("..")
    && file.sha256 === sha256 && !file.documentAnalysisOperation
    && !(file.destination && ((file.destination as Record<string, unknown>).kind === "non_asset_invoice"
      || ["pending", "deleting", "deleted", "blocked"].includes(String((file.destination as Record<string, unknown>).deletionState))));
}

export async function linkExpenseInvoice(input: {
  workspaceId: string; expenseId: string; messageId: string; fileId: string; expectedSha256: string;
  invoiceNumber: string | null; dpsNumber: string | null; fiscalCompetence: string | null; actorId: string;
}) {
  const expenseRef = financialDbAdmin.collection("expenses").doc(input.expenseId);
  const messageRef = financialDbAdmin.collection("financialInboxMessages").doc(input.messageId);
  const key = keyFor(input.messageId, input.fileId);
  const referenceRef = expenseRef.collection("invoiceFiles").doc(key);
  const source = await messageRef.get();
  if (!source.exists || source.get("workspaceId") !== input.workspaceId) throw missing();
  if (source.get("rawArchiveState") === "redacting" || source.get("rawArchiveOperation") || source.get("documentAnalysisOperation")) throw conflict();
  const sourceFile = (source.get("attachments") as Array<Record<string, unknown>> | undefined)?.find((file) => file.id === input.fileId);
  if (!validFile(sourceFile, input.expectedSha256, input.workspaceId, input.messageId)) throw conflict();
  const storagePath = String(sourceFile!.storagePath);
  const bucket = getStorage(adminApp).bucket(firebaseClientConfig.storageBucket);
  const [metadata] = await bucket.file(storagePath).getMetadata().catch(rethrowStorageFailure);
  const size = Number(metadata.size);
  if (!Number.isSafeInteger(size) || size <= 0 || size > 10 * 1024 * 1024 || !metadata.generation) throw conflict();
  const storageGeneration = String(metadata.generation);
  const [bytes] = await bucket.file(storagePath, { generation: storageGeneration }).download().catch(rethrowStorageFailure);
  if (bytes.length !== size || bytes.subarray(0, 5).toString("ascii") !== "%PDF-"
    || createHash("sha256").update(bytes).digest("hex") !== input.expectedSha256) throw conflict();
  return financialDbAdmin.runTransaction(async (tx) => {
    const [expense, message, storedReference] = await tx.getAll(expenseRef, messageRef, referenceRef);
    if (!expense.exists || !message.exists || expense.get("workspaceId") !== input.workspaceId || message.get("workspaceId") !== input.workspaceId) throw missing();
    if (expense.get("provisionType") === "forecast") throw conflict();
    if (message.get("rawArchiveState") === "redacting" || message.get("rawArchiveOperation") || message.get("documentAnalysisOperation")) throw conflict();
    const attachments = message.get("attachments") as Array<Record<string, unknown>> | undefined;
    if (!Array.isArray(attachments) || attachments.length > 100) throw conflict();
    const index = attachments.findIndex((file) => file.id === input.fileId);
    const file = attachments[index];
    if (!validFile(file, input.expectedSha256, input.workspaceId, input.messageId) || file.storagePath !== storagePath) throw conflict();
    const fileRefs = asRefs(file.expenseInvoiceRefs);
    const existing = storedReference.exists ? storedReference.data() as ExpenseInvoiceRef : undefined;
    const reciprocal = fileRefs.find((ref) => ref.key === key && ref.expenseId === input.expenseId);
    if (existing || reciprocal) {
      if (!existing || !reciprocal || existing.sha256 !== input.expectedSha256 || reciprocal.sha256 !== input.expectedSha256
        || storedReference.get("workspaceId") !== input.workspaceId || storedReference.get("expenseId") !== input.expenseId
        || existing.key !== key || existing.messageId !== input.messageId || existing.fileId !== input.fileId || existing.docType !== "invoice"
        || existing.invoiceNumber !== input.invoiceNumber || existing.dpsNumber !== input.dpsNumber
        || existing.fiscalCompetence !== input.fiscalCompetence
        || reciprocal.docType !== "invoice" || reciprocal.storageGeneration !== existing.storageGeneration) throw conflict();
      return { reference: existing, alreadyLinked: true };
    }
    const existingReferences = await tx.get(expenseRef.collection("invoiceFiles").where("docType", "==", "invoice").limit(limit + 1));
    if (existingReferences.size >= limit || fileRefs.length >= limit) throw conflict();
    const now = new Date().toISOString();
    const reference: ExpenseInvoiceRef = { key, messageId: input.messageId, fileId: input.fileId, sha256: input.expectedSha256,
      docType: "invoice", invoiceNumber: input.invoiceNumber, dpsNumber: input.dpsNumber,
      fiscalCompetence: input.fiscalCompetence, linkedAt: now, linkedBy: input.actorId,
      linkedByNamespace: "main.users", storageGeneration };
    tx.create(referenceRef, { ...reference, workspaceId: input.workspaceId, expenseId: input.expenseId });
    tx.set(expenseRef.collection("invoiceFiles").doc("_link-state"), { workspaceId: input.workspaceId, expenseId: input.expenseId, hasDocuments: true });
    tx.update(messageRef, { attachments: attachments.map((item, position) => position === index
      ? { ...item, expenseInvoiceRefs: [...fileRefs, { key, expenseId: input.expenseId, sha256: input.expectedSha256,
        storageGeneration, docType: "invoice" }] } : item) });
    tx.create(messageRef.collection("events").doc(), { type: "EXPENSE_INVOICE_FILE_LINKED", expenseId: input.expenseId,
      fileId: input.fileId, sha256: input.expectedSha256, docType: "invoice", actorId: input.actorId, at: now });
    return { reference, alreadyLinked: false };
  });
}

export async function listExpenseInvoices(workspaceId: string, expenseId: string) {
  const expenseRef = financialDbAdmin.collection("expenses").doc(expenseId);
  const expense = await expenseRef.get();
  if (!expense.exists || expense.get("workspaceId") !== workspaceId) throw missing();
  const snapshot = await expenseRef.collection("invoiceFiles").where("docType", "==", "invoice").limit(limit + 1).get();
  if (snapshot.docs.some((doc) => doc.get("workspaceId") !== workspaceId || doc.get("expenseId") !== expenseId)) throw conflict();
  const refs = snapshot.docs.map((doc) => doc.data() as ExpenseInvoiceRef);
  if (refs.length > limit) throw conflict();
  if (!refs.length) return refs;
  const messageIds = [...new Set(refs.map((ref) => ref.messageId))];
  const messages = await financialDbAdmin.getAll(...messageIds.map((id) => financialDbAdmin.collection("financialInboxMessages").doc(id)));
  for (const ref of refs) {
    const message = messages.find((item) => item.id === ref.messageId);
    const file = (message?.get("attachments") as Array<Record<string, unknown>> | undefined)?.find((item) => item.id === ref.fileId);
    const reciprocal = asRefs(file?.expenseInvoiceRefs).find((item) => item.expenseId === expenseId && item.key === ref.key);
    if (!message?.exists || message.get("workspaceId") !== workspaceId || !reciprocal
      || ref.key !== keyFor(ref.messageId, ref.fileId) || reciprocal.docType !== "invoice"
      || reciprocal.sha256 !== ref.sha256 || reciprocal.storageGeneration !== ref.storageGeneration || ref.docType !== "invoice"
      || !validFile(file, ref.sha256, workspaceId, ref.messageId)) throw conflict();
  }
  return refs;
}

export async function readExpenseInvoice(workspaceId: string, expenseId: string, messageId: string, fileId: string) {
  const expenseRef = financialDbAdmin.collection("expenses").doc(expenseId);
  const messageRef = financialDbAdmin.collection("financialInboxMessages").doc(messageId);
  const referenceRef = expenseRef.collection("invoiceFiles").doc(keyFor(messageId, fileId));
  const [expense, message, storedReference] = await financialDbAdmin.getAll(expenseRef, messageRef, referenceRef);
  if (!expense.exists || !message.exists || expense.get("workspaceId") !== workspaceId || message.get("workspaceId") !== workspaceId) throw missing();
  const reference = storedReference.exists && storedReference.get("workspaceId") === workspaceId && storedReference.get("expenseId") === expenseId
    ? storedReference.data() as ExpenseInvoiceRef : undefined;
  const file = (message.get("attachments") as Array<Record<string, unknown>> | undefined)?.find((item) => item.id === fileId);
  const reciprocal = asRefs(file?.expenseInvoiceRefs).find((ref) => ref.key === reference?.key && ref.expenseId === expenseId);
  if (!reference || reference.docType !== "invoice" || !reciprocal || reciprocal.sha256 !== reference.sha256
    || reference.key !== keyFor(messageId, fileId) || reference.messageId !== messageId || reference.fileId !== fileId || reciprocal.docType !== "invoice"
    || !reference.storageGeneration || reciprocal.storageGeneration !== reference.storageGeneration
    || !validFile(file, reference.sha256, workspaceId, messageId) || message.get("rawArchiveState") === "redacting"
    || message.get("rawArchiveOperation") || message.get("documentAnalysisOperation")) throw missing();
  const [bytes] = await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(String(file!.storagePath), { generation: reference.storageGeneration }).download().catch(rethrowStorageFailure);
  if (createHash("sha256").update(bytes).digest("hex") !== reference.sha256) throw conflict();
  return { bytes, reference };
}
