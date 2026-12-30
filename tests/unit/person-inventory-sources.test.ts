import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { PERSON_SOURCES, sourceById } from '../../src/features/privacy/person-inventory';
import { canViewPersonSource, canViewPersonRecord } from '../../src/features/privacy/person-inventory.server';
import { responsibilityParticipantKeys } from '../../src/features/dp/responsibility-coverage/model';

test('catálogo e contagens preservam atores legados sem declarar coleção não pessoal ou cobertura live', () => {
  const classification = JSON.parse(readFileSync('config/person-source-classification.json', 'utf8'));
  const expected: Record<string, string[]> = {
    repositionRequests: ['requestedBy.userId','reviewedBy.userId'],
    stockAuditSessions: ['auditedBy.userId', 'createdBy', 'updatedBy', 'completedBy', 'reviewedBy'],
    products: ['createdBy', 'updatedBy'], baseProducts: ['createdBy', 'updatedBy'],
  };
  assert.equal(sourceById('stock-count-reviewers-gap')?.field, 'reviewedBy');
  const denied = { workspace_id: 'coala', isDefaultAdmin: false, userDoc: {}, permissions: {} } as Parameters<typeof canViewPersonSource>[0];
  for (const [collection, fields] of Object.entries(expected)) {
    assert.equal(classification.nonPersonalCollections.includes(collection), false);
    const sources = PERSON_SOURCES.filter(source => source.collection === collection);
    assert.deepEqual(sources.map(source => source.field).sort(), fields.sort());
    for (const source of sources) {
      assert.equal(source.role, 'actor'); assert.equal(source.namespace, 'main.users');
      assert.equal(source.coverage, 'legacy_gap'); assert.ok(classification.approvedLegacyGaps.includes(source.id));
      assert.match(source.reason ?? '', /Descoberta pessoal indisponível/);
      assert.equal(canViewPersonSource(denied, source), false);
    }
  }
});

test('foto de sangria separa autor main.users de operador PDV e mantém escopo da unidade', () => {
  const creator = sourceById('cash-photo-creators')!, pdv = sourceById('cash-evidence-pdv-operators')!;
  assert.equal(creator.namespace, 'main.users'); assert.equal(creator.field, 'createdBy'); assert.equal(creator.role, 'actor');
  assert.equal(pdv.namespace, 'pdvlegal.usuariopdv'); assert.equal(pdv.field, 'source.operatorId'); assert.equal(pdv.role, 'subject');
  const actor = { workspace_id: 'w', isDefaultAdmin: false, userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: ['u'] },
    permissions: { financial: { view: true, cashClosures: { view: true } } } } as Parameters<typeof canViewPersonRecord>[0];
  assert.equal(canViewPersonRecord(actor, creator, { workspaceId: 'w', unitId: 'u' }), true);
  assert.equal(canViewPersonRecord(actor, creator, { workspaceId: 'w', unitId: 'other' }), false);
  assert.equal(canViewPersonRecord(actor, creator, { workspaceId: 'other', unitId: 'u' }), false);
  assert.equal(canViewPersonRecord({ ...actor, permissions: {} } as typeof actor, creator, { workspaceId: 'w', unitId: 'u' }), false);
});

test('Coberturas descobrem somente pessoas nomeadas e separam ator humano da migração técnica', () => {
  assert.deepEqual(responsibilityParticipantKeys([
    { kind: 'people', personIds: ['ana', 'ana', 'bia'] },
    { kind: 'role', jobRoleId: 'ana' },
    { kind: 'function', functionId: 'bia' },
  ]), ['main.users:ana', 'main.users:bia']);
  for (const collection of ['dp_responsibilityCoverages', 'dp_responsibilityCoverageAudit']) {
    const participant = PERSON_SOURCES.find((source) => source.collection === collection && source.role === 'participant')!;
    const actorSource = PERSON_SOURCES.find((source) => source.collection === collection && source.role === 'actor')!;
    assert.equal(participant.field, 'participantKeys');
    assert.equal(actorSource.field, 'actorKeys');
    assert.equal(participant.permissionPolicy, 'responsibility-admin');
    const admin = { workspace_id: 'w', isDefaultAdmin: true, userDoc: {}, permissions: { dp: { view: true, responsibilities: { manage: true } } } } as Parameters<typeof canViewPersonSource>[0];
    assert.equal(canViewPersonRecord(admin, participant, { workspaceId: 'w' }), true);
    assert.equal(canViewPersonRecord(admin, actorSource, { workspaceId: 'other' }), false);
    assert.equal(canViewPersonSource({ ...admin, permissions: { dp: { view: true } } } as typeof admin, participant), false);
    assert.equal(canViewPersonSource({ ...admin, viewAs: { targetUserId: 'other', targetUsername: 'Teste', readOnly: true } }, actorSource), false);
  }
});

