import { PDFDocument } from 'pdf-lib';

import { formatCnpj, formatCpf } from '@/features/dp/rep-p/receipt';

import { appendCalendar, appendHours } from './closing-hours-pdf';
import type { ClosingHours } from './closing-hours';
import { COLORS, PAGE, createKit, pdfSafe } from './closing-pdf-kit';
import { hoursText, MIRROR_RENDERER_VERSION, MIRROR_TITLE, type MirrorAgreement, type MirrorSnapshot } from './mirror-core';

const KIND: Record<string, string> = { include: 'Inclusão', discard: 'Desconsideração', correct: 'Correção (desconsidera e inclui)' };
const ADJUSTMENT_STATUS: Record<string, string> = { in_review: 'em análise', approved: 'aprovado', rejected: 'recusado', cancelled: 'cancelado' };
const ABSENCE_STATUS: Record<string, string> = { approved: 'aprovada', rejected: 'recusada', cancelled: 'cancelada', submitted: 'enviada', in_review: 'em análise', adjustments_requested: 'ajustes pedidos' };
const SHIFT_SWAP_STATUS: Record<string, string> = { pending: 'pendente', awaiting_dp: 'aguardando DP', accepted: 'aprovada', rejected: 'recusada', cancelled: 'cancelada', stale: 'não aplicada' };
const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
const WEEKDAYS = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
const dateBR = (value: string) => value.slice(0, 10).split('-').reverse().join('/');
const whenBR = (value: string | null) => value ? `${dateBR(value)} ${value.slice(11, 16)}` : '-';
export { pdfSafe };
export const mirrorFileName = (snapshot: MirrorSnapshot) => `espelho-ponto-${snapshot.competence}-v${snapshot.closureVersion}.pdf`;

/**
 * Espelho de ponto do mês fechado, derivado só do instantâneo gravado. A assinatura do trabalhador é feita na Autentique,
 * no pacote do fechamento com o contracheque; a empresa assina o pacote com o e-CNPJ. Concordância antiga (até 20/10/2026)
 * continua impressa quando existir.
 */
