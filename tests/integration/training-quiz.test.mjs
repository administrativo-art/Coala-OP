import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import test from 'node:test';

import { assertFirestoreEmulatorSafety } from '../helpers/firestore-emulator-safety.mjs';

assertFirestoreEmulatorSafety({ projectId: 'demo-coala-repository' });

const { dbAdmin } = await import('../../src/lib/firebase-admin.ts');
const { QUIZ_LINE_ID } = await import('../../src/features/training-quiz/quiz-generator.ts');
const { loadMilkshakeSheets, resetQuizSheetsCache } = await import('../../src/features/training-quiz/quiz-sheets.server.ts');
const { startQuizAttempt, submitQuizAttempt, loadQuizRanking } = await import('../../src/features/training-quiz/quiz-attempts.server.ts');

const RUN = randomUUID().slice(0, 8);
const FLAVORS = [
  ['Oreo', 9, 11],
  ['Nutella', 12, 12],
  ['Paçoca', 10, 10],
  ['Ovomaltine', 15, 13],
  ['Brigadeiro', 20, 14],
];

async function seedSheets() {
  const base = {
    copo: `${RUN}-copo`, canudo: `${RUN}-canudo`, sorvete: `${RUN}-sorvete`,
  };
  await dbAdmin.collection('baseProducts').doc(base.copo).set({ name: 'Copo 300 ml', unit: 'un', createdBy: 'quem-criou' });
  await dbAdmin.collection('baseProducts').doc(base.canudo).set({ name: 'Canudo', unit: 'un' });
  await dbAdmin.collection('baseProducts').doc(base.sorvete).set({ name: 'Sorvete de baunilha', unit: 'mL' });
  for (const [flavor, grams, seconds] of FLAVORS) {
    const topping = `${RUN}-${flavor}`;
    await dbAdmin.collection('baseProducts').doc(topping).set({ name: flavor, unit: 'g' });
    const sim = dbAdmin.collection('productSimulations').doc(`${RUN}-sim-${flavor}`);
    await sim.set({
      name: `MILKSHAKE ${flavor.toUpperCase()} 300ML`, lineId: QUIZ_LINE_ID, isArchived: false,
      userId: 'autor-que-nao-deve-ser-lido', updatedBy: 'editor', historicoAlteracoes: [{ username: 'Nome Privado' }],
      ppo: { assemblyInstructions: [
        { id: 'p', name: 'Preparo', etapas: [{ id: '1', text: 'Pegue o copo padrão de 300 ml para milk-shake, segurando pela parte inferior' }, { id: '2', text: 'Verifique se o copo está limpo, seco e sem rachaduras' }] },
        { id: 'm', name: 'Montagem', etapas: [
          { id: '3', text: 'Dirija-se à máquina de sorvete soft' },
          { id: '4', text: `Adicione 1 colher de sopa (${grams}g) de ${flavor}, sobre o sorvete` },
          { id: '5', text: 'Complete com 250 ml de sorvete até atingir a marcação' },
          { id: '6', text: `Bata o sorvete por aproximadamente ${seconds} segundos, até ficar cremoso` },
        ] },
      ] },
    });
    for (const [baseId, quantity, unit] of [[base.copo, 1, 'un'], [base.canudo, 1, 'un'], [base.sorvete, 250, 'mL'], [topping, grams, 'g']]) {
      await dbAdmin.collection('productSimulationItems').add({ simulationId: sim.id, baseProductId: baseId, quantity, overrideUnit: unit });
    }
  }
  // Ficha arquivada e ficha de outra linha nunca entram.
  await dbAdmin.collection('productSimulations').doc(`${RUN}-arquivada`).set({ name: 'MILKSHAKE CHARGE 300ML', lineId: QUIZ_LINE_ID, isArchived: true, ppo: { assemblyInstructions: [] } });
  await dbAdmin.collection('productSimulations').doc(`${RUN}-outra-linha`).set({ name: 'SUNDAE X', lineId: 'outra-linha', isArchived: false, ppo: { assemblyInstructions: [] } });
}

