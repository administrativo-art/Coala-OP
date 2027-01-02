import 'server-only';

import { financialDbAdmin } from '@/lib/firebase-financial-admin';
import { adminApp } from '@/lib/firebase-admin';
import { DAILY_CONFERENCE_LIMITS } from './daily-conference.server';
import { cashSyncUnitRef, DISCOVERY_KIOSK_ID } from './daily-sync-attempts.server';
import { assessCashClosureDay, cashClosureWatchNeedsAlert, completeCashClosureNotice, type CashClosureMonitorMode } from './final-alert';
import { listCashClosureKioskDocuments } from './kiosks.server';

function verificationRef(workspaceId: string, date: string) {
  return financialDbAdmin.collection('cashClosureJobRuns').doc(`final-check-${workspaceId}-${date}`);
}

async function readCashClosureVerification(workspaceId: string, date: string) {
  const stored = (await verificationRef(workspaceId, date).get()).data();
  if (!cashClosureWatchNeedsAlert(stored, date)) return { date, state: 'verified' as const };
  if (stored?.date === date && stored.state === 'pending' && stored.firstIssues?.length
    && Number.isFinite(Date.parse(stored.firstPendingAt))) {
    return { date, state: 'delivery_pending' as const, checkedAt: stored.firstPendingAt, issues: stored.firstIssues };
  }
  return { date, state: 'missing' as const };
}

async function acknowledgeCashClosureNotice(workspaceId: string, date: string, now: Date) {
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

async function verifyCashClosureDay(workspaceId: string, date: string, now: Date) {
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


const issueLabels: Record<string, string> = {
  DISCOVERY_MISSING: 'descoberta de unidades não comprovada',
  COALA_CATALOG_UNAVAILABLE: 'catálogo do PDV indisponível',
  COALA_NO_ELIGIBLE_UNITS: 'nenhuma unidade elegível encontrada',
  COALA_UNIT_UNCONFIGURED: 'unidade sem vínculo configurado no PDV',
  CLOSURE_PENDING: 'fechamento ainda pendente',
  ATTEMPT_LEASE_EXPIRED: 'última tentativa interrompida após o prazo',
  REGISTER_OPEN: 'PDV ainda indica caixa aberto',
  OFFICIAL_CONFERENCE_MISSING: 'conferência oficial ausente',
  PDV_UNAVAILABLE: 'PDV indisponível',
  SOURCE_INCOMPLETE: 'dados de origem incompletos',
  PERSISTED_IMPORT_INCOMPLETE: 'importação incompleta',
  COALA_APP_BRIDGE_PENDING: 'vínculo de origem ainda não comprovado',
};

async function sendPendingAlert(date: string, checkedAt: string, issues: Array<{ unit: string; code: string }>) {
  const key = process.env.RESEND_API_KEY;
  if (process.env.NODE_ENV !== 'production' || process.env.FIRESTORE_EMULATOR_HOST
    || adminApp.options.projectId !== 'smart-converter-752gf' || !key) {
    throw new Error('Canal de avisos de fechamento indisponível.');
  }
  const time = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Belem', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).format(new Date(checkedAt));
  const detail = [`A verificação das ${time} de Belém encontrou pendências após a última recuperação.`,
    ...issues.map(issue => `${issue.unit} — ${issueLabels[issue.code] ?? 'pendência na sincronização'}.`)].join('\n');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', signal: AbortSignal.timeout(15_000),
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'Idempotency-Key': `coala-cash-closure-verify-${date}` },
    body: JSON.stringify({
      from: 'Coala One <relatorios@coalashakes.com>', to: ['administrativo@coalashakes.com'],
      subject: 'Coala One • Fechamento do caixa pendente',
      text: `Fechamento de ${date}.\n${detail}\nResponsável: Financeiro Coala.\nConsulte https://op.coalashakes.com/dashboard/financial/cash-closures`,
    }),
  });
  if (!response.ok) throw new Error(`Provedor do aviso de caixa respondeu HTTP ${response.status}.`);
}

export async function runCashClosureFinalCheck(workspaceId: string, date: string, mode: CashClosureMonitorMode, now: Date) {
  const result = mode === 'verify' ? await verifyCashClosureDay(workspaceId, date, now)
    : await readCashClosureVerification(workspaceId, date);
  const needsDelivery = result.state === 'delivery_pending' || (result.state === 'pending' && !result.deliveryConfirmed);
  if (needsDelivery) {
    const { checkedAt, issues } = result;
    if (!issues?.length) throw new Error('Pendência de caixa sem diagnóstico.');
    await completeCashClosureNotice(() => sendPendingAlert(date, checkedAt, issues), async () => {
      const receipt = await acknowledgeCashClosureNotice(workspaceId, date, new Date());
      if (receipt.state !== 'acknowledged') throw new Error('Aceite do aviso de caixa sem verificação correspondente.');
    });
  }
  return { date, state: result.state === 'delivery_pending' ? 'verified' : result.state };
}
