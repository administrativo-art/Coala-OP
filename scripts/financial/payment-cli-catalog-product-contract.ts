import { createHash } from 'node:crypto';
import { z } from 'zod';
import { BarcodeValidator } from '../../src/lib/barcode/barcode-validator';
import { PaymentCliError } from './payment-cli-transport';

export const MAX_CATALOG_IMAGE_BYTES = 384 * 1024;
export const MAX_CATALOG_BODY_BYTES = 512 * 1024;
export const CATALOG_IMAGE_URLS = [
  'https://images.tcdn.com.br/img/img_prod/1408658/daus_beb_lactea_baunilha_5lt_1_20251008134111_36039add56be.png',
  'https://images.tcdn.com.br/img/img_prod/1079370/bebida_lactea_uht_sab_chocolate_5litros_2329_1_a0be2a30a7b2824a9686faeca9651de8.jpg',
] as const;
const id = z.string().regex(/^[A-Za-z0-9_-]{1,170}$/);
const text = z.string().trim().min(2).max(180);
export const catalogProductManifestSchema = z.object({
  version: z.literal(1), workspaceId: z.literal('coala'),
  products: z.array(z.object({
    baseName: text, brand: z.string().trim().min(2).max(60), barcode: z.string().regex(/^\d{8,14}$/), gtin: z.string().regex(/^\d{8,14}$/),
    baseProductId: id, operationalCategoryId: id, operationalCategoryName: text, operationalDestination: z.literal('stock'),
    category: z.literal('Volume'), packageType: z.literal('Bag'), packageSize: z.number().positive().max(100000), unit: z.enum(['l', 'L', 'mL']),
    multiplo_caixa: z.number().int().min(1).max(10000), rotulo_caixa: z.literal('Caixa'), defaultCountingUnit: z.literal('package'),
    countingInstruction: z.string().trim().min(3).max(1000), ncm: z.string().regex(/^\d{8}$/), cest: z.string().regex(/^\d{7}$/),
    expectedBase: z.object({ name: text, category: z.literal('Volume'), unit: z.literal('mL') }).strict(),
    image: z.object({ sourceUrl: z.enum(CATALOG_IMAGE_URLS), sha256: z.string().regex(/^[a-f0-9]{64}$/),
      expectedBytes: z.number().int().positive().max(MAX_CATALOG_IMAGE_BYTES), mimeType: z.enum(['image/png', 'image/jpeg']) }).strict(),
  }).strict()).min(1).max(2),
}).strict().superRefine((manifest, context) => {
  const codes = new Set<string>();
  for (const [index, product] of manifest.products.entries()) {
    if (product.barcode !== product.gtin || !BarcodeValidator.validate(product.gtin).ok || codes.has(product.gtin)) context.addIssue({ code: 'custom', path: ['products', index], message: 'GTIN inválido, divergente ou repetido.' });
    codes.add(product.gtin);
  }
});
export type CatalogProductManifest = z.infer<typeof catalogProductManifestSchema>;
export type CatalogProductInput = CatalogProductManifest['products'][number];
export type PreparedCatalogProduct = { input: CatalogProductInput; payload: Record<string, unknown>; payloadHash: string; payloadBytes: number };
export const digest = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
export function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (value && typeof value === 'object') return `{${Object.entries(value).sort(([a], [b]) => a.localeCompare(b)).map(([key, item]) => `${JSON.stringify(key)}:${stableJson(item)}`).join(',')}}`;
  return JSON.stringify(value) ?? 'null';
}
export function validateCatalogManifest(value: unknown) {
  const parsed = catalogProductManifestSchema.safeParse(value);
  if (!parsed.success) throw new PaymentCliError('Manifesto de derivados inválido: confira campos permitidos, GTIN e limites; nada foi autenticado ou enviado.');
  return parsed.data;
}

/** Dedicated unauthenticated public image transport; financial origins are unchanged. */
export async function prepareCatalogProducts(manifest: CatalogProductManifest, fetcher: typeof fetch = fetch): Promise<PreparedCatalogProduct[]> {
  const output: PreparedCatalogProduct[] = [];
  for (const input of manifest.products) {
    let bytes: Buffer;
    try {
      const response = await fetcher(input.image.sourceUrl, { method: 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20_000) });
      if (!response.ok || response.redirected || (response.url && response.url !== input.image.sourceUrl) || !response.body
        || response.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== input.image.mimeType) throw new Error();
      const declared = response.headers.get('content-length');
      if (declared && (!/^\d+$/.test(declared) || Number(declared) > MAX_CATALOG_IMAGE_BYTES)) throw new Error();
      const reader = response.body.getReader(); const chunks: Uint8Array[] = []; let size = 0;
      try { while (true) { const part = await reader.read(); if (part.done) break; size += part.value.length;
        if (size > MAX_CATALOG_IMAGE_BYTES) throw new Error(); chunks.push(part.value); } }
      finally { await reader.cancel().catch(() => undefined); }
      bytes = Buffer.concat(chunks, size);
      const magic = input.image.mimeType === 'image/png' ? bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10])) : bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255;
      if (!magic || bytes.length !== input.image.expectedBytes || digest(bytes) !== input.image.sha256) throw new Error();
    } catch { throw new PaymentCliError('Imagem pública não confirmou origem, MIME, assinatura, tamanho ou hash; nenhum cadastro foi enviado.'); }
    const { expectedBase: _expectedBase, image, ...fields } = input;
    const payload = { ...fields, imageUrl: `data:${image.mimeType};base64,${bytes.toString('base64')}` };
    const serialized = JSON.stringify(payload); const payloadBytes = Buffer.byteLength(serialized);
    if (payloadBytes > MAX_CATALOG_BODY_BYTES) throw new PaymentCliError('Payload do derivado excede512KiB; nenhum cadastro foi enviado.');
    output.push({ input, payload, payloadBytes, payloadHash: digest(stableJson(payload)) });
  }
  return output;
}