await seedSheets();

const actor = (uid, displayName, workspaceId) => ({ uid, displayName, workspaceId });
const answerKeyOf = async (attemptId) => (await dbAdmin.collection('trainingQuizAttempts').doc(attemptId).get()).get('answerKey');

test('carrega só fichas ativas da linha, com insumos resolvidos e etapas em ordem', async () => {
  resetQuizSheetsCache();
  const sheets = (await loadMilkshakeSheets()).filter((sheet) => sheet.id.startsWith(RUN));
  assert.equal(sheets.length, 5);
  assert.equal(sheets.some((sheet) => /CHARGE|SUNDAE/.test(sheet.name)), false);
  const oreo = sheets.find((sheet) => sheet.name.includes('OREO'));
  assert.deepEqual(oreo.ingredients.map((item) => item.name).sort(), ['Canudo', 'Copo 300 ml', 'Oreo', 'Sorvete de baunilha']);
  assert.equal(oreo.ingredients.find((item) => item.name === 'Oreo').quantity, 9);
  assert.equal(oreo.ingredients.find((item) => item.name === 'Sorvete de baunilha').unit, 'mL');
  assert.equal(oreo.steps.length, 6);
  assert.equal(oreo.steps[0].phaseName, 'Preparo');
  assert.equal(oreo.steps.at(-1).phaseName, 'Montagem');
});

test('iniciar devolve só perguntas, retoma a tentativa aberta e separa colaboradores', async () => {
  resetQuizSheetsCache();
  const workspaceId = `ws-${randomUUID()}`;
  const ana = actor(`ana-${randomUUID()}`, 'Ana', workspaceId);
  const first = await startQuizAttempt(ana);
  assert.ok(first.questions.length >= 5);
  assert.equal(JSON.stringify(first).includes('answerKey'), false);
  assert.equal(JSON.stringify(first).includes('explanation'), false);

  const again = await startQuizAttempt(ana);
  assert.equal(again.attemptId, first.attemptId, 'atualizar a página retoma o mesmo quiz');
  assert.deepEqual(again.questions, first.questions);

  const bia = await startQuizAttempt(actor(`bia-${randomUUID()}`, 'Bia', workspaceId));
  assert.notEqual(bia.attemptId, first.attemptId);

  const stored = (await dbAdmin.collection('trainingQuizAttempts').doc(first.attemptId).get()).data();
  assert.deepEqual(stored.userRef, { namespace: 'main.users', id: ana.uid });
  assert.equal(stored.status, 'open');
});

test('corrige no servidor, grava nota e placar juntos e bloqueia reenvio e acesso alheio', async () => {
  resetQuizSheetsCache();
  const workspaceId = `ws-${randomUUID()}`;
  const ana = actor(`ana-${randomUUID()}`, 'Ana', workspaceId);
  const eve = actor(`eve-${randomUUID()}`, 'Eve', workspaceId);
  const started = await startQuizAttempt(ana);
  const key = await answerKeyOf(started.attemptId);
  const perfect = Object.fromEntries(started.questions.map((q) => [q.id, key[q.id].optionId]));

  await assert.rejects(submitQuizAttempt(eve, started.attemptId, perfect), (error) => error.code === 'TRAINING_QUIZ_ATTEMPT_NOT_FOUND');
  assert.equal((await dbAdmin.collection('trainingQuizScores').doc(eve.uid).get()).exists, false, 'tentativa alheia não pontua');

  const grade = await submitQuizAttempt(ana, started.attemptId, perfect);
  assert.equal(grade.percent, 100);
  assert.equal(grade.score, started.questions.length);

  const attempt = (await dbAdmin.collection('trainingQuizAttempts').doc(started.attemptId).get()).data();
  assert.equal(attempt.status, 'graded');
  assert.equal(attempt.score, grade.score);
  const score = (await dbAdmin.collection('trainingQuizScores').doc(ana.uid).get()).data();
  assert.equal(score.bestPercent, 100);
  assert.equal(score.attempts, 1);
  assert.equal(score.displayName, 'Ana');
  assert.deepEqual(score.userRef, { namespace: 'main.users', id: ana.uid });

  await assert.rejects(submitQuizAttempt(ana, started.attemptId, perfect), (error) => error.code === 'TRAINING_QUIZ_ALREADY_SUBMITTED');
  assert.equal((await dbAdmin.collection('trainingQuizScores').doc(ana.uid).get()).get('attempts'), 1, 'reenvio não soma');
});