test('ciclo regional da folha separa equipe congelada e operadores no inventário', () => {
  const subject = sourceById('payroll-cycle-subjects')!;
  const actor = sourceById('payroll-cycle-actors')!;
  const event = sourceById('payroll-cycle-event-actors')!;
  assert.equal(subject.collection, 'dp_payrollCycles'); assert.equal(subject.field, 'subjectKeys'); assert.equal(subject.role, 'subject');
  assert.equal(actor.field, 'actorKeys'); assert.equal(actor.role, 'actor');
  assert.equal(event.collection, 'dp_payrollCycleEvents'); assert.equal(event.role, 'actor');
  const authorized = { workspace_id: 'w', userDoc: { unitAccessScope: 'all' }, isDefaultAdmin: false,
    permissions: { dp: { view: true, payroll: { view: true } } } } as Parameters<typeof canViewPersonSource>[0];
  assert.equal(canViewPersonRecord(authorized, subject, { workspaceId: 'w' }), true);
  assert.equal(canViewPersonRecord(authorized, subject, { workspaceId: 'other' }), false);
  assert.equal(canViewPersonSource({ ...authorized, userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: ['A'] } } as typeof authorized, subject), false);
  assert.equal(canViewPersonSource({ ...authorized, permissions: { dp: { view: true } } } as typeof authorized, subject), false);
  assert.equal(sourceById('closure-version-people-gap')?.coverage, 'legacy_gap');
});

test('folha descobre histórico fiscal e recibo por UID/RH sem confundir ator com titular', () => {
  const history = sourceById('employment-reference-history-subjects')!;
  assert.equal(history.database, 'main');
  assert.equal(history.collection, 'dp_employmentReferenceHistories');
  assert.equal(history.field, 'userId');
  assert.equal(history.namespace, 'main.users');
  assert.equal(history.coverage, 'live');
  const receipt = sourceById('payroll-receipt-owner-subjects')!;
  const event = sourceById('payroll-receipt-event-actors')!;
  assert.equal(receipt.role, 'subject');
  assert.equal(receipt.field, 'subjectKeys');
  assert.equal(event.role, 'actor');
  assert.equal(event.field, 'actorKeys');
  const source = sourceById('payroll-statement-source-participants')!;
  const rubric = sourceById('payroll-rubric-event-subjects')!;
  const rubricActor = sourceById('payroll-rubric-event-actors')!;
  const reviewEvent = sourceById('payroll-statement-review-event-subjects')!;
  const reviewActor = sourceById('payroll-statement-review-event-actors')!;
  const reminder = sourceById('payroll-reminder-recipients')!;
  for (const entry of [source, rubric, rubricActor, reviewEvent, reviewActor, reminder]) {
    assert.equal(entry.database, 'hr');
    assert.equal(entry.coverage, 'live');
    assert.equal(entry.namespace, 'subjectKeys');
  }
  assert.equal(source.field, 'subjectKeys');
  assert.equal(rubric.role, 'participant');
  assert.equal(rubricActor.role, 'actor');
  assert.equal(reviewEvent.role, 'subject');
  assert.equal(reviewActor.role, 'actor');
  assert.equal(reminder.role, 'subject');
  const authorized = { workspace_id: 'w', userDoc: { unitAccessScope: 'all' }, isDefaultAdmin: false,
    permissions: { dp: { view: true, payroll: { view: true } } } } as Parameters<typeof canViewPersonRecord>[0];
  assert.equal(canViewPersonRecord(authorized, source, { workspaceId: 'w' }), true);
  assert.equal(canViewPersonRecord(authorized, rubricActor, { workspaceId: 'foreign' }), false);
});

test('vínculo privado de nota descobre o ator exato, respeita workspace e tem índice de grupo', () => {
  const source = sourceById('financial-expense-invoice-link-actors')!;
  assert.equal(source.parentCollection, 'expenses');
  assert.equal(source.collection, 'invoiceFiles');
  assert.equal(source.field, 'linkedBy');
  assert.equal(source.namespace, 'main.users');
  assert.equal(source.role, 'actor');
  const actor = { workspace_id: 'coala', isDefaultAdmin: true, permissions: {}, userDoc: {} } as Parameters<typeof canViewPersonRecord>[0];
  assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'coala' }), true);
  assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'outra' }), false);
  const config = JSON.parse(readFileSync('firestore.financial.indexes.json', 'utf8'));
  const field = config.fieldOverrides.find((entry: { collectionGroup: string; fieldPath: string }) =>
    entry.collectionGroup === source.collection && entry.fieldPath === source.field);
  assert.ok(field?.indexes.some((entry: { order?: string; queryScope: string }) =>
    entry.order === 'ASCENDING' && entry.queryScope === 'COLLECTION_GROUP'));
});

