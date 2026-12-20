import assert from 'node:assert/strict';
import test from 'node:test';
import type { BaseProduct, Product, StockAuditSession } from '../../src/types';
import type { ServerUserContext } from '../../src/lib/auth-server';
import { allocateStockCountChange, countToPackages, normalizeStockCountItems, packagesToCount, stockCountItemForDisplay, stockCountMeasurement, StockCountContractError, stockCountPublicError } from '../../src/features/stock-count/quantity-contract';
import { buildCountItemsFromSources, buildStockCountItems, startStockCountSession } from '../../src/features/stock-count/session-builder.server';
import { applyMobileCountEntries, toMobileCountItem } from '../../src/features/stock-count/mobile-count';
import { cancelStockCountSession, completeStockCountSession, saveStockCountDraft, saveWebStockCount } from '../../src/features/stock-count/lib/finalize';
import { measuredInputFromDisplay } from '../../src/features/stock-count/input-contract';
import { StockCountFakeFirestore } from '../helpers/stock-count-fake-firestore';

const base = { id: 'base', name: 'BEBIDA', unit: 'mL', category: 'Volume' } as BaseProduct;
const product = { id: 'product', baseName: 'Bebida sintética', brand: 'TEST', baseProductId: 'base', packageType: 'Bag', packageSize: 5, unit: 'L', category: 'Volume', defaultCountingUnit: 'content' } as Product;
const actor = { workspace_id: 'coala', decoded: { uid: 'owner' }, userDoc: { id: 'owner', username: 'Operador', assignedKioskIds: ['unit'] }, isDefaultAdmin: false } as unknown as ServerUserContext;
const lots = [{ id: 'a', productId: 'product', kioskId: 'unit', productName: 'Bebida sintética', lotNumber: 'BATCH', expiryDate: '', quantity: 3, cost: 10 }, { id: 'b', productId: 'product', kioskId: 'unit', productName: 'Bebida sintética', lotNumber: 'BATCH', expiryDate: '', quantity: 5, cost: 20 }];
function session(mode: Product['defaultCountingUnit'] = 'content', size = 5): StockAuditSession {
  return { id: 'session', kioskId: 'unit', kioskName: 'Unidade', workspaceId: 'coala', status: 'pending_review', quantityContractVersion: 2,
    auditedBy: { userId: 'owner', username: 'Operador' }, startedAt: '2026-12-14T12:00:00.000Z',
    items: buildCountItemsFromSources(lots, new Map([['product', { ...product, defaultCountingUnit: mode, packageSize: size }]]), new Map([['base', base]])) };
}
function fake(current = session()) { return new StockCountFakeFirestore({
  'stockAuditSessions/session': current as unknown as Record<string, unknown>, 'lots/a': lots[0], 'lots/b': lots[1],
  'kiosks/unit': { name: 'Unidade' }, 'products/product': product as unknown as Record<string, unknown>, 'baseProducts/base': base as unknown as Record<string, unknown>,
}); }
const proposedExit = (current: StockAuditSession, quantity: number) => current.items.map(item => ({ ...item,
  finalQuantity: packagesToCount(item.systemQuantity, item.measurement!) - quantity,
  divergences: [{ id: 'out', reason: 'SAIDA_CONSUMO' as const, quantity, notes: 'Consumo' }], adjustments: [] }));

