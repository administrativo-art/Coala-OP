import { createHash } from 'node:crypto';
import { constants } from 'node:fs';
import { lstat, mkdir, open, unlink } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { CCG_MAX_RESPONSE_BYTES } from '../../src/lib/barcode/ccg/contract';
import { assertCcgWsdlArtifact } from '../../src/lib/barcode/ccg/wsdl-artifact';
import { PaymentCliError, paymentCliFetch } from './payment-cli-transport';

const endpoint = 'https://op.coalashakes.com/api/integrations/ccg/wsdl-discovery';
const maxJsonBytes = 128 * 1024;
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
async function boundedJson(response: Response): Promise<Record<string, unknown>> {
  try {
    if (!response.body || !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')) throw new Error();
    const length = response.headers.get('content-length');
    if (length && (!/^\d+$/.test(length) || Number(length) > maxJsonBytes)) throw new Error();
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
    try {
      while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length;
        if (size > maxJsonBytes) throw new Error(); chunks.push(part.value); }
    } finally { await reader.cancel().catch(() => undefined); }
    const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size)));
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch { throw new PaymentCliError('Resposta de descoberta CCG inválida ou acima do limite local.'); }
}

async function existing(path: string, hash: string) {
  let file;
  try { file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return false;
    throw new PaymentCliError('Artefato existente não pode ser aberto com segurança.');
  }
  try {
    const info = await file.stat();
    if (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.size > CCG_MAX_RESPONSE_BYTES || (process.getuid && info.uid !== process.getuid())) throw new Error();
    if (sha256(await file.readFile()) !== hash) throw new Error();
    return true;
  } catch { throw new PaymentCliError('Artefato existente diverge do hash ou não é privado; nenhuma sobrescrita realizada.'); }
  finally { await file.close(); }
}

export async function downloadCcgWsdlDiscovery(token: string, outputDir: string, fetcher: typeof fetch = fetch) {
  if (!outputDir || outputDir.length > 4096 || outputDir.includes('\0')) throw new PaymentCliError('Informe diretório privado de saída.');
  const response = await paymentCliFetch(endpoint, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, fetcher);
  if (!response.ok) throw new PaymentCliError(`Descoberta CCG no Coala recusada (HTTP ${response.status}). Nenhuma consulta GTIN ou alteração foi realizada.`);
  const data = await boundedJson(response);
  if (typeof data.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(data.sha256) || !Number.isSafeInteger(data.bytes)
    || Number(data.bytes) < 0 || Number(data.bytes) > CCG_MAX_RESPONSE_BYTES || !Number.isInteger(data.httpStatus)
    || Number(data.httpStatus) < 100 || Number(data.httpStatus) > 599 || data.bindingVerified !== false) throw new PaymentCliError('Metadados da descoberta CCG inválidos.');
  const metadata = { httpStatus: data.httpStatus as number, sha256: data.sha256, bytes: data.bytes as number, bindingVerified: false };
  if (data.outcome === 'http_refusal' && data.httpStatus !== 200 && data.artifactBase64 === undefined) return { ...metadata, outcome: 'http_refusal' as const };
  if (data.outcome !== 'artifact' || data.httpStatus !== 200 || typeof data.artifactBase64 !== 'string'
    || data.artifactBase64.length > Math.ceil(CCG_MAX_RESPONSE_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data.artifactBase64)) throw new PaymentCliError('Artefato da descoberta CCG inválido.');
  const bytes = Buffer.from(data.artifactBase64, 'base64');
  if (bytes.length !== data.bytes || bytes.toString('base64') !== data.artifactBase64 || sha256(bytes) !== data.sha256) throw new PaymentCliError('Artefato WSDL diverge do hash ou tamanho esperado.');
  try { assertCcgWsdlArtifact(bytes); } catch { throw new PaymentCliError('A descoberta não retornou WSDL válido.'); }
  let created = false; let path = '';
  try {
    const directory = resolve(outputDir); await mkdir(directory, { recursive: true, mode: 0o700 });
    const info = await lstat(directory);
    if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o777) !== 0o700 || (process.getuid && info.uid !== process.getuid())) throw new PaymentCliError('Diretório de saída deve ser próprio,0700 e sem symlink.');
    path = join(directory, `ccg-wsdl-${data.sha256}.wsdl`);
    if (await existing(path, data.sha256)) return { ...metadata, outcome: 'artifact' as const, path, reused: true };
    const file = await open(path, 'wx', 0o600); created = true;
    try { await file.writeFile(bytes); await file.sync(); } finally { await file.close(); }
    return { ...metadata, outcome: 'artifact' as const, path, reused: false };
  } catch (error) {
    if (created) await unlink(path).catch(() => undefined);
    if (!created && (error as NodeJS.ErrnoException).code === 'EEXIST' && await existing(path, data.sha256)) return { ...metadata, outcome: 'artifact' as const, path, reused: true };
    if (error instanceof PaymentCliError) throw error;
    throw new PaymentCliError('Não foi possível salvar WSDL privado sem sobrescrever.');
  }
}
