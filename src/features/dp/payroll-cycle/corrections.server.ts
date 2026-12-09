import 'server-only';

import { createHash } from 'node:crypto';
import type { Firestore } from 'firebase-admin/firestore';
import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import { competenceDocument } from '@/features/dp/time-adjustments/organization-closure.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { resolveCompanyProcessContact } from '@/lib/company/company-process-contact.server';
import { sendEmail } from '@/lib/email/resend';
import { AppError } from '@/lib/observability/app-error';
import { payrollContactId } from './contact.server';
import { sendStatementCorrectionsSchema, type RegionalPayrollCycle } from './model';
import { assertPayrollCyclePermission } from './service.server';
import { assertPayrollExternalProvider } from './demo-external-guard';
import { payrollSemanticHash } from './semantic-hash';
import { payrollCorrectionReferences } from './thread';

const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const fail = (code: string, message: string) => new AppError({ code, kind: 'CONFLICT', safeMessage: message });
const MAX_RETRY_MS = 23 * 60 * 60_000;
type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date;
  send: typeof sendEmail; resolveContact: typeof resolveCompanyProcessContact };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(),
  send: async (...args) => { assertPayrollExternalProvider('resend'); return sendEmail(...args); },
  resolveContact: resolveCompanyProcessContact };
const html = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>');

