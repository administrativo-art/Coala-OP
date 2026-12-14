import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, unlink } from "node:fs/promises";
import { join, resolve } from "node:path";

import { PaymentCliError, paymentCliFetch, paymentCliJson } from "./payment-cli-transport";

const MAX_PDF_BYTES = 20 * 1024 * 1024;
const idPattern = /^[A-Za-z0-9_-]{1,170}$/;
const hashPattern = /^[a-f0-9]{64}$/i;
const uuidPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
type Input = { orderId: string; documentIndex: number; expectedSha256: string; outputDir: string; projectId: string; storageBucket: string; workspaceId: string };

export function validatePurchaseDocumentDownload(input: Input) {
  if (!idPattern.test(input.orderId) || !Number.isInteger(input.documentIndex) || input.documentIndex < 0 || input.documentIndex > 19) {
    throw new PaymentCliError("Pedido ou índice de documento inválido (0 a 19).");
  }
  if (!hashPattern.test(input.expectedSha256)) throw new PaymentCliError("Informe o SHA-256 esperado do descritor da DANFE.");
  if (!input.outputDir || !idPattern.test(input.workspaceId) || !/^[a-z][a-z0-9-]{4,62}$/.test(input.projectId)
    || ![`${input.projectId}.firebasestorage.app`, `${input.projectId}.appspot.com`].includes(input.storageBucket)) {
    throw new PaymentCliError("Diretório ou configuração pública do projeto inválidos.");
  }
}

async function readPurchaseDocument(token: string, resource: "orders" | "receipts", id: string, fetcher: typeof fetch) {
  const response = await paymentCliFetch(`https://op.coalashakes.com/api/purchasing/${resource}/${encodeURIComponent(id)}`, {
    method: "GET", headers: { Authorization: `Bearer ${token}` },
  }, fetcher);
  if (!response.ok) throw new PaymentCliError(`Leitura autorizada de compra recusada (HTTP ${response.status}).`);
  const document = await paymentCliJson<Record<string, unknown>>(response);
  if (!document || document.id !== id) throw new PaymentCliError("A compra não confirmou o documento solicitado.");
  return document;
}

function checkedStorageReference(document: Record<string, unknown>, bucket: string) {
  try {
    if (typeof document.url !== "string" || document.url.length > 4096 || typeof document.path !== "string") throw new Error();
    const url = new URL(document.url);
    if (url.origin !== "https://firebasestorage.googleapis.com" || url.username || url.password || url.hash) throw new Error();
    const match = url.pathname.match(/^\/v0\/b\/([^/]+)\/o\/([^/]+)$/);
    if (!match || decodeURIComponent(match[1]) !== bucket || decodeURIComponent(match[2]) !== document.path) throw new Error();
    const token = url.searchParams.get("token") ?? "";
    if (url.searchParams.getAll("alt").length !== 1 || url.searchParams.get("alt") !== "media"
      || url.searchParams.getAll("token").length !== 1 || !uuidPattern.test(token)
      || [...url.searchParams.keys()].some(key => key !== "alt" && key !== "token")) throw new Error();
    const path = document.path.match(/^operations\/purchase-receipts\/([A-Za-z0-9_-]{1,170})\/\d{10,17}-([a-f0-9-]{36})\.pdf$/i);
    if (!path || path[2] !== token) throw new Error();
    return { url, receiptId: path[1] };
  } catch { throw new PaymentCliError("Referência da DANFE fora do host, bucket ou caminho autorizado do projeto."); }
}

async function privateDirectory(directory: string) {
  const target = resolve(directory);
  await mkdir(target, { recursive: true, mode: 0o700 });
  const info = await lstat(target);
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o777) !== 0o700
    || (process.getuid && info.uid !== process.getuid())) throw new PaymentCliError("O diretório de saída deve ser privado (0700), próprio e sem link simbólico.");
  return target;
}

async function existingPdf(path: string, expectedHash: string) {
  let file;
  try { file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw new PaymentCliError("Arquivo local existente não pode ser reutilizado com segurança.");
  }
  try {
    const info = await file.stat();
    if (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.size > MAX_PDF_BYTES
      || (process.getuid && info.uid !== process.getuid())) throw new PaymentCliError("Arquivo local existente deve ser privado (0600) e limitado a 20 MiB.");
    const bytes = await file.readFile();
    if (bytes.length > MAX_PDF_BYTES || createHash("sha256").update(bytes).digest("hex") !== expectedHash) {
      throw new PaymentCliError("Arquivo local existente diverge do hash esperado; nenhuma sobrescrita foi feita.");
    }
    return bytes.length;
  } finally { await file.close(); }
}