test('boleto anexado identifica o operador por UID com autorização administrativa e workspace estrito', () => {
  const source = sourceById('financial-expense-boleto-uploaders')!;
  assert.equal(source.collection, 'expenseBoletoAttachments');
  assert.equal(source.field, 'uploadedBy');
  assert.equal(source.namespace, 'main.users');
  assert.equal(source.role, 'actor');
  const admin = { workspace_id: 'coala', isDefaultAdmin: true, permissions: {}, userDoc: {} } as Parameters<typeof canViewPersonRecord>[0];
  assert.equal(canViewPersonRecord(admin, source, { workspaceId: 'coala', uploadedBy: 'financeiro-demo' }), true);
  assert.equal(canViewPersonRecord(admin, source, { workspaceId: 'other', uploadedBy: 'financeiro-demo' }), false);
  assert.equal(canViewPersonRecord(admin, source, { uploadedBy: 'financeiro-demo' }), false);
  assert.equal(canViewPersonRecord({ ...admin, isDefaultAdmin: false }, source, { workspaceId: 'coala', uploadedBy: 'financeiro-demo' }), false);
});

test('consulta do operador da indicação Pix tem índice de grupo implantável', () => {
  const source = sourceById('financial-purchase-pix-event-confirmers')!;
  const config = JSON.parse(readFileSync('firestore.financial.indexes.json', 'utf8'));
  const field = config.fieldOverrides.find((entry: { collectionGroup: string; fieldPath: string }) =>
    entry.collectionGroup === source.collection && entry.fieldPath === source.field);
  assert.ok(field?.indexes.some((entry: { order?: string; queryScope: string }) =>
    entry.order === 'ASCENDING' && entry.queryScope === 'COLLECTION_GROUP'));
});

test('retificações patrimoniais identificam apenas o ator no namespace e workspace exatos', () => {
  const source = sourceById('asset-history-correction-actors')!;
  assert.equal(source.role, 'actor'); assert.equal(source.field, 'actor.userId');
  assert.equal(source.collection, 'assetHistoryCorrections');
  const actor = { workspace_id: 'coala', permissions: { assets: { view: true, viewHistory: true } }, userDoc: {} } as Parameters<typeof canViewPersonRecord>[0];
  assert.equal(canViewPersonSource(actor, source), true);
  assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'coala', actor: { userId: 'ana', namespace: 'main.users' } }), true);
  assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'outra', actor: { userId: 'ana', namespace: 'main.users' } }), false);
  assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'coala', actor: { userId: 'ana' } }), false);
  assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'coala', actor: { userId: 'ana', namespace: 'hr.employees' } }), false);
  assert.equal(canViewPersonSource({ ...actor, permissions: { ...actor.permissions, assets: { ...actor.permissions.assets, viewHistory: false } } }, source), false);
});

test('every registered source declares an exact namespace, field, role and honest coverage', () => {
  assert.equal(new Set(PERSON_SOURCES.map((source) => source.id)).size, PERSON_SOURCES.length);
  for (const source of PERSON_SOURCES) {
    assert.ok(['main', 'hr', 'financial', 'rep-p'].includes(source.database));
    assert.ok(source.collection && source.field && source.namespace);
    assert.ok(source.permissionPolicy && source.scopePolicy);
    assert.ok(['source-policy', 'document-policy', 'rep-p-statutory', 'financial-policy', 'privacy-ttl', 'audit-ttl', 'cursor-ttl'].includes(source.retention));
    assert.ok(['subject', 'owner', 'actor', 'signer', 'participant'].includes(source.role));
    assert.ok(['main.users', 'main.entities', 'main.providerMembers', 'main.diarists', 'hr.employees', 'hr.candidates', 'hr.onboardingPersons', 'pdvlegal.usuariopdv', 'subjectKeys'].includes(source.namespace));
    assert.ok(source.coverage === 'live' || source.coverage === 'legacy_gap' && source.reason);
    assert.equal(sourceById(source.id), source);
  }
  assert.equal(sourceById('not-registered'), undefined);
  assert.equal(sourceById('generated-document-actors')?.role, 'actor');
  assert.equal(sourceById('signature-signers')?.role, 'signer');
  assert.equal(sourceById('signature-actors')?.role, 'actor');
  assert.equal(sourceById('signature-actors')?.scopePolicy, 'admin-global');
  assert.equal(sourceById('generated-documents')?.role, 'subject');
  assert.equal(sourceById('financial-document_receipt-payments')?.namespace, 'hr.employees');
  assert.equal(sourceById('financial-document_receipt-payments')?.coverage, 'live');
  assert.equal(sourceById('financial-receipt-preparation-actors')?.namespace, 'main.users');
  assert.equal(sourceById('financial-receipt-preparation-actors')?.role, 'actor');
  assert.equal(sourceById('financial-receipt-preparation-actors')?.parentCollection, 'bankPaymentRequests');
  assert.equal(sourceById('generated-document-actors')?.namespace, 'main.users');
  assert.equal(sourceById('schedule-shift-subjects')?.field, 'userId');
  assert.equal(sourceById('schedule-shift-subjects')?.parentCollection, 'dp_schedules');
  assert.equal(sourceById('schedule-responsibility-subjects')?.role, 'subject');
  assert.equal(sourceById('schedule-publishers')?.role, 'actor');
  for (const id of ['financial-inbox-reviewers', 'financial-inbox-archivers', 'financial-inbox-event-actors', 'financial-expense-creators']) {
    const source = sourceById(id);
    assert.equal(source?.database, 'financial');
    assert.equal(source?.role, 'actor');
    assert.equal(source?.namespace, 'main.users');
    assert.equal(source?.coverage, 'live');
    assert.equal(source?.scopePolicy, 'finance-workspace');
  }
  assert.equal(sourceById('financial-inbox-event-actors')?.parentCollection, 'financialInboxMessages');
  assert.equal(sourceById('financial-inbox-event-actors')?.field, 'actorId');
});
test('unknown permission policy denies by default', () => {
  const actor = { isDefaultAdmin: false, permissions: { dp: { collaborators: { view: true } } }, userDoc: { unitAccessScope: 'all' } } as Parameters<typeof canViewPersonSource>[0];
  const source = { ...PERSON_SOURCES[0], permissionPolicy: 'unknown' } as unknown as Parameters<typeof canViewPersonSource>[1];
  assert.equal(canViewPersonSource(actor, source), false);
  assert.equal(canViewPersonSource(actor, PERSON_SOURCES[0]), true);
});

