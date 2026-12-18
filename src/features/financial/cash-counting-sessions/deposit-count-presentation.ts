import type { loadCountingOperatorCatalog, depositCountCapabilities } from "./operator-catalog.server";
import type { lookupDepositCount, registerManualDepositCount } from "./repository.server";
import type { CashCountingSession, CashCountingSessionOperator } from "./types";
import { todayInClosureTimezone } from "../cash-closures/date";

export type DepositCountCapabilities = ReturnType<typeof depositCountCapabilities>;
export type DepositCountAvailability = Awaited<ReturnType<typeof lookupDepositCount>>;
export type DepositCountCatalog = Awaited<ReturnType<typeof loadCountingOperatorCatalog>> & {
  nextOperatorCursor: string | null; availability: DepositCountAvailability | null;
};
export type DepositCountRegistration = Awaited<ReturnType<typeof registerManualDepositCount>>;

export function formatCountDate(value: string) { return /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").reverse().join("/") : value; }
export function countDateInput(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  return digits.length > 4 ? `${digits.slice(0, 2)}/${digits.slice(2, 4)}/${digits.slice(4)}` : digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
}
export function parseCountDate(value: string, earliest: string, today = todayInClosureTimezone()) {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  if (!match) return null;
  const date = `${match[3]}-${match[2]}-${match[1]}`, parsed = new Date(`${date}T12:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date && date >= earliest && date <= today ? date : null;
}
export function countRecordTime(record: CashCountingSessionOperator) {
  if (!record.countedAt) return "Horário da contagem original não comprovado";
  const date = new Date(record.countedAt);
  return Number.isNaN(date.getTime()) ? "Horário da contagem original não comprovado" : `Contado em ${new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Belem" }).format(date)}`;
}
export function countRecordActor(record: CashCountingSessionOperator, currentUid?: string) {
  return !record.countedBy || record.countedBy.startsWith("system:") ? "Autoria da contagem original não comprovada" : record.countedBy === currentUid ? "Contado por você" : "Autoria humana registrada";
}
export function unitRegisteredCount(session: CashCountingSession, kioskId: string): number | null {
  if (session.finalizedOperatorCount === 0) return 0;
  const scopes = session.scopes.filter(scope => scope.kioskId === kioskId);
  return session.scopeAggregationVersion === 1 && scopes.length > 0 && scopes.every(scope => Number.isSafeInteger(session.finalizedOperatorCountsByScope[scope.key]))
    ? scopes.reduce((sum, scope) => sum + session.finalizedOperatorCountsByScope[scope.key], 0) : null;
}
export function depositCountErrorCode(error: unknown) {
  const payload = typeof error === "object" && error && "payload" in error ? error.payload : null;
  const nested = payload && typeof payload === "object" && "error" in payload ? payload.error : null;
  return nested && typeof nested === "object" && "code" in nested ? String(nested.code) : "";
}
export function depositCountError(error: unknown) {
  const code = depositCountErrorCode(error);
  if (code === "DEPOSIT_COUNT_NOT_ENABLED") return "O registro está indisponível no momento. Seus dados foram preservados.";
  if (code === "DEPOSIT_COUNT_VERSION_CONFLICT") return "A contagem foi atualizada. Recarregue o registro antes de corrigir.";
  if (code === "DEPOSIT_COUNT_CORRECTION_REQUIRED") return "Já existe uma contagem com outro valor. Consulte o registro e use a correção autorizada.";
  return error instanceof Error ? error.message : "Não foi possível concluir. Seus dados foram preservados.";
}

export function currentDepositAuditReference(data: import("../cash-closures/types").CashClosureWithLines, operatorId: string) {
  const record = data.depositCountEvidence?.find(row => row.operatorId === operatorId);
  return record?.source === "manual_deposit" && record.countKey && Number.isSafeInteger(record.version) && record.version! > 0
    ? { key: record.countKey, version: record.version! } : null;
}

export function depositAuditFinalizeInput(data: import("../cash-closures/types").CashClosureWithLines, operatorId: string,
  countingSessionId: string | null | undefined): {
    operatorId: string;
    countingSessionId?: string;
    depositCountReference?: { key: string; version: number };
    pdvApprovalSourceVersion?: string;
  } {
  const depositCountReference = currentDepositAuditReference(data, operatorId);
  const pdvApprovalSourceVersion = data.operators.find(operator => operator.operatorId === operatorId)?.pdvApprovalSourceVersion;
  return { operatorId, ...(depositCountReference ? { depositCountReference } : countingSessionId ? { countingSessionId } : {}),
    ...(pdvApprovalSourceVersion ? { pdvApprovalSourceVersion } : {}) };
}

export function createDepositSessionReadGuard() {
  let generation = 0;
  let fullRead: number | null = null;
  return {
    begin: () => ++generation,
    beginFull: () => { fullRead = ++generation; return fullRead; },
    beginPage: () => fullRead === null ? ++generation : null,
    endFull: (request: number) => { if (fullRead !== request) return false; fullRead = null; return true; },
    invalidate: () => { generation++; fullRead = null; },
    isCurrent: (request: number) => request === generation,
    commit: <T>(request: number, current: T, update: () => T): T => request === generation ? update() : current,
  };
}

export function registeredCountSummary(total: number, loadedDates: number, hasMore: boolean) {
  return total === 0 ? "Nenhuma contagem registrada nesta sessão até agora."
    : `${total} contagem(ns) registrada(s) · ${loadedDates} data(s) de malote${hasMore ? " carregada(s) · lista parcial" : ""}`;
}

export function applyDepositRegistration<T extends { session: CashCountingSession; operators: CashCountingSessionOperator[]; capabilities: DepositCountCapabilities }>(current: T, result: DepositCountRegistration, sessionId: string): T {
  if (result.session.id !== sessionId || result.record.sessionId !== sessionId) return current;
  return { ...current, session: { ...current.session, ...result.session }, capabilities: result.capabilities,
    operators: [...new Map([result.record, ...current.operators.filter(row => row.id !== result.record.id)].map(row => [row.id, row])).values()] };
}

export function isIndependentAuditOperator(data: import("../cash-closures/types").CashClosureWithLines, operatorId: string) {
  return !!data.depositCountEvidence?.some(row => row.operatorId === operatorId)
    || data.lines.some(line => line.operatorId === operatorId && !!line.independentCountReference)
    || data.operators.some(row => row.operatorId === operatorId && !!row.approvedDepositCountReference);
}
export function editableAuditDraftLines(data: import("../cash-closures/types").CashClosureWithLines) {
  return data.lines.filter(line => !isIndependentAuditOperator(data, line.operatorId));
}
