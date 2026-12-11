import 'server-only';

import { createHash } from 'node:crypto';
import type { DocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import type { z } from 'zod';
import { ingestPayrollPortalFile, payrollPortalInboundId, readBoundedPayrollAttachment } from '@/features/dp/payroll-cycle/inbound.server';
import { payrollSemanticHash as hash } from '@/features/dp/payroll-cycle/semantic-hash';
import { cycleData, liveCycle, payrollPortalError, portalCoverage, portalCycles, portalPayrollDefaults,
  portalRecipient, portalSeal, recipientScope, type PortalPayrollDependencies } from './payroll-portal-scope.server';
import { approvedPortalStatement, portalAcceptsStatement, portalCoverageHash } from './payroll-portal.server';
import type { portalPayrollUpload } from './payroll-portal-schemas';
import type { PortalPrincipal } from './types';

type Upload = z.infer<typeof portalPayrollUpload>;
type Dependencies = PortalPayrollDependencies & { saveFile?: (path: string, bytes: Buffer) => Promise<void> };
const invalidState = () => payrollPortalError('UPLOAD_STATE', 'Este ciclo não recebe este tipo de arquivo agora.');

export async function authorizePortalPayrollUpload(principal: PortalPrincipal, input: Upload,
  deps: Dependencies = portalPayrollDefaults, validateSession: () => Promise<PortalPrincipal>) {
  const protocol = payrollPortalInboundId(input.cycleId, input.kind, principal.memberId, principal.officeId, input.operationId);
  const cycleRef = portalCycles(deps.hrDb).doc(input.cycleId);
  const versions = input.kind === 'statement' ? deps.hrDb.collection('dp_payrollStatementVersions') : deps.hrDb.collection('dp_payrollReceiptVersions');
  const assess = async (tx: Transaction, snap: DocumentSnapshot, replay: boolean) => {
    const session = await validateSession();
    if (hash(recipientScope(session)) !== hash(recipientScope(principal))
      || session.accountType !== 'service_provider' || session.profile !== 'accounting')
      throw payrollPortalError('UPLOAD_ACCESS', 'Acesso ao envio indisponível.', 'AUTHORIZATION');
    const fresh = await portalRecipient(deps, principal.workspaceId, principal.memberId);
    const cycle = cycleData(snap, principal.workspaceId);
    if (fresh.officeId !== principal.officeId || !cycle.portalEnableId || cycle.portalMemberId !== principal.memberId
      || cycle.portalOfficeId !== principal.officeId) throw payrollPortalError('UPLOAD_ACCESS', 'Acesso ao envio indisponível.', 'AUTHORIZATION');
    await liveCycle(deps, tx, cycle);
    const seal = await portalSeal(deps, tx, cycle, principal);
    const proofs = await portalCoverage(deps, tx, cycle, principal);
    if (proofs.length !== cycle.personCount)
      throw payrollPortalError('UPLOAD_SCOPE', 'O lote exige liberação vigente de todas as pessoas e empregadores.', 'AUTHORIZATION');
    let approved = null;
    if (!replay) {
      if (input.kind === 'statement') {
        if (!portalAcceptsStatement(cycle)) throw invalidState();
      } else {
        approved = await approvedPortalStatement(deps, tx, cycle);
        if (!approved) throw invalidState();
      }
    }
    return { coverageHash: portalCoverageHash(cycle, proofs), enableId: seal.id, deliveryManifestHash: seal.manifestHash, approved };
  };
  const initial = await deps.hrDb.runTransaction(async (tx) => {
    const [cycle, previous] = await Promise.all([tx.get(cycleRef), tx.get(versions.doc(protocol))]);
    if (previous.exists && (previous.get('origin.kind') !== 'portal' || previous.get('origin.memberId') !== principal.memberId
      || previous.get('origin.officeId') !== principal.officeId || previous.get('origin.filename') !== input.filename)) throw invalidState();
    const replay = previous.exists && !['receiving', 'archive_failed'].includes(previous.get('status'));
    const coverage = await assess(tx, cycle, replay);
    if (previous.exists && (previous.get('origin.enableId') !== coverage.enableId
      || previous.get('origin.deliveryManifestHash') !== coverage.deliveryManifestHash
      || previous.get('origin.coverageHash') !== coverage.coverageHash)) throw payrollPortalError('UPLOAD_RESERVATION_CHANGED',
        'A liberação mudou e esta tentativa não pode ser retomada. Atualize o fechamento e inicie outro envio.');
    return { cycle, ...coverage };
  }, { readOnly: true });
  return {
    async receive(request: Pick<Request, 'body' | 'headers'>) {
      const type = request.headers.get('content-type')?.trim().toLowerCase();
      const length = request.headers.get('content-length');
      if (type !== 'application/pdf' || request.headers.has('content-encoding') || length !== null && !/^\d{1,10}$/.test(length))
        throw payrollPortalError('UPLOAD_CONTENT_TYPE', 'Envie os bytes de um PDF com Content-Type application/pdf.', 'VALIDATION');
      const bytes = await readBoundedPayrollAttachment(new Response(request.body, { headers: request.headers }));
      if (!bytes?.length || length !== null && Number(length) !== bytes.length)
        throw payrollPortalError('UPLOAD_LENGTH', 'O PDF está vazio, incompleto ou acima de 15 MiB.', 'VALIDATION');
      const operationHash = hash([recipientScope(principal), input, createHash('sha256').update(bytes).digest('hex')]);
      const result = await ingestPayrollPortalFile({ cycle: initial.cycle, kind: input.kind, bytes,
        origin: { memberId: principal.memberId, officeId: principal.officeId, operationId: input.operationId,
          operationHash, coverageHash: initial.coverageHash, enableId: initial.enableId,
          deliveryManifestHash: initial.deliveryManifestHash, filename: input.filename },
        async verify(tx, snap, replay = false) {
          const current = await assess(tx, snap, replay);
          if (initial.enableId !== current.enableId || initial.coverageHash !== current.coverageHash
            || initial.deliveryManifestHash !== current.deliveryManifestHash
            || !replay && hash(initial.approved) !== hash(current.approved)) throw invalidState();
        } }, { hrDb: deps.hrDb, now: deps.now, ...(deps.saveFile ? { saveFile: deps.saveFile } : {}) });
      return { protocol: result.protocol, kind: input.kind, version: result.version, status: result.status, replayed: result.duplicate };
    },
  };
}
