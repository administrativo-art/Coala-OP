import assert from 'node:assert/strict';
import test from 'node:test';
import { ownerPayrollPaidAt } from '../../src/features/dp/payroll-cycle/owner-payment-date';

test('DTO pessoal normaliza timestamp com offset, inclusive quando cruza o dia civil', () => {
  assert.equal(ownerPayrollPaidAt('paid', '2026-12-10T23:35:20-03:00'), '2026-12-11T02:35:20.000Z');
  assert.equal(ownerPayrollPaidAt('paid', '2026-12-10T23:35:20-0300'), '2026-12-11T02:35:20.000Z');
  assert.equal(ownerPayrollPaidAt('paid', '2026-12-10T00:20:00+02:00'), '2026-12-09T22:20:00.000Z');
  assert.equal(ownerPayrollPaidAt('paid', '2028-02-29T00:00:00.123456789Z'), '2028-02-29T00:00:00.123456789Z');
});

test('data civil e timestamp local válido preservam a data original, inclusive ano bissexto', () => {
  assert.equal(ownerPayrollPaidAt('paid', '2028-02-29'), '2028-02-29');
  assert.equal(ownerPayrollPaidAt('paid', '2028-02-29T23:59:59.123'), '2028-02-29');
  assert.equal(ownerPayrollPaidAt('paid', '2000-02-29 08:00:00'), '2000-02-29');
});

test('data inválida ou pagamento ainda não pago devolve null', () => {
  for (const value of [null, new Date(), 0, '', '0000-01-01', '2026-02-29', '1900-02-29', '2026-02-31T21:00:00Z',
    '2026-02-31T21:00:00', '2028-02-29T24:00:00', '2028-02-29T12:00:60', '2028-02-29T08:00:00+00:60',
    '2028-02-29T08:00:00+24:00', '2028-02-29T08:00:00Z\n', ' 2028-02-29', '2028-2-29', '2028-02-29T08:00']) {
    assert.equal(ownerPayrollPaidAt('paid', value), null, String(value));
  }
  assert.equal(ownerPayrollPaidAt('scheduled', '2028-02-29T13:00:00Z'), null);
});
