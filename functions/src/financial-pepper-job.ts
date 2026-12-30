import { onSchedule } from 'firebase-functions/v2/scheduler';
import { GoogleAuth } from 'google-auth-library';

const target = 'https://op.coalashakes.com/api/jobs/financial-inbox/pepper';

export const financialInboxPepper = onSchedule({
  schedule: '0 8 * * *',
  timeZone: 'America/Belem',
  timeoutSeconds: 180,
  maxInstances: 1,
  concurrency: 1,
  retryCount: 0,
}, async () => {
  if (process.env.GCLOUD_PROJECT !== 'smart-converter-752gf' || process.env.FUNCTIONS_EMULATOR === 'true') {
    throw new Error('Ambiente não autorizado para a rotina de Pepper.');
  }
  const response = await (async () => {
    try {
      const client = await new GoogleAuth().getIdTokenClient(target);
      const headers = await client.getRequestHeaders();
      return await fetch(target, { method: 'POST', headers, redirect: 'error', signal: AbortSignal.timeout(150_000) });
    } catch {
      throw new Error('Falha de autenticação ou transporte na rotina de Pepper.');
    }
  })();
  if (!response.ok) {
    await response.body?.cancel().catch(() => undefined);
    throw new Error(`Rotina de Pepper respondeu HTTP ${response.status}.`);
  }
  const result = await response.json() as Record<string, unknown>;
  if ((result.mode !== 'simulation' && result.mode !== 'execution') || !Number.isInteger(result.prepared)
    || !Array.isArray(result.results) || !Number.isInteger(result.agentCalls)
    || !Number.isInteger(result.scanned) || !Number.isInteger(result.eligible)) {
    throw new Error('Resultado inesperado da rotina de Pepper.');
  }
  const failed = result.results.filter(item => item?.outcome === 'model_error').length;
  console.info('Rotina diária de Pepper concluída.', {
    runId: result.runId, mode: result.mode, prepared: result.prepared, scanned: result.scanned, eligible: result.eligible, agentCalls: result.agentCalls,
    approved: result.results.filter(item => item?.outcome === 'would_execute').length,
    pending: result.results.filter(item => item?.outcome === 'pending').length, modelErrors: failed,
    models: Array.from(new Set(result.results.map(item => item?.model).filter(model => model === 'gpt-6-luna'))),
  });
  if (failed) throw new Error('Pepper não conseguiu avaliar todas as cobranças selecionadas.');
});
