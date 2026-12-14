import { convertValue } from '../../src/lib/conversion';
import { readMainCatalog } from './payment-cli-catalog-read';
import { PaymentCliError, paymentCliFetch } from './payment-cli-transport';
import { digest, MAX_CATALOG_BODY_BYTES, prepareCatalogProducts, stableJson, validateCatalogManifest, type PreparedCatalogProduct } from './payment-cli-catalog-product-contract';
import { openCatalogOperation, type CatalogJournalEntry } from './payment-cli-catalog-product-journal';

type Page = { results: Record<string, unknown>[]; truncated: boolean; nextCursor: string | null };
type Read = (query: { kind: string; value: string; limit: number; cursor?: string; projection?: 'create-preflight' }) => Promise<Page>;
type Options = { mode: 'dry-run' | 'apply'; journalDir: string; projectId: string; getToken: () => Promise<string>;
  fetcher?: typeof fetch; imageFetcher?: typeof fetch; catalogRead?: Read };
const normalized = (value: unknown) => String(value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ').toUpperCase();
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,170}$/.test(value);

async function boundedJson(response: Response): Promise<Record<string, unknown>> {
  try {
    if (!response.body) throw new Error();
    const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let length = 0;
    try { while (true) { const part = await reader.read(); if (part.done) break; length += part.value.length;
      if (length > MAX_CATALOG_BODY_BYTES) throw new Error(); chunks.push(part.value); } }
    finally { await reader.cancel().catch(() => undefined); }
    const result = JSON.parse(Buffer.concat(chunks, length).toString('utf8'));
    if (!result || typeof result !== 'object' || Array.isArray(result)) throw new Error(); return result;
  } catch { throw new PaymentCliError('Resposta pontual de catálogo inválida ou acima do limite; conteúdo omitido.'); }
}

async function queryAll(read: Read, kind: string, value: string) {
  const results = new Map<string, Record<string, unknown>>(); let cursor: string | undefined;
  const seen = new Set<string>();
  for (let page = 0; page < 3; page++) {
    const result = await read({ kind, value, limit: 10, projection: 'create-preflight', ...(cursor ? { cursor } : {}) });
    for (const item of result.results) { if (!id(item.id)) throw new PaymentCliError('Catálogo retornou ID inválido.'); results.set(item.id, item); }
    if (!result.truncated) return { results: [...results.values()], pages: page + 1 };
    if (!result.nextCursor || seen.has(result.nextCursor)) throw new PaymentCliError('Cobertura de duplicidades incompleta: cursor ausente/repetido; nenhum novo envio permitido.');
    seen.add(result.nextCursor); cursor = result.nextCursor;
  }
  throw new PaymentCliError('Cobertura de duplicidades truncada após3páginas; nenhum novo envio permitido.');
}

async function candidates(product: PreparedCatalogProduct, read: Read) {
  const input = product.input, found = new Map<string, Record<string, unknown>>();
  const coverage: { kind: string; pages: number; documents: number }[] = [];
  const brands = [...new Set([input.brand, input.brand.toUpperCase(), input.brand.toLowerCase(), input.brand[0].toUpperCase() + input.brand.slice(1).toLowerCase()])];
  for (const [kind, value] of [
    ...['catalog-product-barcode','catalog-product-gtin','catalog-product-codigo-barras','catalog-product-barcodes-array'].map(kind => [kind,input.gtin]),
    ['catalog-product-brands', JSON.stringify(brands)], ['catalog-product-base',input.baseProductId],
  ]) {
    const result = await queryAll(read, kind, value); coverage.push({ kind, pages: result.pages, documents: result.results.length });
    for (const item of result.results) found.set(String(item.id), item);
  }
  const matches = [...found.values()].filter(item => {
    const codes = [item.barcode,item.gtin,item.codigo_barras,...(Array.isArray(item.barcodes) ? item.barcodes : [])];
    const codeMatch = codes.some(value => typeof value === 'string' && value.replace(/\D/g,'') === input.gtin);
    const sameBrand = normalized(item.brand) === normalized(input.brand);
    const identityMatch = sameBrand && (normalized(item.baseName ?? item.name) === normalized(input.baseName)
      || (item.baseProductId === input.baseProductId && item.packageType === input.packageType && item.packageSize === input.packageSize && normalized(item.unit) === normalized(input.unit)));
    return codeMatch || identityMatch;
  });
  if (matches.length > 1) throw new PaymentCliError('Duplicidade/conflito: mais de um produto candidato corresponde à identidade; nenhum envio permitido.');
  return { existingId: matches[0]?.id as string | undefined, coverage };
}

