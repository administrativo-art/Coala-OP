import 'server-only';

import { createHash } from 'node:crypto';
import type { DocumentSnapshot, Transaction } from 'firebase-admin/firestore';
import { payrollSemanticHash as hash } from '@/features/dp/payroll-cycle/semantic-hash';
import { compareStatementFindings, printedStatementKey, statementFindingId, statementPrintedPersonSchema,
  type Finding } from '@/features/dp/payroll-cycle/statement';
import type { ProviderClosureRelease } from './closure-types';
import type { PortalCycle, PortalPayrollDependencies } from './payroll-portal-scope.server';

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
const id = /^[a-f0-9]{64}$/;
const clean = (value: string | null) => value?.replace(/(?<!\d)\d{3}\.?\d{3}\.?\d{3}-?\d{2}(?!\d)/g, '[CPF oculto]') ?? null;
const scoped = (doc: DocumentSnapshot, cycle: PortalCycle) =>
  doc.exists && doc.get('workspaceId') === cycle.workspaceId && doc.get('cycleId') === cycle.id;

function safeFinding(finding: Finding) {
  return { code: clean(finding.code), side: finding.side, reference: clean(finding.reference),
    description: clean(finding.description) ?? '', amountCents: finding.amountCents, issue: finding.issue };
}

async function boundEntry(deps: PortalPayrollDependencies, tx: Transaction, cycle: PortalCycle,
  version: DocumentSnapshot, binding: DocumentSnapshot, release: ProviderClosureRelease, employeeId: string) {
  const uid = release.employeeUid, cnpj = release.content.employer.cnpj;
  const statementHash = version.get('statementHash'), number = version.get('version');
  const registration = binding.get('accountantRegistration');
  if (!scoped(version, cycle) || !id.test(statementHash) || !Number.isSafeInteger(number)
    || binding.get('workspaceId') !== cycle.workspaceId || binding.get('competence') !== cycle.competence
    || binding.get('uid') !== uid || binding.get('employeeId') !== employeeId || binding.get('employerCnpj') !== cnpj
    || binding.get('fiscalEmployerUnitId') !== release.employerUnitId || binding.get('employmentHistoryId') !== release.historyId
    || binding.get('employmentRevision') !== release.historyRevision || binding.get('statementVersionId') !== version.id
    || binding.get('statementHash') !== statementHash || typeof registration !== 'string'
    || binding.get('id') !== sha(JSON.stringify([cycle.workspaceId, cycle.competence, cnpj, registration]))) return null;
  const entries = await tx.get(deps.hrDb.collection('dp_payrollStatementEntries').where('cycleId', '==', cycle.id)
    .where('version', '==', number).where('printedKey', '==', cnpj + ':' + registration).limit(2));
  const entry = entries.docs[0];
  if (entries.size !== 1 || !scoped(entry, cycle) || entry.get('versionId') !== version.id || entry.get('statementHash') !== statementHash
    || entry.get('pageNumber') !== binding.get('sourcePage') || entry.get('pageTextHash') !== binding.get('sourcePageTextHash')
    || !id.test(entry.get('pageId'))) return null;
  const parsed = statementPrintedPersonSchema.safeParse(entry.get('printed'));
  if (!parsed.success || printedStatementKey(parsed.data) !== cnpj + ':' + registration
    || parsed.data.continuesOnNextPage || parsed.data.printedCompetence !== cycle.competence) return null;
  const [page, review] = await Promise.all([
    tx.get(deps.hrDb.collection('dp_payrollStatementPages').doc(entry.get('pageId'))),
    tx.get(deps.hrDb.collection('dp_payrollStatementPeople').doc(sha(version.id + ':' + uid))),
  ]);
  const analysis = entry.get('analysis'), comparison = entry.get('comparison');
  const analysisHash = hash({ statementHash, pageTextHash: entry.get('pageTextHash'), promptVersion: entry.get('promptVersion'),
    schemaVersion: entry.get('schemaVersion'), printed: entry.get('printed'), analysis, comparison });
  if (!scoped(page, cycle) || page.get('versionId') !== version.id || page.get('statementHash') !== statementHash
    || page.get('pageNumber') !== entry.get('pageNumber') || page.get('pageTextHash') !== entry.get('pageTextHash')
    || !Array.isArray(page.get('entryIds')) || !page.get('entryIds').includes(entry.id)
    || entry.get('analysisHash') !== analysisHash || !Array.isArray(analysis?.findings) || analysis.findings.length > 200) return null;
  const reviewMatches = scoped(review, cycle) && review.get('versionId') === version.id && review.get('uid') === uid
    && review.get('employeeId') === employeeId && review.get('statementHash') === statementHash
    && review.get('entryId') === entry.id && review.get('analysisHash') === analysisHash
    && review.get('bindingId') === binding.get('id') && review.get('bindingVersion') === binding.get('version');
  return { entry, printed: parsed.data, findings: analysis.findings as Finding[], analysisHash,
    review: reviewMatches ? { status: String(review.get('status')), version: Number(review.get('reviewVersion')),
      ruleCoverage: String(review.get('ruleCoverage')) } : { status: 'not_reviewed', version: 0 } };
}