test('início web e móvel ignoram saldos históricos não positivos sem alterar lotes', async () => {
  const historical = [
    { ...lots[0], id: 'negative', productId: 'missing', quantity: -11 },
    { ...lots[0], id: 'zero', productId: 'missing', quantity: 0 },
  ];
  const records = {
    'kiosks/unit': { name: 'Unidade' }, 'products/product': product as unknown as Record<string, unknown>,
    ...Object.fromEntries([...historical, ...lots].map(lot => [`lots/${lot.id}`, lot])),
  };
  const grouped = buildCountItemsFromSources([...historical, ...lots], new Map([['product', product]]), new Map());
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].systemQuantity, 8);
  assert.deepEqual(grouped[0].physicalLots!.map(row => row.lotId), ['a', 'b']);
  for (const source of ['web', 'coala-notas-android']) {
    const database = new StockCountFakeFirestore(records);
    const result = await startStockCountSession({ context: actor, kioskId: 'unit', source, database: database.db });
    assert.equal(result.resumed, false);
    assert.deepEqual(result.session.items, grouped);
    assert.equal(database.reads.includes('products/missing'), false);
    assert.deepEqual(database.entries('lots').map(([path, data]) => [path, data]),
      new StockCountFakeFirestore(records).entries('lots').map(([path, data]) => [path, data]));
    assert.equal(database.entries('stockAuditSessions').length, 1);
    assert.equal(database.entries('movementHistory').length, 0);
  }
  const empty = new StockCountFakeFirestore({ 'kiosks/unit': { name: 'Unidade' },
    ...Object.fromEntries(historical.map(lot => [`lots/${lot.id}`, lot])) });
  assert.deepEqual(await buildStockCountItems('unit', empty.db), []);
  await assert.rejects(startStockCountSession({ context: actor, kioskId: 'unit', source: 'web', database: empty.db }), /Não há lotes/);
  assert.equal(empty.entries('stockAuditSessions').length, 0);
});

test('saldos inválidos e limite físico continuam impedindo início sem escrita', async () => {
  for (const quantity of ['3', Number.NaN, Number.POSITIVE_INFINITY, 1_000_000_000_001]) {
    const database = new StockCountFakeFirestore({ 'kiosks/unit': { name: 'Unidade' },
      'lots/invalid': { ...lots[0], id: 'invalid', quantity } });
    await assert.rejects(startStockCountSession({ context: actor, kioskId: 'unit', source: 'web', database: database.db }), StockCountContractError);
    assert.equal(database.entries('stockAuditSessions').length, 0);
  }
  const many = new StockCountFakeFirestore({ 'kiosks/unit': { name: 'Unidade' },
    ...Object.fromEntries(Array.from({ length: 1501 }, (_, index) => [`lots/${index}`, { ...lots[0], quantity: -1 }])) });
  await assert.rejects(startStockCountSession({ context: actor, kioskId: 'unit', source: 'web', database: many.db }), /1.500 lotes/);
  assert.equal(many.queries.find(query => query.collection === 'lots')?.limit, 1501);
  assert.equal(many.entries('stockAuditSessions').length, 0);
});

test('erros públicos de iniciar/cancelar preservam status do domínio e instruções sem expor dados internos', async () => {
  const foreign = { ...actor, decoded: { ...actor.decoded, uid: 'SECRET_OTHER' }, userDoc: { ...actor.userDoc, id: 'SECRET_OTHER' } };
  const cases = [
    { operation: 'start' as const, status: 400, hint: /unidade.*lotes.*medidas/, run: () => startStockCountSession({ context: actor, kioskId: 'SECRET/UNIT', source: 'test', database: fake().db }) },
    { operation: 'start' as const, status: 404, hint: /não encontrada.*Atualize/, run: () => startStockCountSession({ context: actor, kioskId: 'unit', source: 'test', database: new StockCountFakeFirestore({}).db }) },
    { operation: 'cancel' as const, status: 403, hint: /pessoa.*iniciou.*escopo/, run: () => cancelStockCountSession({ context: foreign, sessionId: 'session', database: fake().db }) },
    { operation: 'cancel' as const, status: 409, hint: /aberta.*preservado/, run: () => cancelStockCountSession({ context: actor, sessionId: 'session', database: fake({ ...session(), status: 'completed' }).db }) },
  ];
  for (const entry of cases) await assert.rejects(entry.run(), failure => {
    const response = stockCountPublicError(failure, entry.operation);
    assert.equal(response.status, entry.status); assert.match(response.message, entry.hint);
    assert.doesNotMatch(JSON.stringify(response), /SECRET/); return true;
  });
});

