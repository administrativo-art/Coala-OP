import { decodeFirestoreValue } from "./payment-cli-query-contract";
import { PaymentCliError, paymentCliFetch, paymentCliJson } from "./payment-cli-transport";

const productFields = [
  "name", "baseName", "brand", "barcode", "gtin", "codigo_barras", "barcodes", "baseProductId", "workspaceId", "isArchived",
  "operationalCategoryId", "operationalCategoryName", "operationalDestination",
  "category", "unit", "packageType", "packageSize", "multiplo_caixa", "rotulo_caixa",
  "defaultCountingUnit", "countingInstruction", "ncm", "cest", "imageUrl",
] as const;
const baseFields = ["name", "category", "unit", "classification", "barcode", "barcodes", "workspaceId", "isArchived", "lastEffectivePrice"] as const;
const baseSelectFields = [...baseFields.filter(field => field !== "lastEffectivePrice"), "lastEffectivePrice.entityId"];
const categoryFields = ["name", "slug", "destination", "isArchived", "workspaceId"] as const;
const createProductFields = ["name", "baseName", "brand", "barcode", "gtin", "codigo_barras", "barcodes", "baseProductId", "workspaceId", "isArchived", "category", "unit", "packageType", "packageSize"] as const;
const createBaseFields = ["name", "category", "unit", "workspaceId", "isArchived"] as const;
const purchaseHistoryFields = ["stockProductId", "baseItemId", "supplierId", "purchaseOrderId", "purchaseReceiptId", "occurredAt"] as const;
const fiscalIdentityFields = ["operationNature", "operationType", "model", "series", "number", "issuedAt", "protocol", "authorizedAt", "issuerCnpj", "issuerIe", "issuerName", "issuerCity", "issuerUf"] as const;
const purchaseOrderFields = ["supplierId", "supplierName", "status", "invoiceAccessKey", "invoiceNumber", "purchaseDate", "createdAt", "linkedExpenseId", "fiscal", "documentUrl", "fiscalDocuments"] as const;

const queryKinds = {
  "catalog-product-barcode": { collection: "products", field: "barcode", mode: "barcode", fields: productFields },
  "catalog-product-gtin": { collection: "products", field: "gtin", mode: "barcode", fields: productFields },
  "catalog-product-codigo-barras": { collection: "products", field: "codigo_barras", mode: "barcode", fields: productFields },
  "catalog-product-barcodes-array": { collection: "products", field: "barcodes", mode: "array-barcode", fields: productFields },
  "catalog-product-brand": { collection: "products", field: "brand", mode: "exact", fields: productFields },
  "catalog-product-brands": { collection: "products", field: "brand", mode: "in", fields: productFields },
  "catalog-product-name-prefix": { collection: "products", field: "baseName", mode: "prefix", fields: productFields },
  "catalog-product-legacy-name-prefix": { collection: "products", field: "name", mode: "prefix", fields: productFields },
  "catalog-product-base": { collection: "products", field: "baseProductId", mode: "id", fields: productFields },
  "catalog-product-id": { collection: "products", field: "__name__", mode: "document", fields: productFields },
  "catalog-base-name-prefix": { collection: "baseProducts", field: "name", mode: "prefix", fields: baseFields, selectFields: baseSelectFields },
  "catalog-base-id": { collection: "baseProducts", field: "__name__", mode: "document", fields: baseFields, selectFields: baseSelectFields },
  "catalog-purchase-history-product": { collection: "effective_cost_history", field: "stockProductId", mode: "id", fields: purchaseHistoryFields },
  "catalog-purchase-history-base": { collection: "effective_cost_history", field: "baseItemId", mode: "id", fields: purchaseHistoryFields },
  "catalog-purchase-order-id": { collection: "purchase_orders", field: "__name__", mode: "document", fields: purchaseOrderFields,
    selectFields: [...purchaseOrderFields.filter(field => field !== "fiscal"), ...fiscalIdentityFields.map(field => `fiscal.${field}`)] },
} as const;

type QueryKind = keyof typeof queryKinds;
type LookupOptions = { projectId: string; kind: string; value: string; limit?: number; cursor?: string; projection?: "create-preflight" };
type Cursor = { version: 1; kind: string; value: string; id: string; sortValue?: string };

