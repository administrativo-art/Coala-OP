import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import { PDFDocument } from "pdf-lib";
import * as parser from "../../src/features/financial/inbox/parser";
import * as boletoPdf from "../../src/features/financial/payment-requests/boleto-pdf-barcode";
import * as preflight from "../../src/features/financial/payment-requests/barcode-bank-preflight";
import * as expenseBoleto from "../../src/features/financial/payment-requests/expense-boleto";
import type * as Boleto from "../../src/features/financial/payment-requests/mobile-boleto.server";
import type { BankPaymentRequest } from "../../src/features/financial/payment-requests/types";
import type { ServerUserContext } from "../../src/lib/auth-server";
import { serverModuleLoader } from "../helpers/load-server-module";

const LINE = "34191790010104351004791020150008291070026000";
const request = (extra: Record<string, unknown> = {}) => ({ id: "expense_boleto_e1", sourceType: "expense_boleto", sourceId: "e1", expenseId: "e1", paymentRail: "barcode",
  amount: 10, barcodeSnapshot: { code: LINE, dueDate: "2099-01-10", scheduledFor: "2099-01-10", beneficiaryDocument: "22222222000122" }, ...extra }) as unknown as BankPaymentRequest;

function harness() {
  const state = { inter: true, bank: [] as Record<string, unknown>[], bankError: false, expenseUnit: "unit_a", inboxUnit: "unit_a", inboxExpenseId: "e1",
    attachmentId: "", expenseInstallments: [{ number: 1 }],
    contents: Buffer.from("pdf"), storageError: false,
    attachments: [] as Record<string, unknown>[], stored: { workspaceId: "w", expenseId: "e1", storagePath: "p.pdf", sha256: createHash("sha256").update("pdf").digest("hex"), barcode: LINE } as Record<string, unknown> };
  const load = serverModuleLoader({
    "firebase-admin/storage": { getStorage: () => ({ bucket: () => ({ file: () => ({ download: async () => {
      if (state.storageError) throw new Error("Storage fora do ar");
      return [state.contents];
    } }) }) }) },
    "@/features/financial/inbox/parser": parser,
    "./boleto-pdf-barcode": boletoPdf,
    "@/features/financial/inbox/repository.server": { getFinancialInboxMessage: async () => ({
      workspaceId: "w", linkedExpenseId: state.inboxExpenseId, unitId: state.inboxUnit, attachments: state.attachments,
    }) },
    "@/lib/firebase-admin": { adminApp: {} },
    "@/lib/firebase-client-config": { firebaseClientConfig: { storageBucket: "b" } },
    // Only reads exist here: any write would throw.
    "@/lib/firebase-financial-admin": { financialDbAdmin: {
      collection: () => ({ doc: (id: string) => ({ get: async () => {
        state.attachmentId = id;
        return { get: (key: string) => state.stored[key] };
      } }) }),
      getAll: async () => [{ data: () => ({ workspaceId: "w", unitId: state.expenseUnit, installments: state.expenseInstallments }) }],
    } },
    "@/lib/workspace": { WORKSPACE_ID: "w" },
    "@/lib/observability/app-error": { AppError: Error },
    "@/lib/integrations/inter/barcode-payments.server": {
      findInterBarcodePaymentsByCode: async () => { if (state.bankError) throw new Error(`token ${LINE}`); return state.bank; },
      mapInterBarcodeStatus: (status: string) => status === "CANCELADO" ? "rejected" : "scheduled",
    },
    "@/lib/integrations/inter/config.server": { isInterConfigured: () => state.inter },
    "./barcode-bank-preflight": preflight,
    "./expense-boleto": expenseBoleto,
  });
  return { state, module: load("src/features/financial/payment-requests/mobile-boleto.server.ts") as typeof Boleto };
}

const actor = (financial: Record<string, unknown>) => ({
  workspace_id: "w", isDefaultAdmin: false, permissions: { financial },
  userDoc: { unitAccessScope: "selected", unitAccessUnitIds: ["unit_a"] },
}) as unknown as ServerUserContext;