test('mapper público não confia em erro falsificado, status desconhecido, message getter ou cause', () => {
  const domain = new StockCountContractError('SECRET_DOMAIN', 400);
  Object.defineProperty(domain, 'message', { get() { throw new Error('SECRET_GETTER'); } });
  for (const operation of ['start', 'cancel'] as const) {
    assert.equal(stockCountPublicError(domain, operation).status, 400);
    for (const failure of [new Error('SECRET_RAW', { cause: 'SECRET_CAUSE' }), { code: 403, message: 'SECRET_FORGED' }, new StockCountContractError('SECRET_STATUS', 999)]) {
      const response = stockCountPublicError(failure, operation);
      assert.equal(response.status, 500); assert.match(response.message, /Atualize.*estado/);
      assert.doesNotMatch(JSON.stringify(response), /SECRET|cause|stack/);
    }
  }
});

test('snapshot deriva Bag, conteúdo e base; valida fator, grandeza e todos os documentos físicos', () => {
  for (const [mode, factor, displayed] of [['package', 1, 8], ['content', 5, 40], ['base', 5000, 40000]] as const) {
    const current = session(mode);
    assert.equal(current.items[0].measurement!.factor, factor);
    assert.equal(packagesToCount(8, current.items[0].measurement!), displayed);
    assert.deepEqual(current.items[0].physicalLots!.map(row => row.lotId), ['a', 'b']);
    assert.equal(countToPackages(displayed, current.items[0].measurement!), 8);
  }
  assert.equal(stockCountMeasurement({ ...product, packageSize: 2 }, base).factor, 2);
  for (const size of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) assert.throws(() => stockCountMeasurement({ ...product, packageSize: size }, base));
  assert.throws(() => stockCountMeasurement({ ...product, defaultCountingUnit: 'base' }, { ...base, category: 'Massa' }));
  assert.throws(() => stockCountMeasurement({ ...product, unit: 'invalid' }, base));
  assert.throws(() => countToPackages(1, { ...session().items[0].measurement!, factor: 0 }));
  assert.equal(countToPackages(0, session().items[0].measurement!), 0);
});

test('wire do app usa medida exibida; web/app retomam sem conversão dupla, preservando fator congelado', () => {
  const current = session();
  const applied = applyMobileCountEntries(current.items, [{ lotId: 'a', exitQuantity: 5, exitReason: 'SAIDA_CONSUMO', exitNotes: 'consumo', entryQuantity: 0, entryNotes: '' }]);
  assert.equal(applied.ok, true); if (!applied.ok) return;
  assert.equal(applied.items[0].finalQuantity, 7);
  assert.equal(applied.items[0].divergences[0].quantity, 1);
  assert.equal(applied.items[0].countingEvidence!.divergences[0].quantity, 5);
  assert.equal(toMobileCountItem(applied.items[0]).systemQuantity, 40);
  assert.equal(toMobileCountItem(applied.items[0]).exitQuantity, 5);
  assert.equal(stockCountItemForDisplay(applied.items[0]).finalQuantity, 35);
  assert.equal(normalizeStockCountItems(current, applied.items, 'packages')[0].finalQuantity, 7);
  const fractional = normalizeStockCountItems(current, proposedExit(current, 2.5).map(measuredInputFromDisplay));
  assert.equal(fractional[0].finalQuantity, 7.5);
  assert.equal(fractional[0].divergences[0].quantity, 0.5);
  assert.equal(countToPackages(packagesToCount(0.3, current.items[0].measurement!), current.items[0].measurement!), 0.3);
});

