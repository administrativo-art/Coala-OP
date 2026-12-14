import { PaymentCliError, paymentCliFetch, paymentCliJson } from './payment-cli-transport';

const endpoint = 'https://op.coalashakes.com/api/dp/time-recording/signer-status';
const issues = new Set(['REP_P_ICP_CERTIFICATE_EXPIRED', 'REP_P_ICP_CERTIFICATE_MISSING', 'REP_P_ICP_CNPJ_MISMATCH',
  'REP_P_ICP_CREDENTIAL_INVALID', 'REP_P_ICP_KEY_MISSING', 'REP_P_ICP_KEY_UNSUPPORTED']);
const origin = { source: 'rep_p_signer_status', managedBy: 'backend', purpose: 'time_recording_signature', ccgEligibility: 'not_verified' } as const;

function projectStatus(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new PaymentCliError('Resposta de status do assinador inválida.');
  const data = value as Record<string, unknown>;
  if (data.state === 'unconfigured') return { ...origin, state: 'unconfigured' as const };
  if (data.state === 'invalid') return { ...origin, state: 'invalid' as const,
    issue: typeof data.issue === 'string' && issues.has(data.issue) ? data.issue : 'REP_P_ICP_CREDENTIAL_INVALID' };
  const iso = (date: unknown) => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(date) && Number.isFinite(Date.parse(date));
  if (!['valid', 'expiring', 'expired', 'not_yet_valid'].includes(String(data.state))
    || typeof data.cnpj !== 'string' || !/^\d{14}$/.test(data.cnpj) || !iso(data.notBefore) || !iso(data.notAfter)
    || !Number.isSafeInteger(data.daysRemaining) || !Number.isSafeInteger(data.warningDays)) {
    throw new PaymentCliError('Resposta de status do assinador inválida.');
  }
  return { ...origin, state: data.state as 'valid' | 'expiring' | 'expired' | 'not_yet_valid', cnpj: data.cnpj,
    notBefore: data.notBefore as string, notAfter: data.notAfter as string,
    daysRemaining: data.daysRemaining as number, warningDays: data.warningDays as number };
}

export async function readRepPSignerStatus(token: string, fetcher: typeof fetch = fetch) {
  const response = await paymentCliFetch(endpoint, { method: 'GET', headers: { Authorization: `Bearer ${token}` } }, fetcher);
  if (!response.ok) throw new PaymentCliError(`Consulta de status do assinador recusada (HTTP ${response.status}). Nenhuma assinatura ou consulta CCG foi realizada.`);
  return projectStatus(await paymentCliJson<unknown>(response));
}

/** Official session callback owns renewal/storage; this command never returns an authentication object. */
export async function runRepPSignerStatus(email: string, sessionToken: (email: string) => Promise<string>, fetcher: typeof fetch = fetch) {
  let token: string;
  try { token = await sessionToken(email); } catch { throw new PaymentCliError('Não foi possível reutilizar a sessão oficial do Coala. Confira a autenticação pela CLI.'); }
  return readRepPSignerStatus(token, fetcher);
}