export function isCatalogLookupKind(kind: string) {
  return kind === "catalog-category-id" || Object.hasOwn(queryKinds, kind);
}

function documentId(value: string) {
  if (!/^[A-Za-z0-9_-]{1,170}$/.test(value)) throw new PaymentCliError("ID de catálogo inválido.");
  return value;
}

function textValue(value: string) {
  const clean = value.trim();
  if (clean.length < 2 || clean.length > 160 || /[\u0000-\u001f\u007f\uf8ff]/u.test(clean)) {
    throw new PaymentCliError("Texto de busca de catálogo inválido (2 a 160 caracteres).");
  }
  return clean;
}

function inlineReference(value: string, imageOnly = false) {
  const separator = value.indexOf(",");
  const header = value.slice(5, Math.min(separator < 0 ? 128 : separator, 128));
  const mime = header.split(";", 1)[0];
  return {
    kind: "inline",
    mimeType: (imageOnly ? /^image\/[a-z0-9.+-]{1,60}$/i : /^[a-z0-9.+-]{1,40}\/[a-z0-9.+-]{1,60}$/i).test(mime) ? mime.toLowerCase() : null,
    encoding: /;base64(?:;|$)/i.test(header) ? "base64" : "unknown",
    encodedLength: separator < 0 ? null : value.length - separator - 1,
    payloadOmitted: true,
  };
}

function documentReferenceSummary(value: unknown) {
  if (typeof value !== "string" || !value) return { present: false };
  if (/^data:/i.test(value)) return { present: true, ...inlineReference(value) };
  try {
    const url = new URL(value);
    if (!["https:", "http:", "gs:"].includes(url.protocol)) throw new Error();
    return { present: true, kind: url.protocol === "gs:" ? "storage" : "http", scheme: url.protocol.slice(0, -1), host: url.hostname,
      hasQuery: Boolean(url.search), referenceOmitted: true };
  } catch { return { present: true, kind: "unparsed", referenceOmitted: true }; }
}

function catalogFieldSummary(field: string, value: unknown) {
  if (field === "imageUrl") {
    if (typeof value !== "string" || !value.trim()) return { present: false };
    if (/^data:/i.test(value)) return inlineReference(value, true);
    try {
      const url = new URL(value);
      if (!["https:", "http:"].includes(url.protocol)) throw new Error();
      const hasCredentials = Boolean(url.username || url.password);
      if (!url.search && !url.hash && !hasCredentials) return value;
      // Never turn a protected reference into an apparently usable but broken public link.
      return { present: true, kind: "http", scheme: url.protocol.slice(0, -1), host: url.hostname,
        hasQuery: Boolean(url.search), hasFragment: Boolean(url.hash), hasCredentials, referenceOmitted: true };
    } catch { return { present: true, kind: "unparsed", referenceOmitted: true }; }
  }
  if (field === "documentUrl") return documentReferenceSummary(value);
  if (field === "lastEffectivePrice") {
    const data = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    return typeof data.entityId === "string" && /^[A-Za-z0-9_-]{1,170}$/.test(data.entityId) ? { entityId: data.entityId } : {};
  }
  if (field === "fiscal") {
    const identity = value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
    return Object.fromEntries(fiscalIdentityFields.filter(key => Object.hasOwn(identity, key)).map(key => [key, identity[key]]));
  }
  if (field === "fiscalDocuments") {
    const rows = Array.isArray(value) ? value : [];
    return { count: rows.length, descriptorsTruncated: rows.length > 20, documents: rows.slice(0, 20).map((row, index) => {
      const document = row && typeof row === "object" && !Array.isArray(row) ? row as Record<string, unknown> : {};
      return {
        index, role: ["danfe", "boletos", "xml", "nfe"].includes(String(document.role)) ? document.role : "other",
        ...(typeof document.filename === "string" && /^[\p{L}\p{N} _().-]{1,160}$/u.test(document.filename) ? { filename: document.filename } : {}),
        ...(typeof document.sha256 === "string" && /^[a-f0-9]{64}$/i.test(document.sha256) ? { sha256: document.sha256.toLowerCase() } : {}),
        pathPresent: typeof document.path === "string" && Boolean(document.path),
        reference: documentReferenceSummary(typeof row === "string" ? row : document.url),
      };
    }) };
  }
  return value;
}

