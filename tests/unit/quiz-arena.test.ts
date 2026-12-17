import test from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, play, publicMatch } from '../../src/features/training-quiz/arena-engine';
import { buildPuzzles } from '../../src/features/training-quiz/arena-questions';
import { cards, type Card } from '../../src/features/training-quiz/arena';
import { PERSON_SOURCES } from '../../src/features/privacy/person-inventory';

const bank = buildPuzzles(['Oreo', 'Nutella', 'Paçoca', 'Limão'].map((name, index) => ({
  id: String(index), name: 'MILKSHAKE ' + name + ' 300ML',
  ingredients: [{ name, quantity: 10 + index, unit: 'g' }],
  steps: ['Segure o copo.', 'Abra a válvula.', 'Adicione ' + (index + 4) + ' g de ' + name + '.',
    'Feche a válvula.', 'Bata por 11 segundos.', 'Entregue o copo.'].map(text => ({ text, phaseName: 'Montagem' })),
})));

test('cinco rodadas rotativas, um sorteio de cartas e final em dobro, com desempate', () => {
  const game = newMatch('test', ['Ana', 'Bia', 'Caio'], bank);
  const draws = [0, 0, 0];
  for (let round = 1; round <= 6; round++) {
    for (let i = 0; i < 3; i++) {
      if (round <= 5) assert.equal(game.seat, (i + round - 1) % 3);
      let view = play(game, { type: 'spin' });
      if (view.phase === 'cards') {
        draws[game.seat]++;
        assert.equal(new Set(view.offers).size, 2);
        play(game, { type: 'pick', card: view.offers[0] });
        view = play(game, { type: 'spin' });
      }
      assert.ok(view.question);
      assert.equal('solution' in view.question, false);
      assert.equal('bank' in view, false);
      assert.deepEqual(view.reviews, []);
      assert.throws(() => play(game, { type: 'spin' }));
      const answer = [...bank[game.current].solution];
      if (round === 6 && game.seat !== 1) answer.reverse();
      play(game, { type: 'answer', answer });
      assert.throws(() => play(game, { type: 'answer', answer }));
      play(game, { type: 'next' });
    }
    if (round < 6) play(game, { type: 'next' });
  }
  assert.deepEqual(draws, [1, 1, 1]);
  assert.deepEqual(game.players.map(player => player.points), [13, 13, 13]);
  assert.deepEqual(game.winners, [1]);
  assert.equal(publicMatch(game).reviews.length, 18);
});

test('efeitos são consumidos uma vez, com saldo mínimo e recuperação após erro', () => {
  for (const card of Object.keys(cards) as Card[]) {
    const game = newMatch('test', ['Ana', 'Bia'], bank);
    game.players[0].card = card;
    game.players[1].points = 1;
    play(game, { type: 'spin' });
    const format = game.players[0].remaining.find(item => item !== game.question?.format);
    play(game, { type: 'use', target: 1, format });
    assert.throws(() => play(game, { type: 'use', target: 1 }));
    if (card === 'remove' || card === 'steal') assert.equal(game.players[1].points, 0);
    if (card === 'steal') assert.equal(game.players[0].points, 1);
    if (card === 'freeze') assert.equal(game.players[1].frozen, true);
    if (card === 'hint') assert.notEqual(game.hint, null);
    if (card === 'swap') assert.equal(game.question?.format, format);
    const answer = [...bank[game.current].solution];
    if (card === 'retry') {
      if (answer.length === 1) answer[0] = (answer[0] + 1) % game.question!.options.length;
      else answer.reverse();
    }
    play(game, { type: 'answer', answer });
    play(game, { type: 'next' });
    assert.equal(game.seat, card === 'retry' ? 0 : 1);
  }
});

test('a descoberta separa o organizador dos participantes por UID exato', () => {
  const sources = PERSON_SOURCES.filter(source => source.collection === 'trainingQuizSessions');
  assert.deepEqual(sources.map(source => [source.role, source.field, source.queryMode]), [
    ['actor', 'organizerUid', undefined], ['participant', 'participantUids', 'array-contains'],
  ]);
});
