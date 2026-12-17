import assert from 'node:assert/strict';
import test from 'node:test';

import {
  canGenerateQuiz,
  displayName,
  generateQuiz,
  gradeQuiz,
  usableSheets,
  hasAnswerClue,
  type QuizSheet,
} from '../../src/features/training-quiz/quiz-generator';
import { applyAttemptToAggregate, buildRanking, toPublicRanking } from '../../src/features/training-quiz/quiz-scoreboard';
import { quizKeyAction } from '../../src/features/training-quiz/quiz-keys';

const common = [
  { name: 'Copo 300 ml', quantity: 1, unit: 'un' },
  { name: 'Canudo', quantity: 1, unit: 'un' },
];
function sheet(id: string, flavor: string, grams: number, seconds: number): QuizSheet {
  return {
    id,
    name: `MILKSHAKE ${flavor} 300ML`,
    ingredients: [
      ...common,
      { name: 'Sorvete de baunilha', quantity: 250, unit: 'mL' },
      { name: flavor, quantity: grams, unit: 'g' },
    ],
    steps: [
      { phaseName: 'Preparo', text: 'Pegue o copo padrão para milk-shake, segurando pela parte inferior' },
      { phaseName: 'Preparo', text: 'Verifique se o copo está limpo, seco e sem rachaduras' },
      { phaseName: 'Montagem', text: 'Dirija-se à máquina de sorvete soft' },
      { phaseName: 'Montagem', text: `Adicione 1 colher de sopa (${grams}g) de ${flavor}, sobre o sorvete` },
      { phaseName: 'Montagem', text: 'Complete com mais sorvete até atingir a marcação' },
      { phaseName: 'Montagem', text: `Bata o sorvete por aproximadamente ${seconds} segundos, até ficar cremoso` },
      { phaseName: 'Finalização', text: 'Entregue o milk-shake com o canudo' },
    ],
  };
}
const SHEETS = [
  sheet('a', 'Oreo', 9, 11),
  sheet('b', 'Nutella', 12, 12),
  sheet('c', 'Paçoca', 10, 10),
  sheet('d', 'Ovomaltine', 15, 13),
  sheet('e', 'Brigadeiro', 20, 14),
];

test('o nome do milkshake não entrega a resposta de perguntas sobre o ingrediente', () => {
  assert.equal(hasAnswerClue('Milkshake Farinha Láctea', 'Farinha Láctea'), true);
  assert.equal(hasAnswerClue('Milkshake Ninhomaltine', 'Leite Ninho'), true);
  const sheets = [...SHEETS, sheet('f', 'Farinha Láctea', 25, 11)];
  for (let seed = 0; seed < 100; seed++) {
    const quiz = generateQuiz(sheets, seed);
    for (const question of quiz.questions) {
      assert.match(question.prompt, /milkshake/i);
      if (question.type === 'ingredient-which') {
        assert.equal(hasAnswerClue(question.productName, quiz.answerKey[question.id].optionText), false);
      }
    }
  }
});

test('próximo passo não usa uma etapa repetida com sucessores diferentes', () => {
  const sheets = SHEETS.map(item => ({ ...item, steps: [
    ...item.steps, { text: 'Feche a válvula.', phaseName: 'Montagem' },
    { text: 'Adicione a cobertura.', phaseName: 'Montagem' },
    { text: 'Feche a válvula.', phaseName: 'Montagem' },
    { text: 'Entregue o copo.', phaseName: 'Finalização' },
  ] }));
  for (let seed = 0; seed < 100; seed++) {
    for (const question of generateQuiz(sheets, seed).questions.filter(item => item.type === 'step-next')) {
      assert.equal(question.prompt.includes('depois de "Feche a válvula."'), false);
      assert.equal(new Set(question.options.map(option => option.text)).size, 4);
    }
  }
});

test('a capacidade escrita no nome não vira resposta de uma lacuna numérica', () => {
  const sheets = SHEETS.map(item => ({ ...item, steps: [
    { text: 'Pegue o copo de 300 ml.', phaseName: 'Preparo' }, ...item.steps,
  ] }));
  for (let seed = 0; seed < 100; seed++) {
    const quiz = generateQuiz(sheets, seed);
    for (const question of quiz.questions.filter(item => item.type === 'step-number')) {
      assert.equal(question.prompt.includes('Pegue o copo de _____ ml'), false);
    }
  }
});

test('a geração é determinística para a mesma semente e muda com outra', () => {
  const one = generateQuiz(SHEETS, 42);
  const two = generateQuiz(SHEETS, 42);
  assert.deepEqual(one, two);
  assert.notDeepEqual(generateQuiz(SHEETS, 43).questions, one.questions);
});

