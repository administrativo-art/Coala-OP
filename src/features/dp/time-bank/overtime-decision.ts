/**
 * Escolha da hora extra de cada dia pelo DP (decisão do programador de 27/11/2026, opção B): só entram as faixas da
 * política compatíveis com o tipo do dia, mais o banco quando a política permite; sem faixa compatível, o dia continua
 * em conferência. Puro: usado pela prévia, pela apuração oficial, pela rota e pela tela.
 */
import type { RestReview } from './rest';
import type { DPOvertimeCategory, DPOvertimePolicy } from '@/types';

import { applyWeeklyOvertimeLimits, categoriesOfDay, categoryFor, type BankDay, type BankLine, type BankLineReason, type BankPolicy } from './core';

export type OvertimeDestination = 'payroll' | 'time_bank';
export type OvertimeOption = { destination: OvertimeDestination; categoryId: string; name: string; ratePercent: number; factor?: number };
export type OvertimePart = { destination: OvertimeDestination; categoryId: string; minutes: number };
export type OvertimeDecision = {
  date: string; sourceMinutes: number; policy: { id: string; version: number }; parts: OvertimePart[];
  reason: string; decidedBy: string; decidedAt: string;
};
export type OvertimeDecisions = Record<string, OvertimeDecision>;

export type OvertimeDayView = {
  date: string; sourceMinutes: number; options: OvertimeOption[]; suggestion: OvertimeOption | null;
  decision: OvertimeDecision | null;
  /** Última escolha diferente da atual que ainda vale para o dia: permite voltar a ela. */
  previous?: OvertimeDecision | null;
  /** A escolha gravada deixou de valer para o dia calculado agora. */
  outdated: string | null;
  blockedReason: string | null;
  /** A conta do dia, só para o DP entender de onde vem o tempo extra. Não entra na decisão. */
  basis?: { workedMinutes: number; referenceMinutes: number | null; deltaMinutes: number | null; toleranceApplied: boolean; breakMinutes: number | null };
};
export type ReviewPolicy = {
  id: string; version: number; name: string; validFrom: string; categories: DPOvertimeCategory[];
  timeBank: DPOvertimePolicy['timeBank']; dailyLimitMinutes: number | null; weeklyLimitMinutes: number | null;
};
/** Confirmação "banco e extras" da pessoa no mês. `current` é falso quando os lançamentos mudaram depois dela. */
export type BankReviewConfirmation = { by: string; at: string; current: boolean };
/** Etapa 2: os lançamentos do mês já com as escolhas, como o fechamento os calcularia agora. */
/** Horas de um dia apurado, para a etapa 2 mostrar a conta do mês. `deltaMinutes` nulo: dia sem cálculo. */
export type ReviewDay = { date: string;
  /** computed: entra na conta; off: folga sem trabalho; future: ainda não aconteceu; unresolved: o DP precisa resolver. */
  status: 'computed' | 'off' | 'future' | 'unresolved'; workedMinutes: number; plannedMinutes: number | null; referenceMinutes: number | null; deltaMinutes: number | null };
export type MonthReview = {
  /** Dias visíveis a quem consulta. */
  days: ReviewDay[];
  lines: Array<{ date: string; line: BankLine }>; policies: ReviewPolicy[]; fingerprint: string;
  /** Minutos entre 22h e 5h nos dias visíveis, já descontada a tolerância do turno das 22h; sem hora reduzida nem adicional. */
  nightMinutes?: number;
  /** Minutos que a hora noturna reduzida acrescentou nos dias visíveis; ausente = ainda sem a conversão. */
  nightBonusMinutes?: number;
  /** Dias visíveis em que o descanso de 11h não deu para calcular. */
  restReviews?: Array<{ date: string } & RestReview>;
  /** Há dias de unidades que quem consulta não acessa. */
  partialAccess?: boolean;
  confirmation: BankReviewConfirmation | null; confirmEnabled: boolean;
  /** Dias cuja hora extra ainda espera o DP escolher entre folha e banco (decisão de 02/12/2026) e o que está em conferência. */
  undecided: Array<{ date: string; minutes: number; destinations: OvertimeDestination[] }>; openMinutes: number; confirmBlockers: string[];
};
export type OvertimeMonthView = { enabled: boolean; competence: string; closed: boolean; closureVersion: number; revision: number; canDecide: boolean;
  days: OvertimeDayView[]; review?: MonthReview | null };