export async function portalPersonStatement(deps: PortalPayrollDependencies, tx: Transaction, cycle: PortalCycle,
  proof: { release: ProviderClosureRelease; employeeId: string | null }) {
  if (!cycle.latestStatementVersionId || !id.test(cycle.latestStatementVersionId) || !proof.employeeId
    || !/^[A-Za-z0-9_-]{1,180}$/.test(proof.employeeId)) return null;
  const { release, employeeId } = proof, uid = release.employeeUid;
  const [version, employee, bindings] = await Promise.all([
    tx.get(deps.hrDb.collection('dp_payrollStatementVersions').doc(cycle.latestStatementVersionId)),
    tx.get(deps.hrDb.collection('employees').doc(employeeId)),
    tx.get(deps.hrDb.collection('dp_payrollIdentityBindings').where('workspaceId', '==', cycle.workspaceId)
      .where('competence', '==', cycle.competence).where('uid', '==', uid)
      .where('statementVersionId', '==', cycle.latestStatementVersionId).limit(2)),
  ]);
  if (!['awaiting_review', 'approved'].includes(version.get('status')) || employee.get('auth_uid') !== uid
    || (employee.get('workspaceId') != null && employee.get('workspaceId') !== cycle.workspaceId) || bindings.size !== 1) return null;
  const current = await boundEntry(deps, tx, cycle, version, bindings.docs[0], release, employeeId);
  if (!current) return null;
  let comparison: { resolved: ReturnType<typeof safeFinding>[]; continued: ReturnType<typeof safeFinding>[]; fresh: ReturnType<typeof safeFinding>[] } | null = null;
  if (version.get('version') > 1) {
    const previous = await tx.get(deps.hrDb.collection('dp_payrollStatementVersions').where('cycleId', '==', cycle.id)
      .where('version', '==', version.get('version') - 1).limit(2));
    if (previous.size === 1 && scoped(previous.docs[0], cycle)) {
      const review = await tx.get(deps.hrDb.collection('dp_payrollStatementPeople').doc(sha(previous.docs[0].id + ':' + uid)));
      const bindingId = review.get('bindingId'), bindingVersion = review.get('bindingVersion');
      if (scoped(review, cycle) && id.test(bindingId) && Number.isSafeInteger(bindingVersion) && bindingVersion > 0) {
        const event = await tx.get(deps.hrDb.collection('dp_payrollIdentityBindingEvents').doc(bindingId + '_' + bindingVersion));
        const old = await boundEntry(deps, tx, cycle, previous.docs[0], event, release, employeeId);
        if (old && old.review.status !== 'not_reviewed') {
          const result = compareStatementFindings(old.findings, current.findings);
          comparison = { resolved: result.resolved.map(safeFinding), continued: result.continued.map(safeFinding), fresh: result.fresh.map(safeFinding) };
        }
      }
    }
  }
  const { printed, entry } = current;
  return { versionId: version.id, version: Number(version.get('version')), statementHash: String(version.get('statementHash')),
    approved: version.get('status') === 'approved' && cycle.latestStatementVersionId === version.id
      && cycle.approvedStatementVersionId === version.id && cycle.approvedStatementHash === version.get('statementHash')
      && ['awaiting_receipts', 'receipt_review', 'financial_handoff', 'documents_available'].includes(cycle.status),
    entryId: entry.id, analysisHash: current.analysisHash, pageNumber: Number(entry.get('pageNumber')),
    printed: { employerCnpj: printed.employerCnpj, registration: clean(printed.registration),
      printedName: clean(printed.printedName), printedCompetence: printed.printedCompetence,
      lines: printed.lines.map((line) => ({ ...line, code: clean(line.code), description: clean(line.description) ?? '', reference: clean(line.reference) })),
      totals: printed.totals.map((total) => ({ ...total, label: clean(total.label) ?? '' })),
      bases: printed.bases.map((base) => ({ ...base, label: clean(base.label) ?? '' })) },
    findings: current.findings.map((finding, index) => ({ id: statementFindingId(entry.id, index, finding), ...safeFinding(finding) })),
    review: current.review, comparison, calculationCoverage: 'document_math_only' as const, quantityComparisons: [] };
}
