import 'server-only';
import { freezeBreakChoices } from './closure-alerts';

/**
 * Fechamento e reabertura de uma organização numa competência. Grava no mesmo documento do fechamento, só a entrada
 * da organização, sem tocar no `status` do topo. Ainda sem rota nem tela: os consumidores da versão fechada
 * precisam entender as partes antes (plano, seção 9).
 */
import { randomUUID } from 'node:crypto';

import { FieldPath, type DocumentReference, type Firestore, type Transaction } from 'firebase-admin/firestore';

import { repPCompetenceFenceRef } from '@/features/dp/rep-p/competence-fence.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';

import { overtimeDecisionRef, type OvertimeDecisionDocument } from '../time-bank/overtime-decision-store.server';
import { assertTimeCoverage } from '@/features/dp/responsibility-coverage/time-access.server';
import { organizationClosureEnabled, overtimeDecisionEnabled, timeParticipation } from '../time-config/rollout.server';
import { assertNoPendingDayCorrections, persistSettledDayCorrections } from './day-corrections.server';
import { assertOrganizationAccess } from './organization-access.server';
import { cancelRequestedPackage, readCancellationIntents } from './closing-package-cancel.server';
import { usesOrganizations } from './closure-view';
import { competenceEnded, competenceRange, diffDigests, itemDigests, pendingOf, sha256, type ClosureChanges, type ClosurePerson } from './closure-core';
import { readPersonAlertSources, type AlertSources } from './closure-alert-check.server';
import { CLOSURES, closureKey } from './closure-lock.server';
import { closureMarksRef } from './closure-marks-store.server';
import type { ClosureOrganizationKey } from './closure-organization';
import { readClosureOrganizations, type ClosureOrganizationResult } from './closure-organization.server';
import { dayMask, maskCovers, monthDates, type ClosureDayMask, type FrozenDays, type OrganizationEntries } from './closure-organization-state';
import {
  assertClosureAccess, CLASSIFICATION_LIMIT, closureDefaults, closureTeam, counts, PEOPLE_LIMIT, readDeclaration, readShiftSwaps,
  reviewDays, withShiftSwaps, type ClosureDependencies, type ClosureReopening, assertOvertimeDecided, assertSameDeclaration, readOvertimeGates } from './closure.server';
import { actInstant } from './service.server';
import { mergePersonParts, personPart, type FrozenPersonPart, type OrganizationPersonRecord } from './organization-closure-core';
import { participatesOn } from '../time-config/participation';

export type OrganizationClosureEntry = {
  status: 'closed' | 'open'; version: number; closedAt: string; closedBy: string; clockSource: 'hora_legal' | 'server';
  manifestHash: string; peopleCount: number; frozenDays: FrozenDays; lockedDays: FrozenDays; reopenings: ClosureReopening[];
  /** Unidades da organização no fechamento: reabrir exige alcançá-las, mesmo que saiam dela depois. */
  unitIds: string[];
  /** Fechamento geral da organização, depois de todas as assinaturas. */
  finalization?: { at: string; by: string; people: number; signed: number } | null;
  counts: { adjustments: number; absences: number; shiftSwaps: number }; changes: ClosureChanges | null;
  participation?: { rule: string; excludedCount: number };
};
/** Pessoa com o mês inteiro congelado: a versão que o completou e a versão de cada parte. */
export type ClosureCompletion = { version: number; parts: Record<string, number> };
export type OrganizationClosureDocument = {
  status?: string; version?: number; organizationVersion?: number;
  organizations?: Record<string, OrganizationClosureEntry>;
  /** `null` depois que uma das partes é reaberta. */
  completions?: Record<string, ClosureCompletion | null>;
};

const VERSION_PEOPLE = 'people';
const VERSION_PACKAGES = 'packages';
function versionPackages(version: DocumentReference) { return version.collection(VERSION_PACKAGES); }
function versionPeople(version: DocumentReference) { return version.collection(VERSION_PEOPLE); }
export function competenceDocument(hrDb: Firestore, workspaceId: string, competence: string) {
  return hrDb.collection(CLOSURES).doc(closureKey(workspaceId, competence));
}