function checkedCursor(encoded: string, kind: string, value: string): Cursor {
  try {
    if (encoded.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(encoded)) throw new Error();
    const cursor = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8")) as Cursor;
    if (cursor.version !== 1 || cursor.kind !== kind || cursor.value !== value) throw new Error();
    documentId(cursor.id);
    if (cursor.sortValue !== undefined && typeof cursor.sortValue !== "string") throw new Error();
    return cursor;
  } catch {
    throw new PaymentCliError("Cursor inválido ou pertencente a outra busca de catálogo.");
  }
}

export function mainCatalogReadRequest(options: LookupOptions) {
  if (!isCatalogLookupKind(options.kind)) throw new PaymentCliError("Busca de catálogo não permitida.");
  if (options.projection !== undefined && options.projection !== 'create-preflight') throw new PaymentCliError('Projeção de catálogo não permitida.');
  if (!/^[a-z][a-z0-9-]{4,62}$/.test(options.projectId)) throw new PaymentCliError("Projeto do catálogo inválido.");
  const limit = options.limit ?? 10;
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 25) throw new PaymentCliError("Limite de catálogo deve ser inteiro de 1 a 25.");
  if (options.kind === "catalog-category-id") {
    if (options.cursor) throw new PaymentCliError("Consulta de categoria por ID não aceita cursor.");
    const value = documentId(options.value);
    return {
      url: `https://op.coalashakes.com/api/registry/operational-categories/${encodeURIComponent(value)}`,
      method: "GET" as const, kind: options.kind, value, limit: 1,
      fields: categoryFields as readonly string[], collection: "operationalItemCategories", sortField: "__name__",
    };
  }
  const definition = queryKinds[options.kind as QueryKind];
  if (options.projection && !['products', 'baseProducts'].includes(definition.collection)) throw new PaymentCliError('Projeção de preflight indisponível para esta coleção.');
  const selectedFields = options.projection ? definition.collection === 'products' ? createProductFields : createBaseFields : definition.fields;
  let value: string;
  let fieldValue: Record<string, unknown>;
  if (definition.mode === "document" || definition.mode === "id") {
    value = documentId(options.value);
    fieldValue = definition.mode === "document"
      ? { referenceValue: `projects/${options.projectId}/databases/coala/documents/${definition.collection}/${value}` }
      : { stringValue: value };
  } else if (definition.mode === "barcode" || definition.mode === "array-barcode") {
    value = options.value;
    if (!/^(?:\d{8}|\d{12}|\d{13}|\d{14})$/.test(value)) throw new PaymentCliError("Código de catálogo deve ter 8, 12, 13 ou 14 dígitos.");
    fieldValue = { stringValue: value };
  } else if (definition.mode === "in") {
    let brands: string[];
    try {
      const parsed: unknown = JSON.parse(options.value);
      if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 10 || parsed.some(item => typeof item !== "string")) throw new Error();
      brands = [...new Set(parsed.map(textValue))];
    } catch { throw new PaymentCliError("Informe de 1 a 10 marcas em uma lista JSON de textos."); }
    value = JSON.stringify(brands);
    fieldValue = { arrayValue: { values: brands.map(stringValue => ({ stringValue })) } };
  } else {
    value = textValue(options.value);
    fieldValue = { stringValue: value };
  }
  const filter = (op: string, filterValue: Record<string, unknown>) => ({
    fieldFilter: { field: { fieldPath: definition.field }, op, value: filterValue },
  });
  const where = definition.mode === "prefix"
    ? { compositeFilter: { op: "AND", filters: [
      filter("GREATER_THAN_OR_EQUAL", fieldValue), filter("LESS_THAN_OR_EQUAL", { stringValue: `${value}\uf8ff` }),
    ] } }
    : filter(definition.mode === "in" ? "IN" : definition.mode === "array-barcode" ? "ARRAY_CONTAINS" : "EQUAL", fieldValue);
  const sortField = definition.mode === "prefix" ? definition.field : "__name__";
  const cursor = options.cursor ? checkedCursor(options.cursor, options.kind, value) : undefined;
  if (cursor && (sortField !== "__name__") !== (cursor.sortValue !== undefined)) {
    throw new PaymentCliError("Cursor incompatível com a ordenação da busca.");
  }
  return {
    url: `https://firestore.googleapis.com/v1/projects/${options.projectId}/databases/coala/documents:runQuery`,
    method: "POST" as const, kind: options.kind, value, limit,
    fields: selectedFields as readonly string[], collection: definition.collection, sortField,
    body: { structuredQuery: {
      select: { fields: (options.projection ? selectedFields : "selectFields" in definition ? definition.selectFields : definition.fields).map(fieldPath => ({ fieldPath })) },
      from: [{ collectionId: definition.collection }], where,
      orderBy: [
        ...(sortField === "__name__" ? [] : [{ field: { fieldPath: sortField }, direction: "ASCENDING" }]),
        { field: { fieldPath: "__name__" }, direction: "ASCENDING" },
      ],
      limit: limit + 1,
      ...(cursor ? { startAt: { before: false, values: [
        ...(sortField === "__name__" ? [] : [{ stringValue: cursor.sortValue }]),
        { referenceValue: `projects/${options.projectId}/databases/coala/documents/${definition.collection}/${cursor.id}` },
      ] } } : {}),
    } },
  };
}

