import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readNextDiaristDirectoryPage, type DiaristDirectoryPosition } from '../../src/features/dp/diarists/directory-pagination';
import type { Diarist } from '../../src/features/dp/diarists/types';

const initialPosition: DiaristDirectoryPosition = { cursor: null, visitedCursors: new Set() };
const unavailableDiarist: Diarist = {
  id: 'diarist-test',
  fullName: 'Diarista Teste',
  cpf: '52998224725',
  phone: null,
  pixKey: null,
  defaultAmount: null,
  availability: { from: '2028-01-01', to: '2028-01-03', reason: 'Compromisso' },
  status: 'unavailable',
  version: 1,
  createdAt: '2028-01-01T00:00:00Z',
  updatedAt: '2028-01-01T00:00:00Z',
};

test('avança páginas vazias até a primeira com resultado e preserva o próximo cursor', async () => {
  const { signal } = new AbortController();
  const called: Array<string | null> = [];

  const result = await readNextDiaristDirectoryPage(initialPosition, signal, async (cursor, requestSignal) => {
    assert.equal(requestSignal, signal);
    called.push(cursor);
    if (cursor === 'second') return { diarists: [unavailableDiarist], nextCursor: 'third' };
    return { diarists: [], nextCursor: 'second' };
  });

  assert.deepEqual(called, [null, 'second']);
  assert.deepEqual(result.diarists, [unavailableDiarist]);
  assert.equal(result.next.cursor, 'third');
});

test('encerra a consulta quando a última página também está vazia', async () => {
  const called: Array<string | null> = [];
  const result = await readNextDiaristDirectoryPage(initialPosition, new AbortController().signal, async cursor => {
    called.push(cursor);
    return { diarists: [], nextCursor: cursor === null ? 'last' : null };
  });

  assert.deepEqual(called, [null, 'last']);
  assert.deepEqual(result.diarists, []);
  assert.equal(result.next.cursor, null);
});

test('faz até cinco consultas por ação e pode retomar no cursor recebido', async () => {
  const called: Array<string | null> = [];
  const { signal } = new AbortController();
  const readPage = async (cursor: string | null) => {
    called.push(cursor);
    if (cursor === 'page-6') return { diarists: [unavailableDiarist], nextCursor: null };
    return { diarists: [], nextCursor: `page-${called.length + 1}` };
  };
  const firstAction = await readNextDiaristDirectoryPage(initialPosition, signal, readPage);
  assert.deepEqual(called, [null, 'page-2', 'page-3', 'page-4', 'page-5']);
  assert.deepEqual(firstAction.diarists, []);
  assert.equal(firstAction.next.cursor, 'page-6');

  const nextAction = await readNextDiaristDirectoryPage(firstAction.next, signal, readPage);
  assert.equal(called.length, 6);
  assert.equal(called[5], 'page-6');
  assert.deepEqual(nextAction.diarists, [unavailableDiarist]);
  assert.equal(nextAction.next.cursor, null);
});

test('detecta cursor repetido na mesma consulta ou após carregar mais', async () => {
  const { signal } = new AbortController();
  await assert.rejects(
    readNextDiaristDirectoryPage(initialPosition, signal, async () => ({ diarists: [], nextCursor: 'loop' })),
    /Não foi possível continuar a leitura/,
  );

  const previous = await readNextDiaristDirectoryPage(
    { cursor: 'first', visitedCursors: new Set() }, signal,
    async () => ({ diarists: [unavailableDiarist], nextCursor: 'second' }),
  );
  await assert.rejects(
    readNextDiaristDirectoryPage(previous.next, signal, async () => ({ diarists: [], nextCursor: 'first' })),
    /Não foi possível continuar a leitura/,
  );
});

test('aborta a busca antes de iniciar ou continuar a paginação', async () => {
  const request = new AbortController();
  let calls = 0;
  const readPage = async () => {
    calls += 1;
    request.abort();
    return { diarists: [], nextCursor: 'next' };
  };

  await assert.rejects(readNextDiaristDirectoryPage(initialPosition, request.signal, readPage), { name: 'AbortError' });
  assert.equal(calls, 1);
  await assert.rejects(readNextDiaristDirectoryPage(initialPosition, request.signal, readPage), { name: 'AbortError' });
  assert.equal(calls, 1);
});
