import { CASH_CLOSURE_TIMEZONE, shiftClosureDate, todayInClosureTimezone } from './date';

export type CashClosureMonitorMode = 'verify' | 'watch';
type Unit = { id: string; name: string; configured: boolean };
type Checkpoint = { status?: string; nextAttemptAt?: string; reason?: string | null };
type Issue = { unit: string; code: string };
export type CashClosureAssessment = { state: 'healthy' | 'waiting' } | { state: 'pending'; issues: Issue[] };

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: CASH_CLOSURE_TIMEZONE, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});

export function cashClosureAlertDate(now: Date, mode: CashClosureMonitorMode) {
  const time = clock.format(now);
  const earliest = mode === 'watch' ? '23:35' : '23:12';
  return time >= earliest ? shiftClosureDate(todayInClosureTimezone(now), -1) : null;
}

export function assessCashClosureDay(units: Unit[], checkpoints: Array<Checkpoint | undefined>, now: Date): CashClosureAssessment {
  if (checkpoints.some(row => row?.status === 'running' && Date.parse(row.nextAttemptAt ?? '') > now.getTime())) {
    return { state: 'waiting' };
  }
  const [discovery, ...unitStates] = checkpoints;
  const issues: Issue[] = [];
  if (discovery?.status !== 'success' || !units.length) {
    issues.push({ unit: 'Descoberta de unidades', code: discovery?.reason ?? 'DISCOVERY_MISSING' });
  }
  for (const [index, unit] of units.entries()) {
    const current = unitStates[index];
    if (!unit.configured) issues.push({ unit: unit.name, code: 'COALA_UNIT_UNCONFIGURED' });
    else if (current?.status !== 'success') {
      issues.push({ unit: unit.name, code: current?.status === 'running' ? 'ATTEMPT_LEASE_EXPIRED' : current?.reason ?? 'CLOSURE_PENDING' });
    }
  }
  return issues.length ? { state: 'pending', issues } : { state: 'healthy' };
}

export function cashClosureWatchNeedsAlert(checkpoint: { date?: string; state?: string; deliveryAcceptedAt?: string } | undefined, date: string) {
  if (checkpoint?.date !== date) return true;
  if (checkpoint.state === 'healthy') return false;
  return checkpoint.state !== 'pending' || !Number.isFinite(Date.parse(checkpoint.deliveryAcceptedAt ?? ''));
}


export async function completeCashClosureNotice(send: () => Promise<void>, recordAccepted: () => Promise<void>) {
  await send();
  await recordAccepted();
}
