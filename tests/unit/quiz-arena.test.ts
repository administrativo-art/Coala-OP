import test from 'node:test';
import assert from 'node:assert/strict';
import { newMatch, play, publicMatch } from '../../src/features/training-quiz/arena-engine';
import { buildPuzzles, puzzleKey } from '../../src/features/training-quiz/arena-questions';
import { cards, challengeFormats, valueOf, type Card } from '../../src/features/training-quiz/arena';
import { PERSON_SOURCES } from '../../src/features/privacy/person-inventory';
import { wheelLanding, wheelSpin, WHEEL_DURATION_MS } from '../../src/features/training-quiz/arena-wheel';

const bank = buildPuzzles(['Oreo', 'Nutella', 'Paçoca', 'Limão'].map((name, index) => ({
  id: String(index), name: 'MILKSHAKE ' + name + ' 300ML',
  ingredients: [{ name, quantity: 10 + index, unit: 'g' }],
  steps: ['Segure o copo de 300 ml.', 'Abra a válvula.', 'Adicione ' + (index + 4) + ' g de ' + name + '.',
    'Complete com 250 ml de base.', 'Bata por 11 segundos.', 'Misture por 2 voltas.', 'Entregue o copo.'].map(text => ({ text, phaseName: 'Montagem' })),
})));

function wrongAnswer(solution: number[], options: string[]) {
  return solution.length === 1 ? [(solution[0] + 1) % options.length] : [...solution].reverse();
}

test('cinco rodadas rotativas, um sorteio de cartas e final em dobro, com desempate', t => {
  t.mock.method(Math, 'random', () => 0.999);

  const game = newMatch('test', ['Ana', 'Bia', 'Caio'], bank);
  const draws = [0, 0, 0];
  for (let round = 1; round <= 6; round++) {
    for (let i = 0; i < 3; i++) {
      if (round <= 5) assert.equal(game.seat, (i + round - 1) % 3);
      let view = play(game, { type: 'spin' });
      if (view.phase === 'cards') {
        draws[game.seat]++;
        assert.equal(new Set(view.offers).size, 2);
        play(game, { type: 'pick', card: view.offers.find(card => card !== 'remove')! });
        view = play(game, { type: 'spin' });
      }
      assert.ok(view.question);
      assert.equal('solution' in view.question, false);
      assert.equal('bank' in view, false);
      assert.deepEqual(view.reviews, []);
      assert.throws(() => play(game, { type: 'spin' }));
      const answer = [...bank[game.current].solution];
      const picked = round === 6 && game.seat !== 1 ? wrongAnswer(answer, view.question.options) : answer;
      const feedback = play(game, { type: 'answer', answer: picked }).feedback;
      if (round === 5) assert.equal(feedback?.points, 2);
      assert.throws(() => play(game, { type: 'answer', answer }));
      play(game, { type: 'next' });
    }
    if (round < 6) play(game, { type: 'next' });
  }
  assert.deepEqual(draws, [1, 1, 1]);
  assert.deepEqual(game.players.map(player => player.points), [6, 6, 6]);
  assert.deepEqual(game.winners, [1]);
  assert.equal(publicMatch(game).reviews.length, 18);
});