function fail(code: string, safeMessage: string, kind: 'VALIDATION' | 'CONFLICT' | 'AUTHORIZATION' = 'CONFLICT') {
  return new AppError({ code, kind, safeMessage });
}

/**
 * Desligar a chave é a volta atrás: nenhuma competência nova passa a ser por organização, mas a que já é continua
 * fechando e reabrindo, porque o fechamento geral não a aceita.
 */
export async function assertOrganizationClosureEnabled(hrDb: Firestore, workspaceId: string, competence: string) {
  if (organizationClosureEnabled()) return;
  const stored = (await competenceDocument(hrDb, workspaceId, competence).get()).data() as OrganizationClosureDocument | undefined;
  if (!usesOrganizations(stored)) throw fail('PTRP_CLOSURE_ORGANIZATION_PENDING', 'O fechamento por organização ainda aguarda liberação.');
}

type FenceEntry = { status: 'closing' | 'closed' | 'open'; token: string | null; version?: number | null; frozenDays?: FrozenDays;
  lockedDays?: FrozenDays; updatedAt: string };
/** Tempo depois do qual um `closing` sem fechamento gravado é tentativa interrompida (bem acima do limite de uma requisição). */
const STALE_CLOSING_MS = 15 * 60_000;

/**
 * Os dois bancos não formam uma transação. O documento do RH é a verdade: antes de fechar ou reabrir, a trava do
 * REP-P que ficou para trás por uma interrupção é igualada a ele. Fechamento em andamento não é tocado.
 */
async function reconcileOrganizationFence(deps: ClosureDependencies, workspaceId: string, competence: string,
  key: ClosureOrganizationKey, at: string) {
  const ref = repPCompetenceFenceRef(deps.repDb, workspaceId, competence);
  await deps.repDb.runTransaction(async (tx) => {
    const fence = await tx.get(ref);
    // O RH é relido a cada tentativa, depois da trava: um valor lido antes da transação envelhece justamente quando
    // outra operação está mexendo na trava, que é quando a transação se repete.
    const stored = ((await competenceDocument(deps.hrDb, workspaceId, competence).get()).data() as OrganizationClosureDocument | undefined)
      ?.organizations?.[key];
    const entry = (fence.get('organizations') as Record<string, FenceEntry> | undefined)?.[key];
    if (stored?.status === 'closed') {
      if (entry?.status === 'closed' && entry.version === stored.version) return;
      if (!fence.exists) tx.create(ref, { schemaVersion: 1, workspaceId, competence, status: 'open', token: null,
        organizations: { [key]: sealedEntry(stored, at) }, updatedAt: at });
      else tx.update(ref, fencePath(key), sealedEntry(stored, at), 'updatedAt', at);
      return;
    }
    if (!entry) return;
    const interrupted = entry.status === 'closing' && Date.parse(at) - Date.parse(entry.updatedAt) > STALE_CLOSING_MS;
    // Fechada na trava e aberta no RH só se solta com a prova: a reabertura gravada daquela mesma versão.
    const reopened = entry.status === 'closed' && stored?.reopenings.at(-1)?.fromVersion === entry.version;
    if (reopened || interrupted) {
      tx.update(ref, fencePath(key), { status: 'open', token: null, version: stored?.version ?? null, updatedAt: at }, 'updatedAt', at);
    }
  });
}
const sealedEntry = (entry: OrganizationClosureEntry, at: string): FenceEntry => ({ status: 'closed', token: null,
  version: entry.version, frozenDays: entry.frozenDays, lockedDays: entry.lockedDays, updatedAt: at });
const fencePath = (key: ClosureOrganizationKey) => new FieldPath('organizations', key);