test('rascunho/finalização rejeitam alteração de baseline, fator, refs, conjunto e justificativa incoerente', async () => {
  const current = session(); const database = fake(current);
  const canonical = normalizeStockCountItems(current, proposedExit(current, 5).map(measuredInputFromDisplay));
  for (const change of [{ measurement: { ...current.items[0].measurement, factor: 1 } }, { systemQuantity: 40 }, { physicalLots: [{ lotId: 'other', systemQuantity: 8 }] }, { productId: 'other' }]) {
    await assert.rejects(saveStockCountDraft({ context: actor, sessionId: current.id, database: database.db, items: [{ ...canonical[0], ...change }], basis: 'packages' }));
  }
  assert.throws(() => normalizeStockCountItems(current, []));
  assert.throws(() => normalizeStockCountItems(current, [{ ...current.items[0], finalQuantity: -1 }]));
  assert.throws(() => normalizeStockCountItems(current, [{ ...proposedExit(current, 5)[0], finalQuantity: 40 }].map(measuredInputFromDisplay)));
  await assert.rejects(saveStockCountDraft({ context: { ...actor, userDoc: { ...actor.userDoc, id: 'other' }, decoded: { ...actor.decoded, uid: 'other' } } as ServerUserContext, sessionId: current.id, items: proposedExit(current, 5).map(measuredInputFromDisplay), database: database.db }));
  await assert.rejects(completeStockCountSession({ context: { ...actor, userDoc: { ...actor.userDoc, assignedKioskIds: ['another'] } }, sessionId: current.id, items: proposedExit(current, 5).map(measuredInputFromDisplay), database: database.db }));
  assert.equal(database.entries('movementHistory').length, 0);
});

test('salvar web e retomar app preserva razões detalhadas e conclui uma única conversão', async () => {
  const current = session(); const database = fake(current);
  const items = proposedExit(current, 5).map(item => ({ ...item, divergences: [
    { id: 'consumed', reason: 'SAIDA_CONSUMO' as const, quantity: 2.5, notes: 'Consumo' },
    { id: 'loss', reason: 'SAIDA_DESCARTE_PERDA' as const, quantity: 2.5, notes: 'Perda' },
  ] }));
  const saved = await saveStockCountDraft({ context: actor, sessionId: current.id, items: items.map(measuredInputFromDisplay), database: database.db });
  assert.equal(saved.items[0].finalQuantity, 7);
  const mobile = toMobileCountItem(saved.items[0]);
  assert.equal(mobile.exitQuantity, 5);
  const resumed = applyMobileCountEntries(saved.items, [{ lotId: mobile.lotId, exitQuantity: mobile.exitQuantity,
    exitReason: mobile.exitReason, exitNotes: mobile.exitNotes, entryQuantity: mobile.entryQuantity, entryNotes: mobile.entryNotes }]);
  assert.equal(resumed.ok, true); if (!resumed.ok) return;
  assert.deepEqual(resumed.items[0].divergences, saved.items[0].divergences);
  await completeStockCountSession({ context: actor, sessionId: current.id, items: resumed.items, basis: 'packages', database: database.db });
  assert.equal(Number(database.read('lots/a')!.quantity) + Number(database.read('lots/b')!.quantity), 7);
  assert.equal(database.entries('movementHistory').length, 4);
  const invalid = fake(); invalid.change('lots/b', { kioskId: 'foreign' });
  await assert.rejects(completeStockCountSession({ context: actor, sessionId: current.id, items: items.map(measuredInputFromDisplay), database: invalid.db }), /lote físico/);
  assert.equal(invalid.entries('movementHistory').length, 0);
});

test('finalização real em FakeFirestore distribui redução/incremento por documento e preserva custos', async () => {
  for (const incoming of [false, true]) {
    const current = session(); const database = fake(current);
    const items = incoming ? current.items.map(item => ({ ...item, finalQuantity: 45, divergences: [], adjustments: [{ id: 'in', reason: 'ENTRADA_CORRECAO' as const, quantity: 5 }] })) : proposedExit(current, 5);
    await completeStockCountSession({ context: actor, sessionId: current.id, items: items.map(measuredInputFromDisplay), database: database.db });
    assert.equal(database.read('lots/a')!.quantity, incoming ? 3.375 : 2.625);
    assert.equal(database.read('lots/b')!.quantity, incoming ? 5.625 : 4.375);
    assert.equal(database.read('lots/a')!.cost, 10);
    assert.equal(database.read('lots/b')!.cost, 20);
    const movements = database.entries('movementHistory').map(([, data]) => data);
    assert.equal(movements.length, 2);
    assert.equal(movements.reduce((sum, row) => sum + Number(row.quantityChange), 0), 1);
    assert.deepEqual(movements.map(row => row.lotId).sort(), ['a', 'b']);
    assert.equal(movements.reduce((sum, row) => sum + Number(row.countingQuantity), 0), 5);
    assert.equal((database.read('stockAuditSessions/session')!.items as StockAuditSession['items'])[0].finalQuantity, incoming ? 9 : 7);
  }
});

