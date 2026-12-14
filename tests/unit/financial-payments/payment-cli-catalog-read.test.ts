import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";
import { mainCatalogReadRequest, readMainCatalog } from "../../../scripts/financial/payment-cli-catalog-read";

const base = { projectId: "demo-cli", kind: "catalog-product-barcode", value: "7898932481065" };
const document = (id: string, fields: Record<string, string> = {}) => ({ document: {
  name: `projects/demo-cli/databases/coala/documents/products/${id}`,
  fields: Object.fromEntries(Object.entries(fields).map(([key, stringValue]) => [key, { stringValue }])),
} });
function firestoreTestValue(value: unknown): Record<string, unknown> {
  if (typeof value === "string") return { stringValue: value };
  if (typeof value === "number") return { doubleValue: value };
  if (typeof value === "boolean") return { booleanValue: value };
  if (Array.isArray(value)) return { arrayValue: { values: value.map(firestoreTestValue) } };
  if (value && typeof value === "object") return { mapValue: { fields: Object.fromEntries(
    Object.entries(value).map(([key, item]) => [key, firestoreTestValue(item)]),
  ) } };
  return { nullValue: null };
}
const catalogDocument = (collection: string, id: string, fields: Record<string, unknown>) => ({ document: {
  name: `projects/demo-cli/databases/coala/documents/${collection}/${id}`,
  fields: Object.fromEntries(Object.entries(fields).map(([key, item]) => [key, firestoreTestValue(item)])),
} });

test("catálogo filtra e projeta no servidor com limite mais sentinela", () => {
  const request = mainCatalogReadRequest(base);
  assert.equal(request.method, "POST");
  assert.ok(request.body);
  const query = request.body.structuredQuery;
  assert.equal(query.from[0].collectionId, "products");
  assert.equal(query.limit, 11);
  assert.deepEqual(query.where, { fieldFilter: { field: { fieldPath: "barcode" }, op: "EQUAL", value: { stringValue: base.value } } });
  assert.ok(query.select.fields.some(field => field.fieldPath === "ncm"));
  assert.ok(query.select.fields.some(field => field.fieldPath === "cest"));
  assert.ok(!query.select.fields.some(field => ["createdBy", "notes", "privateNote"].includes(field.fieldPath)));
  const brands = mainCatalogReadRequest({ ...base, kind: "catalog-product-brands", value: '["DAUS","Daus","daus"]', limit: 25 });
  assert.equal(brands.method, "POST");
  assert.ok(brands.body);
  assert.equal(brands.body.structuredQuery.limit, 26);
  assert.deepEqual(brands.body.structuredQuery.where, { fieldFilter: { field: { fieldPath: "brand" }, op: "IN", value: { arrayValue: { values: [
    { stringValue: "DAUS" }, { stringValue: "Daus" }, { stringValue: "daus" },
  ] } } } });
});

test("allowlist rejeita coleções, IDs, prefixos e limites inválidos antes da rede", async () => {
  for (const change of [
    { kind: "users" }, { kind: "catalog-product-id", value: "../users" },
    { kind: "catalog-base-name-prefix", value: "A" }, { kind: "catalog-product-brands", value: "DAUS" },
    { value: "789" }, { limit: 0 }, { limit: 26 }, { limit: 1.5 }, { limit: Number.NaN },
  ]) assert.throws(() => mainCatalogReadRequest({ ...base, ...change }));
  let calls = 0;
  await assert.rejects(readMainCatalog({ ...base, kind: "collection", token: "FICTITIOUS" }, async () => {
    calls++; return Response.json([]);
  }));
  assert.equal(calls, 0);
});