test('cada pergunta tem 4 alternativas distintas e exatamente a correta do gabarito', () => {
  for (const seed of [1, 7, 99, 1234, 55555]) {
    const quiz = generateQuiz(SHEETS, seed);
    assert.ok(quiz.questions.length >= 5);
    const prompts = new Set<string>();
    for (const question of quiz.questions) {
      assert.equal(question.options.length, 4);
      assert.equal(new Set(question.options.map((option) => option.text)).size, 4, `${question.prompt} repete alternativa`);
      const key = quiz.answerKey[question.id];
      assert.equal(question.options.filter((option) => option.text === key.optionText).length, 1);
      assert.equal(question.options.find((option) => option.id === key.optionId)?.text, key.optionText);
      assert.equal(prompts.has(question.prompt), false, 'pergunta repetida');
      prompts.add(question.prompt);
    }
  }
});

test('o DTO público nunca carrega gabarito nem explicação', () => {
  const quiz = generateQuiz(SHEETS, 5);
  const serialized = JSON.stringify(quiz.questions);
  for (const key of Object.values(quiz.answerKey)) {
    assert.equal(serialized.includes(key.explanation), false);
  }
  for (const question of quiz.questions) {
    assert.deepEqual(Object.keys(question).sort(), ['id', 'options', 'productName', 'prompt', 'type']);
    for (const option of question.options) assert.deepEqual(Object.keys(option).sort(), ['id', 'text']);
  }
});

test('mistura ingredientes e montagem em vez de um só tipo', () => {
  const types = new Set<string>();
  for (const seed of [3, 4, 5, 6, 8]) generateQuiz(SHEETS, seed).questions.forEach((q) => types.add(q.type));
  assert.ok(types.has('ingredient-which') || types.has('ingredient-quantity'));
  assert.ok(types.has('step-next') || types.has('step-number'));
});

test('insumo de outro milkshake nunca vira a resposta certa de "qual faz parte"', () => {
  for (const seed of [11, 12, 13, 14, 15, 16]) {
    const quiz = generateQuiz(SHEETS, seed);
    for (const question of quiz.questions.filter((q) => q.type === 'ingredient-which')) {
      const owner = SHEETS.find((s) => displayName(s.name) === question.productName)!;
      const correct = quiz.answerKey[question.id].optionText;
      assert.ok(owner.ingredients.some((item) => item.name === correct));
      for (const option of question.options.filter((o) => o.text !== correct)) {
        assert.equal(owner.ingredients.some((item) => item.name === option.text), false, 'distrator pertence à ficha');
      }
    }
  }
});

test('lacuna numérica troca o número do passo e a resposta certa é o valor da ficha', () => {
  for (const seed of [21, 22, 23, 24, 25, 26, 27, 28]) {
    const quiz = generateQuiz(SHEETS, seed);
    for (const question of quiz.questions.filter((q) => q.type === 'step-number')) {
      assert.match(question.prompt, /_____/);
      const owner = SHEETS.find((s) => displayName(s.name) === question.productName)!;
      const correct = quiz.answerKey[question.id].optionText;
      assert.ok(owner.steps.some((step) => step.text.includes(correct.split(' ')[0])), 'valor certo precisa estar na ficha');
    }
  }
});

test('ficha sem etapas, arquivada-like ou com insumo não resolvido não entra nas perguntas', () => {
  const sparse: QuizSheet = { id: 'x', name: 'MILKSHAKE LIMÃO 300ML', ingredients: [], steps: [] };
  const broken: QuizSheet = {
    id: 'y', name: 'MILKSHAKE X 300ML', steps: [],
    ingredients: [{ name: 'Insumo não encontrado', quantity: 1, unit: 'un' }, { name: 'Copo', quantity: 0, unit: 'un' }],
  };
  assert.deepEqual(usableSheets([sparse, broken]), []);
  assert.equal(usableSheets([...SHEETS, sparse]).length, SHEETS.length);
});

test('sem fichas suficientes o quiz não é gerado', () => {
  assert.equal(canGenerateQuiz(SHEETS.slice(0, 3)), false);
  assert.equal(canGenerateQuiz(SHEETS), true);
  assert.throws(() => generateQuiz(SHEETS.slice(0, 2), 1), /insuficientes/);
});