export async function readMainCatalog(options: LookupOptions & { token: string }, fetcher: typeof fetch = fetch) {
  const request = mainCatalogReadRequest(options);
  const response = await paymentCliFetch(request.url, {
    method: request.method,
    headers: { Authorization: `Bearer ${options.token}`, "Content-Type": "application/json" },
    ...("body" in request ? { body: JSON.stringify(request.body) } : {}),
  }, fetcher);
  let documents: Array<Record<string, unknown>>;
  if (request.method === "GET" && response.status === 404) {
    documents = [];
  } else {
    if (!response.ok) throw new PaymentCliError(`Consulta limitada de catálogo recusada (HTTP ${response.status}). Nenhuma escrita de catálogo foi feita.`);
    if (request.method === "GET") {
      const document = await paymentCliJson<Record<string, unknown>>(response);
      if (!document || document.id !== request.value) throw new PaymentCliError("Documento de categoria não corresponde ao ID consultado.");
      documents = [document];
    } else {
      const rows = await paymentCliJson<Array<{ document?: { name: string; fields?: Record<string, Record<string, unknown>> } }>>(response);
      if (!Array.isArray(rows)) throw new PaymentCliError("Resposta inválida da consulta de catálogo.");
      const prefix = `projects/${options.projectId}/databases/coala/documents/${request.collection}/`;
      documents = rows.flatMap(row => {
        if (!row.document) return [];
        if (typeof row.document.name !== "string" || !row.document.name.startsWith(prefix)) throw new PaymentCliError("Documento fora do catálogo consultado.");
        const id = documentId(row.document.name.slice(prefix.length));
        return [{ ...(decodeFirestoreValue({ mapValue: { fields: row.document.fields ?? {} } }) as Record<string, unknown>), id }];
      });
    }
  }
  const truncated = documents.length > request.limit;
  const results = documents.slice(0, request.limit).map(document => Object.fromEntries(
    ["id", ...request.fields].filter(field => Object.hasOwn(document, field)).map(field => [field, catalogFieldSummary(field, document[field])]),
  ));
  const last = results.at(-1);
  const nextCursor = truncated && last ? Buffer.from(JSON.stringify({
    version: 1, kind: request.kind, value: request.value, id: last.id,
    ...(request.sortField === "__name__" ? {} : { sortValue: last[request.sortField] }),
  })).toString("base64url") : null;
  return {
    results, truncated, nextCursor,
    query: { kind: request.kind, value: request.value, limit: request.limit },
    maxDocumentsPerCall: request.method === "GET" ? 1 : request.limit + 1,
    coverage: request.method === "GET"
      ? "Leitura pontual da categoria persistida pelo ID; não lista categorias personalizadas nem comprova ausência de fallback definido na interface."
      : "Filtro executado no servidor, sensível a maiúsculas e acentos; até o limite mais uma sentinela por chamada. Cursor prossegue somente nesta busca. Ausência não comprova inexistência por outro nome, campo, marca ou código.",
  };
}
