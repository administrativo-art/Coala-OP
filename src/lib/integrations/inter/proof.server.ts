import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { createHash } from "node:crypto";
import { getStorage } from "firebase-admin/storage";
import type { File } from "@google-cloud/storage";
import { adminApp } from "@/lib/firebase-admin";
import { firebaseClientConfig } from "@/lib/firebase-client-config";
import type { BankPaymentRequest } from "@/features/financial/payment-requests/types";
import { assertPayrollExternalProvider } from "@/features/dp/payroll-cycle/demo-external-guard";

function money(value: number) {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(value);
}

function paymentOriginLabel(request: BankPaymentRequest) {
  if (request.sourceType === "aso") return "Exame admissional (ASO)";
  if (request.sourceType === "termination") return "Rescisão CLT";
  if (request.sourceType === "purchase_order") return "Pedido de compra";
  if (request.sourceType === "financial_inbox") return "Cobrança recebida por e-mail";
  if (request.sourceType === "expense_boleto") return "Boleto anexado à despesa";
  if (request.sourceType === "expense_supplier_pix") return "Pix por despesa de fornecedor";
  return "Recibo gerado pelo Coala";
}

export type PaymentProofPin = { proofStoragePath: string; proofSha256: string; proofGeneration: string };

export async function createAndStoreConfirmedPaymentProof(request: BankPaymentRequest,
  injected?: { file: (path: string) => Pick<File, 'save' | 'getMetadata' | 'download'> }): Promise<PaymentProofPin> {
  if (!request.paidAt || !Number.isFinite(Date.parse(request.paidAt)))
    throw new Error('Pagamento confirmado sem data para comprovante determinístico.');
  const pdf = await PDFDocument.create({ updateMetadata: false });
  const page = pdf.addPage([595.28, 841.89]);
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  page.drawRectangle({ x: 0, y: 735, width: 595.28, height: 106, color: rgb(0.08, 0.40, 0.20) });
  page.drawText("COALA SHAKES", { x: 42, y: 795, size: 13, font: bold, color: rgb(1, 1, 1) });
  page.drawText("Comprovante de pagamento confirmado pelo Banco Inter", { x: 42, y: 765, size: 16, font: bold, color: rgb(1, 1, 1) });
  const rows = [
    ["Favorecido", request.beneficiarySnapshot?.name ?? "Cobrança por código de barras"],
    ["CPF/CNPJ", request.beneficiarySnapshot?.document ?? "—"],
    ["Destino", request.beneficiarySnapshot?.maskedPaymentDestination ?? request.barcodeSnapshot?.maskedCode ?? (request.pixCopyPasteSnapshot ? `Pix copia e cola ${request.pixCopyPasteSnapshot.maskedPayload} · ${request.pixCopyPasteSnapshot.merchantName}` : "—")],
    ["Valor", money(request.amount)],
    ["Descrição", request.description],
    ["Confirmado em", request.paidAt],
    ["Código da solicitação", request.interRequestId ?? "—"],
    ["Identificador End-to-End", request.endToEndId ?? "—"],
    ["Origem", paymentOriginLabel(request)],
  ];
  let y = 685;
  for (const [label, value] of rows) {
    page.drawText(label, { x: 44, y, size: 9, font: bold, color: rgb(0.35, 0.42, 0.5) });
    page.drawText(String(value).slice(0, 90), { x: 44, y: y - 20, size: 12, font: regular, color: rgb(0.08, 0.12, 0.2) });
    y -= 58;
  }
  page.drawText("Dados confirmados por consulta ativa à API Banking do Banco Inter.", { x: 44, y: 92, size: 9, font: regular, color: rgb(0.35, 0.42, 0.5) });
  page.drawText("Este documento foi gerado pelo Coala e não se apresenta como comprovante emitido pelo banco.", { x: 44, y: 76, size: 8, font: regular, color: rgb(0.45, 0.48, 0.55) });
  const bytes = Buffer.from(await pdf.save());
  const proofSha256 = createHash('sha256').update(bytes).digest('hex');
  const path = `financial/payment-proofs/${request.id}/comprovante-pagamento.pdf`;
  if (!injected) assertPayrollExternalProvider('storage');
  const file = injected?.file(path) ?? getStorage(adminApp).bucket(firebaseClientConfig.storageBucket).file(path);
  try {
    await file.save(bytes, {
      contentType: "application/pdf", resumable: false, preconditionOpts: { ifGenerationMatch: 0 },
      metadata: { cacheControl: "private, no-store", metadata: { paymentRequestId: request.id, sha256: proofSha256 } },
    });
  } catch (error) {
    // A write may have succeeded before its response was lost. Reconcile only the
    // exact deterministic bytes generated for this paid request; never pin an arbitrary old object.
    if (Number((error as { code?: number | string }).code) !== 412) throw error;
    const [existingMetadata] = await file.getMetadata();
    const existing = (await file.download())[0];
    if (existingMetadata.metadata?.paymentRequestId !== request.id
      || existingMetadata.metadata?.sha256 !== proofSha256
      || createHash('sha256').update(existing).digest('hex') !== proofSha256) {
      throw new Error('Comprovante existente diverge da solicitação paga.');
    }
  }
  const [metadata] = await file.getMetadata();
  const proofGeneration = String(metadata.generation ?? '');
  if (!/^[1-9][0-9]*$/.test(proofGeneration) || metadata.metadata?.paymentRequestId !== request.id
    || metadata.metadata?.sha256 !== proofSha256) throw new Error('Versão do comprovante indisponível.');
  return { proofStoragePath: path, proofSha256, proofGeneration };
}