// O excedente de limite diário ou semanal continua em conferência: a escolha não passa por cima do teto.
const DECIDABLE = new Set<BankLineReason>(['worked_more', 'rest_day_work', 'sunday_work', 'holiday_work', 'unplanned_work', 'pending_approval', 'needs_review']);
const isDecidable = (line: BankLine) => DECIDABLE.has(line.reason)
  && (line.nature === 'payroll_overtime' || line.nature === 'bank_credit' || line.nature === 'review');
const weekdayOf = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay();

/**
 * Minutos trabalhados a mais, antes do fator do banco, separados do que passa do limite diário. A linha que aguarda
 * aprovação sai do cálculo sem o corte do teto, por isso ele é aplicado aqui; as demais já chegam cortadas.
 */
function splitOvertime(day: BankDay, policy: BankPolicy | null) {
  if (day.deltaMinutes === null || day.deltaMinutes <= 0) return { decidable: 0, overLimit: 0 };
  // Com o banco desligado, a linha vira conferência mas continua multiplicada: o fator é desfeito sempre que existir.
  const total = day.lines.filter(isDecidable).reduce((sum, line) => sum + (line.factor ? Math.round(line.minutes / line.factor) : line.minutes), 0);
  const limit = policy?.dailyOvertimeLimitMinutes;
  const uncapped = day.kind === 'workday' && !day.holiday && day.lines.some((line) => line.reason === 'pending_approval');
  const decidable = uncapped && limit ? Math.min(total, limit) : total;
  return { decidable, overLimit: total - decidable };
}

/** Quanto o dia deixa o DP escolher. */
export const decidableOvertimeMinutes = (day: BankDay, policy: BankPolicy | null) => splitOvertime(day, policy).decidable;

function dayReason(day: BankDay): BankLineReason {
  if (day.holiday) return 'holiday_work';
  if (day.kind === 'workday') return 'worked_more';
  return day.sunday ? 'sunday_work' : day.kind === 'rest_day' ? 'rest_day_work' : 'unplanned_work';
}

function dayCategories(day: BankDay, policy: BankPolicy) {
  return day.holiday && day.kind === 'workday' ? policy.categories.filter((category) => category.trigger === 'holiday') : policy.categories;
}

/** A faixa que a política aplicaria sozinha: a mesma resolução do cálculo do dia. */
function suggestedCategory(day: BankDay, policy: BankPolicy) {
  return categoryFor(dayCategories(day, policy), { kind: day.kind, holiday: day.holiday, sunday: day.sunday, weekday: weekdayOf(day.date) });
}

function compatibleCategories(day: BankDay, policy: BankPolicy): DPOvertimeCategory[] {
  const suggestion = suggestedCategory(day, policy);
  const list = categoriesOfDay(dayCategories(day, policy), { kind: day.kind, holiday: day.holiday, sunday: day.sunday, weekday: weekdayOf(day.date) });
  return suggestion && !list.some((item) => item.id === suggestion.id) ? [suggestion, ...list] : list;
}

export function overtimeOptions(day: BankDay, policy: BankPolicy | null): { options: OvertimeOption[]; suggestion: OvertimeOption | null } {
  if (!policy) return { options: [], suggestion: null };
  const compatible = compatibleCategories(day, policy);
  // Com pagamento obrigatório em alguma faixa do dia, nenhuma opção de banco é oferecida nem aceita.
  const bankEnabled = policy.timeBank.enabled && !compatible.some((category) => category.mandatoryPayroll && category.destination === 'payroll');
  const options: OvertimeOption[] = compatible.flatMap((category): OvertimeOption[] => {
    if (category.destination === 'review') return [];
    if (category.destination === 'time_bank' && !bankEnabled) return [];
    return [{ destination: category.destination, categoryId: category.id, name: category.name, ratePercent: category.ratePercent,
      ...(category.destination === 'time_bank' ? { factor: category.bankCreditFactor ?? 1 } : {}) }];
  });
  const base = suggestedCategory(day, policy);
  // Banco a partir de faixa de folha só em dia útil comum. Domingo, feriado, folga e fora da escala só vão ao banco
  // quando a política declara a faixa (e o fator) com destino banco: 1 por 1 ali perderia o adicional.
  if (bankEnabled && base && base.destination === 'payroll' && day.kind === 'workday' && !day.holiday && !day.sunday
    && !options.some((option) => option.destination === 'time_bank')) {
    options.push({ destination: 'time_bank', categoryId: base.id, name: base.name, ratePercent: base.ratePercent, factor: base.bankCreditFactor ?? 1 });
  }
  const suggestion = options.find((option) => option.categoryId === base?.id && option.destination === base.destination) ?? null;
  return { options, suggestion };
}

