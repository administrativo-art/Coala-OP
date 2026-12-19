import { defineSecret, defineString } from 'firebase-functions/params';
import { onSchedule } from 'firebase-functions/v2/scheduler';

const reconciliationSecret = defineSecret('INTER_RECONCILIATION_SECRET');
const statementSyncUrl = defineString('INTER_STATEMENT_SYNC_URL');

// As retentativas persistidas aguardam a próxima janela regular de Belém.
export const interStatementSync = onSchedule({
  schedule: '*/15 6-23 * * *',
  timeZone: 'America/Belem',
  retryCount: 0,
  timeoutSeconds: 330,
  memory: '512MiB',
  maxInstances: 1,
  concurrency: 1,
  secrets: [reconciliationSecret],
}, async (event) => {
  const response = await fetch(statementSyncUrl.value(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${reconciliationSecret.value()}`,
      "X-Inter-Scheduled-At": event.scheduleTime,
    },
    signal: AbortSignal.timeout(315_000),
  });

  if (!response.ok) {
    await response.body?.cancel();
    throw new Error(`Sincronização do extrato Inter respondeu HTTP ${response.status}.`);
  }
  const result = await response.json() as { status?: string; event?: string; runId?: string };
  if (result.status !== 'idle') {
    console.log('[interStatementSync]', { status: result.status, event: result.event, runId: result.runId });
  }
});