test('entrada V2 de embalagens dividida em dois movimentos não gera prova para uma parte', async () => {
  const current = { ...session('package'), operationalDate: '2026-12-14' };
  const database = fake(current);
  const items = current.items.map(item => ({ lotId: item.lotId, counted: { finalValueInCountUnit: 12, exits: [],
    entries: [{ id: 'split', reason: 'ENTRADA_CORRECAO', valueInCountUnit: 4 }] } }));
  const { session: completed } = await completeStockCountSession({ context: actor, sessionId: current.id, items, database: database.db });
  const movements = database.entries('movementHistory').map(([, data]) => data);
  assert.equal(movements.length, 2);
  assert.equal(movements.reduce((sum, row) => sum + Number(row.quantityChange), 0), 4);
  assert.equal(completed.items[0].adjustments[0].movementId, undefined);
  assert.ok(movements.every(row => row.quantityBasis === undefined && row.countingGroupQuantity === 4));
});

test('ida/volta sem ajuste não movimenta; repetição/concorrência conclui uma vez e cadastro alterado não muda snapshot', async () => {
  const unchanged = session('base'); const none = fake(unchanged);
  await completeStockCountSession({ context: actor, sessionId: unchanged.id, items: unchanged.items.map(stockCountItemForDisplay).map(measuredInputFromDisplay), database: none.db });
  assert.equal(none.entries('movementHistory').length, 0);
  assert.equal(none.read('lots/a')!.quantity, 3);
  const current = session(); const database = fake(current);
  database.change('products/product', { packageSize: 2, defaultCountingUnit: 'base' });
  const results = await Promise.all([1, 2].map(() => completeStockCountSession({ context: actor, sessionId: current.id, items: proposedExit(current, 5).map(measuredInputFromDisplay), database: database.db })));
  assert.equal(results.filter(result => result.alreadyCompleted).length, 1);
  assert.equal(database.entries('movementHistory').length, 2);
  assert.equal(Number(database.read('lots/a')!.quantity) + Number(database.read('lots/b')!.quantity), 7);
});

test('delta preserva entradas concorrentes; reserva impede redução inválida; resíduo é determinístico', async () => {
  const current = session(); const database = fake(current);
  database.change('lots/a', { quantity: 4 }); database.change('lots/b', { quantity: 6 });
  await completeStockCountSession({ context: actor, sessionId: current.id, items: proposedExit(current, 5).map(measuredInputFromDisplay), database: database.db });
  assert.equal(Number(database.read('lots/a')!.quantity) + Number(database.read('lots/b')!.quantity), 9);
  const reserved = fake(current); reserved.change('lots/a', { reservedQuantity: 2 }); reserved.change('lots/b', { reservedQuantity: 4 });
  await assert.rejects(completeStockCountSession({ context: actor, sessionId: current.id, items: proposedExit(current, 15).map(measuredInputFromDisplay), database: reserved.db }), /reserva/);
  assert.equal(reserved.entries('movementHistory').length, 0);
  assert.equal(reserved.read('lots/a')!.quantity, 3);
  const invalidReserve = fake(current); invalidReserve.change('lots/a', { reservedQuantity: 4 });
  await assert.rejects(completeStockCountSession({ context: actor, sessionId: current.id, items: proposedExit(current, 5).map(measuredInputFromDisplay), database: invalidReserve.db }), /reserva maior/);
  const physical = [{ lotId: 'c', quantity: 3, reservedQuantity: 0, baseline: 3 }, { lotId: 'a', quantity: 1, reservedQuantity: 0, baseline: 1 }, { lotId: 'b', quantity: 2, reservedQuantity: 0, baseline: 2 }];
  const parts = allocateStockCountChange(0.1, false, physical);
  assert.deepEqual(parts, allocateStockCountChange(0.1, false, [...physical].reverse()));
  assert.ok(Math.abs(parts.reduce((sum, part) => sum + part.quantity, 0) - 0.1) < 1e-9);
  assert.deepEqual(allocateStockCountChange(0, false, physical), []);
  assert.equal(allocateStockCountChange(0.000000001, false, physical).reduce((sum, part) => sum + part.quantity, 0), 0.000000001);
  assert.throws(() => allocateStockCountChange(1.000000001, false, [{ lotId: 'a', quantity: 1, reservedQuantity: 0, baseline: 1 }]), /reserva/);
});