test("consulta do boleto no Inter: livre, encontrado ou inconclusiva, sem linha digitável na resposta", async () => {
  const { state, module } = harness();
  assert.equal((await module.checkMobileBoletoBank(request())).result, "clear");
  state.bank = [{ statusPagamento: "CANCELADO", codigoTransacao: "x" }];
  assert.equal((await module.checkMobileBoletoBank(request())).result, "clear");
  state.bank = [{ statusPagamento: "AGENDADO", codigoTransacao: "segredo", codigoBarra: LINE, valorNominal: 10, dataPagamento: "2099-01-10", cpfCnpjBeneficiario: "22222222000122" }];
  const found = await module.checkMobileBoletoBank(request());
  assert.deepEqual(found, { ...found, result: "found", status: "Agendado", date: "2099-01-10", amount: 10 });
  assert.doesNotMatch(JSON.stringify(found), /34191790|segredo/);
  // Incompatible values still mean "already there": never "clear".
  state.bank = [{ statusPagamento: "AGENDADO", codigoTransacao: "y", valorNominal: 99 }];
  assert.equal((await module.checkMobileBoletoBank(request())).result, "found");
  state.bankError = true;
  const failed = await module.checkMobileBoletoBank(request());
  assert.equal(failed.result, "unavailable");
  assert.doesNotMatch(JSON.stringify(failed), /token|34191790/);
  state.bankError = false; state.inter = false;
  assert.equal((await module.checkMobileBoletoBank(request())).result, "unavailable");
});

test("PDF do boleto: cada origem pede a sua permissão e nunca escolhe arquivo na dúvida", async () => {
  const { state, module } = harness();
  const expenses = actor({ view: true, expenses: { view: true } });
  const inbox = actor({ view: true, inbox: { view: true } });
  assert.equal((await module.loadMobileBoletoDocument(request(), expenses))?.storagePath, "p.pdf");
  state.expenseInstallments = [{ number: 1 }, { number: 2 }];
  assert.equal((await module.loadMobileBoletoDocument(request({
    id: "expense_boleto_e1_2_v2_v2", supersedesPaymentRequestId: "expense_boleto_e1_2_v2", installmentNumber: 2,
  }), expenses))?.storagePath, "p.pdf");
  assert.equal(state.attachmentId, expenseBoleto.expenseBoletoAttachmentId("e1", 2));
  state.expenseInstallments = [{ number: 1 }];
  assert.equal(await module.loadMobileBoletoDocument(request({ sourceId: "e2" }), expenses), null);
  const hash = state.stored.sha256;
  state.stored.sha256 = "";
  assert.equal(await module.loadMobileBoletoDocument(request(), expenses), null);
  state.stored.sha256 = hash;
  state.expenseUnit = "unit_b";
  assert.equal(await module.loadMobileBoletoDocument(request(), expenses), null);
  state.expenseUnit = "unit_a";
  assert.equal(await module.loadMobileBoletoDocument(request(), inbox), null);
  state.stored.barcode = "1".repeat(47);
  assert.equal(await module.loadMobileBoletoDocument(request(), expenses), null);
  state.stored.barcode = LINE;
  state.stored.workspaceId = "outro";
  assert.equal(await module.loadMobileBoletoDocument(request(), expenses), null);

  const fromInbox = request({ sourceType: "financial_inbox", sourceId: "m1" });
  const pdf = (filename: string, barcode?: string) => ({ filename, contentType: "application/pdf", storagePath: `${filename}.path`, sha256: null,
    extractedHints: barcode ? { barcode } : null });
  state.attachments = [pdf("boleto-velho.pdf", "1".repeat(47)), pdf("anexo.pdf", LINE)];
  assert.equal((await module.loadMobileBoletoDocument(fromInbox, inbox))?.storagePath, "anexo.pdf.path");
  state.inboxUnit = "unit_b";
  assert.equal(await module.loadMobileBoletoDocument(fromInbox, inbox), null);
  state.inboxUnit = "unit_a";
  state.inboxExpenseId = "e2";
  assert.equal(await module.loadMobileBoletoDocument(fromInbox, inbox), null);
  state.inboxExpenseId = "e1";
  assert.equal(await module.loadMobileBoletoDocument(fromInbox, expenses), null);
  // A single PDF or a "boleto" name is not enough without the same line.
  state.attachments = [pdf("boleto.pdf")];
  assert.equal(await module.loadMobileBoletoDocument(fromInbox, inbox), null);
  state.attachments = [pdf("a.pdf", LINE), pdf("b.pdf", LINE)];
  assert.equal(await module.loadMobileBoletoDocument(fromInbox, inbox), null);

  const sha256 = createHash("sha256").update("pdf").digest("hex");
  assert.equal(String(await module.readMobileBoletoDocument({ storagePath: "p", sha256 })), "pdf");
  assert.equal(await module.readMobileBoletoDocument({ storagePath: "p", sha256: "0".repeat(64) }), null);
});

