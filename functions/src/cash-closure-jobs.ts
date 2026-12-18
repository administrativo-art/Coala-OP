import { defineSecret, defineString } from 'firebase-functions/params';
import { onSchedule } from 'firebase-functions/v2/scheduler';

const jobSecret = defineSecret('CASH_CLOSURE_JOB_SECRET');
const jobUrl = defineString('CASH_CLOSURE_JOB_URL');

async function runCashClosureSync(mode: "daily" | "recover") {
  const response = await fetch(jobUrl.value(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${jobSecret.value()}`,
      'Content-Type': 'application/json',
    },
    body: mode === "daily" ? '{}' : JSON.stringify({ mode }),
  });
  if (!response.ok) throw new Error(`Job de fechamento respondeu HTTP ${response.status}.`);
  const result = await response.json() as { failed: number };
  console.log('[cashClosureSync] Concluído.', { mode, pending: result.failed });
}

const options = {
  timeZone: 'America/Belem',
  retryCount: 0,
  timeoutSeconds: 300,
  memory: '512MiB' as const,
  secrets: [jobSecret],
};

export const cashClosureDailySync = onSchedule({
  ...options,
  schedule: '0 6 * * *',
}, async () => runCashClosureSync("daily"));

export const cashClosureSyncRecovery = onSchedule({
  ...options,
  schedule: '0 9,12,18,23 * * *',
}, async () => runCashClosureSync("recover"));