test('a correção conta só respostas exatas e trata ausente ou desconhecida como erro', () => {
  const quiz = generateQuiz(SHEETS, 9);
  const ids = quiz.questions.map((q) => q.id);
  const allRight = Object.fromEntries(ids.map((id) => [id, quiz.answerKey[id].optionId]));
  assert.deepEqual(
    (({ score, total, percent }) => ({ score, total, percent }))(gradeQuiz(quiz.answerKey, allRight)),
    { score: ids.length, total: ids.length, percent: 100 },
  );

  const wrongId = (id: string) => quiz.questions.find((q) => q.id === id)!.options.find((o) => o.id !== quiz.answerKey[id].optionId)!.id;
  const mixed = { [ids[0]]: quiz.answerKey[ids[0]].optionId, [ids[1]]: wrongId(ids[1]), ghost: 'a', [ids[2]]: 'z' };
  const grade = gradeQuiz(quiz.answerKey, mixed);
  assert.equal(grade.score, 1);
  assert.equal(grade.total, ids.length);
  assert.equal(grade.details.find((d) => d.questionId === ids[3])?.selectedOptionId, null);
  assert.equal(grade.details.some((d) => d.questionId === 'ghost'), false);
  assert.equal(gradeQuiz({}, {}).percent, 0);
});

test('resposta herdada de Object.prototype não conta como respondida', () => {
  const quiz = generateQuiz(SHEETS, 9);
  const grade = gradeQuiz(quiz.answerKey, JSON.parse('{"__proto__":"a","constructor":"a"}'));
  assert.equal(grade.score, 0);
});

test('o acumulado só troca a melhor nota quando a nova é maior e soma totais', () => {
  const first = applyAttemptToAggregate(null, { score: 6, total: 10, percent: 60 }, '2026-12-17T10:00:00.000Z');
  assert.deepEqual(first, {
    attempts: 1, bestScore: 6, bestTotal: 10, bestPercent: 60, bestAt: '2026-12-17T10:00:00.000Z',
    totalCorrect: 6, totalQuestions: 10, lastAt: '2026-12-17T10:00:00.000Z',
  });
  const worse = applyAttemptToAggregate(first, { score: 3, total: 10, percent: 30 }, '2026-12-17T11:00:00.000Z');
  assert.equal(worse.bestPercent, 60);
  assert.equal(worse.bestAt, '2026-12-17T10:00:00.000Z');
  assert.equal(worse.attempts, 2);
  assert.equal(worse.totalCorrect, 9);
  const tie = applyAttemptToAggregate(worse, { score: 6, total: 10, percent: 60 }, '2026-12-17T12:00:00.000Z');
  assert.equal(tie.bestAt, '2026-12-17T10:00:00.000Z');
  const better = applyAttemptToAggregate(tie, { score: 9, total: 10, percent: 90 }, '2026-12-17T13:00:00.000Z');
  assert.equal(better.bestPercent, 90);
  assert.equal(better.bestAt, '2026-12-17T13:00:00.000Z');
});

test('o ranking ordena por melhor nota, depois por quem chegou antes, e numera as posições', () => {
  const agg = (bestPercent: number, bestAt: string, totalCorrect = 5, totalQuestions = 10) => ({
    attempts: 1, bestScore: bestPercent / 10, bestTotal: 10, bestPercent, bestAt, totalCorrect, totalQuestions, lastAt: bestAt,
  });
  const ranking = buildRanking([
    { uid: 'c', displayName: 'Carla', aggregate: agg(80, '2026-12-17T10:30:00.000Z') },
    { uid: 'a', displayName: 'Ana', aggregate: agg(90, '2026-12-17T12:00:00.000Z') },
    { uid: 'b', displayName: 'Bia', aggregate: agg(80, '2026-12-17T09:00:00.000Z') },
  ]);
  assert.deepEqual(ranking.map((r) => [r.position, r.uid]), [[1, 'a'], [2, 'b'], [3, 'c']]);
  assert.equal(ranking[0].averagePercent, 50);
});

// ─── Regras de qualidade descobertas com as fichas reais (17/12/2026) ─────────


function allQuestions(sheets: QuizSheet[], seeds = 120) {
  return Array.from({ length: seeds }, (_, i) => generateQuiz(sheets, i + 1)).flatMap((quiz) =>
    quiz.questions.map((question) => ({ question, key: quiz.answerKey[question.id] })),
  );
}

test('nomes em CAIXA ALTA do cadastro aparecem em Título; nomes já em caixa mista ficam como estão', () => {
  assert.equal(displayName('MILKSHAKE OREO'), 'Milkshake Oreo');
  assert.equal(displayName('BEBIDA LÁCTEA DE CHOCOLATE'), 'Bebida Láctea de Chocolate');
  assert.equal(displayName('Copo 300 ml'), 'Copo 300 ml');
  assert.equal(displayName('Sorvete de baunilha'), 'Sorvete de baunilha');
});

test('quantidade nunca é perguntada para unidade discreta (un), nem gera "0,5 un"', () => {
  for (const { question } of allQuestions(SHEETS).filter((entry) => entry.question.type === 'ingredient-quantity')) {
    assert.doesNotMatch(question.prompt, /Copo|Canudo/, 'item em un não entra');
    for (const option of question.options) assert.doesNotMatch(option.text, /\bun\b/);
  }
});

