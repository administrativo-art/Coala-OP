import 'server-only';

import { createHash } from 'node:crypto';
import { FieldPath, type Firestore } from 'firebase-admin/firestore';

import { assertOrganizationAccess } from '@/features/dp/time-adjustments/organization-access.server';
import type { ClosureOrganizationKey } from '@/features/dp/time-adjustments/closure-organization';
import type { ServerUserContext } from '@/lib/auth-server';
import { contactsFromDocuments, resolveCompanyProcessContact } from '@/lib/company/company-process-contact.server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { AppError } from '@/lib/observability/app-error';
import { payrollContactOptionsSchema, payrollContactQuerySchema, savePayrollContactSchema } from './model';
import { assertPayrollCyclePermission } from './service.server';
import { payrollSemanticHash } from './semantic-hash';

type Dependencies = { mainDb: Firestore; hrDb: Firestore; now: () => Date;
  resolveContact: typeof resolveCompanyProcessContact };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, now: () => new Date(), resolveContact: resolveCompanyProcessContact };
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
export const payrollContactId = (workspaceId: string, organizationKey: string) => hash(`${workspaceId}:${organizationKey}`);
const fail = (code: string, message: string, kind: 'CONFLICT' | 'DATA_INTEGRITY' = 'CONFLICT') =>
  new AppError({ code, kind, safeMessage: message });

export async function readPayrollContact(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollContactQuerySchema.parse(raw), deps = { ...defaults, ...injected };
  assertPayrollCyclePermission(actor, 'view');
  await assertOrganizationAccess(actor, deps.mainDb, input.organizationKey as ClosureOrganizationKey);
  const snapshot = await deps.hrDb.collection('dp_payrollContacts').doc(payrollContactId(actor.workspace_id, input.organizationKey)).get();
  if (!snapshot.exists || snapshot.get('workspaceId') !== actor.workspace_id) return null;
  const accountantEntityId = snapshot.get('accountantEntityId') as string;
  const recipient = await deps.resolveContact('payroll', { entityId: accountantEntityId });
  return { organizationKey: input.organizationKey, accountantEntityId, version: snapshot.get('version') as number,
    responseReminderHours: snapshot.get('responseReminderHours') ?? null,
    recipient: recipient?.entityId === accountantEntityId
      ? { companyName: recipient.companyName, department: recipient.department, email: recipient.email } : null };
}

/** Minimal selectable company contacts; post-filtering may yield an empty page with a continuation. */
export async function listPayrollContactOptions(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = payrollContactOptionsSchema.parse(raw), deps = { ...defaults, ...injected };
  assertPayrollCyclePermission(actor, 'manageContacts');
  await assertOrganizationAccess(actor, deps.mainDb, input.organizationKey as ClosureOrganizationKey);
  let lastId: string | null = null;
  if (input.cursor) {
    try {
      const parsed = JSON.parse(Buffer.from(input.cursor, 'base64url').toString('utf8')) as Record<string, unknown>;
      if (parsed.v !== 1 || parsed.workspaceId !== actor.workspace_id || parsed.organizationKey !== input.organizationKey
        || typeof parsed.lastId !== 'string' || !/^[A-Za-z0-9_-]{1,128}$/.test(parsed.lastId)) throw new Error();
      lastId = parsed.lastId;
    } catch { throw fail('DP_PAYROLL_CONTACT_CURSOR_INVALID', 'Atualize a lista de contatos.'); }
  }
  let query = deps.mainDb.collection('entities').where('departmentEmailPurposes', 'array-contains', 'payroll').orderBy(FieldPath.documentId());
  if (lastId) query = query.startAfter(lastId);
  const page = await query.limit(input.limit + 1).get();
  const examined = page.docs.slice(0, input.limit);
  const options = examined.flatMap((document) => {
    if (document.get('workspaceId') && document.get('workspaceId') !== actor.workspace_id) return [];
    if (document.get('type') === 'pessoa_fisica' || document.get('status') === 'inactive'
      || String(document.get('cnpj') ?? document.get('document') ?? '').replace(/\D/g, '').length !== 14) return [];
    const contacts = contactsFromDocuments([document], 'payroll');
    return contacts.length === 1 ? [{ id: document.id, companyName: contacts[0].companyName,
      department: contacts[0].department, email: contacts[0].email }] : [];
  });
  const nextCursor = page.docs.length > input.limit && examined.length
    ? Buffer.from(JSON.stringify({ v: 1, workspaceId: actor.workspace_id, organizationKey: input.organizationKey,
      lastId: examined.at(-1)!.id })).toString('base64url') : null;
  return { options, nextCursor };
}