export async function renderMirrorPdf(snapshot: MirrorSnapshot, snapshotHash: string, agreement: MirrorAgreement | null, options: { preview?: boolean; hours?: ClosingHours | null } = {}): Promise<Buffer> {
  const shiftSwaps = snapshot.shiftSwaps ?? [];
  const document = await PDFDocument.create({ updateMetadata: false });
  const created = new Date(Date.parse(snapshot.generatedAt));
  document.setTitle(`${MIRROR_TITLE} - ${snapshot.competence} - versão ${snapshot.closureVersion}`);
  document.setSubject(`Instantâneo SHA-256 ${snapshotHash}`);
  document.setCreator(MIRROR_RENDERER_VERSION);
  document.setProducer(MIRROR_RENDERER_VERSION);
  document.setCreationDate(created);
  document.setModificationDate(created);
  const kit = await createKit(document, { landscape: true });
  const margin = PAGE.margin;
  const paragraph = (value: string, size = 8.5, strong = false, muted = false) => kit.paragraph(value, { size, font: strong ? 'bold' : 'regular', color: muted ? COLORS.muted : COLORS.ink });
  const [year, month] = snapshot.competence.split('-').map(Number);

  kit.heading(`Fechamento de ponto · ${MONTHS[month - 1]} de ${year}`, MIRROR_TITLE,
    `Competência: ${MONTHS[month - 1]} de ${year} · versão ${snapshot.closureVersion} do fechamento`);
  paragraph(`Empregador: ${snapshot.employer.legalName ?? 'não informado'}${snapshot.employer.cnpj ? ` · CNPJ ${formatCnpj(snapshot.employer.cnpj)}` : ''}`, 9);
  paragraph(`Trabalhador: ${snapshot.employee.name}${snapshot.employee.cpf ? ` · CPF ${formatCpf(snapshot.employee.cpf)}` : ''}`, 9, true);
  if (snapshot.truncated) paragraph('Atenção: o mês tem mais batidas do que este espelho comporta; fale com o DP.', 8, true);
  if (options.hours) appendCalendar(kit, snapshot, options.hours);

  kit.section('Batidas dia a dia', 90);
  paragraph(`Batidas originais do REP-P com o NSR; (D) desconsiderada por ajuste aprovado, (I) incluída por ajuste aprovado. A batida original nunca é apagada. Lidas do REP-P em ${whenBR(snapshot.arpReading.readAt)}: ${snapshot.arpReading.count} batidas${snapshot.arpReading.maxNsr ? `, maior NSR ${snapshot.arpReading.maxNsr}` : ''}.`, 7.5, false, true);
  paragraph('A coluna "Soma (conferência)" soma os intervalos entre pares de batidas: não é apuração, saldo nem banco de horas.', 7.8, true);
  if (snapshot.days.length) kit.table([
    { title: 'DIA', x: margin + 6, width: 52, font: 'bold' }, { title: 'ESCALA', x: margin + 62, width: 130 },
    { title: 'BATIDAS', x: margin + 200, width: 350 }, { title: 'SOMA (CONF.)', x: margin + 558, width: 56 },
    { title: 'AUSÊNCIA', x: margin + 622, width: kit.contentWidth - 626 },
  ], snapshot.days.map((day) => {
    const date = new Date(`${day.date}T12:00:00Z`);
    const punches = day.punches.map((item) => `${item.time}${item.mark === 'discarded' ? ' (D)' : item.mark === 'included' ? ' (I)' : ''}${item.nsr ? ` #${item.nsr}` : ''}`).join('  ') || '-';
    return [`${dateBR(day.date).slice(0, 5)} ${WEEKDAYS[date.getUTCDay()]}`, day.shift ?? '-', punches, hoursText(day.pairedMinutes), day.absences.join('; ')];
  }), { size: 7.8 });
  else paragraph('Nenhum dia com escala, batida ou ausência neste mês.');
  if (options.hours) appendHours(kit, options.hours);

  kit.section('Declaração do fechamento', snapshot.adjustments.length ? 150 : 40);
  const actor = (uid: string | null) => uid ? snapshot.actors[uid] ?? `usuário ${uid.slice(0, 8)}` : '-';
  paragraph('Ajustes de ponto (todos, inclusive recusados e cancelados)', 9, true);
  if (!snapshot.adjustments.length) paragraph('Nenhum pedido de ajuste no mês.', 8.5);
  const tone = { approved: [COLORS.tealDark, COLORS.tealSoft], rejected: [COLORS.red, COLORS.redSoft], in_review: [COLORS.amber, COLORS.amberSoft], cancelled: [COLORS.muted, COLORS.line] } as const;
  snapshot.adjustments.forEach((item, index) => {
    const operations = item.operations?.length ? item.operations : [{ kind: item.kind, original: item.original, inclusion: item.inclusion }];
    const rows: Array<[string, string]> = operations.map((operation, position) => [operations.length > 1 ? `Alteração ${position + 1}` : 'Alteração',
      `${operation.original ? operation.original.inclusionId ? `batida incluída por ajuste às ${operation.original.markedAt.slice(11, 16)}` : `original ${operation.original.markedAt.slice(11, 16)} (NSR ${operation.original.nsr})` : 'sem batida original'}${operation.inclusion ? `, incluída ${operation.inclusion.markedAt.slice(11, 16)}` : ''}`]);
    rows.push(['Pedido', `${actor(item.requestedBy)} em ${whenBR(item.requestedAt)}`], ['Justificativa', item.reason]);
    if (item.decidedBy) rows.push(['Decisão', `${actor(item.decidedBy)} em ${whenBR(item.decidedAt)}`]);
    if (item.decidedBy && item.decisionReason) rows.push(['Motivo da decisão', item.decisionReason]);
    const [color, background] = tone[item.status as keyof typeof tone] ?? tone.cancelled;
    const label = ADJUSTMENT_STATUS[item.status] ?? item.status;
    kit.entry(`${index + 1}. ${dateBR(item.workDate)} · ${KIND[item.kind]}`, { text: label.toUpperCase(), color, background }, rows);
  });
  kit.space(4);
  paragraph('Ausências (sem motivo nem anexo)', 9, true);
  if (!snapshot.absences.length) paragraph('Nenhuma ausência no mês.', 8.5);
  for (const item of snapshot.absences) {
    paragraph(`${item.typeName} · ${item.startDate === item.endDate ? dateBR(item.startDate) : `${dateBR(item.startDate)} a ${dateBR(item.endDate)}`}${item.startTime && item.endTime ? ` ${item.startTime}-${item.endTime}` : ''} · ${item.quantity} ${item.unit === 'hour' ? 'h' : item.quantity === 1 ? 'dia' : 'dias'} · ${ABSENCE_STATUS[item.status] ?? item.status}${item.approval === 'tacit_timeout' ? ' por decurso de prazo' : item.approval === 'review' ? ' por análise' : ''}${item.decidedBy ? ` · decidido por ${actor(item.decidedBy)} em ${whenBR(item.decidedAt)}` : ''}.`, 8.5);
  }
  paragraph('Trocas de turno (manifestações autenticadas)', 9, true);
  if (!shiftSwaps.length) paragraph('Nenhuma troca de turno no mês.', 8.5);
  for (const item of shiftSwaps) {
    const requester = item.requesterUid === snapshot.employee.uid;
    const own = requester ? item.offeredShift : item.requestedShift;
    const incoming = requester ? item.requestedShift : item.offeredShift;
    const counterpart = requester ? item.targetName : item.requesterName;
    paragraph(`${dateBR(item.date)} · ${SHIFT_SWAP_STATUS[item.status] ?? item.status} · ${item.unitName} · meu turno ${own.startTime}-${own.endTime} por ${incoming.startTime}-${incoming.endTime}, com ${counterpart}.${item.reason ? ` Motivo: ${item.reason}.` : ''}`, 8.5);
    for (const act of item.acts) paragraph(`${act.actorName} em ${whenBR(act.at)}: ${act.declaration}`, 7.5, false, true);
  }

  kit.section(agreement ? 'Concordância do trabalhador' : 'Assinaturas');
  paragraph(agreement
    ? `Concordo com este espelho. Registrado eletronicamente por ${snapshot.employee.name} em ${whenBR(agreement.at)} (${agreement.clockSource === 'hora_legal' ? 'Hora Legal' : 'relógio do servidor'}, ${agreement.channel === 'mobile' ? 'pelo Coala Go com atestação do aplicativo' : 'pelo sistema web'}), sobre o instantâneo ${agreement.snapshotHash}.`
    : 'Este espelho é enviado ao trabalhador para assinatura na Autentique, junto com o contracheque do mês, no pacote do fechamento; a assinatura da empresa com o certificado digital (e-CNPJ) acompanha o pacote em arquivo separado. Este arquivo avulso não é assinado. Divergência pode ser apresentada ao Departamento Pessoal a qualquer tempo.');

  const footer = options.preview ? 'Prévia do modelo com dados fictícios - sem validade.'
    : `Fechamento v${snapshot.closureVersion} · declaração ${snapshot.manifestHash.slice(0, 16)} · instantâneo ${snapshotHash.slice(0, 16)} · gerado em ${whenBR(snapshot.generatedAt)} (${snapshot.clockSource === 'hora_legal' ? 'Hora Legal' : 'relógio do servidor'}) · ${MIRROR_RENDERER_VERSION}`;
  kit.footer(footer);
  return Buffer.from(await document.save({ useObjectStreams: false }));
}