test('diaristas separam a identidade, a pessoa substituída e o autor com escopo explícito', () => {
  const directory = sourceById('diarist-directory')!;
  const events = sourceById('diarist-coverage-events')!;
  assert.deepEqual([directory.namespace, directory.role, directory.field], ['main.diarists', 'subject', '__name__']);
  assert.deepEqual([events.namespace, events.role, events.field, events.queryMode], ['main.diarists', 'subject', 'diaristIds', 'array-contains']);
  assert.equal(sourceById('diarist-coverage-event-replaced-users')?.role, 'participant');
  assert.equal(sourceById('diarist-coverage-event-actors')?.role, 'actor');
  const actor = { workspace_id: 'coala', isDefaultAdmin: false, userDoc: { unitAccessScope: 'all' },
    permissions: { dp: { view: true, schedules: { view: true }, diarists: { manage: true } } } } as Parameters<typeof canViewPersonRecord>[0];
  assert.equal(canViewPersonSource(actor, directory), true);
  assert.equal(canViewPersonSource({ ...actor, userDoc: { ...actor.userDoc, unitAccessScope: 'selected' } }, directory), false);
  assert.equal(canViewPersonRecord(actor, events, { workspaceId: 'coala', coverageId: 'c1' }), true);
  assert.equal(canViewPersonRecord(actor, events, { workspaceId: 'other', coverageId: 'c1' }), false);
  assert.equal(canViewPersonRecord(actor, events, { workspaceId: 'coala', directoryDiaristId: 'd1' }), false);
});

test('entity person sources are exact and keep supplier, request and actor roles separate', () => {
  for (const [id, collection, field] of [
    ['entity-persons', 'entities', '__name__'],
    ['financial-entity-person-expenses', 'expenses', 'supplierId'],
    ['financial-purchase-pix-receivers', 'expenses', 'purchasePixIndication.beneficiaryEntityId'],
    ['financial-entity-person-pix-requests', 'bankPaymentRequests', 'beneficiaryReference.sourceId'],
    ['supplier-payment-profile-entity-persons', 'supplierPaymentProfiles', '__name__'],
  ]) {
    const source = sourceById(id)!;
    assert.equal(source.collection, collection);
    assert.equal(source.field, field);
    assert.equal(source.namespace, 'main.entities');
    assert.equal(source.role, 'subject');
    assert.equal(source.permissionPolicy, 'financial-counterparty');
    assert.equal(source.coverage, 'live');
  }
  assert.equal(sourceById('financial-expense-creators')?.namespace, 'main.users');
  assert.equal(sourceById('supplier-payment-profile-validators')?.role, 'actor');
  for (const [sourceId, collection, field] of [
    ['financial-purchase-pix-expense-confirmers', 'expenses', 'purchasePixIndication.confirmedBy'],
    ['financial-purchase-pix-request-confirmers', 'bankPaymentRequests', 'purchasePixIndication.confirmedBy'],
    ['financial-purchase-pix-event-confirmers', 'events', 'purchasePixIndication.confirmedBy'],
  ]) {
    const source = sourceById(sourceId)!;
    assert.equal(source.collection, collection);
    assert.equal(source.field, field);
    assert.equal(source.namespace, 'main.users');
    assert.equal(source.role, 'actor');
    assert.equal(source.coverage, 'live');
  }
  const actor = { isDefaultAdmin: false, workspace_id: 'w', userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: ['A'] },
    permissions: { financial: { view: true, expenses: { view: true }, paymentRequests: { view: true } } } } as Parameters<typeof canViewPersonRecord>[0];
  const expense = sourceById('financial-entity-person-expenses')!;
  assert.equal(canViewPersonRecord(actor, expense, { workspaceId: 'w', unitId: 'A' }), true);
  assert.equal(canViewPersonRecord(actor, expense, { workspaceId: 'w', unitId: 'B' }), false);
  assert.equal(canViewPersonRecord(actor, expense, { workspaceId: 'other', unitId: 'A' }), false);
  assert.equal(canViewPersonRecord(actor, expense, { unitId: 'A' }), false);
  assert.equal(canViewPersonSource({ ...actor, permissions: { financial: { view: true, expenses: { view: true } } } } as typeof actor, expense), false);
});