async function pdfWithLines(lines: string[]) {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  for (const [index, line] of lines.entries()) {
    page.drawText(`Linha digitavel: ${line}`, { x: 30, y: 700 - index * 30, size: 12 });
  }
  return Buffer.from(await pdf.save());
}

function syntheticBankSlip(sequence: number) {
  const suffix = String(sequence).padStart(39, "0");
  for (let digit = 0; digit < 10; digit++) {
    const line = parser.normalizedBankSlipLine(`3419${digit}${suffix}`);
    if (line) return line;
  }
  throw new Error("Não foi possível montar um boleto sintético");
}

test("PDF enviado à despesa só fica disponível após ler a linha do arquivo arquivado", async () => {
  const { state, module } = harness();
  const expenses = actor({ view: true, expenses: { view: true } });
  const expected = syntheticBankSlip(1);
  const other = syntheticBankSlip(2);
  const payment = request({ barcodeSnapshot: { code: expected } });
  state.stored.barcode = expected;
  const storePdf = async (lines: string[]) => {
    state.contents = await pdfWithLines(lines);
    state.stored.sha256 = createHash("sha256").update(state.contents).digest("hex");
  };
  await storePdf([expected]);
  assert.deepEqual(await module.mobileBoletoAvailability(payment, expenses), { hasDocument: true });
  for (const lines of [[], [other], [expected, other]]) {
    await storePdf(lines);
    assert.deepEqual(await module.mobileBoletoAvailability(payment, expenses), {
      hasDocument: false, documentUnavailableReason: "Nenhum PDF acessível foi confirmado com o código deste boleto.",
    });
  }
  state.storageError = true;
  assert.deepEqual(await module.mobileBoletoAvailability(payment, expenses), {
    hasDocument: false, documentUnavailableReason: "Não foi possível conferir o PDF agora. Tente recarregar o pagamento.",
  });
});

test("PDF da Caixa com hash válido e código incorreto no arquivo nunca fica disponível", async () => {
  const { state, module } = harness();
  const inbox = actor({ view: true, inbox: { view: true } });
  const expected = syntheticBankSlip(3);
  const fromInbox = request({ sourceType: "financial_inbox", sourceId: "m1", barcodeSnapshot: { code: expected } });
  const setDocument = async (line: string) => {
    state.contents = await pdfWithLines([line]);
    state.attachments = [{ contentType: "application/pdf", storagePath: "caixa.pdf",
      sha256: createHash("sha256").update(state.contents).digest("hex"), extractedHints: { barcode: expected } }];
  };
  await setDocument(syntheticBankSlip(4));
  assert.deepEqual(await module.mobileBoletoAvailability(fromInbox, inbox), {
    hasDocument: false, documentUnavailableReason: "Nenhum PDF acessível foi confirmado com o código deste boleto.",
  });
  await setDocument(expected);
  assert.deepEqual(await module.mobileBoletoAvailability(fromInbox, inbox), { hasDocument: true });
});
