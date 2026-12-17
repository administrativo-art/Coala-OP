import assert from 'node:assert/strict';
import test from 'node:test';

import { measuredInputFromDisplay, stockCountWebUpdateSchema, findStockCountInputProblems } from '../../src/features/stock-count/input-contract';

// O formulário (react-hook-form + <input type="number">) devolve a quantidade como TEXTO em getValues().
const row = (quantity: unknown, reason = 'SAIDA_CONSUMO') => ({ id: 'div-1', reason, quantity, notes: '' }) as any;
const display = (finalQuantity: number, divergences: any[] = [], adjustments: any[] = []) =>
  ({ lotId: 'lot-1', finalQuantity, divergences, adjustments });
const body = (items: any[]) => ({ quantityContractVersion: 2, measuredItems: items, status: 'completed' });

test('quantidade digitada como texto no formulário chega ao servidor como número', () => {
  const item = measuredInputFromDisplay(display(12, [row('10')]));
  assert.equal(item.counted.exits[0].valueInCountUnit, 10);
  assert.equal(stockCountWebUpdateSchema.safeParse(body([item])).success, true);
});

test('vírgula decimal e espaços são aceitos', () => {
  const item = measuredInputFromDisplay(display(1, [row(' 2,5 ')]));
  assert.equal(item.counted.exits[0].valueInCountUnit, 2.5);
});

test('linhas vazias, nulas ou inválidas são descartadas em vez de quebrar o envio', () => {
  const item = measuredInputFromDisplay(display(5, [row(''), row(null), row('abc'), row(Number.NaN), row(undefined)]));
  assert.deepEqual(item.counted.exits, []);
  assert.equal(stockCountWebUpdateSchema.safeParse(body([item])).success, true);
});

test('quantidade final negativa é apontada por item antes do envio', () => {
  const problems = findStockCountInputProblems([
    { lotId: 'a', productName: 'Copo 300ml', lotNumber: '-', systemQuantity: 5, finalQuantity: 5 - 10, divergences: [row('10')], adjustments: [] },
    { lotId: 'b', productName: 'Tampa', lotNumber: '-', systemQuantity: 5, finalQuantity: 5, divergences: [], adjustments: [] },
  ] as any);
  assert.equal(problems.length, 1);
  assert.match(problems[0].message, /Copo 300ml/);
  assert.match(problems[0].message, /passam do saldo/);
});

test('o servidor diz qual item falhou, sem culpar a tela quando o contrato é a versão certa', async () => {
  const { describeStockCountInputError } = await import('../../src/features/stock-count/input-contract');
  const bad = stockCountWebUpdateSchema.safeParse(body([display(-5)].map(i => ({ lotId: i.lotId, counted: { finalValueInCountUnit: i.finalQuantity, exits: [], entries: [] } }))));
  assert.equal(bad.success, false);
  const message = describeStockCountInputError(bad.success ? undefined : bad.error, body([]));
  assert.match(message, /item 1/i);
  assert.doesNotMatch(message, /Atualize a tela/);
  const stale = stockCountWebUpdateSchema.safeParse({ items: [] });
  assert.match(describeStockCountInputError(stale.success ? undefined : stale.error, { items: [] }), /Atualize a tela/);
});