test('unknown policy and scope deny even default admin; express location grant precedes admin bypass', () => {
  const admin = { isDefaultAdmin: true, permissions: {}, userDoc: {}, workspace_id: 'w' } as Parameters<typeof canViewPersonSource>[0];
  for (const field of ['permissionPolicy', 'scopePolicy'] as const) {
    const unknown = { ...PERSON_SOURCES[0], [field]: 'unknown' } as unknown as Parameters<typeof canViewPersonSource>[1];
    assert.equal(canViewPersonSource(admin, unknown), false);
    assert.equal(canViewPersonRecord(admin, unknown, { workspaceId: 'w' }), false);
  }
  assert.equal(canViewPersonSource(admin, sourceById('rep-p-journey-location')!), false);
  assert.equal(sourceById('rep-p-journey-location')!.database, 'hr');
});
test('record ACL uses native execution fields, every adjustment unit, and no financial operational unit', () => {
  const actor = { isDefaultAdmin: false, permissions: { dp: { timeRecording: { view: true } }, financial: { view: true, personnelCosts: { view: true } } }, userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: ['A'] }, workspace_id: 'w' } as Parameters<typeof canViewPersonSource>[0];
  const receipt = sourceById('rep-p-receipts')!;
  assert.equal(canViewPersonRecord(actor, receipt, { snapshot: { executionUnitId: 'B' }, unitId: 'A' }), false);
  assert.equal(canViewPersonRecord(actor, receipt, { snapshot: { executionUnitId: 'A' } }), true);
  assert.equal(canViewPersonRecord(actor, receipt, { unitId: 'A' }), false);
  const adjustment = sourceById('rep-p-adjustments')!;
  assert.equal(canViewPersonRecord(actor, adjustment, { unitId: 'A', unitIds: ['A', 'B'] }), false);
  assert.equal(canViewPersonRecord(actor, adjustment, { unitIds: ['A'] }), true);
  assert.equal(canViewPersonSource(actor, sourceById('financial-vacation-payments')!), false);
  const financial = { ...actor, permissions: { financial: { view: true, personnelCosts: { view: true }, paymentRequests: { view: true } } } } as typeof actor;
  assert.equal(canViewPersonRecord(financial, sourceById('financial-vacation-payments')!, { workspaceId: 'w', unitId: 'result-center-B' }), true);
});

test('atores financeiros da cadeia DRE têm fonte exata e não são sujeitos/beneficiários',()=>{
 const fields={"financial-bank-account-creators":["bankAccounts","createdBy"],"financial-stone-mapping-creators":["stoneMerchantMappings","createdBy"],"financial-stone-mapping-editors":["stoneMerchantMappings","updatedBy"],"financial-daily-sales-reviewers":["dailySalesReviews","reviewedBy"],"financial-daily-sales-closers":["dailySalesReviews","closedBy"],"financial-source-settlement-updaters":["financialSourceSettlements","updatedBy"]};
 for(const [id,[collection,field]] of Object.entries(fields)){const source=sourceById(id);assert.equal(source?.collection,collection);assert.equal(source?.field,field);assert.equal(source?.namespace,"main.users");assert.equal(source?.role,"actor");assert.equal(source?.coverage,"live");assert.equal(source?.permissionPolicy,"financial");assert.equal(source?.scopePolicy,"finance-workspace");}
 for(const [id,parent] of [["financial-acquirer-fee-event-actors","financialAcquirerFeeBatches"],["financial-stone-mapping-event-actors","stoneMerchantMappings"]]){const source=sourceById(id);assert.equal(source?.parentCollection,parent);assert.equal(source?.field,"actorId");assert.equal(source?.role,"actor");assert.equal(source?.scopePolicy,"record-workspace");}
});