test('orçamento de gravações recusa conclusão grande antes de alterar qualquer documento', async () => {
  const many = Array.from({ length: 225 }, (_, i) => ({ ...lots[0], id: `lot-${String(i).padStart(3, '0')}`, quantity: 1 }));
  const current = { ...session(), items: buildCountItemsFromSources(many, new Map([['product', product]]), new Map([['base', base]])) };
  const database = new StockCountFakeFirestore({ 'kiosks/unit': { name: 'Unidade' }, 'stockAuditSessions/session': current as unknown as Record<string, unknown>,
    ...Object.fromEntries(many.map(lot => [`lots/${lot.id}`, lot])) });
  await assert.rejects(completeStockCountSession({ context: actor, sessionId: current.id, items: proposedExit(current, 5).map(measuredInputFromDisplay), database: database.db }), /450 gravações/);
  assert.equal(database.entries('movementHistory').length, 0);
  assert.equal(database.read('lots/lot-000')!.quantity, 1);
  assert.equal(database.read('stockAuditSessions/session')!.status, 'pending_review');
});

test('legado fica legível; reinício explícito preserva anterior e é idempotente sem reaproveitar quantidades', async () => {
  const legacy = { ...session(), quantityContractVersion: undefined, items: session().items.map(({ measurement: _measurement, physicalLots: _physicalLots, ...item }) => ({ ...item, finalQuantity: 999 })) };
  const database = fake(legacy);
  await assert.rejects(saveStockCountDraft({ context: actor, sessionId: legacy.id, items: legacy.items, database: database.db }), /antiga/);
  await assert.rejects(completeStockCountSession({ context: actor, sessionId: legacy.id, items: legacy.items, database: database.db }), /antiga/);
  assert.equal(stockCountItemForDisplay(legacy.items[0]).finalQuantity, 999);
  const results = await Promise.all([1, 2].map(() => startStockCountSession({ context: actor, kioskId: 'unit', restartSessionId: legacy.id, source: 'test', database: database.db })));
  assert.equal(results[0].session.id, results[1].session.id);
  assert.equal(results[0].session.items[0].finalQuantity, 8);
  assert.equal(results[0].session.operationalDate, new Intl.DateTimeFormat('sv-SE', { timeZone: 'America/Belem' })
    .format(new Date(results[0].session.startedAt)));
  assert.equal(results[1].session.operationalDate, results[0].session.operationalDate);
  const old = database.read('stockAuditSessions/session')!;
  assert.equal(old.status, 'superseded');
  assert.deepEqual(old.items, legacy.items);
  assert.equal(database.entries('stockAuditSessions').filter(([, data]) => data.status === 'pending_review').length, 1);
  assert.equal(database.entries('movementHistory').length, 0);
});


