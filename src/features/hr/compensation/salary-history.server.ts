import { createHash } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { FieldPath, FieldValue, type Firestore, type DocumentSnapshot } from 'firebase-admin/firestore';
import { z } from 'zod';
import { AppError } from '@/lib/observability/app-error';
import { salaryBaseFunctionId, salaryFromRange } from './job-function-salary';
import { businessDate, civilDateSchema, salaryAdjustmentSchema, salaryIdSchema, salarySnapshot, type SalaryAdjustmentInput, type SalaryHistoryEvent, type SalaryHistoryPage, type SalarySnapshot } from './salary-history';

export const SALARY_HISTORY_PAGE_SIZE = 20;
const MAX_DEPENDENTS = 50;
export function salaryError(message: string, conflict = false): never {
  throw new AppError({ code: conflict ? 'SALARY_HISTORY_CONFLICT' : 'SALARY_HISTORY_INVALID', kind: conflict ? 'CONFLICT' : 'VALIDATION', safeMessage: message, reportable: false });
}
export function parseSalaryValue<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) return salaryError('Revise os dados informados para o histórico de remuneração.');
  return result.data;
}
export function assertSalaryWorkspace(data: Record<string, unknown>, workspaceId: string) {
  if (data.workspaceId ? data.workspaceId !== workspaceId : workspaceId !== 'coala') {
    throw new AppError({ code: 'SALARY_HISTORY_SCOPE_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Função fora do workspace autorizado.', reportable: false });
  }
}
function digest(value: unknown) { return createHash('sha256').update(JSON.stringify(value)).digest('hex'); }
export function salaryEventId(workspaceId: string, functionId: string, operationId: string) { return digest([workspaceId, functionId, operationId]); }
function readEvent(doc: DocumentSnapshot): SalaryHistoryEvent { return { ...doc.data(), id: doc.id } as SalaryHistoryEvent; }
const cursorSchema = z.object({ workspaceId: z.string(), functionId: salaryIdSchema, effectiveFrom: civilDateSchema, recordedAt: z.string().datetime(), id: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
export const salaryHistoryQuerySchema = z.object({ cursor: z.string().max(1200).optional(), functionId: salaryIdSchema.optional() }).strict();
function historyQuery(db: Firestore, workspaceId: string, functionId: string) {
  return db.collection('jobFunctionSalaryHistory').where('workspaceId', '==', workspaceId).where('functionId', '==', functionId)
    .orderBy('effectiveFrom', 'desc').orderBy('recordedAt', 'desc').orderBy(FieldPath.documentId(), 'desc');
}
export async function readSalaryHistory(db: Firestore, workspaceId: string, functionId: string, cursor?: string): Promise<SalaryHistoryPage> {
  let query = historyQuery(db, workspaceId, functionId);
  if (cursor) {
    let position: z.infer<typeof cursorSchema>;
    try { position = cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'))); }
    catch { return salaryError('Página inválida. Reabra o histórico.'); }
    if (position.workspaceId !== workspaceId || position.functionId !== functionId) return salaryError('Página de outra função.');
    query = query.startAfter(position.effectiveFrom, position.recordedAt, position.id);
  }
  const snap = await query.limit(SALARY_HISTORY_PAGE_SIZE + 1).get();
  const entries = snap.docs.slice(0, SALARY_HISTORY_PAGE_SIZE).map(readEvent);
  const last = entries.at(-1);
  return {
    entries,
    nextCursor: snap.size > SALARY_HISTORY_PAGE_SIZE && last
      ? Buffer.from(JSON.stringify({ workspaceId, functionId, effectiveFrom: last.effectiveFrom, recordedAt: last.recordedAt, id: last.id })).toString('base64url') : null,
  };
}
function safeSnapshot(fn: Record<string, unknown>, base?: Record<string, unknown> | null): SalarySnapshot {
  try { return salarySnapshot(fn, base); } catch { return salaryError('Confira a moeda, o salário fixo da base e a regra percentual antes do reajuste.'); }
}
export function salaryConfigurationChanged(current: Record<string, unknown>, patch: Record<string, unknown>) {
  const keys = ['salaryRange', 'salaryCalculation'];
  if ((current.salaryCalculation as { type?: string } | undefined)?.type !== 'base_plus_percentage'
    && salaryFromRange({ salaryRange: current.salaryRange }) == null) keys.push('publicSalaryRange');
  return keys.some(key => key in patch && !isDeepStrictEqual(current[key] ?? null, patch[key] ?? null));
}

export async function adjustFunctionSalary(db: Firestore, context: { workspaceId: string; actorUserId: string; actorName: string }, functionId: string, rawInput: SalaryAdjustmentInput) {
  const input = salaryAdjustmentSchema.parse(rawInput);
  salaryIdSchema.parse(functionId);
  if (input.effectiveFrom > businessDate()) return salaryError('A vigência não pode ser futura. Registre quando o reajuste entrar em vigor.');
  const fingerprint = digest(input);
  const ref = db.collection('jobFunctions').doc(functionId);
  const eventRef = db.collection('jobFunctionSalaryHistory').doc(salaryEventId(context.workspaceId, functionId, input.operationId));
  return db.runTransaction(async tx => {
    const [currentDoc, previousEvent] = await tx.getAll(ref, eventRef);
    if (previousEvent.exists) {
      const event = readEvent(previousEvent);
      if (event.fingerprint !== fingerprint || event.actorUserId !== context.actorUserId) return salaryError('Identificador de operação já utilizado com outros dados.', true);
      return { event, unchanged: true };
    }
    if (!currentDoc.exists) return salaryError('Função não encontrada.');
    const current = currentDoc.data()!;
    assertSalaryWorkspace(current, context.workspaceId);
    if (current.isActive === false) return salaryError('Ative a função antes de registrar sua remuneração.');
    if (current.updatedAt !== input.expectedUpdatedAt) return salaryError('A função mudou. Recarregue os dados antes de registrar o reajuste.', true);
    const next = { ...current };
    if (input.configuration.type === 'fixed') {
      next.salaryRange = { ...(current.salaryRange ?? {}), min: input.configuration.amount, max: input.configuration.amount, currency: 'BRL' };
      delete next.salaryCalculation;
    } else {
      if (input.configuration.baseFunctionId === functionId) return salaryError('Uma função não pode ser a própria base.');
      next.salaryCalculation = { ...input.configuration };
      delete next.salaryRange;
    }
    const baseIds = [...new Set([salaryBaseFunctionId(current), salaryBaseFunctionId(next)].filter((id): id is string => Boolean(id)))];
    const baseDocs = baseIds.length ? await tx.getAll(...baseIds.map(id => db.collection('jobFunctions').doc(id))) : [];
    for (const doc of baseDocs) {
      if (!doc.exists || doc.get('isActive') === false) return salaryError('Função-base inexistente ou inativa.');
      assertSalaryWorkspace(doc.data()!, context.workspaceId);
    }
    const bases = new Map(baseDocs.map(doc => [doc.id, doc.data()!]));
    const before = safeSnapshot(current, bases.get(salaryBaseFunctionId(current) ?? ''));
    const after = safeSnapshot(next, bases.get(salaryBaseFunctionId(next) ?? ''));
    if (JSON.stringify(before) === JSON.stringify(after)) return salaryError('O valor e a regra são iguais aos atuais.');
    const dependentsSnap = await tx.get(db.collection('jobFunctions').where('salaryCalculation.baseFunctionId', '==', functionId).limit(MAX_DEPENDENTS + 1));
    if (dependentsSnap.size > MAX_DEPENDENTS) return salaryError('Há funções dependentes demais para este reajuste. Solicite revisão do catálogo.');
    const dependents = dependentsSnap.docs;
    if (dependents.length && input.configuration.type !== 'fixed') return salaryError('Uma função usada como base precisa manter salário fixo.');
    const changes = [{ doc: currentDoc, before, after }, ...dependents.map(doc => {
      assertSalaryWorkspace(doc.data(), context.workspaceId);
      return { doc, before: safeSnapshot(doc.data(), current), after: safeSnapshot(doc.data(), next) };
    })];
    // All reads precede every write. The latest event prevents a backdated edit from replacing a later value.
    for (const change of changes) {
      const latest = await tx.get(historyQuery(db, context.workspaceId, change.doc.id).limit(1));
      if (!latest.empty && latest.docs[0].get('effectiveFrom') > input.effectiveFrom) return salaryError('Já existe reajuste com vigência posterior. Confira o histórico antes de corrigir.', true);
    }
    const now = new Date().toISOString();
    let primaryEvent: SalaryHistoryEvent | null = null;
    for (const change of changes) {
      const id = salaryEventId(context.workspaceId, change.doc.id, input.operationId);
      const event: SalaryHistoryEvent = {
        id, schemaVersion: 1, workspaceId: context.workspaceId, functionId: change.doc.id, functionName: String(change.doc.get('name') ?? ''),
        before: change.before, after: change.after, effectiveFrom: input.effectiveFrom,
        occurredAt: now, recordedAt: now, reason: input.reason, sourceLabel: input.sourceLabel,
        actorNamespace: 'main.users', actorUserId: context.actorUserId, actorName: context.actorName,
        operationId: input.operationId, fingerprint, triggerFunctionId: change.doc.id === functionId ? null : functionId,
      };
      tx.create(db.collection('jobFunctionSalaryHistory').doc(id), event);
      if (change.doc.id === functionId) primaryEvent = event;
    }
    if (input.configuration.type === 'fixed') {
      tx.update(ref, { salaryRange: next.salaryRange, salaryCalculation: FieldValue.delete(), workspaceId: context.workspaceId, updatedBy: context.actorUserId, updatedAt: now });
    } else {
      tx.update(ref, { salaryCalculation: next.salaryCalculation, salaryRange: FieldValue.delete(), workspaceId: context.workspaceId, updatedBy: context.actorUserId, updatedAt: now });
    }
    return { event: primaryEvent!, unchanged: false, affectedFunctions: changes.length };
  });
}
