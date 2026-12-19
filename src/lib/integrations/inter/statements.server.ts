import { bankReceiverDocumentHashes, compatibleBankReceiverDocuments } from "./statement-beneficiary";
import { exactStatementCents } from "./statement-money";
import { createHash } from "node:crypto";
import { InterApiError } from "./error";
import { createInterClient } from "./client.server";

type InterStatementPayload = Record<string, unknown>;

export type InterStatementEntry = {
  externalId: string;
  legacyExternalId?: string;
  invalid?: true;
  references: string[];
  date: string;
  amount: number;
  description: string;
  operationType: string;
  transactionType: string;
  raw: InterStatementPayload;
};

type InterStatementPage = {
  transacoes?: InterStatementPayload[];
  totalElementos?: number;
  totalPaginas?: number;
  ultimaPagina?: boolean;
  hasMore?: boolean;
  pagina?: number;
};

export function statementReferenceText(value: unknown): string {
  if (typeof value === "string") return value.trim();
  return typeof value === "number" && Number.isFinite(value) ? String(value) : "";
}

function firstText(source: InterStatementPayload, keys: string[]) {
  for (const key of keys) {
    const value = statementReferenceText(source[key]);
    if (value) return value;
  }
  return "";
}

function asPayload(value: unknown): InterStatementPayload {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as InterStatementPayload
    : {};
}

function firstTextFromSources(sources: InterStatementPayload[], keys: string[]) {
  for (const source of sources) {
    const value = firstText(source, keys);
    if (value) return value;
  }
  return "";
}

function normalizeDate(value: string) {
  const brazilian = value.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  const date = value.match(/^\d{4}-\d{2}-\d{2}/)?.[0]
    ?? (brazilian ? `${brazilian[3]}-${brazilian[2]}-${brazilian[1]}` : "");
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date ? date : "";
}

function signedAmount(rawAmount: number, operationType: string) {
  if (rawAmount < 0) return rawAmount;
  const normalized = operationType
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
  const debit = new Set(["D", "DEBITO", "DEBIT", "SAIDA", "PAGAMENTO"]);
  return debit.has(normalized) ? -Math.abs(rawAmount) : Math.abs(rawAmount);
}

function stableHash(value: string) {
  return createHash("sha256").update(value).digest("hex");
}

// A referência tipada evita equiparar, por exemplo, um número de documento
// à chave de uma transferência. Documento e txId podem abranger vários eventos.
export function statementIdentity(raw: InterStatementPayload, allowRequest: boolean) {
  const keys = ["idTransacao", "codigoTransacao", "identificador", "endToEndId", "codigoAutenticacao"];
  if (allowRequest) keys.push("codigoSolicitacao");
  const sources = [raw, asPayload(raw.detalhes), asPayload(raw.details)];
  const references: Record<string, string> = {};
  const observed: Record<string, string[]> = {};
  let conflict = false;
  for (const key of keys) {
    const values = [...new Set(sources.map((source) => firstText(source, [key])).filter(Boolean))];
    if (values.length) observed[key] = values;
    if (values.length > 1) conflict = true;
    if (values.length === 1) references[key] = values[0];
  }
  return { references, observed, conflict };
}

export function statementIdentityForEntry(entry: InterStatementEntry) {
  return statementIdentity(entry.raw, true);
}

export function statementReferenceExternalId(type: string, value: string) {
  return `bank-v2-${stableHash(JSON.stringify([type, value])).slice(0, 40)}`;
}

