import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { paymentMonth, payrollPaymentDeadline } from '@/features/dp/payroll-cycle/payment-deadline';

describe('prazo do pagamento da folha', () => {
  it('conta o sábado e pula domingo: competência 2026-11 vence no sábado 2026-12-05', () => {
    assert.equal(payrollPaymentDeadline('2026-11'), '2026-12-05');
  });
  it('pula domingo e feriado do calendário', () => {
    assert.equal(payrollPaymentDeadline('2026-10', ['2026-11-02']), '2026-11-07');
    assert.equal(payrollPaymentDeadline('2026-10'), '2026-11-06');
  });
  it('feriado regional adia o prazo e a falta de calendário não o adia', () => {
    assert.equal(payrollPaymentDeadline('2026-11', ['2026-12-03']), '2026-12-07');
    assert.equal(payrollPaymentDeadline('2026-11', []), '2026-12-05');
  });
  it('dezembro passa para janeiro do ano seguinte', () => {
    assert.deepEqual(paymentMonth('2026-12'), { year: 2027, month: 1 });
    assert.equal(payrollPaymentDeadline('2026-12', ['2027-01-01']), '2027-01-07');
  });
  it('recusa competência malformada', () => {
    assert.throws(() => payrollPaymentDeadline('2026-13'));
    assert.throws(() => payrollPaymentDeadline('dez/2026'));
  });
});
