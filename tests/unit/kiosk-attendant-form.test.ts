import { evaluateDuration, periodKey, readRelevantPeriods, type RelevantPeriod } from '../../src/lib/kiosk-experience';
import assert from 'node:assert/strict';
import test from 'node:test';
import { kioskAttendantQuestions } from '../../src/lib/kiosk-attendant-form';
import { getConditionallyVisibleRecruitmentQuestions, mergeRecruitmentQuestionModels } from '../../src/lib/recruitment-forms';
import { applyRecruitmentScoring, calculateRecruitmentScore } from '../../src/lib/recruitment-scoring';

const questions = mergeRecruitmentQuestionModels(kioskAttendantQuestions);
const { snapshot } = applyRecruitmentScoring(questions);
const skills = questions.filter(q => q.scored);

test('o formulário herdado do cargo pontua cinco práticas distintas sem eliminatórias', () => {
  assert.equal(skills.length, 5);
  assert.equal(questions.some(q => q.eliminatory), false);
  assert.deepEqual(snapshot.alerts.filter(alert => alert.severity === 'blocking'), []);
  const weights = [10, 15, 10, 25, 20];
  for (const [i, skill] of skills.entries()) {
    for (const [answer, factor] of [['Nunca fiz', 0], ['Fiz com orientação', 0.5], ['Fiz com autonomia', 1]] as const) {
      const score = calculateRecruitmentScore({ questions, answers: { [skill.id]: answer }, snapshot });
      assert.equal(score.percentage, weights[i] * factor);
      assert.equal(score.maxScore, 100);
      assert.equal(score.relevantExperience?.pending, true);
    }
  }
});

test('duração usa somente os meses distintos e respeita os marcos aprovados', () => {
  const period = (start: string, end: string) => ({ start, end, work: 'Atendimento' });
  for (const [end, expected] of [['2020-06', 6], ['2020-12', 12], ['2021-06', 14], ['2021-12', 16], ['2022-12', 20], ['2024-12', 20]] as const) {
    assert.equal(evaluateDuration([period('2020-01', end)]).points, expected);
  }
  const answers = Object.fromEntries(skills.map(q => [q.id, 'Fiz com autonomia']));
  const score = (ranges: RelevantPeriod[]) => calculateRecruitmentScore({ questions, answers: { ...answers, [periodKey]: ranges }, snapshot });
  assert.equal(score([]).percentage, 80);
  assert.equal(score([]).relevantExperience?.pending, false);
  assert.equal(score([period('2020-07','2020-12'), period('2020-01','2020-08')]).percentage, 92);
  assert.equal(score([period('2020-01','2021-12'), period('2022-01','2024-12')]).percentage, 100);
  assert.throws(() => readRelevantPeriods([period('2020-01','2019-12')], '2026-12'));
  assert.throws(() => readRelevantPeriods([period('2020-01','2027-01')], '2026-12'));
});

test('as seis ramificações do formulário da bio exibem os campos apenas para a alternativa correspondente', () => {
  const branches = questions.filter(q => q.parentQuestionId);
  assert.equal(branches.length, 6);
  for (const branch of branches) {
    const answers: Record<string, unknown> = {};
    const visible = () => getConditionallyVisibleRecruitmentQuestions(questions, answers).some(q => q.id === branch.id);
    assert.equal(visible(), false);
    let current = branch;
    while (current.parentQuestionId) {
      const condition = current.conditions![0];
      answers[condition.questionId] = condition.operator === 'includes' ? [condition.value] : condition.value;
      current = questions.find(q => q.id === current.parentQuestionId)!;
    }
    assert.equal(visible(), true);
  }
});
