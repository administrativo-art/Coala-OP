import assert from 'node:assert/strict';
import test from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { PortalRubricRequests } from '../../src/features/service-portal/payroll-portal-person';

void React;
const item = { code: 'R010', name: 'Horas extras 50%', side: 'earning', amountCents: 20000 };
const base = { id: 'r1', openedAt: '2026-12-01T12:00:00.000Z', resolvedAt: null, requestedBy: 'Isabela', item };

test('cartão "Correção solicitada pelo RH" mostra a rubrica e o valor, nunca texto livre do RH', () => {
  assert.equal(renderToStaticMarkup(createElement(PortalRubricRequests, { requests: [] })), '');
  const open = renderToStaticMarkup(createElement(PortalRubricRequests, { requests: [{ ...base, state: 'open' }] }));
  assert.match(open, /Correção solicitada pelo RH/); assert.match(open, /Corrigir/); assert.match(open, /Horas extras 50%/);
  assert.match(open, /R010/); assert.match(open, /200,00/); assert.match(open, /Isabela/);
  assert.doesNotMatch(open, /Aguarde/, 'o pedido não espera mais a colaboradora');
  const kept = renderToStaticMarkup(createElement(PortalRubricRequests, { requests: [{ ...base, state: 'accepted_as_is', resolvedAt: '2026-12-03T12:00:00.000Z' }] }));
  assert.match(kept, /Mantida como está/); assert.match(kept, /Não há nada a corrigir/); assert.match(kept, /decidido em/);
});