test('claim financeiro com workspace aninhado prova o tenant sem aceitar root conflitante ou origem ausente',()=>{
 const source=sourceById("financial-source-settlement-updaters")!;const actor={isDefaultAdmin:true,workspace_id:"coala",permissions:{},userDoc:{}} as Parameters<typeof canViewPersonRecord>[0];
 assert.equal(canViewPersonRecord(actor,source,{source:{workspaceId:"coala"},updatedBy:"actor"}),true);
 assert.equal(canViewPersonRecord(actor,source,{source:{workspaceId:"foreign"}}),false);
 assert.equal(canViewPersonRecord(actor,source,{workspaceId:"foreign",source:{workspaceId:"coala"}}),false);
 assert.equal(canViewPersonRecord(actor,source,{workspaceId:"coala"}),false);
});

test('cabeçalho PIX que admite CPF é pessoal com lacuna explícita, sem equivalência por documento',()=>{
 const source=sourceById("stone-pix-file-owner-identity-gap");assert.equal(source?.collection,"stonePixConciliationFiles");assert.equal(source?.field,"document");assert.equal(source?.role,"subject");assert.equal(source?.coverage,"legacy_gap");assert.equal(source?.namespace,"subjectKeys");assert.match(source?.reason??"",/CPF.*não há ID imutável/);assert.equal(source?.permissionPolicy,"financial");
});

test("XML bruto da carteira permanece lacuna explícita sem identidade inventada",()=>{const source=sourceById("stone-portfolio-raw-xml-identity-gap");assert.equal(source?.collection,"stonePortfolioFiles");assert.equal(source?.field,"xml");assert.equal(source?.coverage,"legacy_gap");assert.equal(source?.namespace,"subjectKeys");assert.match(source?.reason??"",/Consulta por pessoa indisponível/);});


test('day correction separates its subject, request author and historical actors', () => {
  assert.equal(sourceById('day-correction-subjects')?.field, 'employeeUid');
  assert.equal(sourceById('day-correction-subjects')?.role, 'subject');
  assert.equal(sourceById('day-correction-requesters')?.field, 'requestedBy');
  assert.equal(sourceById('day-correction-actors')?.field, 'actorKeys');
  assert.equal(sourceById('day-correction-actors')?.role, 'actor');
  assert.equal(sourceById('user-notification-owners')?.field, 'ownerUid');
});

test('pedidos de revisão antecipada: titular e ator separados, descobertos pelas unidades do dia', () => {
  const subject = sourceById('time-review-subjects')!;
  const requester = sourceById('time-review-requesters')!;
  assert.equal(subject.collection, 'dp_timeReviewRequests');
  assert.equal(subject.field, 'employeeUid');
  assert.equal(subject.role, 'subject');
  assert.equal(requester.field, 'requestedBy');
  assert.equal(requester.role, 'actor');
  const actor = { isDefaultAdmin: false, workspace_id: 'w', userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: ['A'] },
    permissions: { dp: { timeRecording: { view: true } } } } as Parameters<typeof canViewPersonRecord>[0];
  for (const source of [subject, requester]) {
    assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'w', unitIds: ['A'] }), true);
    assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'w', unitIds: ['B'] }), false);
    assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'other', unitIds: ['A'] }), false);
  }
});

test('fiscal export actor sources require an explicit matching workspace even for global admin', () => {
  const actor = { workspace_id: 'coala', isDefaultAdmin: true, permissions: {}, userDoc: {} } as Parameters<typeof canViewPersonRecord>[0];
  for (const id of ['fiscal-afd-export-actors', 'fiscal-aej-export-actors']) {
    const source = sourceById(id)!;
    assert.equal(canViewPersonRecord(actor, source, {}), false);
    assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'other' }), false);
    assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'coala' }), true);
  }
});


test('manifestos privados admissionais têm consulta por titular separada do ator', () => {
  const config = JSON.parse(readFileSync('firestore.rh.indexes.json', 'utf8'));
  for (const id of ['admission-storage-scopes', 'admission-upload-manifests']) {
    const source = sourceById(id)!;
    assert.equal(source.role, 'subject');
    assert.equal(source.namespace, 'subjectKeys');
    assert.equal(source.parentCollection, 'onboardingProcesses');
    const field = config.fieldOverrides.find((entry: { collectionGroup: string; fieldPath: string }) => entry.collectionGroup === source.collection && entry.fieldPath === source.field);
    assert.ok(field?.indexes.some((entry: { arrayConfig?: string; queryScope: string }) => entry.arrayConfig === 'CONTAINS' && entry.queryScope === 'COLLECTION_GROUP'));
  }
  assert.equal(sourceById('admission-signature-workflow-actors')?.role, 'actor');
});