async function verifyProduct(product: PreparedCatalogProduct, productId: string, workspaceId: string, token: string, fetcher: typeof fetch) {
  if (!id(productId)) throw new PaymentCliError('ID de derivado inválido.');
  const response = await paymentCliFetch(`https://op.coalashakes.com/api/registry/products/${productId}`, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, fetcher);
  if (!response.ok) throw new PaymentCliError('Não foi possível conferir o produto por ID; não reenviar cadastro.');
  const current = await boundedJson(response); const differences: string[] = [];
  if (current.id !== productId || current.workspaceId !== workspaceId || current.isArchived === true) differences.push('identity/workspace/status');
  for (const [key,value] of Object.entries(product.payload)) {
    if (key === 'imageUrl') continue;
    if (key === 'unit' ? normalized(current[key]) !== normalized(value) : stableJson(current[key]) !== stableJson(value)) differences.push(key);
  }
  const image = current.imageUrl;
  if (typeof image !== 'string' || !image.startsWith(`data:${product.input.image.mimeType};base64,`)) differences.push('imageUrl');
  else {
    const encoded = image.slice(image.indexOf(',') + 1), bytes = Buffer.from(encoded,'base64');
    if (bytes.toString('base64') !== encoded || bytes.length !== product.input.image.expectedBytes || digest(bytes) !== product.input.image.sha256) differences.push('imageHash');
  }
  if (differences.length) throw new PaymentCliError(`Readback divergente nos campos: ${differences.join(',')}. Não sobrescrever ou reenviar.`);
  return productId;
}

/** The published legacy GET authorizes this exact global base reference; it does not assign a tenant. */
async function verifyLegacyBase(product: PreparedCatalogProduct, workspaceId: string, token: string, fetcher: typeof fetch) {
  const response = await paymentCliFetch(`https://op.coalashakes.com/api/registry/base-products/${product.input.baseProductId}`,
    { method:'GET', headers:{ Authorization:`Bearer ${token}` } },fetcher);
  if (!response.ok) throw new PaymentCliError(`Base legada não foi autorizada pelo GET pontual (HTTP ${response.status}); nenhum envio permitido.`);
  const raw = await boundedJson(response);
  const current = Object.fromEntries(['id','workspaceId','name','category','unit','isArchived'].filter(key=>Object.hasOwn(raw,key)).map(key=>[key,raw[key]]));
  if (current.id !== product.input.baseProductId || normalized(current.name) !== normalized(product.input.expectedBase.name)
    || current.category !== product.input.expectedBase.category || normalized(current.unit) !== normalized(product.input.expectedBase.unit)
    || current.isArchived === true || (Object.hasOwn(current,'workspaceId') && current.workspaceId !== workspaceId)) {
    throw new PaymentCliError('GET pontual do base diverge de identidade/categoria/unidade/status/workspace; nenhum envio permitido.');
  }
  return Object.hasOwn(current,'workspaceId') ? 'workspace_confirmed' as const : 'legacy_global_catalog_authorized' as const;
}