export async function savePayrollContact(actor: ServerUserContext, raw: unknown, injected: Partial<Dependencies> = {}) {
  const input = savePayrollContactSchema.parse(raw), deps = { ...defaults, ...injected };
  assertPayrollCyclePermission(actor, 'manageContacts');
  await assertOrganizationAccess(actor, deps.mainDb, input.organizationKey as ClosureOrganizationKey);
  const entity = await deps.mainDb.collection('entities').doc(input.accountantEntityId).get();
  if (!entity.exists || entity.get('status') === 'inactive' || entity.get('type') === 'pessoa_fisica'
    || String(entity.get('cnpj') ?? entity.get('document') ?? '').replace(/\D/g, '').length !== 14) {
    throw fail('DP_PAYROLL_ACCOUNTANT_ENTITY_INVALID', 'Configure uma entidade contábil PJ ativa com CNPJ.', 'DATA_INTEGRITY');
  }
  const contact = await deps.resolveContact('payroll', { entityId: input.accountantEntityId });
  if (!contact || contact.entityId !== input.accountantEntityId || !contact.email) {
    throw fail('DP_PAYROLL_ACCOUNTANT_EMAIL_MISSING', 'Configure um único e-mail de folha na entidade contábil.');
  }
  const id = payrollContactId(actor.workspace_id, input.organizationKey);
  const ref = deps.hrDb.collection('dp_payrollContacts').doc(id);
  const operationHash = payrollSemanticHash({ actorUid: actor.decoded.uid, ...input });
  return deps.hrDb.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    if (current.exists && current.get('operationId') === input.operationId) {
      if (current.get('operationHash') !== operationHash) throw fail('DP_PAYROLL_CONTACT_REPLAY_CONFLICT', 'A operação foi reutilizada com outro contato.');
      return { organizationKey: input.organizationKey, accountantEntityId: input.accountantEntityId,
        responseReminderHours: current.get('responseReminderHours') ?? null, version: current.get('version') as number };
    }
    const version = Number(current.get('version') ?? 0);
    if (version !== input.expectedVersion) throw fail('DP_PAYROLL_CONTACT_VERSION_CONFLICT', 'O contato foi alterado. Atualize a tela.');
    const next = version + 1, at = deps.now().toISOString();
    const responseReminderHours = input.responseReminderHours === undefined ? current.get('responseReminderHours') ?? null : input.responseReminderHours;
    tx.set(ref, { workspaceId: actor.workspace_id, organizationKey: input.organizationKey, responseReminderHours,
      accountantEntityId: input.accountantEntityId, version: next, updatedAt: at, updatedBy: actor.decoded.uid,
      actorKeys: [...new Set([...(current.get('actorKeys') ?? []), `main.users:${actor.decoded.uid}`])],
      operationId: input.operationId, operationHash });
    tx.create(deps.hrDb.collection('dp_payrollContactEvents').doc(`${id}_${next}`), { workspaceId: actor.workspace_id,
      contactId: id, organizationKey: input.organizationKey, accountantEntityId: input.accountantEntityId,
      responseReminderHours,
      version: next, actorUid: actor.decoded.uid, actorKeys: [`main.users:${actor.decoded.uid}`], at });
    return { organizationKey: input.organizationKey, accountantEntityId: input.accountantEntityId,
      responseReminderHours, version: next };
  });
}
