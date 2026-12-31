import { maritalStatusIsInformed } from '@/features/hr/onboarding/marital-status';
import { CnpjValidator } from '@/lib/company/cnpj-validator';

export const REVIEWED_FORM_FIELDS = [
  ['companyName', 'Empresa contratante', 180],
  ['employerCnpj', 'CNPJ da empresa', 30],
  ['employeeName', 'Nome da candidata', 180],
  ['maritalStatus', 'Estado civil', 80],
  ['employeeCpf', 'CPF da candidata', 30],
  ['educationLevel', 'Escolaridade', 120],
  ['jobFunction', 'Função', 180],
  ['probationContract', 'Contrato de experiência', 120],
  ['weeklyRest', 'Descanso semanal', 120],
  ['workSchedule', 'Jornada de trabalho', 400],
] as const;

/**
 * Só os dados enviados são conferidos: cada um é corrigido sozinho, mesmo que outro ainda falte.
 */
export function parseReviewedFormData(value: unknown): { error: string; data: null } | { error: null; data: Record<string, string> } {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const data: Record<string, string> = {};
  for (const [key, label, max] of REVIEWED_FORM_FIELDS) {
    if (source[key] === undefined) continue;
    const raw = source[key];
    const normalized = typeof raw === 'string' ? raw.trim().slice(0, max) : '';
    if (!normalized) return { error: `Preencha o campo “${label}”.`, data: null };
    data[key] = normalized;
  }
  if (!Object.keys(data).length) return { error: 'Não há dado para salvar.', data: null };
  if (data.maritalStatus !== undefined && !maritalStatusIsInformed(data.maritalStatus)) {
    return { error: 'Confirme o campo “Estado civil”.', data: null };
  }
  if (data.employerCnpj !== undefined) {
    const cleanCnpj = CnpjValidator.clean(data.employerCnpj);
    if (!CnpjValidator.validate(cleanCnpj).valid) {
      return { error: 'Informe um CNPJ válido para a empresa contratante.', data: null };
    }
    data.employerCnpj = cleanCnpj;
  }
  return { error: null, data };
}
