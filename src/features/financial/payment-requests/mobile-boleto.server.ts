import "server-only";

import { createHash } from "node:crypto";
import { getStorage } from "firebase-admin/storage";

import { getFinancialInboxMessage } from "@/features/financial/inbox/repository.server";
import { extractDeterministicFinancialDocumentText } from "@/features/financial/inbox/document-text";
import { canonicalPaymentBarcode, paymentBarcodeLinesFromText } from "@/features/financial/inbox/parser";
import type { ServerUserContext } from "@/lib/auth-server";
import { adminApp } from "@/lib/firebase-admin";
import { firebaseClientConfig } from "@/lib/firebase-client-config";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { findInterBarcodePaymentsByCode, mapInterBarcodeStatus } from "@/lib/integrations/inter/barcode-payments.server";
import { isInterConfigured } from "@/lib/integrations/inter/config.server";
import { canAccessUnit } from "@/lib/unit-access";
import { canAccessFinancialExpense, isFinancialResourceId } from "../lib/expense-action-scope.server";
import { barcodeBankPreflight } from "./barcode-bank-preflight";
import { readSingleBankSlipBarcodeFromPdf } from "./boleto-pdf-barcode";
import { expenseBoletoAttachmentId } from "./expense-boleto";
import type { BankPaymentRequest } from "./types";

const digest = (value: unknown) => typeof value === "string" && /^[a-f0-9]{64}$/.test(value) ? value : undefined;
const barcodeLine = (value: unknown) => typeof value === "string" ? canonicalPaymentBarcode(value) : null;

type MobileBoletoFile = { storagePath: string; sha256?: string; expectedLine?: string };

const BANK_STATUS = { paid: "Pago", rejected: "Recusado", approval_expired: "Aprovação expirada",
  awaiting_bank_approval: "Aguardando aprovação", scheduled: "Agendado", processing: "Processando" } as const;

/**
 * Asks Inter whether this boleto line already has a payment. A pure read: it writes nothing on the
 * request (the send path checks again by itself). The line and bank identifiers never reach the phone.
 */
export async function checkMobileBoletoBank(request: BankPaymentRequest) {
  const checkedAt = new Date().toISOString();
  const barcode = request.barcodeSnapshot;
  if (!barcode || !isInterConfigured()) return { result: "unavailable" as const, checkedAt };
  let candidates;
  try {
    candidates = await findInterBarcodePaymentsByCode(barcode.code, true);
  } catch {
    // The raw bank client error is never logged or returned.
    return { result: "unavailable" as const, checkedAt };
  }
  const preflight = barcodeBankPreflight({ candidates, requestedAmount: request.amount, dueDate: barcode.dueDate,
    scheduledFor: barcode.scheduledFor, beneficiaryDocument: barcode.beneficiaryDocument });
  if (preflight.kind === "clear") return { result: "clear" as const, checkedAt };
  const found = preflight.kind === "recover" ? preflight.payment
    : candidates.find((candidate) => mapInterBarcodeStatus(candidate.statusPagamento) !== "rejected");
  return {
    result: "found" as const, checkedAt,
    message: preflight.kind === "blocked" ? preflight.reason : "O Inter já tem um pagamento para este boleto.",
    status: found?.statusPagamento ? BANK_STATUS[mapInterBarcodeStatus(found.statusPagamento)] : null,
    date: found?.dataPagamento?.slice(0, 10) ?? null,
    amount: found?.valorPago ?? found?.valorNominal ?? null,
  };
}

/**
 * The archived boleto PDF of a payment. The server finds the file from the request itself; the phone never
 * names a path or file. Seeing it takes the same permission as seeing the file where it lives.
 */
