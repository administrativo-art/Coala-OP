import assert from 'node:assert/strict';
import test from 'node:test';
import { policies, renderDigest } from '../src/daily-alerts-render.ts';

const cutoff = new Date('2026-12-18T12:00:00.000Z');
const incident = (id, policyId, openTime, closeTime) => ({ id, policyId, openTime, closeTime });

test('covers the eight phase A policies and no REP-P policy', () => {
  assert.deepEqual(Object.keys(policies).sort(), [
    '1486045578511851733', '15523120843942580646', '213598315803996706',
    '213598315803998031', '3925283481025925748', '4117311868365525201',
    '5688903355103409401', '5688903355103410223',
  ]);
  const rep = incident('rep', '14332348173247659589', '2026-12-18T10:00:00Z');
  assert.match(renderDigest(cutoff, [rep]).subject, /0 incidentes/);
  assert.ok(Object.keys(policies).every((id) => /^\d+$/.test(id)));
});

test('includes prior open incidents and those closed within the half-open window once', () => {
  const result = renderDigest(cutoff, [
    incident('a', '1486045578511851733', '2026-12-16T12:00:00Z'),
    incident('a', '1486045578511851733', '2026-12-16T12:00:00Z'),
    incident('b', '3925283481025925748', '2026-12-16T12:00:00Z', '2026-12-17T12:00:01Z'),
    incident('c', '213598315803996706', '2026-12-18T11:59:59Z'),
    incident('outside-start', '4117311868365525201', '2026-12-16T12:00:00Z', '2026-12-17T12:00:00Z'),
    incident('outside-end', '4117311868365525201', '2026-12-18T12:00:00Z'),
    incident('unknown', '999', '2026-12-18T11:00:00Z'),
  ]);
  assert.match(result.text, /Total: 3 incidentes \(2 abertos, 1 encerrado\)/);
  assert.match(result.text, /Banco Inter — 1/);
  assert.match(result.text, /Caixa — 1/);
  assert.match(result.text, /Estabilidade — 1/);
  assert.match(result.text, /09:00.*09:00.*Belém/);
  assert.doesNotMatch(result.text, /outside|unknown|1486045578511851733/);
});

test('handles zero incidents and rejects an invalid cutoff', () => {
  const result = renderDigest(cutoff, []);
  assert.match(result.subject, /0 incidentes/);
  assert.match(result.text, /Nenhum incidente/);
  assert.throws(() => renderDigest(new Date('invalid'), []), RangeError);
});