test('DP settings inventory preserves subject, actor and responsibility namespaces with exact list lookup', () => {
  assert.equal(PERSON_SOURCES[0].id, 'accounts');
  const subject = sourceById('overtime-policy-subjects')!;
  assert.deepEqual([subject.namespace, subject.field, subject.role, subject.queryMode, subject.permissionPolicy], ['main.users', 'applicability.collaboratorIds', 'subject', 'array-contains', 'time-config-admin']);
  for (const suffix of ['creators', 'updaters', 'publishers', 'archivers']) {
    const source = sourceById(`overtime-policy-${suffix}`)!;
    assert.equal(source.role, 'actor'); assert.equal(source.namespace, 'main.users');
  }
  for (const prefix of ['dp-unit-group', 'dp-unit-organization']) {
    for (const suffix of ['responsible-users', 'vacated-responsible-users']) {
      const source = sourceById(`${prefix}-${suffix}`)!;
      assert.equal(source.role, 'participant'); assert.equal(source.namespace, 'main.users');
      assert.equal(source.permissionPolicy, 'unit-structure-admin');
    }
  }
  assert.equal(PERSON_SOURCES.some(source => source.collection === 'dp_units'), false, 'operational units have no responsibility producer fields');
  const config = JSON.parse(readFileSync('firestore.indexes.json', 'utf8'));
  const dpSources = PERSON_SOURCES.filter(source => ['time-config-admin', 'unit-structure-admin'].includes(source.permissionPolicy));
  assert.equal(dpSources.length, 11);
  assert.deepEqual(dpSources.filter(source => source.collection === 'dp_shiftDefinitions').map(source => [source.role, source.field]),
    [['actor', 'updatedBy'], ['actor', 'archivedBy']]);
  for (const source of dpSources) for (const tenantField of ['workspaceId', 'workspace_id']) {
    const fields = [{ fieldPath: tenantField, order: 'ASCENDING' },
      { fieldPath: source.field, ...(source.queryMode === 'array-contains' ? { arrayConfig: 'CONTAINS' } : { order: 'ASCENDING' }) },
      { fieldPath: '__name__', order: 'ASCENDING' }];
    assert.ok(config.indexes.some((index: { collectionGroup: string; queryScope: string; fields: unknown }) =>
      index.collectionGroup === source.collection && index.queryScope === 'COLLECTION' && JSON.stringify(index.fields) === JSON.stringify(fields)), `missing ${source.id}/${tenantField} index`);
  }
});

test('manutenção separa atores e responsável e recusa terceiros ou namespace legado', () => {
  const actor = { isDefaultAdmin: false, workspace_id: 'coala', permissions: { assets: { view: true, viewHistory: true } }, userDoc: {} } as Parameters<typeof canViewPersonRecord>[0];
  for (const [id, key, role] of [['creators', 'createdBy', 'actor'], ['completers', 'completedBy', 'actor'], ['assignees', 'assignee', 'participant']]) {
    const source = sourceById(`asset-maintenance-${id}`)!;
    assert.equal(source.role, role);
    assert.equal(source.namespace, 'main.users');
    assert.equal(source.collection, 'assetMaintenanceOccurrences');
    assert.equal(source.field, `${key}.${key === 'assignee' ? 'id' : 'userId'}`);
    const person = { namespace: 'main.users', type: 'user', id: 'pessoa', userId: 'pessoa' };
    assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'coala', [key]: person }), true);
    assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'outro', [key]: person }), false);
    assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'coala', [key]: { ...person, namespace: undefined } }), false);
    assert.equal(canViewPersonRecord({ ...actor, permissions: { assets: { view: true, viewHistory: false } } } as typeof actor, source, { workspaceId: 'coala', [key]: person }), false);
    if (key === 'assignee') assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'coala', [key]: { ...person, type: 'third_party' } }), false);
  }
});


test('avarias mantêm criador e histórico como lacunas separadas, sob permissão nativa', () => {
  const actor = { workspace_id: 'w', isDefaultAdmin: false, userDoc: {}, permissions: { stock: { returns: { view: true } } } } as Parameters<typeof canViewPersonSource>[0];
  for (const [id, field] of [['stock-return-creators-gap', 'createdBy.userId'], ['stock-return-history-actors-gap', 'historico[].changedBy.userId']]) {
    const source = sourceById(id)!;
    assert.equal(source.collection, 'returnRequests');
    assert.equal(source.field, field);
    assert.equal(source.role, 'actor');
    assert.equal(source.namespace, 'main.users');
    assert.equal(source.coverage, 'legacy_gap');
    assert.equal(canViewPersonSource(actor, source), true);
    assert.equal(canViewPersonSource({ ...actor, permissions: {} } as typeof actor, source), false);
    assert.equal(canViewPersonRecord(actor, source, { createdBy: { userId: 'person' } }), false, 'a ausência de workspace não é suprida pelo criador');
  }
});