export async function loadMobileBoletoDocument(request: BankPaymentRequest, actor: ServerUserContext) {
  const financial = actor.permissions.financial;
  const may = (area: "inbox" | "expenses") => actor.isDefaultAdmin === true || (financial?.view === true && financial[area]?.view === true);
  const direct = request.sourceType === "expense_boleto" && request.paymentRail === "barcode" && may("expenses");
  const inbox = request.sourceType === "financial_inbox" && request.paymentRail === "barcode" && may("inbox");
  if ((!direct && !inbox) || !isFinancialResourceId(request.expenseId)) return null;
  const [expense] = await financialDbAdmin.getAll(financialDbAdmin.collection("expenses").doc(request.expenseId), {
    fieldMask: direct ? ["workspaceId", "unitId", "installments"] : ["workspaceId", "unitId"],
  });
  const expenseData = expense.data();
  if (!canAccessFinancialExpense(actor, expenseData)) return null;
  const line = barcodeLine(request.barcodeSnapshot?.code);
  if (!line) return null;
  if (direct) {
    if (request.sourceId !== request.expenseId) return null;
    const installments = Array.isArray(expenseData?.installments) ? expenseData.installments : [];
    const number = request.installmentNumber;
    const installment = installments.length > 1 ? number : undefined;
    if (installments.length > 1 && (!installment || !installments.some((row, index) => Number(row?.number ?? index + 1) === installment))) return null;
    if (installments.length <= 1 && number != null && number !== 1) return null;
    const stored = await financialDbAdmin.collection("expenseBoletoAttachments")
      .doc(expenseBoletoAttachmentId(request.expenseId, installment ?? undefined)).get();
    const path = stored.get("storagePath");
    const sha256 = digest(stored.get("sha256"));
    if (stored.get("workspaceId") !== actor.workspace_id || stored.get("expenseId") !== request.expenseId
      || typeof path !== "string" || !path || !sha256 || barcodeLine(stored.get("barcode")) !== line) return null;
    // The operator entered the line when attaching a direct PDF. Read the bytes to prove it.
    return { storagePath: path, sha256, expectedLine: line };
  }
  if (inbox) {
    const message = await getFinancialInboxMessage(request.sourceId);
    if (message.workspaceId !== actor.workspace_id || message.linkedExpenseId !== request.expenseId
      || (message.linkedExpenseInstallmentNumber ?? 1) !== (request.installmentNumber ?? 1)
      || (message.unitId && !canAccessUnit(actor.userDoc, message.unitId, { isDefaultAdmin: actor.isDefaultAdmin }))) return null;
    // Same rule as the web: the file name proves nothing, the line read from the PDF does.
    const files = message.attachments.filter((file) => file.contentType === "application/pdf" && file.storagePath
      && file.destination?.kind !== "non_asset_invoice" && barcodeLine(file.extractedHints?.barcode) === line);
    if (files.length !== 1) return null;
    const file = files[0];
    return { storagePath: file.storagePath!, sha256: digest(file.sha256), expectedLine: line };
  }
  return null;
}

/** The bytes, only if they are still the ones that were archived. */
export async function readMobileBoletoDocument(file: MobileBoletoFile) {
  const [contents] = await getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(file.storagePath).download();
  if (file.sha256 && createHash("sha256").update(contents).digest("hex") !== file.sha256) return null;
  if (file.expectedLine) {
    if (contents.length > 10 * 1024 * 1024 || contents.subarray(0, 5).toString() !== "%PDF-") return null;
    const extracted = await extractDeterministicFinancialDocumentText({
      buffer: contents, filename: "boleto.pdf", contentType: "application/pdf",
    }).catch(() => null);
    if (!extracted?.complete) return null;
    const lines = paymentBarcodeLinesFromText(extracted.text);
    if (lines.length > 0) {
      if (lines.length !== 1 || lines[0] !== file.expectedLine) return null;
    } else {
      const visualCode = await readSingleBankSlipBarcodeFromPdf(contents).catch(() => null);
      if (!visualCode || visualCode !== file.expectedLine) return null;
    }
  }
  return contents;
}

export async function mobileBoletoAvailability(request: BankPaymentRequest, actor: ServerUserContext) {
  if (request.paymentRail !== "barcode") return { hasDocument: false };
  try {
    const file = await loadMobileBoletoDocument(request, actor);
    if (file && await readMobileBoletoDocument(file)) return { hasDocument: true };
    return { hasDocument: false, documentUnavailableReason: "Nenhum PDF acessível foi confirmado com o código deste boleto." };
  } catch {
    return { hasDocument: false, documentUnavailableReason: "Não foi possível conferir o PDF agora. Tente recarregar o pagamento." };
  }
}
