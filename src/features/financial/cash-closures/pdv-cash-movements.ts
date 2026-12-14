import { PdvSourceStageError, type PdvSourceStage } from "@/lib/integrations/pdv-source-diagnostics";
import { closureDateFromIso } from "./date";
import { toCents } from "./money";
import type { CashClosureCashMovement, CashClosureCashMovementKind } from "./types";

type UnknownRecord = Record<string, unknown>;

function record(value: unknown): UnknownRecord | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as UnknownRecord : null;
}

function rows(value: unknown, strict = false, stage: PdvSourceStage = "movement_validate"): unknown[] {
  if (Array.isArray(value)) return value;
  const source = record(value);
  if (!source) { if (strict) throw new PdvSourceStageError(stage, "MOVEMENT_ENVELOPE_INVALID"); return []; }
  if (strict && (source.hasMore === true || source.hasNextPage === true || source.nextPage != null)) throw new PdvSourceStageError(stage, "MOVEMENT_ENVELOPE_INCOMPLETE");
  for (const key of ["data", "items", "results", "sangrias", "suprimentos", "formasPagamento"]) {
    if (Array.isArray(source[key])) {
      const values = source[key] as unknown[];
      if (strict && ["totalCount", "totalRecords"].some(key => {
        if (!(key in source)) return false;
        const count = source[key];
        if (!(typeof count === "number" || typeof count === "string" && /^\d+$/.test(count.trim()))) return true;
        const total = Number(count);
        return !Number.isSafeInteger(total) || total < 0 || total !== values.length;
      })) throw new PdvSourceStageError(stage, "MOVEMENT_ENVELOPE_INCOMPLETE");
      return values;
    }
  }
  if (strict) throw new PdvSourceStageError(stage, "MOVEMENT_ENVELOPE_INVALID");
  return [];
}

function field(source: UnknownRecord, keys: string[]): unknown {
  for (const key of keys) {
    if (source[key] !== undefined && source[key] !== null) return source[key];
  }
  return undefined;
}

function nestedField(source: UnknownRecord, parentKeys: string[], childKeys: string[]): unknown {
  for (const parentKey of parentKeys) {
    const parent = record(source[parentKey]);
    if (!parent) continue;
    const value = field(parent, childKeys);
    if (value !== undefined) return value;
  }
  return undefined;
}

function text(value: unknown): string | null {
  if (typeof value !== "string" && typeof value !== "number") return null;
  const normalized = String(value).trim();
  return normalized || null;
}

function boolean(value: unknown): boolean {
  if (value === true || value === 1) return true;
  if (typeof value !== "string") return false;
  return ["true", "1", "sim", "s", "cancelado"].includes(value.trim().toLowerCase());
}

function normalizeName(value: string) {
  return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();
}

function movementDate(value: string): string | null {
  const iso = value.match(/^(\d{4}-\d{2}-\d{2})/);
  if (iso) return iso[1];
  const brazilian = value.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (brazilian) return `${brazilian[3]}-${brazilian[2]}-${brazilian[1]}`;
  try {
    return closureDateFromIso(value);
  } catch {
    return null;
  }
}

/** Validate the timestamp before excluding a row from a since-date batch. */
function interpretableMovementTimestamp(raw: string) {
  const normalized = raw.replace(/^(\d{2})\/(\d{2})\/(\d{4})/, "$3-$2-$1");
  const match = normalized.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2})?)?$/);
  if (!match) return false;
  const day = new Date(`${match[1]}-${match[2]}-${match[3]}T00:00:00Z`);
  return Number.isFinite(day.getTime()) && day.toISOString().slice(0, 10) === `${match[1]}-${match[2]}-${match[3]}`
    && Number(match[4] ?? 0) < 24 && Number(match[5] ?? 0) < 60 && Number(match[6] ?? 0) < 60
    && Number.isFinite(Date.parse(normalized.replace(" ", "T")));
}

function paymentMethods(raw: unknown) {
  const byId = new Map<string, { name: string; isCash: boolean }>();
  for (const value of rows(raw)) {
    const source = record(value);
    if (!source) continue;
    const id = text(field(source, ["codigo", "Codigo", "id", "Id", "codFormaPagamento", "codformapagamento"]));
    const name = text(field(source, ["nome", "Nome", "descr", "descricao", "Descricao", "formaPagamento"]));
    if (!id || !name) continue;
    const normalized = normalizeName(name);
    byId.set(id, { name, isCash: normalized === "DINHEIRO" || normalized.includes("DINHEIRO") });
  }
  return byId;
}