/** Trava a organização no REP-P. Devolve como estava, para desfazer se o fechamento falhar. */
async function acquireOrganizationFence(deps: ClosureDependencies, workspaceId: string, competence: string,
  key: ClosureOrganizationKey, token: string, at: string) {
  const ref = repPCompetenceFenceRef(deps.repDb, workspaceId, competence);
  return deps.repDb.runTransaction(async (tx) => {
    const current = await tx.get(ref);
    const status = current.get('status');
    if (status === 'closed') throw fail('PTRP_CLOSURE_ALREADY_CLOSED', 'Esta competência já está fechada.');
    if (status === 'closing' || status === 'publishing') throw fail('PTRP_CLOSURE_IN_PROGRESS', 'Há um fechamento ou publicação de escala em andamento nesta competência.');
    const previous = (current.get('organizations') as Record<string, FenceEntry> | undefined)?.[key];
    if (previous?.status === 'closing') throw fail('PTRP_CLOSURE_IN_PROGRESS', 'Esta organização está em fechamento.');
    if (previous?.status === 'closed') throw fail('PTRP_CLOSURE_ALREADY_CLOSED', 'Esta organização já está fechada.');
    const entry: FenceEntry = { status: 'closing', token, version: previous?.version ?? null, updatedAt: at };
    if (current.exists) tx.update(ref, fencePath(key), entry, 'updatedAt', at);
    else tx.create(ref, { schemaVersion: 1, workspaceId, competence, status: 'open', token: null, organizations: { [key]: entry }, updatedAt: at });
    return previous ?? null;
  });
}

async function releaseOrganizationFence(deps: ClosureDependencies, workspaceId: string, competence: string,
  key: ClosureOrganizationKey, token: string, previous: FenceEntry | null, at: string) {
  const ref = repPCompetenceFenceRef(deps.repDb, workspaceId, competence);
  await deps.repDb.runTransaction(async (tx) => {
    const current = (await tx.get(ref)).get('organizations') as Record<string, FenceEntry> | undefined;
    if (current?.[key]?.status !== 'closing' || current[key].token !== token) return;
    tx.update(ref, fencePath(key), { status: 'open', token: null, version: previous?.version ?? null, updatedAt: at }, 'updatedAt', at);
  });
}

/** As máscaras entram na trava ainda em `closing`: uma interrupção depois disto não depende só do cadastro. */
async function noteFenceDays(deps: ClosureDependencies, workspaceId: string, competence: string,
  key: ClosureOrganizationKey, token: string, frozenDays: FrozenDays, at: string) {
  const ref = repPCompetenceFenceRef(deps.repDb, workspaceId, competence);
  await deps.repDb.runTransaction(async (tx) => {
    const current = ((await tx.get(ref)).get('organizations') as Record<string, FenceEntry> | undefined)?.[key];
    if (current?.status !== 'closing' || current.token !== token) {
      throw fail('PTRP_CLOSURE_FENCE_CONFLICT', 'A trava fiscal do fechamento mudou durante a operação.');
    }
    tx.update(ref, fencePath(key), { ...current, frozenDays, updatedAt: at }, 'updatedAt', at);
  });
}

/** Pessoas e dias que a organização congela, já sem os dias congelados por outra. Cadastro duvidoso para tudo. */
async function organizationTeam(deps: ClosureDependencies, workspaceId: string, competence: string, key: ClosureOrganizationKey,
  candidates: ClosurePerson[], entries: OrganizationEntries, found: Map<string, ClosureOrganizationResult>) {
  const dates = monthDates(competence);
  // O cadastro fica em outro banco: o que já foi lido antes da transação não é relido dentro dela.
  const missing = candidates.filter(({ uid }) => !found.has(uid));
  if (missing.length) {
    for (const [uid, result] of await readClosureOrganizations(deps.mainDb, workspaceId, missing.map(({ uid }) => ({ uid, dates })))) {
      found.set(uid, result);
    }
  }
  const others = Object.entries(entries).filter(([other, entry]) => other !== key && entry?.status === 'closed');
  const broken: string[] = [];
  const masks = new Map<string, ClosureDayMask>();
  for (const person of candidates) {
    const result = found.get(person.uid);
    if (!result || !('byDate' in result)) { broken.push(person.name ?? person.uid); continue; }
    const free = dates.filter((date) => !others.some(([, entry]) => maskCovers(entry!.frozenDays?.[person.uid], date)));
    const own = free.filter((date) => result.byDate.get(date) === key);
    if (!own.length) continue;
    if (free.some((date) => others.some(([other]) => other === result.byDate.get(date)))) {
      throw fail('PTRP_CLOSURE_ORGANIZATION_LINK_CHANGED',
        `O vínculo de ${person.name ?? 'uma pessoa'} mudou depois do fechamento de outra organização. Reabra aquela organização antes de fechar esta.`);
    }
    masks.set(person.uid, dayMask(own));
  }
  if (broken.length) {
    throw fail('PTRP_CLOSURE_LINK_INCONSISTENT',
      `Há ${broken.length} pessoa(s) com cadastro de vínculo inconsistente, e não dá para saber a organização. Corrija: ${broken.slice(0, 5).join(', ')}.`);
  }
  return masks;
}