test('segunda partida pior mantém a melhor nota e soma as partidas; depois do envio nasce um quiz novo', async () => {
  resetQuizSheetsCache();
  const workspaceId = `ws-${randomUUID()}`;
  const ana = actor(`ana-${randomUUID()}`, 'Ana', workspaceId);
  const one = await startQuizAttempt(ana);
  const keyOne = await answerKeyOf(one.attemptId);
  await submitQuizAttempt(ana, one.attemptId, Object.fromEntries(one.questions.map((q) => [q.id, keyOne[q.id].optionId])));

  const two = await startQuizAttempt(ana);
  assert.notEqual(two.attemptId, one.attemptId);
  const grade = await submitQuizAttempt(ana, two.attemptId, {});
  assert.equal(grade.score, 0);
  const score = (await dbAdmin.collection('trainingQuizScores').doc(ana.uid).get()).data();
  assert.equal(score.attempts, 2);
  assert.equal(score.bestPercent, 100);
  assert.equal(score.totalQuestions, one.questions.length + two.questions.length);
});

test('tentativa expirada não pontua', async () => {
  resetQuizSheetsCache();
  const ana = actor(`ana-${randomUUID()}`, 'Ana', `ws-${randomUUID()}`);
  const started = await startQuizAttempt(ana, new Date('2026-12-17T10:00:00.000Z'));
  await assert.rejects(
    submitQuizAttempt(ana, started.attemptId, {}, new Date('2026-12-17T12:00:01.000Z')),
    (error) => error.code === 'TRAINING_QUIZ_EXPIRED',
  );
  assert.equal((await dbAdmin.collection('trainingQuizScores').doc(ana.uid).get()).exists, false);
  const fresh = await startQuizAttempt(ana, new Date('2026-12-17T12:00:02.000Z'));
  assert.notEqual(fresh.attemptId, started.attemptId, 'tentativa vencida não é retomada');
  const stale = (await dbAdmin.collection('trainingQuizAttempts').doc(started.attemptId).get()).data();
  assert.equal(stale.status, 'expired', 'tentativa abandonada sai de open');
  assert.equal(stale.expiredAt, '2026-12-17T12:00:02.000Z');
  await assert.rejects(
    submitQuizAttempt(ana, started.attemptId, {}, new Date('2026-12-17T12:00:03.000Z')),
    (error) => error.code === 'TRAINING_QUIZ_EXPIRED',
    'tentativa expirada continua expirada, não vira "já enviada"',
  );
});

test('o ranking ordena pela melhor nota e só mostra o workspace consultado', async () => {
  resetQuizSheetsCache();
  const workspaceId = `ws-${randomUUID()}`;
  const play = async (name, wrong) => {
    const player = actor(`${name}-${randomUUID()}`, name, workspaceId);
    const started = await startQuizAttempt(player);
    const key = await answerKeyOf(started.attemptId);
    const answers = Object.fromEntries(started.questions.map((q, index) => {
      if (index < wrong) {
        return [q.id, q.options.find((option) => option.id !== key[q.id].optionId).id];
      }
      return [q.id, key[q.id].optionId];
    }));
    await submitQuizAttempt(player, started.attemptId, answers);
    return player;
  };
  const best = await play('Ana', 0);
  const mid = await play('Bia', 2);
  await play('Caio', 4);
  const foreign = actor(`zed-${randomUUID()}`, 'Zed', `outro-${workspaceId}`);
  const foreignStart = await startQuizAttempt(foreign);
  const foreignKey = await answerKeyOf(foreignStart.attemptId);
  await submitQuizAttempt(foreign, foreignStart.attemptId, Object.fromEntries(foreignStart.questions.map((q) => [q.id, foreignKey[q.id].optionId])));

  const ranking = await loadQuizRanking(workspaceId);
  assert.deepEqual(ranking.map((entry) => entry.displayName), ['Ana', 'Bia', 'Caio']);
  assert.deepEqual(ranking.map((entry) => entry.position), [1, 2, 3]);
  assert.equal(ranking[0].uid, best.uid);
  assert.equal(ranking[1].uid, mid.uid);
  assert.ok(ranking[0].bestPercent > ranking[1].bestPercent && ranking[1].bestPercent > ranking[2].bestPercent);
  assert.equal(ranking.some((entry) => entry.displayName === 'Zed'), false);
});