test('efeitos são consumidos uma vez, com saldo mínimo e recuperação após erro', () => {
  for (const card of Object.keys(cards) as Card[]) {
    const game = newMatch('test', ['Ana', 'Bia'], bank);
    game.players[0].card = card;
    game.players[1].points = 1;
    play(game, { type: 'spin' });
    const format = challengeFormats.find(item => item !== game.question?.format);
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

test('encontre o erro não destaca a única alternativa que contém uma medida', () => {
  const mistakes = bank.filter(puzzle => puzzle.format === 'mistake');
  assert.ok(mistakes.length > 0);
  for (const puzzle of mistakes) {
    assert.match(puzzle.prompt, /^No Milkshake .+, qual destas etapas está incorreta\?$/);
    assert.equal(puzzle.options.length, 4);
    assert.equal(new Set(puzzle.options).size, 4);
    assert.ok(puzzle.options.every(option => /\d+(?:[.,]\d+)?\s*(ml|g|segundos?|voltas?)\b/i.test(option)));
    assert.ok(puzzle.options.every(option => !option.includes('Segure o copo')));
    assert.equal(puzzle.solution.length, 1);
    assert.ok(puzzle.explanation.includes('Na ficha, a etapa correta'));
  }
});

test('a roleta para no setor escolhido e o seletor desacelera em três segundos', () => {
  const labels = ['Pergunta rápida', 'Monte o copo', 'Carta surpresa', 'Encontre o erro'];
  for (const available of [labels, labels.slice(0, 2), labels.slice(0, 1)]) {
    for (const winner of available) {
      const spin = wheelSpin(available, winner);
      assert.equal(WHEEL_DURATION_MS, 3000);
      assert.equal(spin.sectors[spin.selected], winner);
      const centerAtRest = (spin.end + (spin.selected + 0.5) * spin.slice) % 360;
      assert.ok(Math.abs(centerAtRest) < 0.000001);
      assert.ok(spin.end - spin.start >= 4 * 360);
      assert.ok(spin.ticks.length >= 25);
      assert.ok(spin.ticks[0] > 0 && spin.ticks.at(-1)! < 3);
      const intervals = spin.ticks.map((time, index) => time - (spin.ticks[index - 1] ?? 0));
      assert.ok(intervals.slice(1).every((duration, index) => duration > intervals[index]));
    }
  }
});

test('a roleta absorve a latência do servidor e continua até conhecer o setor real', () => {
  for (const elapsed of [0, 500, 1800, 2900, 4500]) {
    for (let selected = 0; selected < 6; selected++) {
      const angle = -30 + elapsed * 1.2;
      const landing = wheelLanding(angle, selected, 60, elapsed);
      assert.ok(landing.end > angle);
      assert.ok(Math.abs((landing.end + (selected + 0.5) * 60) % 360) < 0.000001);
      assert.equal(landing.duration, Math.max(280, 3000 - elapsed));
    }
  }
});

test('a sessão amplia a variedade, limita o tamanho e não conta opções embaralhadas como perguntas novas', () => {
  const sheets = Array.from({ length: 14 }, (_, i) => ({
    id: String(i), name: `MILKSHAKE SABOR ${i}`,
    ingredients: [{ name: 'Sorvete', quantity: 250, unit: 'ml' }, { name: `Cobertura ${i}`, quantity: 20 + i, unit: 'g' }],
    steps: Array.from({ length: 15 }, (_, step) => ({ text: `Etapa ${step}: adicione ${10 + step} g do ingrediente ${i}.`, phaseName: 'Montagem' })),
  }));
  const puzzles = buildPuzzles(sheets);
  assert.equal(new Set(puzzles.map(puzzleKey)).size, puzzles.length);
  assert.ok(puzzles.filter(puzzle => puzzle.format === 'quick').length >= 60);
  assert.ok(puzzles.filter(puzzle => puzzle.format === 'mistake').length >= 40);
  assert.ok(puzzles.filter(puzzle => puzzle.format === 'order').length >= 80);
  assert.ok(puzzles.length <= 220);
  assert.ok(Buffer.byteLength(JSON.stringify(puzzles)) < 250000);
  assert.equal(new Set(puzzles.map(puzzle => puzzle.product)).size, 14);
  assert.ok(puzzles.every(puzzle => /milkshake/i.test(puzzle.prompt)));
  assert.ok(puzzles.every(puzzle => puzzle.options.length === new Set(puzzle.options).size));
  assert.ok(puzzles.every(puzzle => !/^Qual sabor leva /i.test(puzzle.prompt)));
});

test('fichas com poucas medidas continuam oferecendo quatro alternativas comparáveis', () => {
  const steps = ['Pegue o copo.', 'Verifique a limpeza.', 'Adicione o ingrediente.', 'Bata a mistura.', 'Entregue o copo.'];
  const simple = ['Oreo', 'Nutella', 'Paçoca', 'Limão'].map((name, i) => ({
    id: String(i), name, ingredients: [{ name, quantity: 10, unit: 'g' }],
    steps: steps.map(text => ({ text, phaseName: 'Montagem' })),
  }));
  const puzzles = buildPuzzles(simple);
  assert.doesNotThrow(() => newMatch('legacy', ['Ana'], puzzles));
  const mistakes = puzzles.filter(puzzle => puzzle.format === 'mistake');
  assert.ok(mistakes.length > 0);
  const realPairs = new Set(steps.slice(0, -1).map((step, i) => step + ' → ' + steps[i + 1]));
  for (const puzzle of mistakes) {
    assert.equal(puzzle.options.length, 4);
    assert.equal(new Set(puzzle.options).size, 4);
    assert.ok(puzzle.options.every(option => option.includes(' → ')));
    assert.equal(puzzle.options.filter(option => !realPairs.has(option)).length, 1);
    assert.equal(realPairs.has(puzzle.options[puzzle.solution[0]]), false);
  }
});

test('tirar pontos na escolha da carta afeta somente o adversário indicado', () => {
  const game = newMatch('test', ['Ana', 'Bia', 'Caio'], bank);
  game.round = 2;
  game.cardRounds[0] = 2;
  assert.equal(play(game, { type: 'spin' }).phase, 'cards');
  game.offers = ['remove', 'bonus'];
  game.players.forEach(player => { player.points = 3; });
  assert.throws(() => play(game, { type: 'pick', card: 'remove' }));
  assert.throws(() => play(game, { type: 'pick', card: 'remove', target: 0 }));
  assert.throws(() => play(game, { type: 'pick', card: 'bonus', target: 2 }));
  assert.equal(game.phase, 'cards');
  assert.equal(game.players[2].points, 3);
  const view = play(game, { type: 'pick', card: 'remove', target: 2 });
  assert.deepEqual(view.players.map(player => player.points), [3, 3, 1]);
  assert.equal(view.phase, 'ready');
  assert.equal(view.players[0].used, 'remove');
  assert.throws(() => play(game, { type: 'pick', card: 'remove', target: 2 }));
  const challenge = play(game, { type: 'spin' });
  assert.equal(challenge.phase, 'question');
  assert.equal(challenge.seat, 0);
  assert.ok(challenge.question);
  const feedback = play(game, { type: 'answer', answer: bank[game.current].solution });
  assert.equal(feedback.feedback?.correct, true);
  assert.equal(play(game, { type: 'next' }).seat, 1);
});

test('desempate segue após todos acertarem ou errarem até sobrar um campeão', () => {
  const game = newMatch('final', ['Ana', 'Bia', 'Caio', 'Dani'], bank);
  game.round = 6;
  game.players[3].points = 0;
  for (const player of game.players.slice(0, 3)) player.points = 10;
  game.queue = [0, 1, 2];
  const stages = [
    [[0, true], [1, true], [2, false]],
    [[0, false], [1, false]],
    [[0, true], [1, true]],
    [[0, false], [1, true]],
  ] as const;
  for (const [index, turns] of stages.entries()) {
    for (const [seat, hit] of turns) {
      assert.equal(game.seat, seat);
      const challenge = play(game, { type: 'spin' });
      assert.ok(challenge.question);
      const answer = bank[game.current].solution;
      play(game, { type: 'answer', answer: hit ? answer : wrongAnswer(answer, challenge.question.options) });
      play(game, { type: 'next' });
    }
    if (index < stages.length - 1) {
      assert.equal(game.phase, 'board');
      play(game, { type: 'next' });
    }
  }
  assert.equal(game.phase, 'finished');
  assert.deepEqual(game.winners, [1]);
  assert.deepEqual(game.players.map(player => player.points), [10, 10, 10, 0]);
});

test('Ajuda do público pede outro participante e mantém a pergunta e os pontos', () => {
  const game = newMatch('help', ['Ana', 'Bia'], bank);
  game.players[0].card = 'help';
  const question = play(game, { type: 'spin' }).question;
  assert.throws(() => play(game, { type: 'use' }));
  assert.throws(() => play(game, { type: 'use', target: 0 }));
  const view = play(game, { type: 'use', target: 1 });
  assert.equal(view.seat, 0);
  assert.equal(view.question, question);
  assert.equal(view.players[0].used, 'help');
  assert.match(view.message, /^Bia pode ajudar/);
  assert.deepEqual(view.players.map(player => player.points), [0, 0]);
});

test('Congelamento na rodada final oferece só quem ainda vai jogar e pode usar carta', () => {
  const game = newMatch('freeze', ['Ana', 'Bia', 'Caio', 'Dani'], bank);
  game.round = 5;
  game.seat = 1;
  game.queue = [1, 2, 3];
  game.players[1].card = 'freeze';
  game.players[3].used = 'luck';
  const view = play(game, { type: 'spin' });
  assert.deepEqual(view.freezeTargets, [2]);
  assert.throws(() => play(game, { type: 'use', target: 0 }));
  assert.throws(() => play(game, { type: 'use', target: 3 }));
  assert.equal(play(game, { type: 'use', target: 2 }).players[2].frozen, true);
});

test('qualquer desafio pode sair na Rodada de Ouro e no desempate, mesmo após usar todos os formatos', t => {
  const outcomes = [['quick', 0.999], ['mistake', 0.1], ['order', 0.4]] as const;
  const random = t.mock.method(Math, 'random', () => 0.999);
  for (const [format, value] of outcomes) {
    random.mock.mockImplementation(() => value);
    for (const round of [5, 6]) {
      const game = newMatch('all-formats', ['Ana'], bank);
      game.round = round;
      game.players[0].remaining = [];
      const challenge = play(game, { type: 'spin' });
      assert.equal(challenge.question?.format, format);
      const answer = bank[game.current].solution;
      const feedback = play(game, { type: 'answer', answer }).feedback;
      assert.equal(feedback?.points, round === 5 ? valueOf(format, 5) : 0);
    }
  }
});