function providerMovementId(source: UnknownRecord) {
  return text(field(source, ["codigo", "Codigo", "id", "Id", "codMovimento", "codigoMovimento"]));
}

// The PDV sends it as `descricao` (seen in the live `getSangria` response on 2026-10-12); the rest are tolerated spellings.
const WITHDRAWAL_REASON_KEYS = ["descricao", "Descricao", "descr", "motivo", "Motivo", "observacao", "Observacao"];
const WITHDRAWAL_REASON_MAX_LENGTH = 200;

function withdrawalReason(source: UnknownRecord) {
  const raw = field(source, WITHDRAWAL_REASON_KEYS);
  if (typeof raw !== "string") return null;
  return raw.replace(/\s+/g, " ").trim().slice(0, WITHDRAWAL_REASON_MAX_LENGTH).trim() || null;
}

/**
 * Free text the operator typed at the PDV when making the sangria, by the PDV-issued movement id.
 * Absent or blank simply means "no reason".
 */
export function parsePdvWithdrawalReasons(input: { withdrawals: unknown; filialId: string }) {
  const reasons = new Map<string, string>();
  for (const value of rows(input.withdrawals)) {
    const source = record(value);
    if (!source) continue;
    const movementFilialId = filialId(source);
    if (movementFilialId && movementFilialId !== input.filialId) continue;
    const id = providerMovementId(source);
    const reason = withdrawalReason(source);
    if (id && reason) reasons.set(id, reason);
  }
  return reasons;
}

function parseMovement(input: {
  value: unknown;
  kind: CashClosureCashMovementKind;
  index: number;
  strict?: boolean;
  paymentMethodById: ReturnType<typeof paymentMethods>;
}): CashClosureCashMovement | null {
  const source = record(input.value);
  if (!source) return null;
  const rawAmount = field(source, ["valor", "Valor", "valorTotal", "ValorTotal", "valortotal", "quantia"]);
  if (typeof rawAmount !== "number" && typeof rawAmount !== "string") return null;
  // A mixed/malformed separator must not become a valid amount during normalization.
  if (input.strict && typeof rawAmount === "string"
    && !/^(?:\d+(?:[.,]\d+)?|\d{1,3}(?:\.\d{3})+,\d+)$/.test(rawAmount.trim())) return null;
  const numericAmount = typeof rawAmount === "number"
    ? rawAmount
    : Number(rawAmount.includes(",")
      ? rawAmount.trim().replace(/\./g, "").replace(",", ".")
      : rawAmount.trim());
  if (!Number.isFinite(numericAmount) || numericAmount < 0) return null;
  const occurredAt = text(field(source, [
    "data", "Data", "dataHora", "DataHora", "dtmovimento", "dtMovimento", "dataMovimento",
    input.kind === "supply" ? "dataSuprimento" : "dataSangria",
  ]));
  if (!occurredAt) return null;
  const date = movementDate(occurredAt);
  if (!date) return null;
  const paymentMethodId = text(
    field(source, ["codFormaPagamento", "codformapagamento", "codformapgto", "formaPagamentoId", "idFormaPagamento"])
      ?? nestedField(source, ["formaPagamento", "formapagamento"], ["codigo", "id"]),
  );
  const directPaymentMethodName = text(
    field(source, ["nomeFormaPagamento", "formaPagamentoNome", "descricaoFormaPagamento"])
      ?? nestedField(source, ["formaPagamento", "formapagamento"], ["nome", "descricao"]),
  );
  const classified = paymentMethodId ? input.paymentMethodById.get(paymentMethodId) : undefined;
  const paymentMethodName = directPaymentMethodName ?? classified?.name ?? null;
  const normalizedPaymentName = paymentMethodName ? normalizeName(paymentMethodName) : "";
  const providerId = providerMovementId(source);
  const id = providerId ?? `${input.kind}-${date}-${input.index}`;
  const pdvDescription = withdrawalReason(source);
  return {
    id,
    identitySource: providerId ? "provider" : "synthetic",
    kind: input.kind,
    pdvDescription,
    ...(input.kind === "withdrawal" ? { pdvReason: pdvDescription } : {}),
    amountCents: toCents(numericAmount),
    occurredAt,
    date,
    operatorId: text(
      field(source, [
        "codUsuario", "codusuario", "usuarioId", "usuario_id", "codOperador", "operadorId",
        "usuariorecebimento_id",
      ]) ?? nestedField(source, ["usuario", "operador"], ["codigo", "id"]),
    ),
    terminalId: text(
      field(source, ["codTerminal", "codterminal", "terminalId", "terminal_id"])
        ?? nestedField(source, ["terminal"], ["codigo", "id"]),
    ),
    paymentMethodId,
    paymentMethodName,
    isCash: classified?.isCash === true || normalizedPaymentName.includes("DINHEIRO"),
    cancelled: boolean(field(source, ["cancelado", "isCancelado", "iscancelado", "excluido", "isExcluido"])),
  };
}