test('GET canônico e payload web antigo não são PATCH medido; salvar/retomar usa contrato inequívoco', async () => {
  const current = session(); const database = fake(current);
  const readDto = JSON.parse(JSON.stringify(database.read('stockAuditSessions/session')));
  for (const body of [
    { items: readDto.items, quantityContractVersion: 2 },
    { items: readDto.items, quantityContractVersion: 2, status: 'completed' },
    { items: readDto.items, status: 'completed' },
    { measuredItems: readDto.items, quantityContractVersion: 2 },
    { measuredItems: [{ ...measuredInputFromDisplay(stockCountItemForDisplay(current.items[0])), finalQuantity: 8 }], quantityContractVersion: 2 },
  ]) {
    await assert.rejects(saveWebStockCount({ context: actor, sessionId: current.id, body, database: database.db }), /measuredItems/);
    assert.deepEqual(database.read('stockAuditSessions/session'), readDto);
    assert.equal(database.read('lots/a')!.quantity, 3);
    assert.equal(database.read('lots/b')!.quantity, 5);
    assert.equal(database.entries('movementHistory').length, 0);
  }
  const saved = await saveWebStockCount({ context: actor, sessionId: current.id, database: database.db,
    body: { quantityContractVersion: 2, measuredItems: current.items.map(stockCountItemForDisplay).map(measuredInputFromDisplay) } });
  assert.equal(saved.session.items[0].finalQuantity, 8);
  const resumed = await startStockCountSession({ context: actor, kioskId: 'unit', source: 'test-web-resume', database: database.db });
  assert.equal(resumed.resumed, true);
  assert.equal(stockCountItemForDisplay(resumed.session.items[0]).finalQuantity, 40);
  const measuredItems = proposedExit(resumed.session, 5).map(measuredInputFromDisplay);
  assert.equal(measuredItems[0].counted.finalValueInCountUnit, 35);
  const completed = await saveWebStockCount({ context: actor, sessionId: current.id, database: database.db,
    body: { quantityContractVersion: 2, measuredItems, status: 'completed' } });
  assert.equal(completed.session.items[0].finalQuantity, 7);
  assert.equal(completed.session.items[0].divergences[0].quantity, 1);
  assert.equal(Number(database.read('lots/a')!.quantity) + Number(database.read('lots/b')!.quantity), 7);
  assert.equal(database.entries('movementHistory').reduce((sum, [, row]) => sum + Number(row.quantityChange), 0), 1);
  // The collaborator summary records a direct physical count without detailed turnover rows.
  const physical = fake();
  await saveWebStockCount({ context: actor, sessionId: current.id, database: physical.db, body: {
    quantityContractVersion: 2, status: 'completed', measuredItems: [{ lotId: current.items[0].lotId,
      counted: { finalValueInCountUnit: 35, exits: [], entries: [] } }],
  } });
  assert.equal(Number(physical.read('lots/a')!.quantity) + Number(physical.read('lots/b')!.quantity), 7);
});

test('cancelar exige aberta/dono/workspace/unidade e concorre atomicamente com conclusão', async () => {
  const current = session();
  for (const status of ['completed', 'superseded'] as const) {
    const database = fake({ ...current, status });
    await assert.rejects(cancelStockCountSession({ context: actor, sessionId: current.id, database: database.db }), /aberta/);
    assert.equal(database.read('stockAuditSessions/session')!.status, status);
  }
  for (const context of [
    { ...actor, workspace_id: 'other' },
    { ...actor, userDoc: { ...actor.userDoc, assignedKioskIds: ['foreign'] } },
    { ...actor, decoded: { ...actor.decoded, uid: 'other' }, userDoc: { ...actor.userDoc, id: 'other' } },
  ] as ServerUserContext[]) {
    const database = fake();
    await assert.rejects(cancelStockCountSession({ context, sessionId: current.id, database: database.db }));
    assert.equal(database.read('stockAuditSessions/session')!.status, 'pending_review');
  }
  for (const cancelFirst of [true, false]) {
    const database = fake();
    const cancel = () => cancelStockCountSession({ context: actor, sessionId: current.id, database: database.db });
    const complete = () => saveWebStockCount({ context: actor, sessionId: current.id, database: database.db,
      body: { quantityContractVersion: 2, measuredItems: proposedExit(current, 5).map(measuredInputFromDisplay), status: 'completed' } });
    const results = await Promise.allSettled(cancelFirst ? [cancel(), complete()] : [complete(), cancel()]);
    assert.equal(results.filter(result => result.status === 'fulfilled').length, 1);
    assert.equal(database.read('stockAuditSessions/session')?.status, cancelFirst ? undefined : 'completed');
    assert.equal(database.entries('movementHistory').length, cancelFirst ? 0 : 2);
    assert.equal(Number(database.read('lots/a')!.quantity) + Number(database.read('lots/b')!.quantity), cancelFirst ? 8 : 7);
    if (cancelFirst) assert.equal((await cancel()).alreadyCancelled, true);
  }
});

