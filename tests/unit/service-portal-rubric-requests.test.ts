import assert from 'node:assert/strict';
import test from 'node:test';
import React, { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

import { PortalRubricRequests } from '../../src/features/service-portal/payroll-portal-person';

void React;
const item = { code: 'R010', name: 'Horas extras 50%', conclusion: 'As horas extras do espelho não estão no recibo.' };
const base = { id: 'r1', createdAt: '2026-12-01T12:00:00.000Z', confirmedAt: null, requestedBy: 'Isabela', items: [item] };

test('cartão "Correção solicitada pelo RH" diz quando o contador deve ou não agir', () => {
  assert.equal(renderToStaticMarkup(createElement(PortalRubricRequests, { requests: [] })), '');
  const waiting = renderToStaticMarkup(createElement(PortalRubricRequests, { requests: [{ ...base, state: 'awaiting_employee' }] }));
  assert.match(waiting, /Correção solicitada pelo RH/); assert.match(waiting, /Aguardando a colaboradora/); assert.match(waiting, /Aguarde antes de corrigir/);
  assert.match(waiting, /Horas extras 50%/); assert.match(waiting, /Isabela/);
  const confirmed = renderToStaticMarkup(createElement(PortalRubricRequests, { requests: [{ ...base, state: 'confirmed', confirmedAt: '2026-12-01T13:00:00.000Z' }] }));
  assert.match(confirmed, /Corrigir/); assert.match(confirmed, /Corrija as rubricas abaixo/);
  const old = renderToStaticMarkup(createElement(PortalRubricRequests, { requests: [{ ...base, state: 'superseded' }] }));
  assert.match(old, /Substituída/); assert.match(old, /não vale mais/);
});