test("prefixo e cursor mantêm ordenação, projeção e filtro da mesma busca", async () => {
  const options = { ...base, kind: "catalog-product-name-prefix", value: "BEBIDA", limit: 2, token: "FICTITIOUS" };
  const page = await readMainCatalog(options, async (input, init) => {
    assert.match(String(input), /\/documents:runQuery$/);
    const query = JSON.parse(String(init?.body)).structuredQuery;
    assert.deepEqual(query.where.compositeFilter.filters.map((filter: { fieldFilter: { op: string } }) => filter.fieldFilter.op),
      ["GREATER_THAN_OR_EQUAL", "LESS_THAN_OR_EQUAL"]);
    assert.equal(query.limit, 3);
    return Response.json([
      document("p1", { baseName: "BEBIDA A", ncm: "00000000", cest: "0000000", privateNote: "EXCLUDED" }),
      document("p2", { baseName: "BEBIDA B" }), document("p3", { baseName: "BEBIDA C" }),
    ]);
  });
  assert.equal(page.truncated, true);
  assert.equal(page.results.length, 2);
  assert.equal(page.maxDocumentsPerCall, 3);
  assert.equal(page.results[0].ncm, "00000000");
  assert.equal(page.results[0].cest, "0000000");
  assert.ok(!Object.hasOwn(page.results[0], "privateNote"));
  assert.ok(page.nextCursor);
  const next = mainCatalogReadRequest({ ...options, cursor: page.nextCursor });
  assert.equal(next.method, "POST");
  assert.ok(next.body);
  assert.deepEqual(next.body.structuredQuery.startAt, { before: false, values: [
    { stringValue: "BEBIDA B" }, { referenceValue: "projects/demo-cli/databases/coala/documents/products/p2" },
  ] });
  assert.throws(() => mainCatalogReadRequest({ ...options, value: "Bebida", cursor: page.nextCursor! }));
  assert.throws(() => mainCatalogReadRequest({ ...options, kind: "catalog-base-name-prefix", cursor: page.nextCursor! }));
  assert.throws(() => mainCatalogReadRequest({ ...options, cursor: "INVALID" }));
});

test("imagens incorporadas saem somente como metadados e URLs HTTP continuam disponíveis", async () => {
  const payload = "IMAGE_PAYLOAD_NOT_FOR_STDOUT".repeat(5000);
  const url = "https://example.invalid/product.jpg";
  const result = await readMainCatalog({ ...base, token: "FICTITIOUS" }, async () => Response.json([
    document("inline", { imageUrl: `data:image/jpeg;base64,${payload}`, ncm: "00000000", cest: "0000000" }),
    document("url", { imageUrl: url }), document("malformed", { imageUrl: `data:${payload}` }),
  ]));
  assert.deepEqual(result.results[0].imageUrl, {
    kind: "inline", mimeType: "image/jpeg", encoding: "base64", encodedLength: payload.length, payloadOmitted: true,
  });
  assert.equal(result.results[0].ncm, "00000000");
  assert.equal(result.results[0].cest, "0000000");
  assert.equal(result.results[1].imageUrl, url);
  assert.deepEqual(result.results[2].imageUrl, {
    kind: "inline", mimeType: null, encoding: "unknown", encodedLength: null, payloadOmitted: true,
  });
  assert.ok(!JSON.stringify(result).includes("IMAGE_PAYLOAD_NOT_FOR_STDOUT"));
  assert.ok(JSON.stringify(result).length < 3000);
});

test("base por ID projeta somente campos cadastrais permitidos", () => {
  const request = mainCatalogReadRequest({ ...base, kind: "catalog-base-id", value: "base_1" });
  assert.equal(request.method, "POST");
  assert.ok(request.body);
  assert.equal(request.body.structuredQuery.from[0].collectionId, "baseProducts");
  assert.deepEqual(request.body.structuredQuery.where, { fieldFilter: { field: { fieldPath: "__name__" }, op: "EQUAL", value: {
    referenceValue: "projects/demo-cli/databases/coala/documents/baseProducts/base_1",
  } } });
  assert.ok(!JSON.stringify(request.body).includes("stockLevels"));
});

test("categoria é GET por ID, sem listar coleção nem expor autoria", async () => {
  const result = await readMainCatalog({ ...base, kind: "catalog-category-id", value: "insumo", token: "FICTITIOUS" }, async (input, init) => {
    assert.equal(String(input), "https://op.coalashakes.com/api/registry/operational-categories/insumo");
    assert.equal(init?.method, "GET");
    assert.equal(init?.body, undefined);
    return Response.json({ id: "insumo", name: "Insumo", destination: "stock", createdBy: "EXCLUDED" });
  });
  assert.deepEqual(result.results, [{ id: "insumo", name: "Insumo", destination: "stock" }]);
  assert.equal(result.maxDocumentsPerCall, 1);
  assert.equal(result.nextCursor, null);
  const missing = await readMainCatalog({ ...base, kind: "catalog-category-id", value: "insumo", token: "FICTITIOUS" },
    async () => new Response(null, { status: 404 }));
  assert.deepEqual(missing.results, []);
  await assert.rejects(readMainCatalog({ ...base, token: "FICTITIOUS" }, async () => new Response(null, { status: 403 })), /HTTP 403/);
});

