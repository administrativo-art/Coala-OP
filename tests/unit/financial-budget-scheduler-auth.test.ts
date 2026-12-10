import assert from 'node:assert/strict';
import test from 'node:test';
import { NextRequest } from 'next/server';
import {
  BUDGET_SCHEDULER_ACTOR,
  budgetSchedulerContract,
  createBudgetSchedulerEnforcer,
  verifyBudgetSchedulerSecret,
} from '../../src/features/financial/budgets/scheduler-access';
import { secureRoute } from '../../src/lib/security/secure-route.server';

const TOKEN = 'test-budget-scheduler-token';

test('matches the token after HTTP header normalization including a final Secret Manager newline', () => {
  const received = new Headers({ 'x-financial-budget-scheduler-secret': `${TOKEN}\n` })
    .get('x-financial-budget-scheduler-secret');
  assert.equal(received, TOKEN);
  assert.equal(verifyBudgetSchedulerSecret(received, `${TOKEN}\n`), true);
  assert.equal(verifyBudgetSchedulerSecret(`  ${TOKEN} `, ` ${TOKEN}\r\n`), true);
});

test('missing, wrong, empty and multiline credentials remain unauthorized', () => {
  for (const [provided, configured] of [
    [null, TOKEN], [TOKEN, undefined], ['', TOKEN], [TOKEN, '  \n'],
    ['wrong-token', TOKEN], [`${TOKEN}\nother`, TOKEN], [TOKEN, `${TOKEN}\nother`],
  ] as const) {
    assert.equal(verifyBudgetSchedulerSecret(provided, configured), false);
  }
});

test('security pipeline rejects unauthenticated callers before generation and uses the server actor after authentication', async () => {
  let writes = 0;
  const handler = secureRoute({
    contract: budgetSchedulerContract,
    enforcer: createBudgetSchedulerEnforcer(() => `${TOKEN}\n`),
  }, async ({ security }) => {
    writes++;
    return Response.json({ actorId: security.actor.actorId });
  });
  const context = { params: Promise.resolve({}) };
  const denied = await handler(new NextRequest('https://example.test/api/jobs/financial-budgets/generate', {
    method: 'POST', headers: { 'x-financial-budget-scheduler-secret': 'wrong' },
  }), context);
  assert.equal(denied.status, 401);
  assert.equal(writes, 0);
  assert.equal((await denied.json()).error.code, 'BUDGET_SCHEDULER_UNAUTHORIZED');

  const allowed = await handler(new NextRequest('https://example.test/api/jobs/financial-budgets/generate', {
    method: 'POST', headers: { 'x-financial-budget-scheduler-secret': TOKEN },
  }), context);
  assert.equal(allowed.status, 200);
  assert.equal(writes, 1);
  assert.deepEqual(await allowed.json(), { actorId: BUDGET_SCHEDULER_ACTOR });
});
