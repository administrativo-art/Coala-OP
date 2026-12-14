import { constants } from 'node:fs';
import { lstat, mkdir, open, rename, unlink } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';
import { PaymentCliError } from './payment-cli-transport';

export type CatalogJournalEntry = { status: 'posting' | 'created' | 'verified' | 'uncertain' | 'conflict'; id?: string; origin?: 'created' | 'existing' | 'reconciled'; payloadHash: string; baseScopeEvidence?: 'workspace_confirmed' | 'legacy_global_catalog_authorized' };
export type CatalogJournal = { version: 1; manifestHash: string; entries: Record<string, CatalogJournalEntry> };
async function privateDirectory(path: string) {
  const directory = resolve(path); await mkdir(directory, { recursive: true, mode: 0o700 });
  const info = await lstat(directory);
  if (!info.isDirectory() || info.isSymbolicLink() || (info.mode & 0o777) !== 0o700 || (process.getuid && info.uid !== process.getuid())) throw new PaymentCliError('Diretório de operação deve ser próprio,0700 e sem symlink.');
  return directory;
}
async function readPrivateJson(path: string, optional = false) {
  let file;
  try { file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW); } catch (error) {
    if (optional && (error as NodeJS.ErrnoException).code === 'ENOENT') return null;
    throw new PaymentCliError('Arquivo privado não pode ser aberto com segurança.');
  }
  try {
    const info = await file.stat();
    if (!info.isFile() || (info.mode & 0o777) !== 0o600 || info.size > 65536 || (process.getuid && info.uid !== process.getuid())) throw new Error();
    return JSON.parse(await file.readFile('utf8')) as unknown;
  } catch { throw new PaymentCliError('Arquivo deve ser JSON privado0600 limitado a64KiB.'); }
  finally { await file.close(); }
}
export async function loadCatalogCreateManifest(path: string) {
  await privateDirectory(dirname(resolve(path))); return readPrivateJson(resolve(path));
}
export async function openCatalogOperation(directory: string, manifestHash: string) {
  const root = await privateDirectory(directory), lockPath = join(root, 'catalog-product-create.lock');
  let lock;
  try { lock = await open(lockPath, 'wx', 0o600); await lock.writeFile(JSON.stringify({ manifestHash, pid: process.pid, startedAt: new Date().toISOString() })); await lock.sync(); }
  catch { if (lock) { await lock.close().catch(() => undefined); await unlink(lockPath).catch(() => undefined); } throw new PaymentCliError('Operação local bloqueada: confira lock/journal existente; não remova nem repita envio sem reconciliação.'); }
  const path = join(root, `catalog-product-create-${manifestHash}.json`);
  return {
    async load(): Promise<CatalogJournal> {
      const value = await readPrivateJson(path, true);
      if (value === null) return { version: 1, manifestHash, entries: {} };
      const data = value as CatalogJournal;
      if (!data || data.version !== 1 || data.manifestHash !== manifestHash || !data.entries || typeof data.entries !== 'object' || Array.isArray(data.entries)
        || Object.keys(data).some(key => !['version','manifestHash','entries'].includes(key))) throw new PaymentCliError('Journal inválido ou pertencente a outro manifesto.');
      for (const [gtin, entry] of Object.entries(data.entries)) if (!/^\d{8,14}$/.test(gtin) || !entry || typeof entry !== 'object' || Array.isArray(entry)
        || Object.keys(entry).some(key=>!['status','id','origin','payloadHash','baseScopeEvidence'].includes(key)) || !['posting','created','verified','uncertain','conflict'].includes(entry.status)
        || typeof entry.payloadHash !== 'string' || !/^[a-f0-9]{64}$/.test(entry.payloadHash)
        || (entry.id !== undefined && (typeof entry.id !== 'string' || !/^[A-Za-z0-9_-]{1,170}$/.test(entry.id)))
        || (entry.origin !== undefined && !['created','existing','reconciled'].includes(entry.origin))
        || (entry.baseScopeEvidence !== undefined && !['workspace_confirmed','legacy_global_catalog_authorized'].includes(entry.baseScopeEvidence))) throw new PaymentCliError('Estado de journal inválido.');
      return data;
    },
    async save(data: CatalogJournal) {
      const existing = await lstat(path).catch(error => { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null; throw error; });
      if (existing && (!existing.isFile() || existing.isSymbolicLink() || (existing.mode & 0o777) !== 0o600)) throw new PaymentCliError('Journal existente não é arquivo privado regular.');
      const temp = join(root, `.catalog-${randomUUID()}.tmp`); let created = false;
      try { const file = await open(temp, 'wx', 0o600); created = true; try { await file.writeFile(JSON.stringify(data)); await file.sync(); } finally { await file.close(); } await rename(temp, path); created = false; }
      finally { if (created) await unlink(temp).catch(() => undefined); }
    },
    async close() { await lock.close(); await unlink(lockPath); },
  };
}