test("histórico por produto/base retorna somente IDs e data, com cursor limitado", async () => {
  for (const [kind, field] of [["catalog-purchase-history-product", "stockProductId"], ["catalog-purchase-history-base", "baseItemId"]]) {
    const request = mainCatalogReadRequest({ ...base, kind, value: "target_1", limit: 2 });
    assert.equal(request.method, "POST");
    assert.ok(request.body);
    assert.equal(request.body.structuredQuery.from[0].collectionId, "effective_cost_history");
    assert.deepEqual(request.body.structuredQuery.where, { fieldFilter: {
      field: { fieldPath: field }, op: "EQUAL", value: { stringValue: "target_1" },
    } });
    assert.equal(request.body.structuredQuery.limit, 3);
    assert.deepEqual(request.body.structuredQuery.select.fields.map(item => item.fieldPath),
      ["stockProductId", "baseItemId", "supplierId", "purchaseOrderId", "purchaseReceiptId", "occurredAt"]);
  }
  const options = { ...base, kind: "catalog-purchase-history-product", value: "target_1", limit: 2, token: "FICTITIOUS" };
  const result = await readMainCatalog(options, async () => Response.json(["h1", "h2", "h3"].map(id => catalogDocument("effective_cost_history", id, {
    stockProductId: "target_1", purchaseOrderId: "order_1", occurredAt: "2026-12-14T12:00:00Z", unitCost: "COST_SECRET", purchaseQuantity: 999,
  }))));
  assert.equal(result.results.length, 2);
  assert.equal(result.truncated, true);
  assert.ok(!JSON.stringify(result).includes("COST_SECRET"));
  assert.ok(!JSON.stringify(result).includes("purchaseQuantity"));
  assert.ok(result.nextCursor);
  const next = mainCatalogReadRequest({ ...options, cursor: result.nextCursor });
  assert.equal(next.method, "POST");
  assert.ok(next.body);
  assert.deepEqual(next.body.structuredQuery.startAt, { before: false, values: [
    { referenceValue: "projects/demo-cli/databases/coala/documents/effective_cost_history/h2" },
  ] });
});

test("pedido por ID expõe identidade e descritores, sem URLs, tokens, paths ou conteúdo inline", async () => {
  const options = { ...base, kind: "catalog-purchase-order-id", value: "order_1", token: "FICTITIOUS" };
  const request = mainCatalogReadRequest(options);
  assert.equal(request.method, "POST");
  assert.ok(request.body);
  assert.equal(request.body.structuredQuery.from[0].collectionId, "purchase_orders");
  assert.deepEqual(request.body.structuredQuery.where, { fieldFilter: { field: { fieldPath: "__name__" }, op: "EQUAL", value: {
    referenceValue: "projects/demo-cli/databases/coala/documents/purchase_orders/order_1",
  } } });
  const selected = request.body.structuredQuery.select.fields.map(item => item.fieldPath);
  assert.ok(selected.includes("fiscal.issuerCnpj"));
  assert.ok(!selected.includes("fiscal"));
  assert.ok(!selected.includes("totalConfirmed"));
  const result = await readMainCatalog(options, async () => Response.json([catalogDocument("purchase_orders", "order_1", {
    invoiceNumber: "123", invoiceAccessKey: "1".repeat(44), linkedExpenseId: "expense_1", totalConfirmed: "COST_SECRET",
    fiscal: { issuerName: "Fabricante", issuerCnpj: "12345678000199", privateUrl: "SIGNED_SECRET" },
    documentUrl: "https://firebasestorage.googleapis.com/v0/b/demo.appspot.com/o/private%2FSECRET_PATH.pdf?alt=media&token=SIGNED_SECRET",
    fiscalDocuments: [
      { role: "danfe", filename: "nota.pdf", path: "SECRET_PATH.pdf", sha256: "a".repeat(64), url: "https://firebasestorage.googleapis.com/file?token=SIGNED_SECRET" },
      { role: "xml", filename: "data:SECRET_FILENAME", url: "data:application/xml;base64,INLINE_SECRET", token: "SIGNED_SECRET" },
    ],
  })]));
  const encoded = JSON.stringify(result);
  for (const secret of ["COST_SECRET", "SIGNED_SECRET", "SECRET_PATH", "INLINE_SECRET", "SECRET_FILENAME", "token="]) assert.ok(!encoded.includes(secret));
  assert.deepEqual(result.results[0].fiscal, { issuerName: "Fabricante", issuerCnpj: "12345678000199" });
  assert.deepEqual(result.results[0].documentUrl, { present: true, kind: "http", scheme: "https", host: "firebasestorage.googleapis.com", hasQuery: true, referenceOmitted: true });
  assert.equal(result.results[0].linkedExpenseId, "expense_1");
  await assert.rejects(readMainCatalog(options, async () => new Response("SIGNED_SECRET", { status: 403 })), error =>
    error instanceof Error && !error.message.includes("SIGNED_SECRET") && error.message.includes("HTTP 403"));
});

