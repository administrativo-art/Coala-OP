import { createHash } from "node:crypto";
import { open, lstat, mkdir, unlink } from "node:fs/promises";
import { resolve, join } from "node:path";

import { PaymentCliError, paymentCliFetch, paymentCliJson } from "./payment-cli-transport";

const BASE = "https://op.coalashakes.com";
const MAX_PDF_BYTES = 10 * 1024 * 1024;
const idPattern = /^[A-Za-z0-9_-]{1,150}$/;
const hashPattern = /^[a-f0-9]{64}$/;

function id(value: string, label: string) {
  if (!idPattern.test(value)) throw new PaymentCliError(`${label} inválido.`);
  return value;
}
function url(expenseId: string, messageId?: string, fileId?: string) {
  const base = `${BASE}/api/financial/expenses/${encodeURIComponent(id(expenseId, "ID da despesa"))}/invoice-files`;
  return messageId && fileId ? `${base}/${encodeURIComponent(id(messageId, "ID da mensagem"))}/${encodeURIComponent(id(fileId, "ID do arquivo"))}` : base;
}
export type ExpenseInvoiceCliRef = { messageId: string; fileId: string; sha256: string; storageGeneration: string; docType: "invoice"; fiscalCompetence: string | null };
function references(payload: unknown): ExpenseInvoiceCliRef[] {
  const rows = (payload as { references?: unknown })?.references;
  if (!Array.isArray(rows) || rows.length > 20) throw new PaymentCliError("Lista de notas inválida ou acima do limite.");
  return rows.map((row) => {
    const item = row as Record<string, unknown>;
    if (!item || !idPattern.test(String(item.messageId ?? "")) || !idPattern.test(String(item.fileId ?? ""))
      || !hashPattern.test(String(item.sha256 ?? "")) || !/^\d+$/.test(String(item.storageGeneration ?? "")) || item.docType !== "invoice") {
      throw new PaymentCliError("Referência de nota inválida.");
    }
    return { messageId: String(item.messageId), fileId: String(item.fileId), sha256: String(item.sha256), storageGeneration: String(item.storageGeneration), docType: "invoice" as const,
      fiscalCompetence: typeof item.fiscalCompetence === "string" && /^\d{4}-(0[1-9]|1[0-2])$/.test(item.fiscalCompetence) ? item.fiscalCompetence : null };
  });
}
function assertResponse(response: Response) {
  if (response.ok) return;
  if (response.status === 401) throw new PaymentCliError("Sessão não autorizada; autentique-se pela CLI oficial.");
  if (response.status === 403) throw new PaymentCliError("Sem permissão para consultar a nota desta despesa.");
  if (response.status === 404) throw new PaymentCliError("Despesa ou nota não encontrada no escopo autorizado.");
  throw new PaymentCliError(`Consulta de nota indisponível (HTTP ${response.status}).`);
}
export async function listExpenseInvoiceCliRefs(token: string, expenseId: string, fetcher: typeof fetch = fetch) {
  const response = await paymentCliFetch(url(expenseId), { method: "GET", headers: { Authorization: `Bearer ${token}` } }, fetcher);
  assertResponse(response);
  return references(await paymentCliJson<unknown>(response));
}

async function privateDirectory(path: string) {
  const target = resolve(path);
  await mkdir(target, { recursive: true, mode: 0o700 });
  const stat = await lstat(target);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0) throw new PaymentCliError("O diretório de saída deve ser privado (0700) e não pode ser link simbólico.");
  return target;
}
async function boundedPdf(response: Response) {
  if (!response.body || !/^application\/pdf(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) throw new PaymentCliError("O serviço não devolveu PDF válido.");
  const declared = Number(response.headers.get("content-length") ?? 0);
  if (declared > MAX_PDF_BYTES) throw new PaymentCliError("Nota maior que 10 MiB.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_PDF_BYTES) throw new PaymentCliError("Nota maior que 10 MiB.");
      chunks.push(next.value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  const bytes = Buffer.concat(chunks, size);
  if (bytes.length < 5 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") throw new PaymentCliError("O serviço não devolveu PDF válido.");
  return bytes;
}

export async function downloadExpenseInvoiceCli(params: { token: string; expenseId: string; messageId: string; fileId: string; outputDir: string }, fetcher: typeof fetch = fetch) {
  const { token, expenseId, messageId, fileId } = params;
  id(expenseId, "ID da despesa"); id(messageId, "ID da mensagem"); id(fileId, "ID do arquivo");
  const refs = await listExpenseInvoiceCliRefs(token, expenseId, fetcher);
  const ref = refs.find((item) => item.messageId === messageId && item.fileId === fileId);
  if (!ref) throw new PaymentCliError("A nota não consta entre as referências autorizadas desta despesa.");
  const response = await paymentCliFetch(url(expenseId, messageId, fileId), { method: "GET", headers: { Authorization: `Bearer ${token}` } }, fetcher);
  assertResponse(response);
  const bytes = await boundedPdf(response);
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  if (sha256 !== ref.sha256) throw new PaymentCliError("O PDF diverge do hash da referência autorizada.");
  const dir = await privateDirectory(params.outputDir);
  const filename = `invoice-${expenseId}-${messageId}-${fileId}.pdf`;
  const path = join(dir, filename);
  const metadataPath = `${path}.json`;
  let fileCreated = false;
  try {
    const file = await open(path, "wx", 0o600);
    fileCreated = true;
    try { await file.writeFile(bytes); } finally { await file.close(); }
    const metadata = await open(metadataPath, "wx", 0o600);
    try { await metadata.writeFile(JSON.stringify({ expenseId, ...ref, bytes: bytes.length }) + "\n"); } finally { await metadata.close(); }
  } catch (error) {
    if (fileCreated) await unlink(path).catch(() => undefined);
    if (error instanceof PaymentCliError) throw error;
    throw new PaymentCliError("Não foi possível salvar a nota em arquivo privado sem sobrescrever.");
  }
  return { expenseId, messageId, fileId, path, metadataPath, sha256, storageGeneration: ref.storageGeneration, bytes: bytes.length };
}
