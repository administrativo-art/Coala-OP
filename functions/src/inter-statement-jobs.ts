import { defineSecret } from 'firebase-functions/params';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { GoogleAuth } from 'google-auth-library';

const reconciliationSecret = defineSecret('INTER_RECONCILIATION_SECRET');
// A audiência é o serviço, sem o caminho. Nunca envie as duas credenciais a uma URL configurável.
const origin = 'https://studio-qsrxz2aeqa-uc.a.run.app';
const statementSyncUrl = origin + '/api/jobs/inter/statements/sync';

async function serviceAuthorization() {
  try {
    const client = await new GoogleAuth().getIdTokenClient(origin);
    const authorization = (await client.getRequestHeaders()).get('authorization');
    if (authorization && /^Bearer \S+$/.test(authorization)) return authorization;
  } catch {
    // A exceção do provedor pode carregar cabeçalhos. Não a encaminhar ao Scheduler.
  }
  throw new Error('Identidade de serviço indisponível para o extrato Inter.');
}

// As retentativas persistidas aguardam a próxima janela regular de Belém.
export const interStatementSync = onSchedule({
  schedule: '*/30 6-23 * * *',
  timeZone: 'America/Belem',
  retryCount: 0,
  timeoutSeconds: 330,
  memory: '512MiB',
  maxInstances: 1,
  concurrency: 1,
  secrets: [reconciliationSecret],
}, async (event) => {
  if (process.env.GCLOUD_PROJECT !== 'smart-converter-752gf' || process.env.FUNCTIONS_EMULATOR === 'true') {
    throw new Error('Ambiente não autorizado para o extrato Inter.');
  }
  const secret = reconciliationSecret.value().trim();
  if (!secret || /\s/.test(secret)) throw new Error('Credencial do extrato Inter indisponível.');
  const identity = await serviceAuthorization();
  const response = await fetch(statementSyncUrl, {
    method: 'POST',
    redirect: 'error',
    headers: {
      Authorization: `Bearer ${secret}`,
      'X-Serverless-Authorization': identity,
      "X-Inter-Scheduled-At": event.scheduleTime,
    },
    signal: AbortSignal.timeout(315_000),
  }).catch(() => {
    throw new Error('Falha de transporte ao sincronizar o extrato Inter.');
  });

  if (!response.ok) {
    try {
      await response.body?.cancel();
    } catch {
      // Preserve apenas o status HTTP mesmo se o descarte do corpo falhar.
    }
    throw new Error(`Sincronização do extrato Inter respondeu HTTP ${response.status}.`);
  }
  const result: unknown = await response.json().catch(() => null);
  if (!result || typeof result !== 'object' || Array.isArray(result)) {
    throw new Error('Resposta inválida ao sincronizar o extrato Inter.');
  }
  const { status, event: outcome, runId } = result as Record<string, unknown>;
  if (status === 'idle' && outcome === undefined && runId === undefined) return;
  // Contrato de finishStatementAttempt. Não registrar texto livre do servidor.
  const valid = (status === 'updated' && (outcome === 'completed' || outcome === 'normalized'))
    || ((status === 'partial' || status === 'outdated') && (
      outcome === status || outcome === 'retry_scheduled' || outcome === 'retry_exhausted'
      || (status === 'partial' && outcome === 'catch_up_pending')));
  if (!valid || typeof runId !== 'string' || !/^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(runId)) {
    throw new Error('Resposta inválida ao sincronizar o extrato Inter.');
  }
  console.log('[interStatementSync]', { status, event: outcome, runId });
});
