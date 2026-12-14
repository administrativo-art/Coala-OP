import 'server-only';

import type { Firestore } from 'firebase-admin/firestore';

import { readRepPMonthOfPerson } from '@/features/dp/rep-p/own-month.server';
import { readRepPEmployeeIdentity, readRepPForAej, REP_P_DEVELOPER_CNPJ, signPtrpDetached } from '@/features/dp/rep-p/service.server';
import { fiscalArtifactStore, persistFiscalArtifactPair,
  type FiscalArtifactStore, type PersistedFiscalArtifacts } from '@/features/dp/rep-p/fiscal-artifact-storage.server';
import { bankMonthForAej, bankMovementsForAej } from '@/features/dp/time-bank/service.server';
import { bankLinesWithMovements, overnightWorkDate, type BankManualMovement } from '@/features/dp/time-bank/core';
import { attributeMarkings, markingReadRange } from '@/features/dp/time-bank/work-date';
import { readWorkDateShifts } from '@/features/dp/time-bank/work-date.server';
import { nightShiftEnabled } from '@/features/dp/time-config/rollout.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { dbAdmin } from '@/lib/firebase-admin';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { repPDbAdmin } from '@/lib/firebase-rep-p-admin';
import { AppError } from '@/lib/observability/app-error';

import { aejContractSchedules, generateAej, type AejAbsence, type AejEmployee } from './aej';
import type { AejExportInput } from './schemas';
import { AEJ_EXPORTS, CLOSURES, closureKey, TREATMENTS } from './service.server';
import { personClosureView, usesOrganizations } from './closure-view';

/** Nome e versão do PTRP no registro 08; a versão acompanha o atestado técnico quando ele existir. */
export const PTRP_NAME = 'Coala One - Tratamento de Ponto';
export const PTRP_VERSION = '1.0.0';
const DEVELOPER_NAME = 'CT SORVETES LTDA';
const MAX_DAYS = 62;

type Dependencies = { mainDb: Firestore; hrDb: Firestore; repDb: Firestore; developerEmail: string | undefined; readArp: typeof readRepPForAej; readIdentity: typeof readRepPEmployeeIdentity; sign: typeof signPtrpDetached;
  fiscalStore: FiscalArtifactStore;
  readBank?: (workspaceId: string, competence: string, uid: string, actorUid: string) => ReturnType<typeof bankMonthForAej>;
  readMovements?: (workspaceId: string, uid: string, competences: string[]) => Promise<BankManualMovement[]> };
const defaults: Dependencies = { mainDb: dbAdmin, hrDb: hrDbAdmin, repDb: repPDbAdmin, developerEmail: process.env.PTRP_DEVELOPER_EMAIL?.trim(),
  readArp: readRepPForAej, readIdentity: readRepPEmployeeIdentity, sign: signPtrpDetached, fiscalStore: fiscalArtifactStore };

function fail(code: string, safeMessage: string, kind: 'VALIDATION' | 'CONFLICT' | 'NOT_FOUND' = 'VALIDATION') {
  return new AppError({ code, kind, safeMessage });
}
function months(start: string, end: string) {
  const list: string[] = [];
  for (let cursor = start.slice(0, 7); cursor <= end.slice(0, 7);) {
    list.push(cursor);
    const [year, month] = cursor.split('-').map(Number);
    cursor = month === 12 ? `${year + 1}-01` : `${year}-${String(month + 1).padStart(2, '0')}`;
  }
  return list;
}
function mondayOf(date: string) {
  const value = new Date(`${date}T00:00:00Z`);
  value.setUTCDate(value.getUTCDate() - (value.getUTCDay() + 6) % 7);
  return value.toISOString().slice(0, 10);
}
/** Falha do gerador (ex.: motivo vazio) vira erro público sem detalhe interno. */
function generateAejSafely(input: Parameters<typeof generateAej>[0]) {
  try { return generateAej(input); } catch { throw fail('PTRP_AEJ_INVALID_DATA', 'Há tratamento sem motivo ou dado incompatível com o leiaute; confira os ajustes do período.', 'CONFLICT'); }
}