test('não retoma, reinicia, cancela nem altera sessão de outro ambiente ou sem workspace', async () => {
  for (const workspaceId of ['other', undefined]) {
    const stored = { ...session(), workspaceId };
    const database = fake(stored);
    const params = { context: actor, sessionId: stored.id, items: [], database: database.db };
    const original = database.read('stockAuditSessions/session');
    await assert.rejects(cancelStockCountSession(params), /escopo/);
    await assert.rejects(saveStockCountDraft(params), /escopo/);
    await assert.rejects(completeStockCountSession(params), /escopo/);
    const start = { context: actor, kioskId: 'unit', source: 'web', database: database.db };
    await assert.rejects(startStockCountSession({ ...start, restartSessionId: stored.id }), /não pertence/);
    const created = await startStockCountSession(start);
    assert.equal(created.resumed, false);
    assert.equal(created.session.workspaceId, actor.workspace_id);
    assert.notEqual(created.session.id, stored.id);
    assert.deepEqual(database.read('stockAuditSessions/session'), original);
    assert.equal(database.entries('movementHistory').length, 0);
  }
});

test('reinício recusa substituta de outro ambiente, dono, unidade, origem ou estado', async () => {
  const original = { ...session(), status: 'superseded' as const, supersededBySessionId: 'next' };
  for (const change of [{ workspaceId: 'other' }, { kioskId: 'other' }, { auditedBy: { userId: 'other' } },
    { supersedesSessionId: 'other' }, { status: 'completed' }]) {
    const database = fake(original);
    database.change('stockAuditSessions/next', { ...session(), supersedesSessionId: original.id, ...change });
    await assert.rejects(startStockCountSession({ context: actor, kioskId: 'unit', restartSessionId: original.id,
      source: 'web', database: database.db }), /substituta/);
    assert.equal(database.entries('stockAuditSessions').length, 2);
    assert.equal(database.entries('movementHistory').length, 0);
  }
});

test('mudança de ambiente da unidade impede salvar, cancelar e concluir sem movimentação', async () => {
  const database = fake();
  database.change('kiosks/unit', { workspaceId: 'foreign' });
  const original = database.read('stockAuditSessions/session');
  const params = { context: actor, sessionId: 'session', items: [], database: database.db };
  await assert.rejects(saveStockCountDraft(params), /escopo/);
  await assert.rejects(cancelStockCountSession(params), /escopo/);
  await assert.rejects(completeStockCountSession(params), /escopo/);
  assert.deepEqual(database.read('stockAuditSessions/session'), original);
  assert.equal(database.entries('movementHistory').length, 0);
});

test('retomada lê a unidade e a sessão na mesma transação e revalida antes da criação', async () => {
  for (const resume of [true, false]) {
    const database = fake();
    if (!resume) database.change('stockAuditSessions/session', { status: 'completed' });
    const transact = database.runTransaction.bind(database);
    let call = 0;
    database.runTransaction = operation => {
      if (++call === (resume ? 1 : 2)) database.change('kiosks/unit', { workspaceId: 'foreign' });
      return transact(operation);
    };
    await assert.rejects(startStockCountSession({ context: actor, kioskId: 'unit', source: 'web', database: database.db }), /indisponível/);
    assert.equal(database.entries('stockAuditSessions').length, 1);
  }
});
