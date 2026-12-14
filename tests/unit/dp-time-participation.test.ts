import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { parseTimeParticipation, participatesInCompetence, participatesOn } from '../../src/features/dp/time-config/participation';

test('sem configuração, todos participam em qualquer data', () => {
  for (const value of [undefined, null, '', '  ', ',']) assert.equal(participatesOn(parseTimeParticipation(value), 'qualquer', '2020-01-01'), true);
});

test('lista: só as contas citadas, a partir da data de cada uma', () => {
  const rule = parseTimeParticipation(' abc@2026-11-01 , def@2026-12-10 ');
  assert.deepEqual([['abc', '2026-10-31'], ['abc', '2026-11-01'], ['def', '2026-12-09'], ['def', '2026-12-10'], ['outra', '2027-01-01']]
    .map(([uid, date]) => participatesOn(rule, uid, date)), [false, true, false, true, false]);
  assert.equal(participatesInCompetence(rule, 'abc', '2026-10-31'), false);
  assert.equal(participatesInCompetence(rule, 'def', '2026-12-31'), true, 'começou no meio do mês');
});

test('todos a partir de uma data, mantendo a data de quem começou antes', () => {
  const rule = parseTimeParticipation('abc@2026-11-01,*@2027-01-01');
  assert.deepEqual([['abc', '2026-11-05'], ['nova', '2026-12-31'], ['nova', '2027-01-01']].map(([uid, date]) => participatesOn(rule, uid, date)), [true, false, true]);
});

test('configuração errada falha em vez de virar "todos"', () => {
  for (const value of ['abc', 'abc@01/11/2026', 'abc@2026-13-01', '@2026-11-01', 'a b@2026-11-01', 'abc@2026-11-01,abc@2027-01-01', '*@2026-11-01,*@2027-01-01']) {
    assert.throws(() => parseTimeParticipation(value), /DP_TIME_PARTICIPANTS_INVALID/, value);
  }
});

test('depois de liberar a todos, ninguém fica fora por ter data própria posterior', () => {
  assert.equal(participatesOn(parseTimeParticipation('abc@2099-01-01,*@2027-01-01'), 'abc', '2027-01-01'), true);
});

test('a configuração publicada nunca fica vazia nem inválida', () => {
  const yaml = readFileSync('apphosting.yaml', 'utf8');
  const value = /- variable: DP_TIME_PARTICIPANTS\n\s+value: "([^"]*)"/.exec(yaml)?.[1];
  // Vazio traria de volta as faltas antigas de quem estava fora: para incluir todos, acrescente "*@data".
  assert.notEqual(parseTimeParticipation(value), null);
});