/**
 * AEJ de um estabelecimento num período de meses já fechados: originais da ARP, desconsiderações e inclusões dos
 * ajustes aprovados (com o motivo de até 150 caracteres) e o horário contratual da escala. Assinado em CAdES
 * destacado pela desenvolvedora e auditado; quem pediu e quem decidiu ficam no fechamento (o leiaute não tem campo).
 */
export async function exportAej(context: ServerUserContext, input: AejExportInput, injected: Partial<Dependencies> = {}) {
  const deps = { ...defaults, ...injected };
  // Banco apurado combina a ARP dedicada com os tratamentos do PTRP no coala-rh.
  const readBank = deps.readBank ?? ((workspaceId: string, competence: string, uid: string, actorUid: string) =>
    bankMonthForAej(workspaceId, competence, uid, actorUid, { mainDb: deps.mainDb, hrDb: deps.hrDb, repDb: deps.repDb }));
  const readMovements = deps.readMovements ?? ((workspaceId: string, uid: string, competences: string[]) =>
    bankMovementsForAej(workspaceId, uid, competences, { mainDb: deps.mainDb, hrDb: deps.hrDb, repDb: deps.repDb }));
  const days = (Date.parse(`${input.endDate}T00:00:00Z`) - Date.parse(`${input.startDate}T00:00:00Z`)) / 86_400_000 + 1;
  if (days < 1 || days > MAX_DAYS) throw fail('PTRP_AEJ_RANGE_INVALID', `Escolha um período de 1 a ${MAX_DAYS} dias.`);
  if (!deps.developerEmail) throw fail('PTRP_AEJ_DEVELOPER_EMAIL_MISSING', 'Configure o e-mail da desenvolvedora do PTRP (PTRP_DEVELOPER_EMAIL) antes de gerar o AEJ.', 'CONFLICT');
  const competences = months(input.startDate, input.endDate);
  // Até seis dias anteriores preservam o teto semanal quando o período começa no meio da semana/competência.
  const bankCompetenceCandidates = months(mondayOf(input.startDate), input.endDate);
  const closures = await deps.hrDb.getAll(...competences.map((competence) => deps.hrDb.collection(CLOSURES).doc(closureKey(context.workspace_id, `${competence}-01`))));
  // Por organização, a competência só serve com todas as organizações dela fechadas; cada pessoa é conferida adiante.
  const organizationsClosed = (document: Record<string, unknown> | undefined) => usesOrganizations(document)
    && Object.values(document!.organizations as Record<string, { status?: string }>).every((entry) => entry.status === 'closed');
  const open = competences.filter((_, index) => closures[index].get('status') !== 'closed' && !organizationsClosed(closures[index].data()));
  if (open.length) throw fail('PTRP_AEJ_COMPETENCE_OPEN', `Feche antes a competência ${open.join(', ')}: o AEJ sai só do tratamento concluído.`, 'CONFLICT');
  const contextCompetences = bankCompetenceCandidates.filter((competence) => !competences.includes(competence));
  const contextClosures = contextCompetences.length ? await deps.hrDb.getAll(...contextCompetences
    .map((competence) => deps.hrDb.collection(CLOSURES).doc(closureKey(context.workspace_id, `${competence}-01`)))) : [];
  const contextDocuments = new Map(contextCompetences.map((competence, index) => [competence, contextClosures[index].data()]));
  const bankCompetences = [...contextCompetences.filter((_, index) => contextClosures[index].get('status') === 'closed'
    || usesOrganizations(contextClosures[index].data())), ...competences];
  const bankCompetencesOf = (uid: string) => bankCompetences.filter((competence) => {
    const document = contextDocuments.get(competence);
    return !contextDocuments.has(competence) || (personClosureView(document as { status?: string } | undefined, uid)?.status === 'closed');
  });

  // Com o turno noturno ligado, a saída do último dia do período está no dia seguinte.
  const nightShift = nightShiftEnabled();
  const arpRange = nightShift ? markingReadRange(input.startDate, input.endDate) : { start: input.startDate, end: input.endDate };
  const arp = await deps.readArp(context.workspace_id, input.establishmentId, arpRange.start, arpRange.end);
  // O registro 08 usa a razão social fixa da desenvolvedora: só vale com o CNPJ dela no perfil fiscal.
  if (arp.profile.developerCnpj.replace(/\D/g, '') !== REP_P_DEVELOPER_CNPJ) throw fail('PTRP_AEJ_DEVELOPER_MISMATCH', 'O perfil fiscal aponta outra desenvolvedora; confira antes de gerar o AEJ.', 'CONFLICT');
  const people = new Map(arp.people.map((person) => [person.cpf, person]));
  const unmapped = [...new Set(arp.markings.map((item) => item.employeeCpf).filter((cpf) => !people.has(cpf)))];
  if (unmapped.length) throw fail('PTRP_AEJ_MARKING_WITHOUT_CATALOG', 'Há batida na ARP sem comprovante catalogado; o AEJ não pode divergir do AFD. Fale com o desenvolvimento.', 'CONFLICT');
  const treatments = await deps.hrDb.collection(TREATMENTS).where('workspaceId', '==', context.workspace_id).where('establishmentId', '==', input.establishmentId)
    .where('workDate', '>=', input.startDate).where('workDate', '<=', input.endDate).limit(5001).get();
  if (treatments.size > 5000) throw fail('PTRP_AEJ_RANGE_INVALID', 'O período tem tratamentos demais. Divida o intervalo de datas.');
  const active = treatments.docs.map((doc) => doc.data()).filter((item) => item.status === 'active');
  const discards = new Map(active.filter((item) => item.type === 'discard').map((item) => [String(item.originalReceiptId), String(item.motivo)]));
  // Quem só tem inclusão no período (esqueceu o dia inteiro) entra pelo CPF e nome oficiais do RH.
  const known = new Set(arp.people.map((person) => person.uid));
  for (const uid of [...new Set(active.filter((item) => item.type === 'inclusion').map((item) => String(item.employeeUid)))].filter((id) => !known.has(id))) {
    const identity = await deps.readIdentity(uid).catch(() => null);
    if (!identity) throw fail('PTRP_AEJ_IDENTITY_UNRESOLVED', 'Há inclusão aprovada para pessoa sem CPF e nome oficiais no RH; complete o cadastro antes de gerar.', 'CONFLICT');
    people.set(identity.cpf, { cpf: identity.cpf, uid, name: identity.name });
  }
  // Batidas de cada pessoa já no dia do turno. Quem só aparece no dia lido a mais fica fora do arquivo.
  const datedByCpf = new Map<string, typeof arp.markings>();
  if (nightShift) await Promise.all([...people.values()].map(async (person) => {
    const own = arp.markings.filter((item) => item.employeeCpf === person.cpf);
    datedByCpf.set(person.cpf, own.length ? attributeMarkings(own, await readWorkDateShifts(context.workspace_id, person.uid,
      input.startDate, input.endDate, { mainDb: deps.mainDb, hrDb: deps.hrDb }), input.startDate, input.endDate) : []);
  }));
  const onlyExtraDay = (cpf: string) => {
    const own = arp.markings.filter((item) => item.employeeCpf === cpf);
    return own.length > 0 && own.every((item) => item.workDate > input.endDate) && !datedByCpf.get(cpf)?.length;
  };
  const persons = [...people.values()].filter((person) => !nightShift || !onlyExtraDay(person.cpf)
    || active.some((item) => item.type === 'inclusion' && item.employeeUid === person.uid));

  // Quem teve dias em organização ainda aberta não tem o mês concluído: o AEJ espera.
  const incomplete = competences.filter((_, index) => closures[index].get('status') !== 'closed'
    && persons.some((person) => personClosureView(closures[index].data() as { status?: string } | undefined, person.uid)?.status !== 'closed'));
  if (incomplete.length) throw fail('PTRP_AEJ_COMPETENCE_OPEN', `Há pessoa com o mês ${incomplete.join(', ')} ainda sem todas as organizações fechadas: o AEJ sai só do tratamento concluído.`, 'CONFLICT');

  const users = persons.length ? await deps.mainDb.getAll(...persons.map((person) => deps.mainDb.collection('users').doc(person.uid))) : [];
  const employees: AejEmployee[] = await Promise.all(persons.map(async (person, index) => {
    const ids = [person.uid, typeof users[index]?.get('hrEmployeeId') === 'string' ? String(users[index].get('hrEmployeeId')) : null];
    const months = await Promise.all(competences.map((competence) => readRepPMonthOfPerson(ids, competence, { db: deps.mainDb, hrDb: deps.hrDb },
      { contractShifts: { workspaceId: context.workspace_id, uid: person.uid } })));
    const { schedules: shifts, unresolved } = aejContractSchedules(months.flatMap((month) => month.shifts)
      .filter((shift) => shift.date >= input.startDate && shift.date <= input.endDate));
    const pendingContract = unresolved[0];
    if (pendingContract) {
      const date = pendingContract.date.split('-').reverse().join('/');
      const load = pendingContract.plannedMinutes === null ? '' : ` Carga prevista: ${pendingContract.plannedMinutes} minutos.`;
      throw fail('PTRP_AEJ_CONTRACT_SCHEDULE_UNRESOLVED',
        `O horário contratual de ${date} precisa ser conferido antes de gerar o AEJ.${load}`, 'CONFLICT');
    }
    // Registro 07: folga sem trabalho como DSR, falta não justificada como "2" e, por dia, a soma dos créditos (inclusão) e dos
    // débitos (compensação) do banco apurado. Qual folga é o DSR da semana e a natureza do débito são pendências do plano.
    const [bank, movements] = await Promise.all([
      Promise.all(bankCompetencesOf(person.uid).map((competence) => readBank(context.workspace_id, competence, person.uid, context.decoded.uid))),
      readMovements(context.workspace_id, person.uid, bankCompetencesOf(person.uid)),
    ]);
    const bankDays = bank.flatMap((month) => month.days);
    const bankLines = bankLinesWithMovements(bank, movements)
      .filter((item) => item.date >= input.startDate && item.date <= input.endDate);
    // A parcela indenizatória do intervalo é verba de folha: o AEJ não tem registro para ela e a supressão já está nas marcações.
    const bankDates = [...new Set(bankLines.map((item) => item.date))];
    const absences: AejAbsence[] = [
      ...bankDays.filter((day) => day.kind === 'rest_day' && !day.workedMinutes).map((day) => ({ date: day.date, kind: '1' as const })),
      ...bankDays.filter((day) => day.unjustifiedAbsence).map((day) => ({ date: day.date, kind: '2' as const })),
      ...bankDates.flatMap((date) => (['bank_credit', 'bank_debit'] as const).flatMap((nature) => {
        const minutes = bankLines.filter((item) => item.date === date && item.line.nature === nature)
          .reduce((total, item) => total + item.line.minutes, 0);
        return minutes ? [{ date, kind: '3' as const, minutes, movement: nature === 'bank_credit' ? '1' as const : '2' as const }] : [];
      })),
    ];
    return {
      cpf: person.cpf, name: person.name, shifts, absences, pendingDays: bankDays.filter((day) => day.issues.includes('MISSING_DAY')).map((day) => day.date),
      markings: (datedByCpf.get(person.cpf) ?? arp.markings.filter((item) => item.employeeCpf === person.cpf)
        .map((item) => ({ ...item, workDate: overnightWorkDate(item.workDate, item.markedAt, shifts) })))
        .map((item) => ({ workDate: item.workDate, markedAt: item.markedAt, nsr: item.nsr, discardReason: discards.get(item.receiptId) ?? null })),
      inclusions: active.filter((item) => item.type === 'inclusion' && item.employeeUid === person.uid && item.markedAt)
        .map((item) => ({ workDate: String(item.workDate), markedAt: String(item.markedAt), reason: String(item.motivo) })),
    };
  }));
  const cno = arp.profile.cnoCaepf?.replace(/\D/g, '') ?? '';
  const pkg = generateAejSafely({
    employer: { cnpj: arp.profile.employerCnpj, legalName: arp.profile.employerLegalName, caepf: cno.length === 14 ? cno : null, cno: cno.length === 12 ? cno : null },
    startDate: input.startDate, endDate: input.endDate, generatedAt: arp.generatedAt, rep: { inpiRegistration: arp.profile.inpiRegistration },
    ptrp: { name: PTRP_NAME, version: PTRP_VERSION, developerCnpj: arp.profile.developerCnpj, developerName: DEVELOPER_NAME, developerEmail: deps.developerEmail },
    employees,
  });
  const signed = await deps.sign(pkg.bytes);
  const auditRef = deps.hrDb.collection(AEJ_EXPORTS).doc();
  const auditBase = { schemaVersion: 2, workspaceId: context.workspace_id, establishmentId: input.establishmentId,
    startDate: input.startDate, endDate: input.endDate, generatedAt: arp.generatedAt, actorId: context.decoded.uid, layoutVersion: '002',
    filename: pkg.filename, signatureFilename: pkg.signatureFilename, sha256: pkg.sha256, certificateCnpj: signed.certificateCnpj,
    counts: pkg.counts, lineCount: pkg.lineCount, warnings: pkg.warnings.length,
    closureVersions: Object.fromEntries(competences.map((competence, index) => [competence, closures[index].get('status') === 'closed'
      ? closures[index].get('version')
      // Por organização, valem as versões que completaram o mês das pessoas do arquivo, sem identificá-las.
      : [...new Set(persons.map((person) => Number((personClosureView(closures[index].data() as { status?: string; version?: number } | undefined, person.uid))?.version)))].sort((a, b) => a - b)])) };
  await auditRef.set({ ...auditBase, status: 'archiving', createdAt: new Date().toISOString() });
  let artifacts: PersistedFiscalArtifacts | undefined;
  try {
    artifacts = await persistFiscalArtifactPair({ store: deps.fiscalStore, kind: 'aej', workspaceId: context.workspace_id,
      establishmentId: input.establishmentId, exportId: auditRef.id, filename: pkg.filename, content: pkg.bytes,
      expectedSha256: pkg.sha256, signatureFilename: pkg.signatureFilename, signature: Buffer.from(signed.bytes) });
    await auditRef.set({ ...auditBase, status: 'exported', artifacts, completedAt: new Date().toISOString() }, { merge: true });
  } catch (cause) {
    await auditRef.set({ status: 'archive_failed', ...(artifacts ? { artifacts } : {}), updatedAt: new Date().toISOString() }, { merge: true }).catch(() => undefined);
    throw new AppError({ code: 'PTRP_AEJ_ARCHIVE_FAILED', kind: 'TRANSIENT_EXTERNAL', retryable: true,
      safeMessage: 'O AEJ foi gerado, mas não pôde ser arquivado com segurança. Tente novamente.', cause });
  }
  return { filename: pkg.filename, aejBase64: pkg.bytes.toString('base64'), sha256: pkg.sha256, signatureFilename: pkg.signatureFilename,
    signatureBase64: Buffer.from(signed.bytes).toString('base64'), certificateCnpj: signed.certificateCnpj, counts: pkg.counts,
    lineCount: pkg.lineCount, warnings: pkg.warnings, exportId: auditRef.id, archived: true as const };
}
