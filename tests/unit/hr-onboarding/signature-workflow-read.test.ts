import assert from 'node:assert/strict';
import test from 'node:test';
import { readOnboardingSignatures } from '../../../src/features/hr/onboarding/signature-workflow-read';

test('descarta a recusa atrasada ao trocar de integração', async () => {
  const previous = new AbortController();
  const response = Promise.withResolvers<never>();
  const pending = readOnboardingSignatures('encerrada', previous.signal, signal => {
    assert.equal(signal, previous.signal);
    return response.promise;
  });

  previous.abort();
  const current = await readOnboardingSignatures('ativa', new AbortController().signal, async () => []);
  response.reject(new Error('Esta admissão foi encerrada e seus documentos estão indisponíveis.'));

  assert.deepEqual(current, { processId: 'ativa', workflow: [], error: null });
  assert.equal(await pending, null);
});

test('descarta também os dados quando uma leitura cancelada termina com sucesso', async () => {
  const controller = new AbortController();
  const response = Promise.withResolvers<string[]>();
  const pending = readOnboardingSignatures('anterior', controller.signal, () => response.promise);

  controller.abort();
  response.resolve(['documento da integração anterior']);

  assert.equal(await pending, null);
});

test('mantém uma falha da integração atual vinculada ao processo correto', async () => {
  const result = await readOnboardingSignatures('ativa', new AbortController().signal, async () => {
    throw new Error('Falha ao consultar assinaturas.');
  });

  assert.deepEqual(result, {
    processId: 'ativa',
    workflow: null,
    error: 'Falha ao consultar assinaturas.',
  });
});
