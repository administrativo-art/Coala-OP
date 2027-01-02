import 'server-only';

import { financialDbAdmin } from '@/lib/firebase-financial-admin';
import { DAILY_CONFERENCE_LIMITS } from './daily-conference.server';
import { cashSyncUnitRef, DISCOVERY_KIOSK_ID } from './daily-sync-attempts.server';
import { assessCashClosureDay, cashClosureWatchNeedsAlert } from './final-alert';
import { listCashClosureKioskDocuments } from './kiosks.server';

function verificationRef(workspaceId: string, date: string) {
  return financialDbAdmin.collection('cashClosureJobRuns').doc(`final-check-${workspaceId}-${date}`);
}

export async function readCashClosureVerification(workspaceId: string, date: string) {
  const stored = (await verificationRef(workspaceId, date).get()).data();
  if (!cashClosureWatchNeedsAlert(stored, date)) return { date, state: 'verified' as const };
  if (stored?.date === date && stored.state === 'pending' && stored.firstIssues?.length
    && Number.isFinite(Date.parse(stored.firstPendingAt))) {
    return { date, state: 'delivery_pending' as const, checkedAt: stored.firstPendingAt, issues: stored.firstIssues };
  }
  return { date, state: 'missing' as const };
}

export async function acknowledgeCashClosureNotice(workspaceId: string, date: string, now: Date) {
  const ref = verificationRef(workspaceId, date);
  return financialDbAdmin.runTransaction(async transaction => {
    const stored = (await transaction.get(ref)).data();
    if (stored?.date !== date || !['healthy', 'pending'].includes(stored.state)) return { date, state: 'missing' as const };
    if (stored.state === 'pending' && !stored.deliveryAcceptedAt) {
      transaction.update(ref, { deliveryAcceptedAt: now.toISOString() });
    }
    return { date, state: 'acknowledged' as const };
  });
}

export async function verifyCashClosureDay(workspaceId: string, date: string, now: Date) {
  const documents = await listCashClosureKioskDocuments({ workspaceId, maxDocuments: DAILY_CONFERENCE_LIMITS.units });
  const units = documents.map(doc => ({
    id: doc.id,
    name: typeof doc.get('name') === 'string' ? String(doc.get('name')).trim().slice(0, 100) || doc.id : doc.id,
    configured: typeof doc.get('pdvFilialId') === 'string' && /^\d+$/.test(doc.get('pdvFilialId')),
  }));
  const stateRefs = [DISCOVERY_KIOSK_ID, ...units.map(unit => unit.id)]
    .map(kioskId => cashSyncUnitRef({ workspaceId, kioskId, date }));
  const ref = verificationRef(workspaceId, date);
  return financialDbAdmin.runTransaction(async transaction => {
    const [previous, ...checkpoints] = await transaction.getAll(ref, ...stateRefs);
    const assessed = assessCashClosureDay(units, checkpoints.map(checkpoint => checkpoint.data()), now);
    if (assessed.state === 'waiting') return { date, state: 'waiting' as const };
    // Keep the first pending payload stable across retries with the same email key.
    const firstIssues = previous.get('firstIssues') as { unit: string; code: string }[] | undefined;
    const issues = assessed.state === 'pending' ? firstIssues ?? assessed.issues : null;
    const checkedAt = now.toISOString();
    const firstPendingAt = previous.get('firstPendingAt') as string | undefined;
    const timestamp = assessed.state === 'pending' ? firstPendingAt ?? checkedAt : checkedAt;
    transaction.set(ref, {
      date, workspaceId, type: 'cash_closure_final_check', state: assessed.state, checkedAt,
      ...(assessed.state === 'pending' && { firstPendingAt: timestamp, firstIssues: issues }),
    }, { merge: true });
    return { date, state: assessed.state, checkedAt: timestamp, issues, deliveryConfirmed: !!previous.get('deliveryAcceptedAt') };
  });
}
