import 'server-only';

import { participatesOn } from '@/features/dp/time-config/participation';
import { timeParticipation } from '@/features/dp/time-config/rollout.server';
import { businessToday } from '@/features/dp/rep-p/month-days';
import { readPersonMonthDays } from '@/features/dp/rep-p/time-recording-month.server';
import { readPersonClosure } from '@/features/dp/time-adjustments/closure-lock.server';
import { listDayCorrections } from '@/features/dp/time-adjustments/day-corrections.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { reportSystemError } from '@/lib/observability/reporter';

import { pendingDays, type PendingItem } from './pending-days';

/** Mês atual e os dois anteriores. */
const MONTHS_BACK = 2;

const shiftMonth = (month: string, delta: number) => {
  const [year, number] = month.split('-').map(Number);
  return new Date(Date.UTC(year, number - 1 + delta, 1)).toISOString().slice(0, 7);
};

async function classificationInReview(workspaceId: string, uid: string) {
  const snapshot = await hrDbAdmin.collection('ptrp_markingClassificationRequests').where('workspaceId', '==', workspaceId)
    .where('employeeId', '==', uid).where('status', '==', 'in_review').limit(100).get();
  return new Set(snapshot.docs.map((doc) => String(doc.get('workDate'))));
}

/** Dias com pendência da própria pessoa, mais os que o RH devolveu e ainda esperam resposta, do mais antigo ao mais novo. */
export async function readOwnPendingDays(context: ServerUserContext, now = new Date()): Promise<{ items: PendingItem[] }> {
  const workspaceId = context.workspace_id, uid = context.decoded.uid;
  const hrEmployeeId = typeof context.userDoc.hrEmployeeId === 'string' ? context.userDoc.hrEmployeeId : null;
  const today = businessToday(now);
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Fortaleza', hour: '2-digit', minute: '2-digit', hour12: false }).format(now);
  const nowMinutes = Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3, 5));
  const participation = timeParticipation();
  const classification = await classificationInReview(workspaceId, uid);
  const found = new Map<string, PendingItem>();
  const months = Array.from({ length: MONTHS_BACK + 1 }, (_, index) => shiftMonth(today.slice(0, 7), index - MONTHS_BACK));
  await Promise.all(months.map(async (month) => {
    const view = await readPersonMonthDays({ workspaceId, uid, hrEmployeeId, month, today });
    for (const { day, reasons } of pendingDays({ days: view.monthDays.days, today, nowMinutes, adjustments: view.adjustments,
      classificationInReview: classification, automaticAbsences: view.automaticAbsences })) {
      if (!participatesOn(participation, uid, day.date)) continue;
      // Mês fechado não aceita ajuste nem ausência: só o tipo de batida ainda pode ser pedido, o resto não fica cobrando.
      const closed = (await readPersonClosure({ hrDb: hrDbAdmin, mainDb: dbAdmin }, workspaceId, uid, day.date)).closed;
      const open = closed ? reasons.filter((reason) => reason === 'misclassified') : reasons;
      if (open.length) found.set(day.date, { date: day.date, day, reasons: open, returned: false });
    }
    // Falha só na leitura das devoluções não esconde os erros de batida.
    const corrections = await listDayCorrections(context, month).catch((error) => {
      reportSystemError({ error, source: 'time-review', operation: 'pending-day-corrections', code: 'PENDING_DAY_CORRECTIONS_UNAVAILABLE',
        kind: 'TRANSIENT_EXTERNAL', severity: 'low', isTerminal: false, metadata: { month } });
      return { items: [] };
    });
    for (const correction of corrections.items) {
      if (correction.status !== 'requested') continue;
      const day = view.monthDays.days.find((item) => item.date === correction.workDate) ?? null;
      const existing = found.get(correction.workDate);
      found.set(correction.workDate, { date: correction.workDate, day, reasons: existing?.reasons ?? [], returned: true });
    }
  }));
  return { items: [...found.values()].sort((left, right) => left.date.localeCompare(right.date)) };
}