export function normalizeInterStatementEntries(rawEntries: InterStatementPayload[]) {
  const fallbackOccurrences = new Map<string, number>();

  return rawEntries.map((input): InterStatementEntry => {
    const raw = asPayload(input);
    const details = asPayload(raw.detalhes ?? raw.details);
    const referenceSources = [raw, details];
    const date = normalizeDate(
      firstText(raw, ["dataEntrada", "dataTransacao", "dataInclusao", "dataHora", "data"])
    );
    const operationType = firstText(raw, ["tipoOperacao", "natureza", "operacao"]);
    const transactionType = firstText(raw, ["tipoTransacao", "tipo", "categoria"]);
    const rawCents = exactStatementCents(raw.valor ?? raw.amount);
    const rawAmount = rawCents === null || exactStatementCents(rawCents / 100) !== rawCents ? NaN : rawCents / 100;
    const amount = signedAmount(rawAmount, operationType);
    const operation = operationType.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase();
    const amountCents = exactStatementCents(amount);
    const invalid = !date || amountCents === null || amountCents === 0
      || !/^(D|DEBITO|DEBIT|SAIDA|PAGAMENTO|C|CREDITO|CREDIT|ENTRADA|RECEBIMENTO)$/.test(operation)
      || (rawAmount < 0 && /^(C|CREDITO|CREDIT|ENTRADA|RECEBIMENTO)$/.test(operation));
    const title = firstText(raw, ["titulo", "title"]);
    const detail = firstText(raw, ["descricao", "description", "historico"]);
    const description = title && detail && title.toLocaleLowerCase("pt-BR") !== detail.toLocaleLowerCase("pt-BR")
      ? `${title} — ${detail}`
      : detail || title || "Movimentação Banco Inter";
    const references = [...new Set([
      firstTextFromSources(referenceSources, ["idTransacao"]),
      firstTextFromSources(referenceSources, ["codigoTransacao"]),
      firstTextFromSources(referenceSources, ["identificador"]),
      firstTextFromSources(referenceSources, ["endToEndId"]),
      firstTextFromSources(referenceSources, ["codigoSolicitacao"]),
      firstTextFromSources(referenceSources, ["codigoAutenticacao"]),
      firstTextFromSources(referenceSources, ["numeroDocumento"]),
      firstTextFromSources(referenceSources, ["txId"]),
      firstTextFromSources(referenceSources, ["id"]),
    ].filter(Boolean))];
    const bankIdentifier = firstTextFromSources(referenceSources, [
      "idTransacao",
      "codigoTransacao",
      "identificador",
      "endToEndId",
      "codigoSolicitacao",
      "codigoAutenticacao",
      "numeroDocumento",
      "txId",
      "id",
    ]);

    const identity = statementIdentity(raw, true);
    const primary = Object.entries(identity.references).find(([type]) => type !== "codigoSolicitacao");
    const common = {
      references: [...new Set([...references, ...Object.values(identity.references)])],
      date, amount, description, operationType, transactionType, raw,
      ...(invalid ? { invalid: true as const } : {}),
    };

    if (bankIdentifier) {
      const legacyExternalId = `bank-${stableHash([
          bankIdentifier,
          date,
          Math.round(amount * 100),
          description.trim().toLocaleLowerCase("pt-BR"),
      ].join("|")).slice(0, 40)}`;
      return {
        ...common,
        legacyExternalId,
        externalId: primary ? statementReferenceExternalId(...primary) : legacyExternalId,
      };
    }

    const fallbackBase = [
      date,
      Math.round(amount * 100),
      description.trim().toLocaleLowerCase("pt-BR"),
      operationType.trim().toLocaleLowerCase("pt-BR"),
      transactionType.trim().toLocaleLowerCase("pt-BR"),
    ].join("|");
    const occurrence = (fallbackOccurrences.get(fallbackBase) ?? 0) + 1;
    fallbackOccurrences.set(fallbackBase, occurrence);

    return {
      externalId: `fallback-${stableHash(`${fallbackBase}|${occurrence}`).slice(0, 40)}`,
      ...common,
    };
  });
}

export function inspectStatementBatch(entries: InterStatementEntry[], plans?: { targets: readonly string[]; rejected: boolean }[]) {
  const occurrences = new Map<string, number[]>();
  const observed = entries.map((entry, index) => {
    const identity = statementIdentityForEntry(entry);
    const typedKeys = Object.entries(identity.observed).flatMap(([type, values]) =>
      type === "codigoSolicitacao" ? [] : values.map((value) => statementReferenceExternalId(type, value)));
    const keys = Object.entries(identity.observed).flatMap(([type, values]) =>
      type === "codigoSolicitacao" ? [] : values.flatMap((value) => [
        statementReferenceExternalId(type, value), statementReferenceExternalId("settlement-value", value),
      ]));
    const targets = plans?.[index]?.targets ?? [];
    keys.push(...targets);
    for (const key of keys) {
      const same = occurrences.get(key) ?? [];
      same.push(index);
      occurrences.set(key, same);
    }
    return { ...identity, keys, typedKeys, targets };
  });

  const visited = new Set<number>();
  const conflicting = new Set<number>();
  const observedConflicts = new Set<number>();
  const groupable = new Set<number>();
  for (const [start, initial] of observed.entries()) {
    if (visited.has(start)) continue;
    const component = [start];
    visited.add(start);
    const checkedKeys = new Set<string>();
    const typedValues = new Map<string, string>();
    const first = entries[start];
    let conflict = false;
    for (const index of component) {
      const entry = entries[index];
      const identity = observed[index];
      if (identity.conflict || entry.invalid || first.date !== entry.date
        || Math.round(first.amount * 100) !== Math.round(entry.amount * 100)) conflict = true;
      for (const [type, value] of Object.entries(identity.references)) {
        const seen = typedValues.get(type);
        if (seen !== undefined && seen !== value) conflict = true;
        typedValues.set(type, value);
      }
      for (const key of identity.keys) {
        if (checkedKeys.has(key)) continue;
        checkedKeys.add(key);
        for (const next of occurrences.get(key) ?? []) {
          if (!visited.has(next)) {
            component.push(next);
            visited.add(next);
          }
        }
      }
    }
    if (plans && component.length > 1 && component.some((index) => {
      const row = observed[index];
      return !row.targets.length && !row.typedKeys.some((key) => (occurrences.get(key)?.length ?? 0) > 1);
    })) conflict = true;
    if (!compatibleBankReceiverDocuments(...component.map((index) => bankReceiverDocumentHashes(entries[index].raw)))) conflict = true;
    if (conflict) for (const index of component) observedConflicts.add(index);
    if (conflict || component.some((index) => plans?.[index]?.rejected)) {
      for (const index of component) conflicting.add(index);
    } else if (component.length === 1 && initial.keys.length > 0 && !first.invalid) groupable.add(start);
  }
  return { conflicting, observedConflicts, groupable };
}