async function downloadPdf(url: URL, fetcher: typeof fetch) {
  let response: Response;
  try {
    // Dedicated transport: do not add Storage to the shared financial allowlist or send the Coala token here.
    response = await fetcher(url.href, { method: "GET", cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000) });
  } catch { throw new PaymentCliError("Falha ou tempo esgotado ao baixar a DANFE referenciada."); }
  if (response.redirected || (response.status >= 300 && response.status < 400) || (response.url && response.url !== url.href)) {
    throw new PaymentCliError("Redirecionamento de documento recusado.");
  }
  if (!response.ok) throw new PaymentCliError(`Download da DANFE recusado (HTTP ${response.status}).`);
  if (!response.body || !/^application\/pdf(?:\s*;|$)/i.test(response.headers.get("content-type") ?? "")) {
    throw new PaymentCliError("A referência não retornou conteúdo PDF.");
  }
  const length = response.headers.get("content-length");
  if (length && (!/^\d+$/.test(length) || Number(length) > MAX_PDF_BYTES)) throw new PaymentCliError("DANFE acima do limite de 20 MiB ou tamanho inválido.");
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_PDF_BYTES) throw new PaymentCliError("DANFE acima do limite de 20 MiB.");
      chunks.push(next.value);
    }
  } finally { await reader.cancel().catch(() => undefined); }
  const bytes = Buffer.concat(chunks, size);
  if (bytes.length < 5 || bytes.subarray(0, 5).toString("ascii") !== "%PDF-") throw new PaymentCliError("O arquivo não possui assinatura PDF válida.");
  return bytes;
}

export async function downloadPurchaseDocument(input: Input & { token: string }, fetcher: typeof fetch = fetch) {
  validatePurchaseDocumentDownload(input);
  try {
    const order = await readPurchaseDocument(input.token, "orders", input.orderId, fetcher);
    if (order.workspaceId !== input.workspaceId) throw new PaymentCliError("Pedido fora do workspace autorizado.");
    const reference = Array.isArray(order.fiscalDocuments) ? order.fiscalDocuments[input.documentIndex] : null;
    if (!reference || typeof reference !== "object" || Array.isArray(reference)) throw new PaymentCliError("Documento não encontrado no índice informado do pedido.");
    const document = reference as Record<string, unknown>;
    const expectedHash = input.expectedSha256.toLowerCase();
    if (document.role !== "danfe" || typeof document.sha256 !== "string" || !hashPattern.test(document.sha256)
      || document.sha256.toLowerCase() !== expectedHash) throw new PaymentCliError("A referência não confirmou DANFE e SHA-256 esperados.");
    const storage = checkedStorageReference(document, input.storageBucket);
    const receipt = await readPurchaseDocument(input.token, "receipts", storage.receiptId, fetcher);
    // Current receipt producer and Firestore creation rules require workspaceId. There is no
    // proven legacy policy allowing a missing scope to be inferred merely from the order link.
    if (receipt.workspaceId !== input.workspaceId) throw new PaymentCliError("Recebimento sem workspace confirmado ou fora do workspace autorizado.");
    if (receipt.purchaseOrderId !== input.orderId) {
      throw new PaymentCliError("O documento referenciado não pertence ao recebimento deste pedido.");
    }
    const directory = await privateDirectory(input.outputDir);
    const path = join(directory, `purchase-${input.orderId}-document-${input.documentIndex}-${expectedHash.slice(0, 16)}.pdf`);
    const metadata = { orderId: input.orderId, documentIndex: input.documentIndex, receiptId: storage.receiptId, path, sha256: expectedHash, mimeType: "application/pdf" };
    const existing = await existingPdf(path, expectedHash);
    if (existing !== null) return { ...metadata, bytes: existing, reused: true };
    const bytes = await downloadPdf(storage.url, fetcher);
    if (createHash("sha256").update(bytes).digest("hex") !== expectedHash) throw new PaymentCliError("A DANFE baixada diverge do SHA-256 da referência autorizada.");
    let created = false;
    try {
      const file = await open(path, "wx", 0o600);
      created = true;
      try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    } catch (error) {
      if (created) await unlink(path).catch(() => undefined);
      if (!created && (error as NodeJS.ErrnoException).code === "EEXIST") {
        const raced = await existingPdf(path, expectedHash);
        if (raced !== null) return { ...metadata, bytes: raced, reused: true };
      }
      throw new PaymentCliError("Não foi possível salvar a DANFE em arquivo privado sem sobrescrever.");
    }
    return { ...metadata, bytes: bytes.length, reused: false };
  } catch (error) {
    if (error instanceof PaymentCliError) throw error;
    throw new PaymentCliError("Falha na leitura ou gravação privada da DANFE. Nenhuma URL de entrega foi exposta.");
  }
}