/** Devolve o motivo de a escolha não valer para o dia calculado agora, ou nulo quando vale. */
export function decisionProblem(day: BankDay, policy: BankPolicy | null, decision: Pick<OvertimeDecision, 'sourceMinutes' | 'policy' | 'parts'>): string | null {
  if (!policy || decision.policy.id !== policy.id || decision.policy.version !== policy.version) return 'A política do dia mudou.';
  if (decision.sourceMinutes !== decidableOvertimeMinutes(day, policy)) return 'O tempo extra do dia mudou.';
  const { options } = overtimeOptions(day, policy);
  if (!decision.parts.length || decision.parts.some((part) => !Number.isInteger(part.minutes) || part.minutes <= 0
    || !options.some((option) => option.categoryId === part.categoryId && option.destination === part.destination))) return 'Há faixa ou destino que não serve para este dia.';
  if (decision.parts.reduce((total, part) => total + part.minutes, 0) !== decision.sourceMinutes) return 'A soma das partes difere do tempo extra do dia.';
  return null;
}

/**
 * Troca as linhas de hora extra do dia pelas partes escolhidas. As linhas mantêm o motivo do dia, para continuarem
 * contando nos limites semanais. Escolha que deixou de valer não paga nada sozinha: o tempo vai para conferência.
 */
export function applyOvertimeDecision(day: BankDay, policy: BankPolicy | null, decision: OvertimeDecision | undefined): BankDay {
  if (!decision) return day;
  const { decidable: current, overLimit } = splitOvertime(day, policy);
  if (!current) return day;
  const kept: BankLine[] = [...day.lines.filter((line) => !isDecidable(line)),
    ...(overLimit ? [{ nature: 'review' as const, minutes: overLimit, reason: 'daily_limit_exceeded' as const }] : [])];
  if (decisionProblem(day, policy, decision)) return { ...day, lines: [...kept, { nature: 'review', minutes: current, reason: 'decision_outdated' }] };
  const { options } = overtimeOptions(day, policy);
  const reason = dayReason(day);
  const lines = decision.parts.map((part): BankLine => {
    const option = options.find((item) => item.categoryId === part.categoryId && item.destination === part.destination)!;
    const base = { reason, categoryId: option.categoryId, ratePercent: option.ratePercent, decided: true as const };
    return part.destination === 'time_bank'
      ? { ...base, nature: 'bank_credit', minutes: Math.round(part.minutes * (option.factor ?? 1)), factor: option.factor ?? 1 }
      : { ...base, nature: 'payroll_overtime', minutes: part.minutes };
  });
  return { ...day, lines: [...kept, ...lines] };
}

const UNDECIDED = new Set<BankLineReason>(['pending_approval', 'decision_outdated']);

/**
 * Dias em que a hora extra ainda não tem destino escolhido pelo DP (decisão do programador de 02/12/2026): a faixa pede
 * aprovação, ou a escolha deixou de valer. Pagamento automático da política (domingo, feriado) não entra. Dia sem opção
 * (política antiga com faixa sem destino) também entra: o mês só fecha depois de a política ser corrigida. `exempt` tira os
 * dias que não são hora trabalhada de verdade (batida de ensaio).
 */
export function undecidedOvertime(items: Iterable<{ day: BankDay; policy: BankPolicy | null }>, decisions: OvertimeDecisions,
  exempt: (date: string) => boolean = () => false): Array<{ date: string; minutes: number }> {
  const list = [...items].sort((left, right) => left.day.date.localeCompare(right.day.date));
  return applyWeeklyOvertimeLimits(list.map((item) => applyOvertimeDecision(item.day, item.policy, decisions[item.day.date])))
    .flatMap((day) => {
      const minutes = day.lines.filter((line) => line.nature === 'review' && UNDECIDED.has(line.reason)).reduce((total, line) => total + line.minutes, 0);
      return minutes && !exempt(day.date) ? [{ date: day.date, minutes }] : [];
    });
}

/** A opção que o lote aplica: a sugerida pela política ou a única do destino. Com duas faixas e sem sugestão, o DP decide no dia. */
export function batchOption(day: BankDay, policy: BankPolicy | null, destination: OvertimeDestination): OvertimeOption | null {
  const { options, suggestion } = overtimeOptions(day, policy);
  if (suggestion?.destination === destination) return suggestion;
  const matches = options.filter((option) => option.destination === destination);
  return matches.length === 1 ? matches[0] : null;
}
