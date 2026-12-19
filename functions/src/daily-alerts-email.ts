import { GoogleAuth } from 'google-auth-library';
import { defineSecret } from 'firebase-functions/params';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { policies, renderDigest } from './daily-alerts-render.js';

const key = defineSecret('RESEND_API_KEY');
const project = 'smart-converter-752gf';
const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/monitoring.read'] });

type Page = {
  alerts?: Array<{ name: string; policy: { name: string }; state: string; openTime: string; closeTime?: string }>;
  nextPageToken?: string;
};

async function readPage(path: 'alerts' | 'alertPolicies', fields: string, pageToken?: string) {
  try {
    const client = await auth.getClient();
    return (await client.request<Page & { alertPolicies?: Array<{ name: string; enabled: boolean }> }>({
      url: `https://monitoring.googleapis.com/v3/projects/${project}/${path}`,
      params: { fields, pageSize: 500, pageToken }, timeout: 20000,
    })).data;
  } catch {
    throw new Error('Falha de consulta ao Cloud Monitoring.');
  }
}

export async function prepareDigest(scheduleTime: string, read = readPage) {
  const cutoff = new Date(scheduleTime);
  if (Number.isNaN(cutoff.valueOf())) throw new Error('Horário inválido.');
  cutoff.setUTCMinutes(0, 0, 0);
  if (cutoff.getUTCHours() !== 11) throw new Error('Fora da janela de 08h de Belém.');
  const expected = new Set(Object.keys(policies).map(id => `projects/${project}/alertPolicies/${id}`));
  const active = new Set<string>();
  const incidents: Parameters<typeof renderDigest>[1] = [];
  for (const path of ['alertPolicies', 'alerts'] as const) {
    const fields = path === 'alerts' ? 'alerts(name,policy(name),state,openTime,closeTime),nextPageToken'
      : 'alertPolicies(name,enabled),nextPageToken';
    let token: string | undefined;
    const seen = new Set<string>();
    do {
      const page = await read(path, fields, token);
      for (const p of page.alertPolicies ?? []) if (p.enabled) active.add(p.name);
      for (const a of page.alerts ?? []) {
        if (!a.policy?.name) throw new Error('Incidente sem política.');
        if (!expected.has(a.policy.name)) continue;
        if (!a.name || !Number.isFinite(Date.parse(a.openTime)) ||
            (a.state === 'CLOSED' && !a.closeTime) ||
            (a.closeTime && !(Date.parse(a.closeTime) >= Date.parse(a.openTime)))) {
          throw new Error('Incidente incompleto.');
        }
        incidents.push({ id: a.name, policyId: a.policy.name.split('/').pop()!,
          openTime: a.openTime, closeTime: a.closeTime });
      }
      token = page.nextPageToken;
      if (token && seen.has(token)) throw new Error('Paginação repetida.');
      if (token) seen.add(token);
    } while (token);
  }
  const missing = [...expected].filter(name => !active.has(name)).length;
  const report = renderDigest(cutoff, incidents);
  if (missing) {
    report.subject = 'Coala One • Monitoramento incompleto';
    report.text = `Atenção! Políticas ausentes ou desativadas: ${missing} de 8. Confira o monitoramento.\n\n${report.text}`;
  }
  return {
    idempotencyKey: 'coala-alertas-' + cutoff.toISOString().slice(0, 10),
    body: { from: 'Coala One <relatorios@coalashakes.com>', to: ['administrativo@coalashakes.com'], ...report },
  };
}

// X-CloudScheduler-JobName contains JOB_ID, not the resource path.
// https://docs.cloud.google.com/scheduler/docs/configuring/deduplicate-job-requests
export function digestCutoff(jobName: string | undefined, scheduleTime: string) {
  if (jobName !== 'firebase-schedule-dailyAlertsEmail-southamerica-east1') {
    throw new Error('Agendamento inesperado.');
  }
  const when = new Date(scheduleTime);
  // A manual recovery on the same Belém day must reuse the 08:00 cutoff and key.
  const local = new Date(when.getTime() - 3 * 60 * 60 * 1000);
  if (!Number.isFinite(local.getTime()) || local.getUTCHours() < 8) {
    throw new Error('Fora da janela de recuperação.');
  }
  local.setUTCHours(11, 0, 0, 0);
  return local.toISOString();
}

export const dailyAlertsEmail = onSchedule({
  schedule: '0 8 * * *', timeZone: 'America/Belem', region: 'southamerica-east1',
  ingressSettings: 'ALLOW_INTERNAL_ONLY',
  serviceAccount: 'coala-alertas-diario@smart-converter-752gf.iam.gserviceaccount.com',
  secrets: [key], maxInstances: 1, concurrency: 1, retryCount: 3,
  minBackoffSeconds: 60, maxRetrySeconds: 1800, timeoutSeconds: 180,
}, async event => {
  const cutoff = digestCutoff(event.jobName, event.scheduleTime);
  if (process.env.GCLOUD_PROJECT !== project || process.env.FUNCTIONS_EMULATOR === 'true') {
    throw new Error('Envio restrito ao projeto Coala.');
  }
  const { body, idempotencyKey } = await prepareDigest(cutoff);
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(20000),
    headers: { Authorization: 'Bearer ' + key.value(), 'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error('Falha de envio do resumo, HTTP ' + response.status);
  console.info('Resumo aceito pelo provedor', { idempotencyKey });
});
