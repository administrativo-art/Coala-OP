import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareDigest } from '../lib/daily-alerts-email.js';
import { policies } from '../lib/daily-alerts-render.js';
const at = '2026-12-18T11:00:00Z';
const alertPolicies = Object.keys(policies).map(id => ({name:'projects/smart-converter-752gf/alertPolicies/'+id,enabled:true}));
const read = async (path, fields, page) => {
  if (path === 'alertPolicies') return {alertPolicies};
  if (!page) return {nextPageToken:'second'};
  return {alerts:[{name:'private',policy:alertPolicies[0],state:'OPEN',openTime:'2026-12-17T14:00:00Z'}]};
};
test('paginação, destinatário único e repetição no mesmo dia',async()=>{
  const report = await prepareDigest(at,read);
  assert.deepEqual(report,await prepareDigest('2026-12-18T11:05:00Z',read));
  assert.deepEqual(report.body.to,['administrativo@coalashakes.com']);
  assert.match(report.body.subject,/1 incidente$/);
  assert.doesNotMatch(report.body.text,/private/);
  assert.notEqual(report.idempotencyKey,(await prepareDigest('2026-12-19T11:00:00Z',read)).idempotencyKey);
});
test('avisa sobre cobertura incompleta e rejeita falhas ou dados inválidos',async()=>{
  assert.match((await prepareDigest(at,async()=>({}))).body.subject,/incompleto/);
  await assert.rejects(prepareDigest(at,async()=>{throw Error('offline')}));
  await assert.rejects(prepareDigest(at,async()=>({nextPageToken:'loop'})));
  await assert.rejects(prepareDigest(at,async()=>({alerts:[{policy:alertPolicies[1]}]})));
  await assert.rejects(prepareDigest('2026-12-18T12:00:00Z',read));
});
test('recusa invocação sem agendamento ou com outro job e restringe ingresso',async()=>{
  const {dailyAlertsEmail}=await import('../lib/daily-alerts-email.js');
  assert.equal(dailyAlertsEmail.__endpoint.ingressSettings,'ALLOW_INTERNAL_ONLY');
  assert.equal(dailyAlertsEmail.__endpoint.serviceAccountEmail,'coala-alertas-diario@smart-converter-752gf.iam.gserviceaccount.com');
  for (const jobName of [undefined,'other']) {
    await assert.rejects(dailyAlertsEmail.run({jobName,scheduleTime:at}),/Agendamento inesperado/);
  }
});
test('Scheduler entrega JOB_ID curto e uma recuperação repete o corte original de Belém', async () => {
  const { digestCutoff } = await import('../lib/daily-alerts-email.js');
  const job = 'firebase-schedule-dailyAlertsEmail-southamerica-east1';
  const original = digestCutoff(job,at);
  assert.equal(original,'2026-12-18T11:00:00.000Z');
  for (const time of ['2026-12-18T12:10:00Z','2026-12-19T02:59:59Z']) {
    assert.deepEqual(await prepareDigest(digestCutoff(job,time),read),await prepareDigest(original,read));
  }
  for (const time of ['invalid','2026-12-18T10:59:59Z','2026-12-19T03:00:00Z']) {
    assert.throws(()=>digestCutoff(job,time),/janela/);
  }
  for (const name of [undefined, 'other', 'other/'+job,job+'-copy']) {
    assert.throws(()=>digestCutoff(name,at),/Agendamento inesperado/);
  }
});