/** Para as leituras da equipe de uma organização fora deste serviço: valida a chave e o acesso às unidades. */
export async function assertOrganizationReadAccess(context: ServerUserContext, competence: string, organizationKey: string,
  injected: Partial<ClosureDependencies> = {}) {
  assertClosureAccess(context, 'read');
  const deps = { ...closureDefaults(), ...injected };
  const stored = (await competenceDocument(deps.hrDb, context.workspace_id, competence).get()).data() as OrganizationClosureDocument | undefined;
  await assertOrganizationAccess(context, deps.mainDb, organizationKey as ClosureOrganizationKey, stored?.organizations?.[organizationKey]?.unitIds);
}

export type OrganizationCloseInput = { competence: string; organizationKey: ClosureOrganizationKey; expectedVersion: number };

/** `expectedVersion` é o contador de versões por organização da competência (zero quando nenhuma foi fechada). */
export async function closeOrganizationCompetence(context: ServerUserContext, input: OrganizationCloseInput,
  injected: Partial<ClosureDependencies> = {}) {
  assertClosureAccess(context, 'close');
  const deps = { ...closureDefaults(), ...injected };
  const { competence, organizationKey: key } = input;
  await assertOrganizationClosureEnabled(deps.hrDb, context.workspace_id, competence);
  const unitIds = await assertOrganizationAccess(context, deps.mainDb, key);
  await assertTimeCoverage(context, unitIds);
  const { at, clockSource } = await actInstant(deps.clock);
  if (!competenceEnded(competence, at)) throw fail('PTRP_CLOSURE_TOO_EARLY', 'Só é possível fechar um mês que já terminou.', 'VALIDATION');
  await persistSettledDayCorrections(deps.hrDb, context.workspace_id, competence);
  const workspaceId = context.workspace_id;
  const ref = competenceDocument(deps.hrDb, workspaceId, competence);
  const roster = await deps.readRoster(deps.mainDb, workspaceId, competence);
  const swaps = await readShiftSwaps(deps.mainDb, workspaceId, competence);
  const { end } = competenceRange(competence);
  const token = randomUUID();
  await reconcileOrganizationFence(deps, workspaceId, competence, key, at);
  const resolved = new Map<string, ClosureOrganizationResult>();
  const previousFence = await acquireOrganizationFence(deps, workspaceId, competence, key, token, at);
  let result: { entry: OrganizationClosureEntry };
  try {
    await deps.afterFenceAcquired?.();
    const stored = (await ref.get()).data() as OrganizationClosureDocument | undefined;
    const initial = await readDeclaration((query) => query.get(), deps.hrDb, workspaceId, competence);
    const subjects = closureTeam(initial.people, swaps.items, roster, competence);
    if (initial.truncated || swaps.truncated || subjects.length > PEOPLE_LIMIT) throw fail('PTRP_CLOSURE_TOO_LARGE', 'A lista do fechamento excede o limite.');
    const initialMasks = await organizationTeam(deps, workspaceId, competence, key, subjects, stored?.organizations ?? {}, resolved);
    await noteFenceDays(deps, workspaceId, competence, key, token, Object.fromEntries(initialMasks), at);
    // Quem é da organização mas não está na equipe também fica com os dias travados.
    const everyone = [...new Set([...roster.map((person) => person.uid), ...withShiftSwaps(initial.people, swaps.items).map((person) => person.uid),
      ...initial.excludedUids])];
    const outsiders = everyone.filter((uid) => !subjects.some((person) => person.uid === uid));
    const outsiderLinks = outsiders.length ? await readClosureOrganizations(deps.mainDb, workspaceId,
      outsiders.map((uid) => ({ uid, dates: monthDates(competence) }))) : new Map<string, ClosureOrganizationResult>();
    const lockedDays: FrozenDays = Object.fromEntries([...outsiderLinks].flatMap(([uid, value]) => {
      const days = 'byDate' in value ? [...value.byDate].filter(([, organization]) => organization === key).map(([date]) => date) : [];
      return days.length ? [[uid, dayMask(days)]] : [];
    }));
    const sources = new Map<string, AlertSources>();
    const members = subjects.filter(({ uid }) => initialMasks.has(uid));
    for (let offset = 0; offset < members.length; offset += 8) {
      await Promise.all(members.slice(offset, offset + 8).map(async ({ uid }) => {
        sources.set(uid, await readPersonAlertSources(deps, workspaceId, competence, uid));
      }));
    }
    const gates = await readOvertimeGates(deps, workspaceId, competence, members.map((person) => person.uid), at);
    result = await deps.hrDb.runTransaction(async (tx: Transaction) => {
      const classificationQuery = deps.hrDb.collection('ptrp_markingClassificationRequests')
        .where('workspaceId', '==', workspaceId).where('status', '==', 'in_review')
        .where('workDate', '>=', `${competence}-01`).where('workDate', '<=', `${competence}-31`).limit(CLASSIFICATION_LIMIT + 1);
      const [snapshot, classificationPending] = await Promise.all([tx.get(ref), tx.get(classificationQuery)]);
      const current = (snapshot.data() ?? {}) as OrganizationClosureDocument;
      if (current.status === 'closed') throw fail('PTRP_CLOSURE_MODE_CONFLICT', 'Esta competência foi fechada de uma vez, sem separar organizações.');
      const previous = current.organizations?.[key];
      if (previous?.status === 'closed') throw fail('PTRP_CLOSURE_ALREADY_CLOSED', 'Esta organização já está fechada.');
      if ((current.organizationVersion ?? 0) !== input.expectedVersion) throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'O fechamento mudou desde a sua leitura. Atualize e confira.');

      const declaration = await readDeclaration((query) => tx.get(query), deps.hrDb, workspaceId, competence);
      const team = closureTeam(declaration.people, swaps.items, roster, competence);
      if (declaration.truncated || swaps.truncated || team.length > PEOPLE_LIMIT) throw fail('PTRP_CLOSURE_TOO_LARGE', 'A lista do fechamento excede o limite.');
      const masks = await organizationTeam(deps, workspaceId, competence, key, team, current.organizations ?? {}, resolved);
      const full = team.filter(({ uid }) => masks.has(uid));
      if (!full.length) throw fail('PTRP_CLOSURE_NO_PARTICIPANTS', 'Ninguém desta organização participa do ponto nesta competência.');
      const inScope = (uid: string, date: string) => maskCovers(masks.get(uid), date);

      await assertNoPendingDayCorrections(deps.hrDb, tx, workspaceId, competence, inScope);
      if (declaration.pendingAutomaticDays.some((day) => inScope(day.uid, day.date))) {
        throw fail('PTRP_AUTOMATIC_ABSENCE_SCHEDULE_PENDING', 'Há falta automática ainda não reconciliada com a escala. Resolva a pendência antes de fechar o ponto.');
      }
      const scoped = full.map((person) => personPart(person, masks.get(person.uid)!, competence));
      if (scoped.some((person) => person.absences.some((item) => item.automatic && item.approval === 'automatic_timeout'))) {
        throw fail('PTRP_CLOSURE_PENDING', 'Confirme ou abone cada falta automática no tratamento do dia antes de fechar.');
      }
      const pending = pendingOf(scoped);
      const classificationOpen = classificationPending.docs.length > CLASSIFICATION_LIMIT || classificationPending.docs.some((doc) =>
        inScope(String(doc.get('employeeId')), String(doc.get('workDate')))
        && participatesOn(timeParticipation(), String(doc.get('employeeId')), String(doc.get('workDate'))));
      if (pending.adjustments || pending.absences || pending.shiftSwaps || classificationOpen) {
        throw fail('PTRP_CLOSURE_PENDING', `Há pedidos sem decisão (${pending.adjustments} de ajuste, ${pending.absences} de ausência, ${pending.shiftSwaps} de troca de turno${classificationOpen ? ', classificação de batida pendente' : ''}). Decida-os antes de fechar.`);
      }
      // Os alertas olham o mês inteiro da pessoa; só os dias desta organização barram e entram na versão.
      const reviewed = (await reviewDays(deps, context, competence, current.version ?? 0, full, tx, sources))
        .filter((item) => inScope(item.employeeUid, item.date));
      const blocked = reviewed.filter((item) => !item.decision);
      if (blocked.length) throw fail('PTRP_CLOSURE_CRITICAL_ALERT', `Há ${blocked.length} dia(s) com alerta grave sem justificativa. Confira os alertas antes de fechar.`);
      await tx.getAll(...full.map((person) => closureMarksRef(deps.hrDb, workspaceId, competence, person.uid)));
      const decisionDocs = overtimeDecisionEnabled()
        ? await tx.getAll(...full.map((person) => overtimeDecisionRef(deps.hrDb, workspaceId, competence, person.uid))) : [];
      assertSameDeclaration(subjects.filter(({ uid }) => masks.has(uid)), full);
      assertOvertimeDecided(gates, full.map((person, index) => ({ uid: person.uid, name: person.name,
        decisions: (decisionDocs[index]?.data() as OvertimeDecisionDocument | undefined)?.days ?? {} })), inScope);
      const parts: FrozenPersonPart[] = full.map((person, index) => {
        const days = (decisionDocs[index]?.data() as OvertimeDecisionDocument | undefined)?.days;
        const part = personPart(days && Object.keys(days).length ? { ...person, overtimeDecisions: days } : person, masks.get(person.uid)!, competence);
        const applied = reviewed.filter((item) => item.employeeUid === person.uid);
        if (!applied.length) return part;
        return { ...part, breakChoices: freezeBreakChoices(applied), appliedAlertReviews: applied.map((item) => item.fingerprint),
          breakReviewDates: applied.filter((item) => item.incidents.includes('short_break') || item.incidents.includes('missing_break')).map((item) => item.date) };
      });

      const version = Math.max(Number(current.version ?? 0), Number(current.organizationVersion ?? 0)) + 1;
      const versionRef = ref.collection('versions').doc(String(version));
      const digests = itemDigests(parts);
      const previousDigests = previous
        ? (await tx.get(ref.collection('versions').doc(String(previous.version)))).get('itemDigests') as Record<string, string> | undefined : undefined;

      // A pessoa se completa quando as partes congeladas cobrem o mês; as anteriores são relidas das versões delas.
      const closedOthers = Object.entries(current.organizations ?? {}).filter(([other, entry]) => other !== key && entry.status === 'closed');
      const completions = new Map<string, ClosureCompletion>();
      const records: OrganizationPersonRecord[] = [];
      for (const part of parts) {
        const earlier = closedOthers.filter(([, entry]) => entry.frozenDays[part.uid]);
        const covered = monthDates(competence).every((date) => maskCovers(masks.get(part.uid), date)
          || earlier.some(([, entry]) => maskCovers(entry.frozenDays[part.uid], date)));
        if (!covered) { records.push({ ...part, partial: true }); continue; }
        completions.set(part.uid, { version, parts: Object.fromEntries([...earlier.map(([other, entry]) => [other, entry.version]), [key, version]]) });
        if (!earlier.length) { records.push(part); continue; }
        const docs = await tx.getAll(...[...earlier].sort((a, b) => a[1].version - b[1].version)
          .map(([, entry]) => versionPeople(ref.collection('versions').doc(String(entry.version))).doc(part.uid)));
        const previousParts = docs.map((doc) => {
          const record = doc.data() as OrganizationPersonRecord | undefined;
          if (!record) throw fail('PTRP_CLOSURE_PART_MISSING', 'Falta a parte de outra organização desta pessoa. Reabra aquela organização.');
          const { part: own, partial: _partial, completes: _completes, ...self } = record;
          return own ?? self;
        });
        records.push({ ...mergePersonParts([...previousParts, part]), completes: true, part });
      }

      const excludedCount = Object.keys(lockedDays).filter((uid) => !team.some((person) => person.uid === uid)).length;
      const participation = timeParticipation() ? { participation: { rule: String(process.env.DP_TIME_PARTICIPANTS).trim(), excludedCount } } : {};
      // O espelho e a entrega ao contador citam este carimbo e consomem o mês reunido: ele entra no carimbo, com a
      // versão de cada parte. A versão grava os dois, porque a conclusão no documento principal é desfeita ao reabrir.
      const composed = Object.fromEntries(records.filter((record) => record.completes).map((record) => {
        const { part: _part, ...whole } = record;
        return [record.uid, { hash: sha256(whole), parts: completions.get(record.uid)!.parts }];
      }));
      const manifestHash = sha256({ competence, workspaceId, organizationKey: key, version, people: parts, ...participation,
        ...(reviewed.length ? { releases: reviewed.map((item) => item.decision) } : {}),
        ...(Object.keys(composed).length ? { composed } : {}) });
      const entry: OrganizationClosureEntry = { status: 'closed', version, closedAt: at, closedBy: context.decoded.uid, clockSource, manifestHash,
        peopleCount: parts.length, frozenDays: Object.fromEntries(masks), unitIds,
        lockedDays: Object.fromEntries(Object.entries(lockedDays).filter(([uid]) => !masks.has(uid))), counts: counts(parts), changes: diffDigests(previousDigests ?? null, digests),
        reopenings: previous?.reopenings ?? [], ...participation };
      const { frozenDays: _frozen, lockedDays: _locked, reopenings: _reopenings, ...manifest } = entry;
      tx.create(versionRef, { ...manifest, workspaceId, competence, organizationKey: key, itemDigests: digests,
        ...(Object.keys(composed).length ? { composed } : {}) });
      for (const record of records) tx.create(versionPeople(versionRef).doc(record.uid), record);
      if (snapshot.exists) {
        tx.update(ref, fencePath(key), entry, 'organizationVersion', version, 'updatedAt', at,
          ...[...completions].flatMap(([uid, completion]) => [new FieldPath('completions', uid), completion]));
      } else {
        tx.create(ref, { workspaceId, competence, status: 'open', organizationVersion: version, organizations: { [key]: entry },
          completions: Object.fromEntries(completions), updatedAt: at });
      }
      return { entry };
    });
  } catch (cause) {
    // O commit pode ter valido mesmo com erro na resposta. Só solta a trava depois de reler o documento; sem
    // conseguir reler, ela fica em `closing`, que bloqueia, até a próxima tentativa igualar os dois.
    const committed = ((await ref.get()).data() as OrganizationClosureDocument | undefined)?.organizations?.[key];
    if (committed?.status !== 'closed' || committed.closedAt !== at || committed.closedBy !== context.decoded.uid) {
      // Fechada por outra tentativa: a trava segue o que o RH gravou, nunca é solta.
      if (committed?.status === 'closed') await reconcileOrganizationFence(deps, workspaceId, competence, key, at);
      else await releaseOrganizationFence(deps, workspaceId, competence, key, token, previousFence, at);
      throw cause;
    }
    result = { entry: committed };
  }
  // A trava é selada a partir do que ficou gravado no RH, mesmo que outra tentativa tenha mexido nela no meio do
  // caminho. Se falhar aqui, ela segue em `closing`, que bloqueia, e a próxima tentativa iguala os dois.
  await reconcileOrganizationFence(deps, workspaceId, competence, key, at);
  return result.entry;
}