/** Explicit human action; one outbox per statement version, same accountant thread. */
export async function sendStatementCorrections(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = sendStatementCorrectionsSchema.parse(raw), deps = { ...defaults, ...injected };
  assertPayrollCyclePermission(actor, 'sendCorrections');
  if (new Set(input.entryIds).size !== input.entryIds.length) throw fail('DP_PAYROLL_CORRECTIONS_DUPLICATE', 'Itens repetidos na solicitação.');
  const cycleRef = deps.hrDb.collection('dp_payrollCycles').doc(input.cycleId), snapshot = await cycleRef.get();
  const cycle = snapshot.data() as RegionalPayrollCycle & { latestStatementVersionId?: string; sendState?: { inboundRecipient: string; recipientHash: string } } | undefined;
  if (!cycle || cycle.workspaceId !== actor.workspace_id) throw fail('DP_PAYROLL_CYCLE_MISSING', 'Ciclo não encontrado.');
  await assertOrganizationAccess(actor, deps.mainDb, cycle.organizationKey as ClosureOrganizationKey, cycle.unitIds);
  const closure = await competenceDocument(deps.hrDb, cycle.workspaceId, cycle.competence).get();
  const entry = (closure.get('organizations') as Record<string, { status: string; version: number; manifestHash: string }> | undefined)?.[cycle.organizationKey];
  if (entry?.status !== 'closed' || entry.version !== cycle.closureVersion || entry.manifestHash !== cycle.closureManifestHash) {
    throw fail('DP_PAYROLL_CLOSURE_STALE', 'O fechamento da regional mudou.');
  }
  const versionId = cycle.latestStatementVersionId;
  if (!versionId) throw fail('DP_PAYROLL_STATEMENT_MISSING', 'Extrato não encontrado.');
  const versionRef = deps.hrDb.collection('dp_payrollStatementVersions').doc(versionId), version = await versionRef.get();
  if (version.get('version') !== input.version || version.get('statementHash') !== input.statementHash
    || version.get('status') !== 'awaiting_review' || !version.get('threadMessageId')) {
    throw fail('DP_PAYROLL_CORRECTIONS_SOURCE_INVALID', 'Extrato ou identificador da conversa indisponível.');
  }
  const selected = await deps.hrDb.getAll(...input.entryIds.map((id) => deps.hrDb.collection('dp_payrollStatementEntries').doc(id)));
  if (selected.some((doc) => !doc.exists || doc.get('versionId') !== versionId || !Array.isArray(doc.get('findings'))
    || !(doc.get('findings') as unknown[]).length)) throw fail('DP_PAYROLL_CORRECTIONS_FINDING_INVALID', 'Itens de conferência inválidos.');
  const configured = await deps.hrDb.collection('dp_payrollContacts').doc(payrollContactId(cycle.workspaceId, cycle.organizationKey)).get();
  const contact = configured.exists ? await deps.resolveContact('payroll', { entityId: configured.get('accountantEntityId') }) : null;
  if (!contact || hash(contact.email.toLowerCase()) !== cycle.sendState?.recipientHash) {
    throw fail('DP_PAYROLL_CONTACT_CHANGED', 'O contato contábil mudou; reconcilie a conversa antes de enviar.');
  }
  const operationHash = payrollSemanticHash({ ...input, actorUid: actor.decoded.uid, versionId,
    analysisHashes: selected.map((doc) => doc.get('analysisHash')), recipient: contact.email.toLowerCase() });
  const outboxRef = deps.hrDb.collection('dp_payrollCorrectionOutbox').doc(`${cycle.id}_${input.version}`);
  const outbox = await deps.hrDb.runTransaction(async (tx) => {
    const [freshCycle, freshVersion, existing] = await Promise.all([tx.get(cycleRef), tx.get(versionRef), tx.get(outboxRef)]);
    if (existing.exists) {
      if (existing.get('operationId') !== input.operationId || existing.get('operationHash') !== operationHash) {
        throw fail('DP_PAYROLL_CORRECTIONS_CONFLICT', 'Já existe envio de ajustes para esta versão.');
      }
      return existing.data() as { status: string; startedAt: string; providerId?: string };
    }
    if (freshCycle.get('revision') !== input.expectedRevision || freshCycle.get('status') !== 'statement_review'
      || freshCycle.get('latestStatementVersionId') !== versionId || freshVersion.get('status') !== 'awaiting_review') {
      throw fail('DP_PAYROLL_CYCLE_VERSION_CONFLICT', 'O ciclo mudou. Atualize a tela.');
    }
    const state = { workspaceId: cycle.workspaceId, cycleId: cycle.id, versionId, statementHash: input.statementHash,
      version: input.version, status: 'reserved', operationId: input.operationId, operationHash,
      actorUid: actor.decoded.uid, actorKeys: [`main.users:${actor.decoded.uid}`], entryIds: input.entryIds,
      subjectKeys: cycle.subjectKeys, recipientHash: cycle.sendState!.recipientHash, message: input.message,
      startedAt: deps.now().toISOString(), providerId: null, idempotencyKey: `payroll_correction_${cycle.id}_${input.version}` };
    tx.create(outboxRef, state);
    tx.update(cycleRef, { status: 'preparing_correction', revision: input.expectedRevision + 1, updatedAt: deps.now().toISOString() });
    return state;
  });
  if (outbox.providerId) return { status: 'awaiting_statement' as const, providerId: outbox.providerId, replayed: true };
  if (deps.now().getTime() - Date.parse(outbox.startedAt) > MAX_RETRY_MS) {
    throw fail('DP_PAYROLL_CORRECTIONS_UNCERTAIN_EXPIRED', 'Envio incerto fora da janela do provedor; reconcilie antes de tentar novamente.');
  }
  try {
    const sent = await deps.send({ to: contact.email, subject: `Re: Fechamento regional ${cycle.competence}`,
      html: `<p>Revisão humana do extrato v${input.version}:</p><p>${html(input.message)}</p>`,
      text: input.message, replyTo: cycle.sendState!.inboundRecipient,
      thread: { inReplyTo: String(version.get('threadMessageId')),
        references: payrollCorrectionReferences(version.get('authenticatedSentMessageId'),
          version.get('threadReferences'), String(version.get('threadMessageId'))) },
      idempotencyKey: `payroll_correction_${cycle.id}_${input.version}` });
    await deps.hrDb.runTransaction(async (tx) => {
      const [freshCycle, freshOutbox] = await Promise.all([tx.get(cycleRef), tx.get(outboxRef)]);
      if (freshOutbox.get('operationHash') !== operationHash || freshCycle.get('status') !== 'preparing_correction') {
        throw fail('DP_PAYROLL_CORRECTIONS_CONFLICT', 'O envio mudou durante a confirmação.');
      }
      const revision = Number(freshCycle.get('revision')) + 1, at = deps.now().toISOString();
      tx.update(outboxRef, { status: 'sent', providerId: sent.id, sentAt: at });
      const reminderHours = configured.get('responseReminderHours');
      tx.update(cycleRef, { status: 'awaiting_statement', micro: 'awaiting_statement', revision,
        responseReminderRequestId: input.operationId, responseReminderRecipientUid: actor.decoded.uid,
        responseReminderContactVersion: configured.get('version'), responseReminderHours: reminderHours ?? null,
        responseReminderDueAt: Number.isInteger(reminderHours)
          ? new Date(Date.parse(at) + reminderHours * 3_600_000).toISOString() : null,
        responseReminderStatus: Number.isInteger(reminderHours) ? 'pending' : 'disabled', updatedAt: at });
      tx.create(deps.hrDb.collection('dp_payrollCycleEvents').doc(`${cycle.id}_${revision}`), {
        workspaceId: cycle.workspaceId, cycleId: cycle.id, versionId, action: 'corrections_sent', revision,
        actorUid: actor.decoded.uid, actorKeys: [`main.users:${actor.decoded.uid}`], at, providerId: sent.id });
    });
    return { status: 'awaiting_statement' as const, providerId: sent.id, replayed: false };
  } catch (cause) {
    await Promise.all([outboxRef.update({ status: 'uncertain', lastError: 'Envio incerto; reconcilie no provedor.' }),
      cycleRef.update({ status: 'correction_uncertain', updatedAt: deps.now().toISOString() })]);
    throw new AppError({ code: 'DP_PAYROLL_CORRECTIONS_UNCERTAIN', kind: 'TRANSIENT_EXTERNAL',
      safeMessage: 'Os ajustes podem ter sido enviados. Reconcilie antes de retentar.', cause });
  }
}