/** Complete local validation/images/preflight for both entries precedes any sequential POST. No retry/rollback. */
export async function catalogProductCreate(value: unknown, options: Options) {
  const manifest = validateCatalogManifest(value);
  if (!['dry-run','apply'].includes(options.mode)) throw new PaymentCliError('Escolha explicitamente dry-run ou apply.');
  const prepared = await prepareCatalogProducts(manifest, options.imageFetcher);
  const manifestHash = digest(stableJson(manifest));
  const operation = await openCatalogOperation(options.journalDir, manifestHash);
  try {
    const journal = await operation.load();
    if (Object.keys(journal.entries).some(code => !prepared.some(product => product.input.gtin === code))) throw new PaymentCliError('Journal contém GTIN fora do manifesto.');
    for (const product of prepared) if (journal.entries[product.input.gtin] && journal.entries[product.input.gtin].payloadHash !== product.payloadHash) throw new PaymentCliError('Payload diverge da operação já registrada.');
    const token = await options.getToken(), fetcher = options.fetcher ?? fetch;
    const read: Read = options.catalogRead ?? (query => readMainCatalog({ ...query, projectId: options.projectId, token }, fetcher));
    const bases = new Map<string, Record<string, unknown>>(), categories = new Map<string, Record<string, unknown>>();
    const plans: { product: PreparedCatalogProduct; existingId?: string; baseContent: number; baseScopeEvidence: 'workspace_confirmed' | 'legacy_global_catalog_authorized'; coverage: Awaited<ReturnType<typeof candidates>>['coverage'] }[] = [];
    for (const product of prepared) {
      const input = product.input;
      if (!bases.has(input.baseProductId)) {
        const result = await read({ kind:'catalog-base-id', value:input.baseProductId, limit:1, projection:'create-preflight' });
        if (result.truncated || result.results.length !== 1) throw new PaymentCliError('Base não foi confirmada por ID.'); bases.set(input.baseProductId,result.results[0]);
      }
      const base = bases.get(input.baseProductId)!;
      if (base.id !== input.baseProductId || (Object.hasOwn(base,'workspaceId') && base.workspaceId !== manifest.workspaceId) || base.isArchived === true
        || normalized(base.name) !== normalized(input.expectedBase.name) || base.category !== input.expectedBase.category || normalized(base.unit) !== normalized(input.expectedBase.unit)) throw new PaymentCliError('Base diverge de nome/categoria/unidade/workspace esperado ou está arquivada; confira a fonte pontual.');
      if (!categories.has(input.operationalCategoryId)) {
        const result = await read({ kind:'catalog-category-id', value:input.operationalCategoryId, limit:1 });
        if (result.truncated || result.results.length !== 1) throw new PaymentCliError('Categoria não foi confirmada por ID.'); categories.set(input.operationalCategoryId,result.results[0]);
      }
      const category = categories.get(input.operationalCategoryId)!;
      if (category.id !== input.operationalCategoryId || category.workspaceId !== manifest.workspaceId || category.isArchived === true
        || category.name !== input.operationalCategoryName || category.destination !== input.operationalDestination) throw new PaymentCliError('Categoria diverge de nome/destino/workspace esperado ou está arquivada.');
      const baseScopeEvidence = Object.hasOwn(base,'workspaceId') ? 'workspace_confirmed' : await verifyLegacyBase(product,manifest.workspaceId,token,fetcher);
      const baseContent = convertValue(input.packageSize, input.unit, String(base.unit), input.category);
      if (!Number.isFinite(baseContent) || baseContent <= 0) throw new PaymentCliError('Conversão do conteúdo para o base inválida.');
      const found = await candidates(product, read);
      if (found.existingId && journal.entries[input.gtin]?.id && journal.entries[input.gtin].id !== found.existingId) throw new PaymentCliError('Candidato atual diverge do ID já registrado no journal; reconciliação manual necessária.');
      if (found.existingId) await verifyProduct(product,found.existingId,manifest.workspaceId,token,fetcher);
      plans.push({ product, existingId:found.existingId, baseContent, baseScopeEvidence, coverage:found.coverage });
    }
    const summary = plans.map(plan => ({ gtin:plan.product.input.gtin, baseName:plan.product.input.baseName, brand:plan.product.input.brand,
      baseProductId:plan.product.input.baseProductId, operationalCategoryId:plan.product.input.operationalCategoryId,
      packageType:plan.product.input.packageType, packageSize:plan.product.input.packageSize, unit:plan.product.input.unit,
      packagesPerBox:plan.product.input.multiplo_caixa, baseContent:plan.baseContent, baseUnit:'mL',
      baseScopeEvidence:plan.baseScopeEvidence,
      boxBaseContent:plan.baseContent * plan.product.input.multiplo_caixa, imageSha256:plan.product.input.image.sha256,
      payloadBytes:plan.product.payloadBytes, payloadHash:plan.product.payloadHash, existingId:plan.existingId, coverage:plan.coverage }));
    if (options.mode === 'dry-run') return { mode:options.mode, manifestHash, ready:true, products:summary };
    for (const plan of plans) {
      const previous = journal.entries[plan.product.input.gtin];
      if (previous && !plan.existingId) {
        if (previous.id) await verifyProduct(plan.product,previous.id,manifest.workspaceId,token,fetcher);
        else return { mode:options.mode, manifestHash, status:'review_required', products:summary, entries:journal.entries };
      }
    }
    for (const plan of plans) {
      const { product } = plan, code = product.input.gtin;
      const previous = journal.entries[code];
      if (plan.existingId || previous?.id) {
        journal.entries[code] = { status:'verified', id:plan.existingId ?? previous!.id, origin:previous?.origin ?? 'existing', payloadHash:product.payloadHash, baseScopeEvidence:plan.baseScopeEvidence };
        await operation.save(journal); continue;
      }
      journal.entries[code] = { status:'posting', payloadHash:product.payloadHash, baseScopeEvidence:plan.baseScopeEvidence }; await operation.save(journal);
      try {
        const response = await paymentCliFetch('https://op.coalashakes.com/api/registry/products', { method:'POST',
          headers:{ Authorization:`Bearer ${token}`, 'Content-Type':'application/json' }, body:JSON.stringify(product.payload) }, fetcher);
        if (response.status !== 201) throw new Error();
        const result = await boundedJson(response); if (!id(result.id)) throw new Error();
        journal.entries[code] = { status:'created', id:result.id, origin:'created', payloadHash:product.payloadHash, baseScopeEvidence:plan.baseScopeEvidence }; await operation.save(journal);
        await verifyProduct(product,result.id,manifest.workspaceId,token,fetcher);
        journal.entries[code].status = 'verified'; await operation.save(journal);
      } catch {
        const entry: CatalogJournalEntry = { ...journal.entries[code], status:'uncertain' }; journal.entries[code] = entry; await operation.save(journal);
        try {
          const found = await candidates(product,read);
          if (!found.existingId || (entry.id && entry.id !== found.existingId)) throw new Error();
          await verifyProduct(product,found.existingId,manifest.workspaceId,token,fetcher);
          journal.entries[code] = { status:'verified', id:found.existingId, origin:'reconciled', payloadHash:product.payloadHash, baseScopeEvidence:plan.baseScopeEvidence }; await operation.save(journal);
        } catch { return { mode:options.mode, manifestHash, status:'review_required', products:summary, entries:journal.entries }; }
      }
    }
    return { mode:options.mode, manifestHash, status:'verified', products:summary, entries:journal.entries };
  } catch (error) {
    if (error instanceof PaymentCliError) throw error;
    throw new PaymentCliError('Operação de catálogo não pôde ser confirmada; confira o journal e reconcilie antes de qualquer novo envio.');
  } finally { await operation.close(); }
}
