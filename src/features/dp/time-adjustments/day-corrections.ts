import { z } from 'zod';
import { isCivilDate } from '../employment-reference/resolve';

const id = z.string().regex(/^[A-Za-z0-9_-]{1,180}$/);
const reason = z.string().trim().min(10, 'Escreva ao menos 10 caracteres.').max(1000);
/** Texto da devolução quando o DP não escreve orientação: os alertas do dia já dizem o que conferir (01/12/2026). */
export const DEFAULT_RETURN_REASON = 'O DP devolveu este dia para você conferir os alertas e corrigir ou justificar o que for preciso.';
export const dayCorrectionQuery = z.object({
  month: z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/), employeeUid: id.optional(),
}).strict();
export const dayCorrectionAction = z.discriminatedUnion('action', [
  z.object({ action: z.literal('request'), employeeUid: id, workDate: z.string().refine(isCivilDate),
    reason: reason.optional().transform((value) => value ?? DEFAULT_RETURN_REASON) }).strict(),
  z.object({ action: z.literal('respond'), id, expectedVersion: z.number().int().positive(), reason, adjustmentId: id.optional() }).strict(),
  z.object({ action: z.literal('cancel'), id, expectedVersion: z.number().int().positive(), reason }).strict(),
  z.object({ action: z.literal('accept'), id, expectedVersion: z.number().int().positive(), reason }).strict(),
  z.object({ action: z.literal('return'), id, expectedVersion: z.number().int().positive(), reason }).strict(),
]);
export type DayCorrectionInput = z.infer<typeof dayCorrectionAction>;
export type DayCorrection = {
  id: string; workspaceId: string; employeeUid: string; workDate: string; competence: string;
  unitIds: string[]; status: 'requested' | 'responded' | 'resolved'; version: number;
  reason: string; response: string | null; adjustmentId: string | null;
  actorKeys: string[];
  requestedBy: string; updatedAt: string;
  history: { action: DayCorrectionInput['action']; actorUid: string; reason: string; at: string; adjustmentId: string | null }[];
};

/** Do ajuste, só o que decide a devolução. */
export type CorrectionAdjustment = { id: string; employeeUid: string; workDate: string; scope?: string;
  status: 'in_review' | 'approved' | 'rejected' | 'cancelled'; createdAt: string; decidedAt?: string; decidedBy?: string };

/**
 * Dia devolvido tratado pelo próprio pedido de ajuste (decisão do programador de 03/12/2026): ajuste enviado depois da
 * última devolução vale como resposta; decididos todos, a devolução está encerrada. Sem ajuste, ou só cancelado, nada
 * muda. Devolve o registro como ele fica, ou o mesmo objeto.
 */
export function settleByAdjustments(item: DayCorrection, adjustments: CorrectionAdjustment[]): DayCorrection {
  if (item.status === 'resolved') return item;
  const since = [...item.history].reverse().find((entry) => entry.action === 'request' || entry.action === 'return')?.at;
  if (!since) return item;
  const sent = adjustments.filter((entry) => entry.employeeUid === item.employeeUid && entry.workDate === item.workDate && entry.scope !== 'pilot'
    && entry.status !== 'cancelled' && entry.createdAt >= since).sort((left, right) => left.createdAt.localeCompare(right.createdAt));
  if (!sent.length) return item;
  const waiting = sent.filter((entry) => entry.status === 'in_review').at(-1);
  if (waiting) return { ...item, status: 'responded', adjustmentId: waiting.id };
  const last = [...sent].sort((left, right) => (left.decidedAt ?? '').localeCompare(right.decidedAt ?? '')).at(-1)!;
  if (!last.decidedAt || !last.decidedBy) return item;
  const reason = `Encerrada pelo pedido de ajuste ${last.status === 'approved' ? 'aprovado' : 'recusado'}.`;
  return { ...item, status: 'resolved', adjustmentId: last.id, version: item.version + 1, updatedAt: last.decidedAt,
    actorKeys: [...new Set([...item.actorKeys, 'main.users:' + last.decidedBy])],
    history: [...item.history.slice(-99), { action: 'accept', actorUid: last.decidedBy, reason, at: last.decidedAt, adjustmentId: last.id }] };
}