test('só uma pergunta de quantidade por insumo em cada quiz', () => {
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const asked = generateQuiz(SHEETS, seed).questions
      .filter((question) => question.type === 'ingredient-quantity')
      .map((question) => question.prompt.split(' vai no ')[0]);
    assert.equal(new Set(asked).size, asked.length);
  }
});

test('"qual insumo faz parte" nunca tem como certa um item genérico presente em todos os produtos', () => {
  for (const { question, key } of allQuestions(SHEETS).filter((entry) => entry.question.type === 'ingredient-which')) {
    assert.doesNotMatch(key.optionText, /^(Copo|Canudo|Sorvete de baunilha)/, `${question.prompt} → ${key.optionText}`);
  }
});

test('lacuna numérica troca só o número, com alternativas numéricas limpas', () => {
  const sheets = SHEETS.map((s) => ({ ...s, steps: [...s.steps, { phaseName: 'Montagem', text: 'Adicione a cobertura fazendo 03 voltas em movimento circular' }] }));
  const found = allQuestions(sheets).filter((entry) => entry.question.type === 'step-number');
  assert.ok(found.length > 10);
  for (const { question, key } of found) {
    const stem = question.prompt.split('"')[1];
    assert.match(stem, /_____/);
    assert.match(key.optionText, /^\d+(,\d+)?$/, 'alternativa é só número');
    for (const option of question.options) assert.doesNotMatch(option.text, /^0\d/, 'sem zero à esquerda');
  }
});

test('passo com o mesmo número repetido ou em fração não vira lacuna (a resposta ficaria visível ou a lacuna sem sentido)', () => {
  const tricky = (id: string, flavor: string): QuizSheet => ({
    id, name: `MILKSHAKE ${flavor} 300ML`,
    ingredients: [{ name: flavor, quantity: 5, unit: 'g' }, { name: 'Base', quantity: 250, unit: 'mL' }],
    steps: [
      { phaseName: 'Montagem', text: 'Adicione 1⁄2 meia colher de sopa (5g) de Ovomaltine + 1⁄2 meia colher de sopa (5g) de Leite Ninho' },
      { phaseName: 'Montagem', text: 'Adicione 1 1⁄2 colher e meia de sopa de cobertura sobre o sorvete' },
      { phaseName: 'Montagem', text: 'Complete o copo com sorvete até a marcação do copo' },
      { phaseName: 'Montagem', text: 'Leve ao batedor e entregue ao cliente com canudo' },
      { phaseName: 'Montagem', text: 'Verifique a limpeza do copo antes de entregar' },
    ],
  });
  const sheets = [tricky('a', 'A'), tricky('b', 'B'), tricky('c', 'C'), tricky('d', 'D')];
  const numeric = allQuestions(sheets).filter((entry) => entry.question.type === 'step-number');
  assert.equal(numeric.length, 0);
});

test('Enter em um botão focado não é tratado de novo (evita pular pergunta e enviar duas vezes)', () => {
  assert.equal(quizKeyAction('Enter', 4, true), null);
  assert.deepEqual(quizKeyAction('Enter', 4, false), { kind: 'advance' });
});

test('letras A–D e números 1–4 escolhem a alternativa, dentro do que existe', () => {
  assert.deepEqual(quizKeyAction('a', 4, true), { kind: 'choose', index: 0 });
  assert.deepEqual(quizKeyAction('D', 4, false), { kind: 'choose', index: 3 });
  assert.deepEqual(quizKeyAction('3', 4, false), { kind: 'choose', index: 2 });
  assert.equal(quizKeyAction('4', 3, false), null);
  assert.equal(quizKeyAction('e', 4, false), null);
  assert.equal(quizKeyAction('Escape', 4, false), null);
  assert.equal(quizKeyAction('ArrowDown', 4, false), null);
});

test('o ranking público não expõe o UID dos colegas e marca só o próprio colaborador', () => {
  const aggregate = { attempts: 1, bestScore: 8, bestTotal: 10, bestPercent: 80, bestAt: '2026-12-17T10:00:00.000Z', totalCorrect: 8, totalQuestions: 10, lastAt: '2026-12-17T10:00:00.000Z' };
  const ranking = buildRanking([
    { uid: 'uid-ana', displayName: 'Ana', aggregate },
    { uid: 'uid-bia', displayName: 'Bia', aggregate: { ...aggregate, bestPercent: 70 } },
  ]);
  const publicRanking = toPublicRanking(ranking, 'uid-bia');
  assert.equal(JSON.stringify(publicRanking).includes('uid-'), false);
  assert.deepEqual(publicRanking.map((entry) => [entry.displayName, entry.isMe]), [['Ana', false], ['Bia', true]]);
});
