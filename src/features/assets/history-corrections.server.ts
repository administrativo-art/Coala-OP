import 'server-only';
import { createHash } from 'node:crypto';
import { FieldPath } from 'firebase-admin/firestore';
import { dbAdmin } from '@/lib/firebase-admin';
import { AppError } from '@/lib/observability/app-error';
import { HISTORY_TARGETS, correctionTargetSchema, historyCorrectionInputSchema, historyIdSchema } from './history-details';
import type { z } from 'zod';
import type { AssetHistoryCorrection } from './history-pagination';
import type { HistoryScope } from './history-maintenance';

export type CorrectionTarget = z.infer<typeof correctionTargetSchema>;
export function correctionTargetKey(target: CorrectionTarget) { return `${target.source}:${target.id}`; }

export function assertHistoryTarget(scope: HistoryScope, target: CorrectionTarget, data: Record<string, unknown> | undefined) {
  const definition = HISTORY_TARGETS[target.source];
  if (!data || data.workspaceId !== scope.workspaceId || data.workspace_id != null && data.workspace_id !== scope.workspaceId
    || data[definition.assetField] !== scope.assetId) {
    throw new AppError({ code: 'ASSET_HISTORY_TARGET_INVALID', kind: 'NOT_FOUND', safeMessage: 'Registro original indisponível para este patrimônio.' });
  }
}

export function historyTargetReference(target: CorrectionTarget) {
  return dbAdmin.collection(HISTORY_TARGETS[target.source].collection).doc(target.id);
}

export async function listHistoryCorrections(scope: HistoryScope, target: CorrectionTarget, limit = 3, cursor?: string | null) {
  const targetKey = correctionTargetKey(target);
  let query = dbAdmin.collection('assetHistoryCorrections')
    .where('workspaceId', '==', scope.workspaceId).where('assetId', '==', scope.assetId)
    .where('targetKey', '==', targetKey).orderBy('createdAt', 'desc').orderBy(FieldPath.documentId(), 'desc');
  if (cursor) {
    try {
      const value = JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
      if (value.targetKey !== targetKey || value.assetId !== scope.assetId || value.workspaceId !== scope.workspaceId
        || typeof value.at !== 'string' || !Number.isFinite(Date.parse(value.at)) || !historyIdSchema.safeParse(value.id).success) throw new Error();
      query = query.startAfter(value.at, value.id);
    } catch {
      throw new AppError({ code: 'ASSET_CORRECTION_CURSOR_INVALID', kind: 'VALIDATION', safeMessage: 'Página de retificações inválida.' });
    }
  }
  const snapshot = await query.limit(limit + 1).get();
  const page = snapshot.docs.slice(0, limit);
  const last = page.at(-1);
  const items: AssetHistoryCorrection[] = page.map(doc => ({
    id: doc.id, createdAt: String(doc.get('createdAt')), correction: String(doc.get('correction')),
    reason: String(doc.get('reason')), actorLabel: String(doc.get('actor.nameSnapshot') ?? 'Usuário'),
  }));
  return { items, nextCursor: snapshot.size > limit && last
    ? Buffer.from(JSON.stringify({ ...scope, targetKey, at: last.get('createdAt'), id: last.id })).toString('base64url') : null };
}

export async function recordHistoryCorrection(
  scope: HistoryScope,
  input: z.infer<typeof historyCorrectionInputSchema>,
  actor: { userId: string; nameSnapshot: string },
) {
  const fingerprint = createHash('sha256').update(JSON.stringify({ target: input.target, correction: input.correction, reason: input.reason })).digest('hex');
  const id = createHash('sha256').update(JSON.stringify([scope.workspaceId, scope.assetId, actor.userId, input.idempotencyKey])).digest('hex');
  const correction = dbAdmin.collection('assetHistoryCorrections').doc(id);
  const target = historyTargetReference(input.target);
  const asset = dbAdmin.collection('assets').doc(scope.assetId);
  await dbAdmin.runTransaction(async tx => {
    const [assetSnapshot, original, previous] = await Promise.all([tx.get(asset), tx.get(target), tx.get(correction)]);
    if (!assetSnapshot.exists || assetSnapshot.get('workspaceId') !== scope.workspaceId) {
      throw new AppError({ code: 'ASSET_CORRECTION_SCOPE', kind: 'AUTHORIZATION' });
    }
    assertHistoryTarget(scope, input.target, original.data());
    if (previous.exists) {
      if (previous.get('fingerprint') !== fingerprint) throw new AppError({ code: 'ASSET_CORRECTION_CONFLICT', kind: 'CONFLICT', safeMessage: 'Esta solicitação já foi usada para outra retificação.' });
      return;
    }
    tx.create(correction, {
      ...scope, targetSource: input.target.source, targetId: input.target.id, targetKey: correctionTargetKey(input.target),
      correction: input.correction, reason: input.reason, createdAt: new Date().toISOString(), fingerprint,
      actor: { ...actor, namespace: 'main.users' },
    });
  });
  return { id };
}