test('sessão protege o organizador, revisões e descoberta dos participantes', async () => {
  const { runArena } = await import('../../src/features/training-quiz/arena.server.ts');
  const owner = { userDoc: { id: RUN + '-host', username: 'Host' }, workspace_id: 'coala', isDefaultAdmin: true };
  const participant = RUN + '-participant';
  const id = randomUUID();
  await dbAdmin.collection('users').doc(participant).set({ username: 'Outro', isActive: true, workspaceId: 'coala' });
  const entries = [{ uid: participant }, { guest: 'Convidado' }];
  const restricted = { ...owner, isDefaultAdmin: false, permissions: { settings: { manageUsers: false } } };
  await assert.rejects(() => runArena(restricted, { id, entries }), { kind: 'NOT_FOUND' });
  const initial = await runArena(owner, { id, entries });
  assert.equal(initial.players.length, 2);
  assert.equal(initial.phase, 'ready');
  assert.equal('bank' in initial, false);
  const sessions = dbAdmin.collection('trainingQuizSessions');
  const found = await sessions.where('participantUids', 'array-contains', participant).limit(1).get();
  assert.equal(found.docs[0].id, id);
  assert.equal(found.docs[0].get('organizerUid'), owner.userDoc.id);
  assert.deepEqual(found.docs[0].get('participantUids'), [participant]);
  const command = { id, revision: 0, move: { type: 'spin' } };
  const other = { ...owner, userDoc: { id: participant, username: 'Outro' } };
  await assert.rejects(() => runArena(other, command), { kind: 'NOT_FOUND' });
  const concurrent = await Promise.allSettled([runArena(owner, command), runArena(owner, command)]);
  assert.equal(concurrent.filter(result => result.status === 'fulfilled').length, 1);
  const resumed = await runArena(owner, { id, revision: 0, move: { type: 'resume' } });
  assert.equal(resumed.revision, 1);
  assert.equal(resumed.phase, 'question');
  assert.equal('solution' in resumed.question, false);
  const oldGame = (await sessions.doc(id).get()).get('match');
  delete oldGame.questionVersion;
  oldGame.players[0].points = 4;
  await sessions.doc(id).update({ match: oldGame });
  await assert.rejects(() => runArena(owner, { id, revision: oldGame.revision, move: { type: 'answer', answer: oldGame.bank[oldGame.current].solution } }), { kind: 'CONFLICT' });
  const refreshed = await runArena(owner, { id, revision: 0, move: { type: 'resume' } });
  assert.equal(refreshed.players[0].points, 4);
  assert.equal(refreshed.phase, 'question');
  assert.equal(refreshed.revision, resumed.revision + 1);
  const snapshot = (await sessions.doc(id).get()).get('match');
  assert.equal(snapshot.questionVersion, 2);
  await dbAdmin.collection('users').doc(participant).update({ isActive: false });
  await assert.rejects(() => runArena(owner, { id, revision: refreshed.revision, move: { type: 'answer', answer: snapshot.bank[snapshot.current].solution } }), { kind: 'NOT_FOUND' });
  assert.equal((await sessions.doc(id).get()).get('match.revision'), refreshed.revision);
});