export function interStatementTransactionDocumentId(accountId: string, externalId: string) {
  return `inter_${stableHash(`${accountId}|${externalId}`).slice(0, 48)}`;
}

export function interStatementSessionDocumentId(accountId: string, month: string) {
  return `inter_${stableHash(accountId).slice(0, 12)}_${month}`;
}

function paginationError() {
  return new InterApiError({
    code: "INTER_STATEMENT_PAGINATION_INCOMPLETE",
    operation: "api-request",
    retryable: true,
  });
}

export async function readInterStatementPages(
  readPage: (page: number, pageSize: number) => Promise<InterStatementPage>,
) {
  const rawEntries: InterStatementPayload[] = [];
  const seenPages = new Set<string>();
  let expectedPages: number | undefined;
  let expectedEntries: number | undefined;

  for (let page = 0; page < 100; page += 1) {
    const data = await readPage(page, 1_000);
    if (!Array.isArray(data?.transacoes) || (data.pagina !== undefined && data.pagina !== page)) {
      throw paginationError();
    }
    const { transacoes, totalPaginas, totalElementos, ultimaPagina, hasMore } = data;
    if ((ultimaPagina !== undefined && typeof ultimaPagina !== "boolean")
      || (hasMore !== undefined && typeof hasMore !== "boolean")) throw paginationError();
    for (const [previous, current] of [[expectedPages, totalPaginas], [expectedEntries, totalElementos]]) {
      if (current !== undefined && (!Number.isSafeInteger(current) || current < 0 || (previous !== undefined && previous !== current))) {
        throw paginationError();
      }
    }
    expectedPages ??= totalPaginas;
    expectedEntries ??= totalElementos;
    if (expectedPages !== undefined && page + 1 > expectedPages && (page !== 0 || expectedPages !== 0)) {
      throw paginationError();
    }
    const fingerprint = stableHash(JSON.stringify(transacoes));
    if (seenPages.has(fingerprint) || (!transacoes.length && page > 0)) throw paginationError();
    seenPages.add(fingerprint);
    rawEntries.push(...transacoes);

    const completionSignals: boolean[] = [];
    if (ultimaPagina !== undefined) completionSignals.push(ultimaPagina === true);
    if (hasMore !== undefined) completionSignals.push(hasMore === false);
    if (expectedPages !== undefined) completionSignals.push(page + 1 >= expectedPages);
    if (expectedEntries !== undefined) completionSignals.push(rawEntries.length >= expectedEntries);
    if (completionSignals.every((signal) => signal) && completionSignals.length) {
      if ((expectedPages === 0 && rawEntries.length) || (expectedEntries !== undefined && rawEntries.length !== expectedEntries)) {
        throw paginationError();
      }
      return normalizeInterStatementEntries(rawEntries);
    }
    if (completionSignals.some(Boolean) || !transacoes.length || !completionSignals.length) throw paginationError();
  }
  throw paginationError();
}

export async function listInterStatementEntries(startDate: string, endDate: string) {
  const signal = AbortSignal.timeout(180_000);
  const client = await createInterClient("extrato.read", {
    basePath: "/banking/v2",
    statementManagedRetries: true,
  });
  return readInterStatementPages(async (pagina, tamanhoPagina) => {
    const response = await client.get<InterStatementPage>("/extrato/completo", {
      signal,
      params: { dataInicio: startDate, dataFim: endDate, pagina, tamanhoPagina },
    });
    return response.data;
  });
}
