import assert from 'node:assert/strict';
import test from 'node:test';
import * as React from 'react';

import { ClosureSidebar } from '../../src/features/dp/time-adjustments/closure-sidebar.tsx';

// O runner Node/tsx usa JSX clássico; o app Next fornece o runtime no build.
globalThis.React = React;

function elements(node) {
  if (Array.isArray(node)) return node.flatMap(elements);
  return React.isValidElement(node) ? [node, ...elements(node.props.children)] : [];
}

test('seletor móvel volta ao resumo regional e mantém chaves reais de pessoas e regionais', () => {
  const calls = [];
  const person = (key, selected = false) => ({ key, name: key, pending: 0, detail: '', selected,
    onClick: () => calls.push(key) });
  const props = { title: 'Regional Demo', subtitle: 'Novembro de 2026', query: '', onQueryChange: () => {},
    onBack: () => {}, onRegionalOverview: () => calls.push('overview'), showBack: true, compactMobile: true,
    doneCount: 0, totalCount: 2 };
  const people = ClosureSidebar({ ...props, mode: 'people', groups: [{ organization: 'Regional Demo',
    people: [person('uid-ana', true), person('uid-bia')] }] });
  const peopleSelect = elements(people).find((element) => element.type === 'select'
    && element.props['aria-label'] === 'Pessoa da regional');
  assert.ok(peopleSelect);
  assert.equal(peopleSelect.props.value, 'uid-ana');
  assert.deepEqual(elements(peopleSelect).filter((element) => element.type === 'option')
    .map((element) => element.props.value), ['', 'uid-ana', 'uid-bia']);
  peopleSelect.props.onChange({ target: { value: '' } });
  peopleSelect.props.onChange({ target: { value: 'uid-bia' } });
  assert.deepEqual(calls, ['overview', 'uid-bia']);
  // No desktop não há o seletor: a volta à regional é um botão da lateral, só dentro do mês aberto na lista de pessoas.
  const overviewButton = (tree) => elements(tree).find((element) => element.type === 'button'
    && React.Children.toArray(element.props.children).includes('Visão da regional'));
  overviewButton(people).props.onClick();
  assert.deepEqual(calls.splice(2), ['overview']);
  assert.equal(overviewButton(ClosureSidebar({ ...props, showBack: false, mode: 'people', groups: [] })), undefined);

  const regions = ClosureSidebar({ ...props, mode: 'organizations', groups: [{ organization: '',
    people: [person('org:norte', true), person('unit:sul')] }] });
  const regionSelect = elements(regions).find((element) => element.type === 'select'
    && element.props['aria-label'] === 'Regional da competência');
  assert.ok(regionSelect);
  assert.equal(regionSelect.props.value, 'org:norte');
  assert.deepEqual(elements(regionSelect).filter((element) => element.type === 'option')
    .map((element) => element.props.value), ['org:norte', 'unit:sul']);
  regionSelect.props.onChange({ target: { value: 'unit:sul' } });
  assert.deepEqual(calls, ['overview', 'uid-bia', 'unit:sul']);
});
