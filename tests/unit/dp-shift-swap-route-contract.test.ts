import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

test('decisão da troca exige participante ou DP com cobertura de ponto', async () => {
  const source = await readFile(new URL(
    '../../src/app/api/collaborator/requests/shift-swaps/[requestId]/route.ts',
    import.meta.url,
  ), 'utf8');

  assert.match(source, /authorization: \{ kind: 'custom', strategy: 'shift-swap-participant-or-time-coverage' \}/);
  assert.match(source, /resourceScope: \{ kind: 'custom', strategy: 'shift-swap-participant-or-dp-unit' \}/);
  assert.match(source, /'authorization:shift-swap-participant-or-time-coverage'/);
  assert.match(source, /'scope:shift-swap-participant-or-dp-unit'/);
  assert.doesNotMatch(source, /'authorization:participant-action'/);
  const service = await readFile(new URL('../../src/features/dp/shift-swaps/contract.server.ts', import.meta.url), 'utf8');
  assert.match(service, /await assertTimeCoverage\(context, \[stored\.offeredShift\.unitId\], tx\)/);
  assert.match(service, /context\.decoded\.uid !== stored\.requesterUid/);
  assert.match(service, /context\.decoded\.uid !== stored\.targetUid/);
});