test("base revela somente fornecedor da última referência, sem custos ou mapa completo", async () => {
  const options = { ...base, kind: "catalog-base-id", value: "base_1", token: "FICTITIOUS" };
  const request = mainCatalogReadRequest(options);
  assert.equal(request.method, "POST");
  assert.ok(request.body);
  const selected = request.body.structuredQuery.select.fields.map(item => item.fieldPath);
  assert.ok(selected.includes("lastEffectivePrice.entityId"));
  assert.ok(!selected.includes("lastEffectivePrice"));
  const result = await readMainCatalog(options, async () => Response.json([catalogDocument("baseProducts", "base_1", {
    name: "BEBIDA", lastEffectivePrice: { entityId: "supplier_1", price: 99, privateNote: "COST_SECRET" },
  })]));
  assert.deepEqual(result.results[0].lastEffectivePrice, { entityId: "supplier_1" });
  assert.ok(!JSON.stringify(result).includes("COST_SECRET"));
});

test("dispatcher main-lookup usa sessão gerenciada e somente runQuery para produtos", () => {
  const source = `
    import assert from 'node:assert/strict';
    import childProcess from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    import { pathToFileURL } from 'node:url';
    childProcess.spawnSync = (bin, args) => {
      assert.equal(bin, '/usr/bin/swift'); assert.equal(args.at(-2), 'read'); assert.equal(args.at(-1), 'demo@example.invalid');
      return { status: 0, stdout: 'REFRESH_FICTITIOUS', stderr: '' };
    };
    syncBuiltinESMExports();
    let reads = 0;
    globalThis.fetch = async (url, init) => {
      const target = new URL(String(url));
      if (target.hostname === 'securetoken.googleapis.com') return Response.json({ id_token: 'ID_TOKEN_FICTITIOUS', refresh_token: 'REFRESH_FICTITIOUS', user_id: 'demo' });
      if (target.hostname === 'identitytoolkit.googleapis.com' && target.pathname.endsWith('/accounts:lookup')) return Response.json({ users: [{ email: 'demo@example.invalid' }] });
      assert.equal(target.hostname, 'firestore.googleapis.com'); assert.match(target.pathname, /databases\\/coala\\/documents:runQuery$/);
      assert.equal(init.method, 'POST');
      const body = JSON.parse(init.body);
      assert.equal(body.structuredQuery.from[0].collectionId, 'products'); assert.equal(body.structuredQuery.limit, 11);
      assert.equal(body.structuredQuery.where.fieldFilter.value.stringValue, '7898932481065'); assert.equal(body.writes, undefined);
      reads++; return Response.json([]);
    };
    const path = process.cwd() + '/scripts/financial/coala-authenticated-payment.mts';
    process.argv = [process.execPath, path, 'main-lookup', '--email', 'demo@example.invalid', '--kind', 'catalog-product-barcode', '--value', '7898932481065'];
    await import(pathToFileURL(path).href);
    process.on('beforeExit', () => assert.equal(reads, 1));
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "--eval", source], { encoding: "utf8" });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).maxDocumentsPerCall, 11);
  assert.ok(!result.stdout.includes("TOKEN_FICTITIOUS"));
  assert.ok(!result.stdout.includes("REFRESH_FICTITIOUS"));
});


test("imagem pública permanece acessível; query, assinatura, fragmento e credenciais são só metadados", async () => {
  const urls = [
    'https://images.example.invalid/product.jpg?token=SECRET_QUERY',
    'https://images.example.invalid/product.jpg?X-Goog-Signature=SECRET_SIGNATURE',
    'https://SECRET_USER:SECRET_PASSWORD@images.example.invalid/product.jpg',
    'https://images.example.invalid/product.jpg#SECRET_FRAGMENT',
  ];
  const result = await readMainCatalog({ ...base, token: 'FICTITIOUS' }, async () => Response.json([
    ...urls.map((imageUrl, i) => document(`protected_${i}`, { imageUrl })),
    document('public', { imageUrl: 'https://images.example.invalid/product.jpg' }),
  ]));
  for (const row of result.results.slice(0, 4)) {
    assert.equal(typeof row.imageUrl, 'object');
    assert.equal((row.imageUrl as { referenceOmitted: boolean }).referenceOmitted, true);
  }
  assert.equal(result.results[4].imageUrl, 'https://images.example.invalid/product.jpg');
  const output = JSON.stringify(result);
  for (const secret of ['SECRET_QUERY', 'SECRET_SIGNATURE', 'SECRET_USER', 'SECRET_PASSWORD', 'SECRET_FRAGMENT', 'token=', 'X-Goog-Signature']) assert.ok(!output.includes(secret));
});