export type OrganizationReopenInput = { competence: string; organizationKey: ClosureOrganizationKey; expectedVersion: number; reason: string };

/** Reabre só a organização: preserva a versão, desfaz a conclusão de quem tinha parte nela e reabre a trava dela. */
export async function reopenOrganizationCompetence(context: ServerUserContext, input: OrganizationReopenInput,
  injected: Partial<ClosureDependencies> = {}) {
  assertClosureAccess(context, 'reopen');
  const deps = { ...closureDefaults(), ...injected };
  const { competence, organizationKey: key } = input;
  await assertOrganizationClosureEnabled(deps.hrDb, context.workspace_id, competence);
  const ref = competenceDocument(deps.hrDb, context.workspace_id, competence);
  const frozenUnits = ((await ref.get()).data() as OrganizationClosureDocument | undefined)?.organizations?.[key]?.unitIds;
  const unitIds = await assertOrganizationAccess(context, deps.mainDb, key, frozenUnits);
  await assertTimeCoverage(context, unitIds);
  if (input.reason.trim().length < 5) throw fail('PTRP_CLOSURE_REASON_REQUIRED', 'Informe o motivo da reabertura.', 'VALIDATION');
  const { at, clockSource } = await actInstant(deps.clock);
  await reconcileOrganizationFence(deps, context.workspace_id, competence, key, at);
  const { next: entry, cancellations } = await deps.hrDb.runTransaction(async (tx) => {
    const current = ((await tx.get(ref)).data() ?? {}) as OrganizationClosureDocument;
    const found = current.organizations?.[key];
    if (found?.status !== 'closed') throw fail('PTRP_CLOSURE_NOT_CLOSED', 'Esta organização não está fechada.');
    if (found.version !== input.expectedVersion) throw fail('PTRP_CLOSURE_VERSION_CONFLICT', 'O fechamento mudou desde a sua leitura. Atualize e confira.');
    const next: OrganizationClosureEntry = { ...found, status: 'open', finalization: null,
      reopenings: [...found.reopenings, { at, by: context.decoded.uid, reason: input.reason.trim(), fromVersion: found.version, clockSource }] };
    const undone = Object.entries(current.completions ?? {}).filter(([, completion]) => completion?.parts[key] !== undefined);
    // Quem tinha parte aqui terá novo resultado: o fechamento geral das outras organizações dele também volta a faltar.
    const affected = [...new Set(undone.flatMap(([, completion]) => Object.keys(completion!.parts)))]
      .filter((other) => other !== key && current.organizations?.[other]?.finalization);
    const unsigned = await readCancellationIntents(tx, undone.map(([uid, completion]) =>
      versionPackages(ref.collection('versions').doc(String(completion!.version))).doc(uid)));
    for (const pack of unsigned) tx.update(pack.ref, { cancelRequestedAt: at });
    tx.update(ref, fencePath(key), next, 'updatedAt', at,
      ...undone.flatMap(([uid]) => [new FieldPath('completions', uid), null, new FieldPath('bankCalculationErrors', uid), null]),
      ...affected.flatMap((other) => [new FieldPath('organizations', other, 'finalization'), null]));
    return { next, cancellations: unsigned.map((pack) => pack.ref) };
  });
  // A ARP só volta a aceitar a organização depois que o PTRP já está aberto. Se esta etapa falhar, a próxima
  // tentativa de fechar ou reabrir iguala a trava ao documento.
  await reconcileOrganizationFence(deps, context.workspace_id, competence, key, at);
  // A reabertura já vale; falha no provedor fica registrada no pacote e é repetida pela rotina de hora em hora.
  const outcomes: Array<'cancelled' | 'skipped' | 'failed'> = [];
  // Um por vez: o provedor tem limite de chamadas, e o que não couber a rotina de hora em hora termina.
  for (const pack of cancellations) {
    outcomes.push(await cancelRequestedPackage(pack, { hrDb: deps.hrDb, now: deps.now ?? (() => new Date(at)),
      deleteDocument: deps.deleteDocument, hasProviderAct: deps.hasProviderAct }).catch(() => 'failed' as const));
  }
  return { ...entry, cancellations: { requested: cancellations.length,
    cancelled: outcomes.filter((item) => item === 'cancelled').length, failed: outcomes.filter((item) => item === 'failed').length } };
}
