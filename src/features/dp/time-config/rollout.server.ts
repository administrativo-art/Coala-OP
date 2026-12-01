import 'server-only';

import type { DPOvertimePolicy } from '@/types';
import { parseTimeParticipation } from './participation';
import { AppError } from '@/lib/observability/app-error';

/** Activation requires a separate, reviewed rollout; drafts do not enable it. */
export function policyRulesEnabled() {
  return process.env.DP_TIME_POLICY_RULES_ENABLED?.trim() === 'true';
}

export function timeReviewEnabled() {
  return process.env.DP_TIME_REVIEW_ENABLED?.trim() === 'true';
}

/** Turno que passa da meia-noite: telas, ajustes, banco, espelho, AEJ e falta automática mudam juntos. */
export function nightShiftEnabled() {
  return process.env.DP_TIME_NIGHT_SHIFT_ENABLED?.trim() === 'true';
}

/** Turno que termina às 22h: saída dentro da tolerância não gera minuto noturno. Muda número usado na folha. */
export function nightToleranceEnabled() {
  return process.env.DP_TIME_NIGHT_TOLERANCE_ENABLED?.trim() === 'true';
}

function ruleStartDate(variable: string, code: string, label: string) {
  const value = process.env[variable]?.trim();
  if (!value) return null;
  const parsed = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(`${value}T00:00:00Z`) : null;
  if (!parsed || Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    // Data inválida não desliga em silêncio: a apuração para até a configuração ser corrigida.
    throw new AppError({ code, kind: 'CONFLICT', safeMessage: `A data de início ${label} está inválida. Fale com o desenvolvimento.` });
  }
  return value;
}

/**
 * Descanso de 11h entre jornadas: data (AAAA-MM-DD) do primeiro dia em que a apuração passa a pagar o que faltar.
 * Vazia ou ausente = desligado. Independe de `DP_TIME_POLICY_RULES_ENABLED` e não exige publicar política.
 */
export function restRuleFrom() {
  return ruleStartDate('DP_TIME_INTERJORNADA_FROM', 'DP_TIME_REST_RULE_DATE_INVALID', 'do descanso de 11 horas');
}

/** Hora noturna reduzida (52min30s): primeiro dia em que a apuração converte. Vazia ou ausente = desligada. */
export function reducedNightFrom() {
  return ruleStartDate('DP_TIME_NIGHT_REDUCED_FROM', 'DP_TIME_NIGHT_REDUCED_DATE_INVALID', 'da hora noturna reduzida');
}

/** Escolha da hora extra de cada dia: muda o que vai para a folha e para o banco. Desligada, não grava nem aplica na prévia. */
export function overtimeDecisionEnabled() {
  return process.env.DP_TIME_OVERTIME_DECISION_ENABLED?.trim() === 'true';
}

/** "Confirmar banco e extras": aprova de uma vez as extras pendentes do mês. Depende da escolha por dia. */
export function bankReviewConfirmEnabled() {
  return overtimeDecisionEnabled() && process.env.DP_TIME_BANK_REVIEW_CONFIRM_ENABLED?.trim() === 'true';
}

/**
 * Fechamento por organização. Ligado, a competência nova só fecha por organização: o fechamento do mês inteiro vale
 * apenas para a que já foi fechada assim. Desligado, as funções por organização recusam.
 */
export function organizationClosureEnabled() {
  return process.env.DP_TIME_ORGANIZATION_CLOSURE_ENABLED?.trim() === 'true';
}

/** Quem participa do ponto (teste ou implantação por etapas). */
export const timeParticipation = () => parseTimeParticipation(process.env.DP_TIME_PARTICIPANTS);

export function activeOvertimePolicy(policy: DPOvertimePolicy): DPOvertimePolicy {
  if (policyRulesEnabled()) return policy;
  const legacy = { ...policy };
  delete legacy.tolerances;
  delete legacy.intrajornada;
  return legacy;
}

export function assertPolicyRulesPublication(policy: Record<string, unknown>) {
  if (!policyRulesEnabled() && (policy.tolerances != null || Boolean(policy.intrajornada))) {
    throw new AppError({ code: 'DP_TIME_POLICY_RULES_PENDING', kind: 'CONFLICT', reportable: false,
      safeMessage: 'As regras de tolerância e intervalo ainda aguardam liberação. Mantenha esta versão como rascunho.' });
  }
}

export function assertTimeReviewEnabled() {
  if (!timeReviewEnabled()) throw new AppError({ code: 'TIME_REVIEW_PENDING', kind: 'CONFLICT', reportable: false,
    safeMessage: 'A revisão antecipada do ponto ainda aguarda liberação.' });
}