test('tarefas declaram atores e participantes legados sem liberar inventário pessoal', () => {
  const expected = [
    ['task-creators-gap', 'created_by_user_id', 'actor'],
    ['task-history-actors-gap', 'history[].author.id', 'actor'],
    ['task-watchers-gap', 'watcher_user_ids', 'participant'],
    ['task-user-assignees-gap', 'assignee_id', 'participant'],
  ];
  const classification = JSON.parse(readFileSync('config/person-source-classification.json', 'utf8'));
  assert.equal(classification.nonPersonalCollections.includes('tasks'), false);
  for (const [id, field, role] of expected) {
    const source = sourceById(id)!;
    assert.equal(source.collection, 'tasks'); assert.equal(source.field, field);
    assert.equal(source.role, role); assert.equal(source.namespace, 'main.users');
    assert.equal(source.coverage, 'legacy_gap'); assert.equal(source.permissionPolicy, 'tasks');
    assert.ok(classification.approvedLegacyGaps.includes(id));
    for (const admin of [false, true]) {
      const actor = { workspace_id: 'coala', isDefaultAdmin: admin, userDoc: {}, permissions: {} } as Parameters<typeof canViewPersonSource>[0];
      assert.equal(canViewPersonSource(actor, source), false);
    }
  }
  const idempotency = sourceById('stock-return-idempotency-actors-gap')!;
  assert.equal(idempotency.field, 'idempotencyUserId'); assert.equal(idempotency.role, 'actor');
  assert.equal(idempotency.namespace, 'main.users'); assert.equal(idempotency.coverage, 'legacy_gap');
});


test('cash sources classify actors under their parent and enforce cash permission plus unit', () => {
  const actor = { workspace_id: 'coala', isDefaultAdmin: false, userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: ['unit-a'] }, permissions: { financial: { view: true, cashClosures: { view: true } } } } as Parameters<typeof canViewPersonSource>[0];
  for (const id of ['cash-closure-line-counters', 'cash-closure-operator-approvers']) {
    const source = PERSON_SOURCES.find(item => item.id === id)!;
    assert.equal(source.parentCollection, 'cashClosures');
    assert.equal(source.namespace, 'main.users'); assert.equal(source.role, 'actor');
    assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'coala', kioskId: 'unit-a' }), true);
    assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'coala', kioskId: 'unit-b' }), false);
    assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'other', kioskId: 'unit-a' }), false);
    assert.equal(canViewPersonSource({ ...actor, permissions: { financial: { view: true } } } as typeof actor, source), false);
  }
  const approvers = PERSON_SOURCES.find(item => item.id === 'cash-closure-operator-approvers')!;
  assert.equal(approvers.collection, 'cashClosureOperators'); assert.equal(approvers.field, 'approvedBy');
  assert.equal(approvers.coverage, 'live');
});

test('withdrawal mirror legacy gaps separate external subject, real actor and service without granting discovery', () => {
  const admin = { workspace_id: 'coala', isDefaultAdmin: true, userDoc: {}, permissions: {} } as Parameters<typeof canViewPersonSource>[0];
  for (const id of ['cash-withdrawal-mirror-updaters', 'cash-withdrawal-mirror-subjects', 'cash-withdrawal-settlement-subjects', 'cash-app-prelink-confirmers']) {
    const source = PERSON_SOURCES.find(item => item.id === id)!;
    assert.equal(source.coverage, 'legacy_gap'); assert.equal(source.permissionPolicy, 'cash-closures');
    assert.equal(source.namespace, source.role === 'actor' ? 'main.users' : 'pdvlegal.usuariopdv');
    assert.equal(canViewPersonSource(admin, source), false);
    if (source.collection === 'withdrawals') assert.equal(source.parentCollection, 'cashClosures');
  }
});

test('cash audit actor uses the exact existing UID field and requires verified parent unit scope', () => {
  const source = sourceById('cash-closure-audit-actors')!;
  assert.equal(source.collection, 'cashClosureAuditLogs'); assert.equal(source.field, 'userId');
  assert.equal(source.namespace, 'main.users'); assert.equal(source.role, 'actor');
  assert.equal(source.permissionPolicy, 'cash-closures'); assert.equal(source.scopePolicy, 'cash-closure-unit');
  assert.equal(source.coverage, 'live');
  const actor = { workspace_id: 'coala', isDefaultAdmin: false,
    userDoc: { unitAccessScope: 'selected', unitAccessUnitIds: ['unit-a'] },
    permissions: { financial: { view: true, cashClosures: { view: true } } } } as Parameters<typeof canViewPersonRecord>[0];
  assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'coala', closureId: 'unit-a_2026-11-28', userId: 'human' }), false);
  assert.equal(canViewPersonRecord(actor, source, { workspaceId: 'coala', kioskId: 'other', userId: 'human' }), false);
  // Deliberately malformed external input must fail closed at the runtime boundary.
  assert.equal(canViewPersonSource(actor, { ...source, permissionPolicy: 'unknown' } as unknown as typeof source), false);
});
