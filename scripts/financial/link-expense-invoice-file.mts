import { createHash } from "node:crypto";
import { withCoalaSession } from "./coala-authenticated-payment.mts";

function value(name: string) {
  const index = process.argv.indexOf(`--${name}`);
  return index < 0 ? null : process.argv[index + 1] ?? null;
}
const keys = ["email", "expense-id", "message-id", "file-id", "sha256", "invoice-number", "dps-number", "fiscal-competence"];
const known = new Set(keys.map((key) => `--${key}`).concat("--confirm-link"));
for (let index = 2; index < process.argv.length; index++) {
  if (!known.has(process.argv[index])) throw new Error(`Opção desconhecida: ${process.argv[index]}`);
  if (process.argv[index] !== "--confirm-link") index++;
}
const email = value("email");
const expenseId = value("expense-id");
const messageId = value("message-id");
const fileId = value("file-id");
const expectedSha256 = value("sha256");
const invoiceNumber = value("invoice-number");
const dpsNumber = value("dps-number");
const fiscalCompetence = value("fiscal-competence");
const id = /^[a-zA-Z0-9_-]{1,150}$/;
if (!email || !expenseId || !messageId || !fileId || !id.test(expenseId) || !id.test(messageId) || !id.test(fileId)
  || !expectedSha256 || !/^[a-f0-9]{64}$/.test(expectedSha256)
  || invoiceNumber && invoiceNumber.length > 80 || dpsNumber && dpsNumber.length > 80
  || fiscalCompetence && !/^\d{4}-(0[1-9]|1[0-2])$/.test(fiscalCompetence)) throw new Error("Informe IDs, hash SHA-256 e metadados documentais válidos.");
const baseUrl = "https://op.coalashakes.com";
const linkPath = `/api/financial/expenses/${expenseId}/invoice-files`;
const sourcePath = `/api/financial/inbox/${messageId}`;
const filePath = `${linkPath}/${messageId}/${fileId}`;
const confirmed = process.argv.includes("--confirm-link");
await withCoalaSession(email, async (token) => {
  const headers = { Authorization: `Bearer ${token}` };
  async function json(path: string, init?: RequestInit) {
    const response = await fetch(new URL(path, baseUrl), { ...init, headers: { ...headers, ...init?.headers }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
    return response.json();
  }
  const [source, target] = await Promise.all([json(sourcePath), json(linkPath)]);
  const file = source.message?.attachments?.find((item: { id: string }) => item.id === fileId);
  if (file?.archiveStatus !== "stored" || file.contentType !== "application/pdf" || file.sha256 !== expectedSha256
    || !file.storagePath || file.destination?.kind === "non_asset_invoice" || file.destination?.deletionState
    || source.message?.rawArchiveState === "redacting" || source.message?.rawArchiveOperation || source.message?.documentAnalysisOperation)
    throw new Error("Origem ou arquivo indisponível ou divergente. Nenhuma alteração realizada.");
  const before = target.references?.find((ref: { key: string }) => ref.key === `${messageId}:${fileId}`);
  const preview = { mode: confirmed ? "confirm" : "preview", expenseId, messageId, fileId, sha256: expectedSha256,
    docType: "invoice", invoiceNumber, dpsNumber, fiscalCompetence, alreadyLinked: !!before };
  if (!confirmed) { console.log(JSON.stringify(preview)); return; }
  const result = await json(linkPath, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({
    messageId, fileId, expectedSha256, docType: "invoice", confirmed: true, invoiceNumber, dpsNumber, fiscalCompetence,
  }) });
  const after = await json(linkPath);
  const linked = after.references?.find((ref: { key: string; sha256: string }) => ref.key === `${messageId}:${fileId}` && ref.sha256 === expectedSha256);
  if (!linked || result.reference?.key !== linked.key) throw new Error("O vínculo não passou na verificação posterior.");
  const pdf = await fetch(new URL(filePath, baseUrl), { headers, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(30_000) });
  if (!pdf.ok || pdf.headers.get("content-type") !== "application/pdf") throw new Error("O PDF vinculado não está acessível para esta sessão.");
  const digest = createHash("sha256").update(Buffer.from(await pdf.arrayBuffer())).digest("hex");
  if (digest !== expectedSha256) throw new Error("O PDF vinculado diverge do hash esperado.");
  console.log(JSON.stringify({ ...preview, mode: "verified", alreadyLinked: result.alreadyLinked, pdfSha256: digest }));
});