function filialId(value: unknown) {
  const source = record(value);
  if (!source) return null;
  return text(
    field(source, ["codFilial", "codfilial", "codloja", "filialId", "filial_id"])
      ?? nestedField(source, ["filial"], ["codigo", "id"]),
  );
}

function explicitFilialId(value: unknown) {
  const source = record(value);
  if (!source) return null;
  const nested = record(source.filial);
  const values = [...["codFilial", "codfilial", "codloja", "filialId", "filial_id"].map(key => text(source[key])),
    ...["codigo", "id"].map(key => text(nested?.[key]))].filter((entry): entry is string => Boolean(entry));
  const distinct = [...new Set(values)];
  return distinct.length === 1 ? distinct[0]! : null;
}

export function parsePdvCashMovements(input: {
  strict?: boolean;
  /** App capture requires an explicit provider filial; missing metadata is never assigned by the caller's scope. */
  requireExplicitFilial?: boolean;
  withdrawals: unknown;
  supplies: unknown;
  paymentMethods: unknown;
  date: string;
  filialId: string;
}): CashClosureCashMovement[] {
  const methodRows = rows(input.paymentMethods, input.strict, "payment_methods_validate");
  const paymentMethodById = paymentMethods(methodRows);
  if (input.strict && paymentMethodById.size !== methodRows.length) throw new PdvSourceStageError("payment_methods_validate", "PAYMENT_CATALOG_INCOMPLETE");
  const parsed: CashClosureCashMovement[] = [];
  const sources = [
    { kind: "withdrawal" as const, values: rows(input.withdrawals, input.strict, "withdrawals_validate") },
    { kind: "supply" as const, values: rows(input.supplies, input.strict, "supplies_validate") },
  ];
  for (const source of sources) {
    source.values.forEach((value, index) => {
      const movementFilialId = input.requireExplicitFilial ? explicitFilialId(value) : filialId(value);
      if (input.strict && (!movementFilialId || !/^[1-9]\d*$/.test(movementFilialId) || !Number.isSafeInteger(Number(movementFilialId)))) throw new PdvSourceStageError(source.kind === "withdrawal" ? "withdrawals_validate" : "supplies_validate", "MOVEMENT_FILIAL_MISSING");
      if (input.requireExplicitFilial && !movementFilialId) return;
      if (movementFilialId && movementFilialId !== input.filialId) return;
      const movement = parseMovement({
        value,
        kind: source.kind,
        index,
        strict: input.strict,
        paymentMethodById,
      });
      if (input.strict && (!movement || !interpretableMovementTimestamp(movement.occurredAt) || !Number.isSafeInteger(movement.amountCents) || movement.kind === "withdrawal" && !movement.paymentMethodName)) throw new PdvSourceStageError(source.kind === "withdrawal" ? "withdrawals_validate" : "supplies_validate", "MOVEMENT_COVERAGE_INCOMPLETE");
      if (movement && (input.strict || movement.date === input.date)) parsed.push(movement);
    });
  }
  // getSangria/getSuprimento are since-date endpoints: validate/dedupe the full batch first.
  return dedupeCashMovements(parsed, input.strict).filter(movement => movement.date === input.date);
}

export function dedupeCashMovements(movements: CashClosureCashMovement[], strict = false) {
  const unique = new Map<string, CashClosureCashMovement>();
  const financialFacts = (value: CashClosureCashMovement) => JSON.stringify(Object.fromEntries(Object.entries(value)
    .filter(([key]) => !["pdvReason", "pdvDescription"].includes(key))));
  for (const movement of movements) {
    const key = `${movement.kind}:${movement.id}`;
    const previous = unique.get(key);
    if (previous && financialFacts(previous) !== financialFacts(movement)) {
      if (strict) throw new PdvSourceStageError("movement_validate", "MOVEMENT_IDENTITY_CONFLICT");
      throw new Error("Movimentos repetidos com fatos divergentes.");
    }
    if (!previous) unique.set(key, movement);
  }
  return [...unique.values()].sort((left, right) => left.occurredAt.localeCompare(right.occurredAt) || left.id.localeCompare(right.id));
}
