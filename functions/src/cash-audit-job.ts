import { defineSecret, defineString } from 'firebase-functions/params';
import { onSchedule } from 'firebase-functions/v2/scheduler';

const secret = defineSecret('CASH_AUDIT_JOB_SECRET');
const url = defineString('CASH_AUDIT_JOB_URL');

/** Daily trigger only discovers due anchored windows. It does not set the fifteen-day cadence. */
export const cashAuditDaily = onSchedule({ schedule: '0 4 * * *', timeZone: 'America/Belem',
  retryCount: 2, timeoutSeconds: 540, memory: '512MiB', secrets: [secret] }, async () => {
  const endpoint = url.value();
  const authorization = `Bearer ${secret.value()}`;
  const unitsResponse = await fetch(endpoint, { headers: { Authorization: authorization }, signal: AbortSignal.timeout(30_000) });
  if (!unitsResponse.ok) throw new Error(`Cash audit unit discovery HTTP ${unitsResponse.status}`);
  const payload = await unitsResponse.json() as { unitIds?: unknown };
  if (!Array.isArray(payload.unitIds) || payload.unitIds.length > 50 || payload.unitIds.some(id => typeof id !== 'string'))
    throw new Error('Cash audit unit discovery invalid');
  const units = payload.unitIds as string[];
  const failures: string[] = [];
  const deadline = Date.now() + 460_000;
  for (let offset = 0; offset < units.length; offset += 5) {
    const batch = units.slice(offset, offset + 5);
    const results = await Promise.allSettled(batch.map(async unitId => {
      // A configured pageDays=1 is a per-request budget, not a fifteen-day delay.
      // Retry this same unit in the current scheduled cycle while there is time.
      for (let attempt = 0; attempt < 15; attempt++) {
        if (Date.now() >= deadline) throw new Error('CASH_AUDIT_CYCLE_BUDGET');
        const response = await fetch(endpoint, { method: 'POST', headers: { Authorization: authorization, 'Content-Type': 'application/json' },
          body: JSON.stringify({ unitId }), signal: AbortSignal.timeout(Math.min(155_000, Math.max(1_000, deadline - Date.now()))) });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const result = await response.json() as { status?: unknown; pages?: unknown };
        if (result.status !== 'processing') return;
        if (!Array.isArray(result.pages) || result.pages.length < 1 || result.pages.length > 15) throw new Error('CASH_AUDIT_PAGE_RESPONSE_INVALID');
      }
      throw new Error('CASH_AUDIT_PAGES_EXHAUSTED');
    }));
    results.forEach((result, index) => { if (result.status === 'rejected') failures.push(batch[index]); });
  }
  console.log('[cashAuditDaily]', { unitCount: units.length, failureCount: failures.length });
  if (failures.length) throw new Error(`Cash audit failed for ${failures.length} unit(s)`);
});
