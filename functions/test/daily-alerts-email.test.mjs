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
  const original = digestCutoff(job,new Date(at));
  assert.equal(original,'2026-12-18T11:00:00.000Z');
  for (const time of ['2026-12-18T12:10:00Z','2026-12-19T02:59:59Z']) {
    assert.deepEqual(await prepareDigest(digestCutoff(job,new Date(time)),read),await prepareDigest(original,read));
  }
  for (const time of ['invalid','2026-12-18T10:59:59Z','2026-12-19T03:00:00Z']) {
    assert.throws(()=>digestCutoff(job,new Date(time)),/janela/);
  }
  for (const name of [undefined, 'other', 'other/'+job,job+'-copy']) {
    assert.throws(()=>digestCutoff(name,new Date(at)),/Agendamento inesperado/);
  }
});
test('execução manual com horário futuro do Scheduler usa a data do servidor em Belém',async()=>{
  const {digestCutoff}=await import('../lib/daily-alerts-email.js');
  const jobName='firebase-schedule-dailyAlertsEmail-southamerica-east1';
  const event={jobName,scheduleTime:'2026-12-20T11:00:04.633Z'};
  const today=await prepareDigest(digestCutoff(event.jobName,new Date('2026-12-19T12:25:48Z')),read);
  assert.equal(today.idempotencyKey,'coala-alertas-belem-2026-12-19');
  assert.match(today.body.subject,/19\/12\/2026, 08:00/);
  const tomorrow=await prepareDigest(digestCutoff(jobName,new Date(event.scheduleTime)),read);
  assert.equal(tomorrow.idempotencyKey,'coala-alertas-belem-2026-12-20');
  assert.notEqual(tomorrow.idempotencyKey,'coala-alertas-2026-12-20');
});
test('handler real ignora scheduleTime de amanhã e envia o relatório do dia local com provedores simulados',async t=>{
  const {dailyAlertsEmail}=await import('../lib/daily-alerts-email.js');
  const {GoogleAuth}=await import('google-auth-library');
  const originalEnv=process.env;
  t.after(()=>{process.env=originalEnv});
  process.env={GCLOUD_PROJECT:'smart-converter-752gf',RESEND_API_KEY:'test-only'};
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-19T12:25:48Z')});
  t.mock.method(GoogleAuth.prototype,'getClient',async()=>({
    request:async({url})=>({data:url.endsWith('/alertPolicies')?{alertPolicies}:{alerts:[]}})
  }));
  const sender=t.mock.method(globalThis,'fetch',async()=>({ok:true}));
  await dailyAlertsEmail.run({jobName:'firebase-schedule-dailyAlertsEmail-southamerica-east1',scheduleTime:'2026-12-20T11:00:04.633Z'});
  assert.equal(sender.mock.calls.length,1);
  const input=sender.mock.calls[0].arguments[1];
  assert.equal(input.headers['Idempotency-Key'],'coala-alertas-belem-2026-12-19');
  const body=JSON.parse(input.body);
  assert.match(body.subject,/19\/12\/2026, 08:00/);
  assert.match(body.text,/18\/12\/2026, 08:00 até 19\/12\/2026, 08:00/);
});
