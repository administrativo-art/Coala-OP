import assert from "node:assert/strict";
import test from "node:test";
import { createHash } from "node:crypto";
import { NextRequest } from "next/server";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository", databaseId: "coala-financeiro" });
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { dbAdmin: main } = await import("../../src/lib/firebase-admin.ts");
const { syncCashClosure } = await import("../../src/features/financial/cash-closures/service.server.ts");
const { syncCashClosureSchema } = await import("../../src/features/financial/cash-closures/schemas.ts");
const { listCashClosureKioskDocuments } = await import("../../src/features/financial/cash-closures/kiosks.server.ts");
const { POST: JOB } = await import("../../src/app/api/jobs/cash-closures/daily-sync/route.ts");
const { buildCashClosureFromPdv } = await import("../../src/features/financial/cash-closures/build-cash-closure.ts");
const { parsePdvCashMovements } = await import("../../src/features/financial/cash-closures/pdv-cash-movements.ts");
const { withdrawalSources } = await import("../../src/features/financial/cash-closures/withdrawal-classification.ts");
const { autoLinkConfirmedAppPreLinks, freshConfirmedAppSource } = await import("../../src/features/financial/cash-closures/withdrawal-classification.server.ts");
const { upsertClosureFromPdv, classifyCashSupply, recordCashClosureSyncError, listCashClosures, saveCashClosureDraft, finalizeCashClosure, getCashClosure } = await import("../../src/features/financial/cash-closures/repository.server.ts");
const { createCashConferenceCollector, runDailyCashConferences } = await import("../../src/features/financial/cash-closures/daily-conference.server.ts");
const date = "2026-11-28", actor = { userId: "recovery-confirmer", userName: "Demo" }, owned = [], closures = [];
const own = ref => { owned.push(ref); return ref; };
function fixture(name, change = true) {
  const kioskId = `recovery-${name}`, scope = { workspaceId: "coala", kioskId, kioskName: "Demo", pdvFilialId: "101", date };
  const coupon = { codcupom: 1, usuariorecebimento_id: 42, terminal_id: "A", dtrecebimento: `${date}T18:00:00`, valortotal: 200, formaPgtos: [{ nome: "DINHEIRO", valortotal: 200 }] };
  const raw = { withdrawals: [{ codigo: 22, codloja: 101, codusuario: 42, terminal_id: "A", data: `${date}T14:00:00`, valor: 100, codformapgto: 1 }],
    supplies: change ? [15,16].map(hour => ({ codigo: hour, codloja: 101, codusuario: 42, terminal_id: "A", data: `${date}T${hour}:00:00`, valor: 40, codformapgto: 0 })) : [],
    paymentMethods: [{ codigo: 1, nome: "DINHEIRO" }] };
  const movements = parsePdvCashMovements({ ...raw, date, filialId: "101", strict: true });
  const built = buildCashClosureFromPdv([coupon], { ...scope, cashMovements: movements });
  const id = `${kioskId}_${date}`, parent = db.collection("cashClosures").doc(id); own(parent); closures.push({ id, kioskId });
  const source = withdrawalSources({ ...built, id }, built.lines.map(line => ({ ...line, id: `${line.operatorId}_${line.channel}` }))).sources[0];
  const native = [{ codigo: 901, codloja: 101, codusuario: 42, terminal_id: "A", dt_inicial: `${date}T12:00:00`, dt_final: `${date}T22:00:00`, itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorpdv: change ? 180 : 100, valorinformado: 170, diferenca: 0 }] }];
  return { kioskId, scope, coupon, raw, built, id, parent, source, native };
}
async function confirmed(value, active = true, suffix = "") {
  const purchaseId = `purchase-${value.kioskId}${suffix}`, accountId = `account-${value.kioskId}${suffix}`, centerId = `center-${value.kioskId}${suffix}`;
  await own(db.collection("accounts").doc(accountId)).set({ workspaceId: "coala", name: "Demo", active, isGroup: false, dre_position: "despesas_operacionais", is_dre_account: true });
  await own(db.collection("resultCenters").doc(centerId)).set({ workspaceId: "coala", name: "Demo", active: true, unitIds: [value.kioskId] });
  const link = { sourceId: value.source.sourceId, movementId: value.source.movementId, date, occurredAt: value.source.occurredAt, amountCents: 10000, operatorId: "42", linkedBy: actor.userId };
  await own(db.collection("localPurchases").doc(purchaseId)).set({ workspaceId: "coala", unitId: value.kioskId, status: "awaiting_cash_withdrawal", fundingSource: "cash_withdrawal", totalCents: 6000, withdrawalPreLink: link, createdBy: actor.userId });
  const expense = own(db.collection("expenses").doc(purchaseId));
  await expense.set({ workspaceId: "coala", kioskId: value.kioskId, description: "Demo", status: "pending", paymentMethod: "single", totalValue: 60, competenceMonth: "2026-11", accountPlan: accountId, resultCenterId: centerId,
    originModule: "local_purchase", localPurchaseId: purchaseId, localPurchaseFundingSource: "cash_withdrawal", localPurchaseWithdrawalSourceId: value.source.sourceId, createdBy: actor.userId });
  await own(db.collection("localPurchaseWithdrawalLinks").doc(value.source.sourceId)).set({ sourceId: value.source.sourceId, workspaceId: "coala", unitId: value.kioskId, purchaseId, totalCents: 6000, withdrawalAmountCents: 10000, withdrawalDate: date, createdBy: actor.userId });
  const claim = own(db.collection("financialSourceSettlements").doc(value.source.sourceId));
  return { purchaseId, accountId, expense, claim };
}
const collectorFor = value => createCashConferenceCollector({ token: async () => "demo", conferences: async () => value.native,
  coupons: async () => [value.coupon], movements: async () => value.raw, users: async () => [{ id: "42", name: "Demo" }] });
const run = (value, extra = {}) => runDailyCashConferences({ workspaceId: "coala", date, units: [{ id: value.kioskId, name: "Demo", pdvFilialId: "101" }], collector: collectorFor(value), ...extra });
const freshFor = value => freshConfirmedAppSource(buildCashClosureFromPdv([value.coupon], { ...value.scope,
  cashMovements: parsePdvCashMovements({ ...value.raw, date, filialId: "101", strict: true }), nativeConferences: value.native,
  collectedDates: [date], movementDates: [date] }));
const bridge = async value => (await autoLinkConfirmedAppPreLinks({ workspaceId: "coala", kioskId: value.kioskId, date, fresh: freshFor(value) })).results[0];
test.after(async () => {
  for (const ref of owned.reverse()) await db.recursiveDelete(ref);
  for (const { id, kioskId } of closures) {
    for (const row of (await db.collection("cashClosureAuditLogs").where("closureId", "==", id).limit(100).get()).docs) await row.ref.delete();
    await db.collection("cashClosureMonthlySummaries").doc(`coala_${kioskId}_2026_11`).delete();
    await db.collection("cashClosureUnitSummaries").doc(`coala_${kioskId}`).delete();
  }
});

test("empty job is a technical failure; verified legacy catalog is bounded, scoped, deduplicated and read-only", async () => {
  const oldSecret = process.env.CASH_CLOSURE_JOB_SECRET; process.env.CASH_CLOSURE_JOB_SECRET = "demo-recovery-secret";
  try {
    const response = await JOB(new NextRequest("http://localhost/api/jobs/cash-closures/daily-sync", { method: "POST", headers: { Authorization: "Bearer demo-recovery-secret", "Content-Type": "application/json" }, body: JSON.stringify({ date }) }), { params: Promise.resolve({}) });
    assert.equal(response.status, 503); const body = await response.json(); const ref = own(db.collection("cashClosureJobRuns").doc(body.runId));
    assert.equal((await ref.get()).get("status"), "failed"); assert.equal(body.technicalFailure.code, "CASH_CONFERENCE_NO_ELIGIBLE_UNITS");
    assert.equal((await db.collection("cashClosures").where("workspaceId", "==", "coala").limit(1).get()).empty, true);
  } finally { if (oldSecret === undefined) delete process.env.CASH_CLOSURE_JOB_SECRET; else process.env.CASH_CLOSURE_JOB_SECRET = oldSecret; }
  for (const [id, filial] of [["tirirical","17343"],["joao-paulo","17344"],["EzISBSwIv3mIH4mRXPGT","39033"]]) await own(main.collection("kiosks").doc(id)).set({ pdvFilialId: filial });
  await own(main.collection("kiosks").doc("recovery-scoped")).set({ workspaceId: "coala", pdvFilialId: "444" });
  await own(main.collection("kiosks").doc("recovery-unknown-legacy")).set({ pdvFilialId: "17343" });
  assert.equal((await listCashClosureKioskDocuments({ workspaceId: "coala", maxDocuments: 50 })).length, 4);
  await main.collection("kiosks").doc("tirirical").update({ workspaceId: "coala" });
  assert.equal((await listCashClosureKioskDocuments({ workspaceId: "coala", maxDocuments: 50 })).length, 4);
  await main.collection("kiosks").doc("joao-paulo").update({ workspaceId: "foreign" });
  await main.collection("kiosks").doc("EzISBSwIv3mIH4mRXPGT").update({ pdvFilialId: "999" });
  assert.deepEqual((await listCashClosureKioskDocuments({ workspaceId: "coala", maxDocuments: 50 })).map(row => row.id).sort(), ["recovery-scoped", "tirirical"]);
  assert.deepEqual((await listCashClosureKioskDocuments({ workspaceId: "foreign", maxDocuments: 50 })).map(row => row.id), ["joao-paulo"]);
  await assert.rejects(listCashClosureKioskDocuments({ workspaceId: "coala", maxDocuments: 1 }));
  assert.equal((await main.collection("kiosks").doc("EzISBSwIv3mIH4mRXPGT").get()).get("workspaceId"), undefined);
});

test("native fund40 preserves human81 and every approved line/operator across later imports", async () => {
  const value = fixture("approved"); await upsertClosureFromPdv(value.built, actor, { nativeConferences: value.native });
  const cash = value.parent.collection("lines").doc("42_cash"), operator = value.parent.collection("cashClosureOperators").doc("42");
  await cash.update({ countedCents: 8100, countedBy: "real-human", countedAt: "2026-12-01T12:00:00Z" });
  assert.equal((await cash.get()).get("metadata.supplyClassifications")[0].source, "automatic_fund");
  await operator.update({ status: "approved", approvedBy: "approver", approvedAt: "2026-12-01T13:00:00Z" });
  const before = [(await cash.get()).data(), (await operator.get()).data()];
  const changed = structuredClone(value.built); changed.lines[0].metadata.cashMovements[0].amountCents = 4100;
  await upsertClosureFromPdv(changed, actor, { nativeConferences: value.native });
  assert.deepEqual([(await cash.get()).data(), (await operator.get()).data()], before);
});

test("job retries confirmed app bridge after header creation failure, with exclusive change proof, actor and idempotency", async () => {
  const value = fixture("resume"), purchase = await confirmed(value, false);
  assert.equal((await value.parent.get()).exists, false);
  const [first] = await run(value); assert.equal(first.status, "failed"); assert.equal(first.appPreLinks.state, "pending");
  assert.equal((await value.parent.get()).exists, true); assert.equal((await purchase.expense.get()).get("status"), "pending");
  await db.collection("accounts").doc(purchase.accountId).update({ active: true });
  const [second] = await run(value); assert.equal(second.appPreLinks.linked, 1); assert.equal(second.appPreLinks.pending, 0);
  const claim = (await purchase.claim.get()).data(); assert.equal(claim.updatedBy, actor.userId); assert.equal(claim.changeSupplyEvidence.length, 1);
  const cash = value.parent.collection("lines").doc("42_cash"), line = (await cash.get()).data();
  assert.notEqual(line.metadata.supplyClassifications[0].movementId, claim.changeSupplyEvidence[0].movementId);
  await assert.rejects(classifyCashSupply(value.id, { workspaceId: "coala", lineId: line.id,
    movementId: claim.changeSupplyEvidence[0].movementId, classification: "cash_fund" }, actor), /troco/);
  assert.equal(line.countedCents, null); assert.equal(line.countedBy, null);
  const expenseBefore = (await purchase.expense.get()).data(); const [third] = await run(value); assert.equal(third.appPreLinks.linked, 0);
  assert.deepEqual((await purchase.expense.get()).data(), expenseBefore);
  await upsertClosureFromPdv(value.built, actor, { nativeConferences: value.native });
  assert.equal((await cash.get()).get("metadata.supplyClassifications")[0].movementId, line.metadata.supplyClassifications[0].movementId);
  const audits = (await db.collection("cashClosureAuditLogs").where("closureId", "==", value.id).limit(50).get()).docs.filter(row => row.get("action") === "withdrawal_expense_linked_by_app");
  assert.equal(audits.length, 1); assert.equal(audits[0].get("userId"), actor.userId); assert.equal(audits[0].get("executor"), "confirmed-app-pre-link-v1");
});

test("unproven change and approved operator remain pending without a payment; concurrent bridge creates one settlement", async () => {
  const missing = fixture("missing-change", false), purchase = await confirmed(missing); await upsertClosureFromPdv(missing.built, actor);
  assert.equal((await bridge(missing)).pending, 1);
  assert.equal((await purchase.expense.get()).get("status"), "pending"); assert.equal((await purchase.claim.get()).exists, false);
  const frozen = fixture("approved-bridge"), frozenPurchase = await confirmed(frozen); await upsertClosureFromPdv(frozen.built, actor);
  await frozen.parent.collection("cashClosureOperators").doc("42").update({ status: "approved" });
  const before = (await frozen.parent.get()).data(); await bridge(frozen);
  assert.deepEqual((await frozen.parent.get()).data(), before); assert.equal((await frozenPurchase.claim.get()).exists, false);
  const race = fixture("race"), racePurchase = await confirmed(race); await upsertClosureFromPdv(race.built, actor);
  await Promise.all([1,2].map(() => bridge(race)));
  assert.equal((await racePurchase.expense.get()).get("status"), "paid"); assert.equal((await racePurchase.claim.get()).get("revision"), 1);
});


test("failed or rectified fresh collection never settles from a stale persisted source", async () => {
  const value = fixture("stale-fresh"), purchase = await confirmed(value); await upsertClosureFromPdv(value.built, actor, { nativeConferences: value.native });
  const before = { expense: (await purchase.expense.get()).data(), prelink: (await db.collection("localPurchaseWithdrawalLinks").doc(value.source.sourceId).get()).data() };
  const failed = createCashConferenceCollector({ token: async () => "demo", conferences: async () => { throw Error("demo failure"); }, coupons: async () => [], movements: async () => value.raw, users: async () => [] });
  const [result] = await run(value, { collector: failed }); assert.equal(result.status, "failed"); assert.equal(result.appPreLinks.reason, "fresh_source_unavailable");
  value.raw.withdrawals[0].valor = 101;
  const [rectified] = await run(value); assert.equal(rectified.appPreLinks.state, "pending");
  assert.deepEqual((await purchase.expense.get()).data(), before.expense);
  assert.deepEqual((await db.collection("localPurchaseWithdrawalLinks").doc(value.source.sourceId).get()).data(), before.prelink);
  assert.equal((await purchase.claim.get()).exists, false);
});


test("changed return supply alone blocks settlement, and ordered continuation advances past nonretryable proof without starvation", async () => {
  const stale = fixture("stale-return"), stalePurchase = await confirmed(stale); await upsertClosureFromPdv(stale.built,actor,{nativeConferences:stale.native});
  stale.raw.supplies[0].valor = 41;
  const [blocked] = await run(stale); assert.equal(blocked.appPreLinks.state,"pending"); assert.equal((await stalePurchase.claim.get()).exists,false); assert.equal((await stalePurchase.expense.get()).get("status"),"pending");
  const value=fixture("continuation"); value.raw.withdrawals.push({...value.raw.withdrawals[0],codigo:23,data:`${date}T14:30:00`});
  const movements=parsePdvCashMovements({...value.raw,date,filialId:"101",strict:true});
  value.built=buildCashClosureFromPdv([value.coupon],{...value.scope,cashMovements:movements,nativeConferences:value.native,collectedDates:[date],movementDates:[date]});
  const sources=withdrawalSources({...value.built,id:value.id},value.built.lines.map(line=>({...line,id:`${line.operatorId}_${line.channel}`}))).sources.sort((a,b)=>a.sourceId.localeCompare(b.sourceId));
  const first=await confirmed({...value,source:sources[0]},true,"-first"), next=await confirmed({...value,source:sources[1]},true,"-next");
  await db.collection("localPurchases").doc(first.purchaseId).update({"withdrawalPreLink.linkedBy":"different-confirmation"});
  let state; const [one]=await run(value,{onBridgeState:result=>{state=result;}});
  assert.equal(one.appPreLinks.linked,0); assert.equal(state.continuation.afterByUnit[value.kioskId],sources[0].sourceId); assert.equal(state.budget.links,1);
  const [two]=await run(value,{bridgeCheckpoints:state.checkpoints,onBridgeState:result=>{state=result;}});
  assert.equal(two.appPreLinks.linked,1); assert.equal((await next.expense.get()).get("status"),"paid"); assert.equal((await first.expense.get()).get("status"),"pending");
  assert.ok(state.budget.reads<=5379); assert.ok(state.budget.attempts<=2); assert.ok(state.budget.confirmedWrites<=8);
  const sourceHash=state.continuation.orderedSetFingerprint; value.raw.supplies.push({...value.raw.supplies[1],codigo:17,data:`${date}T17:00:00`});
  await run(value,{bridgeContinuation:state.continuation,onBridgeState:result=>{state=result;}}); assert.notEqual(state.continuation.orderedSetFingerprint,sourceHash);
});


test("P0 confirmed service rejects manual or absent expense origin before settlement", async () => {
  for (const origin of ["manual", null]) {
    const value = fixture(`origin-${origin}`), purchase = await confirmed(value);
    await purchase.expense.update({originModule: origin});
    await upsertClosureFromPdv(value.built, actor, {nativeConferences:value.native});
    const before=(await purchase.expense.get()).data(), result=await bridge(value);
    assert.equal(result.state,"pending"); assert.equal(result.linked,0);
    assert.deepEqual((await purchase.expense.get()).data(),before); assert.equal((await purchase.claim.get()).exists,false);
  }
});

test("P0 manual fund replaces only automatic precedence and preserves legitimate multiple manual funds and approved operator", async () => {
  const value=fixture("manual-fund"); await upsertClosureFromPdv(value.built,actor,{nativeConferences:value.native});
  const lineRef=value.parent.collection("lines").doc("42_cash"), opRef=value.parent.collection("cashClosureOperators").doc("99"), otherRef=value.parent.collection("lines").doc("99_cash");
  const original=(await lineRef.get()).data(), operator=(await value.parent.collection("cashClosureOperators").doc("42").get()).data();
  await opRef.set({...operator,id:"99",operatorId:"99",status:"approved",approvedBy:"original",approvedAt:"2026-12-01T12:00:00Z"});
  await otherRef.set({...original,id:"99_cash",operatorId:"99",metadata:{...original.metadata,cashMovements:[],supplyClassifications:[]}});
  const approvedBefore=[(await opRef.get()).data(),(await otherRef.get()).data()];
  const [first,second]=original.metadata.cashMovements.filter(row=>row.kind==="supply");
  await classifyCashSupply(value.id,{workspaceId:"coala",lineId:"42_cash",movementId:second.id,classification:"cash_fund"},actor);
  let rows=(await lineRef.get()).get("metadata.supplyClassifications");
  assert.deepEqual(rows.map(row=>row.movementId),[second.id]); assert.equal(rows[0].classifiedBy,actor.userId);
  await classifyCashSupply(value.id,{workspaceId:"coala",lineId:"42_cash",movementId:first.id,classification:"cash_fund"},actor);
  rows=(await lineRef.get()).get("metadata.supplyClassifications"); assert.equal(rows.length,2); assert.ok(rows.every(row=>row.source!=="automatic_fund"));
  assert.deepEqual([(await opRef.get()).data(),(await otherRef.get()).data()],approvedBefore);
});

test("P0 real job persists successful empty and completed bridge results with strict Firestore serialization", async () => {
  for(const id of ["tirirical","joao-paulo","EzISBSwIv3mIH4mRXPGT","recovery-scoped","recovery-unknown-legacy"]) await main.collection("kiosks").doc(id).delete();
  const value=fixture("serialization"), kiosk=own(main.collection("kiosks").doc(value.kioskId));
  await kiosk.set({workspaceId:"coala",pdvFilialId:"101"});
  const env={CASH_CLOSURE_JOB_SECRET:"demo-recovery-secret",PDVLEGAL_COD_EMPRESA:"demo",PDVLEGAL_TOKEN:"demo",PDVLEGAL_USERNAME:"demo",PDVLEGAL_PASSWORD:"demo"};
  const previous=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]])), originalFetch=globalThis.fetch;
  Object.assign(process.env,env);
  globalThis.fetch=createPdvMockFetch(value,originalFetch);
  try{
    const invoke=async()=>{const response=await JOB(new NextRequest("http://localhost/api/jobs/cash-closures/daily-sync",{method:"POST",headers:{Authorization:"Bearer demo-recovery-secret","Content-Type":"application/json"},body:JSON.stringify({date})}),{params:Promise.resolve({})});assert.equal(response.status,200);const body=await response.json();const ref=own(db.collection("cashClosureJobRuns").doc(body.runId));return(await ref.get()).data();};
    const empty=await invoke();assert.equal(empty.status,"success");assert.equal(empty.results[0].appPreLinks.linked,0);assert.equal(Object.hasOwn(empty.results[0].appPreLinks,"reason"),false);
    const purchase=await confirmed(value);const linked=await invoke();assert.equal(linked.status,"success");assert.equal(linked.results[0].appPreLinks.linked,1);assert.equal(Object.hasOwn(linked.results[0].appPreLinks,"reason"),false);
    const proof=(await purchase.claim.get()).get("changeSupplyEvidence")[0];assert.match(proof.movementFingerprint,/^[a-f0-9]{64}$/);assert.equal(proof.movementFingerprint.includes('"42"'),false);
    const replay=await invoke();assert.equal(replay.results[0].appPreLinks.linked,0);assert.equal((await purchase.expense.get()).get("status"),"paid");
  }finally{await kiosk.delete();globalThis.fetch=originalFetch;for(const[key,value]of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;}
});


function createPdvMockFetch(value,fallback){
  return async(input,init)=>{
    let parsed;
    try { parsed=new URL(input instanceof Request ? input.url : input instanceof URL ? input.href : input); }
    catch { return new Response(null,{status:400}); }
    if(parsed.origin!=="https://api.tabletcloud.com.br")return fallback(input,init);
    const url=parsed.href;
    if(url.endsWith("/token"))return Response.json({access_token:"demo"});
    if(url.includes("/conferenciacaixa/"))return Response.json(value.native);
    if(url.includes("/cupom/"))return Response.json([value.coupon]);
    if(url.includes("getSuprimento"))return Response.json(value.raw.supplies);
    if(url.includes("getSangria"))return Response.json(value.raw.withdrawals);
    if(url.includes("forma"))return Response.json(value.raw.paymentMethods);
    return Response.json([]);
  };
}

async function withSyncProvider(value,callback){
  const kiosk = own(main.collection("kiosks").doc(value.kioskId));
  await kiosk.set({workspaceId:"coala",pdvFilialId:"101"});
  const env={PDVLEGAL_COD_EMPRESA:"demo",PDVLEGAL_TOKEN:"demo",PDVLEGAL_USERNAME:"demo",PDVLEGAL_PASSWORD:"demo"},previous=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]])),originalFetch=globalThis.fetch;Object.assign(process.env,env);
  globalThis.fetch=createPdvMockFetch(value,originalFetch);
  try{return await callback({workspaceId:"coala",kioskId:value.kioskId,date,actor,context:{decoded:{uid:actor.userId},userDoc:{username:"Demo"},permissions:{},isDefaultAdmin:true,workspace_id:"coala"}});}finally{await kiosk.delete();globalThis.fetch=originalFetch;for(const[key,value]of Object.entries(previous))if(value===undefined)delete process.env[key];else process.env[key]=value;}
}

test("createOnly creates an absent closure without invoking app auto-link even with a confirmed pending purchase",async()=>{
  const value=fixture("create-only-no-link"),purchase=await confirmed(value);const before=(await purchase.expense.get()).data();
  const result=await withSyncProvider(value,input=>syncCashClosure({...input,createOnly:true}));assert.equal(result.created,true);assert.equal(result.didImport,true);
  assert.deepEqual((await purchase.expense.get()).data(),before);assert.equal((await purchase.claim.get()).exists,false);assert.equal((await value.parent.collection("withdrawals").limit(1).get()).empty,true);
});

test("createOnly defaults false and the normal sync still imports and auto-links the authorized app purchase",async()=>{
  assert.equal(syncCashClosureSchema.parse({kioskId:"demo",date}).createOnly,false);
  const value=fixture("create-only-default"),purchase=await confirmed(value);const result=await withSyncProvider(value,input=>syncCashClosure(input));
  assert.equal(result.created,true);assert.equal(result.didImport,true);assert.equal((await purchase.claim.get()).exists,true);assert.equal((await purchase.expense.get()).get("status"),"paid");
});


test("PDV job and sync mock exact origin rejects suffix userinfo and HTTP via intercepted fallback",async()=>{
  const seen=[],mock=createPdvMockFetch({},async input=>{seen.push(input);return new Response(null,{status:204});});
  for(const input of ["https://api.tabletcloud.com.br/token",new URL("https://api.tabletcloud.com.br/token"),new Request("https://api.tabletcloud.com.br/token")])assert.equal((await mock(input)).status,200);
  assert.equal(seen.length,0);
  const rejected=["https://api.tabletcloud.com.br.evil.invalid/token","https://api.tabletcloud.com.br@evil.invalid/token","http://api.tabletcloud.com.br/token",new Request("https://api.tabletcloud.com.br.evil.invalid/token")];
  for(const input of rejected)assert.equal((await mock(input)).status,204);
  assert.deepEqual(seen,rejected);const before=seen.length;assert.equal((await mock("not a URL")).status,400);assert.equal(seen.length,before);
});

test("manual sync carries an open shift for the same operator even when a closed shift is present", async () => {
  const value = fixture("review-open-shift", false);
  value.raw.withdrawals = [];
  value.native[0].itens[0] = { ...value.native[0].itens[0], valorpdv: 200, valorinformado: 200 };
  const initial = await withSyncProvider(value, input => syncCashClosure(input));
  await saveCashClosureDraft(value.id, initial.lines.map(line => ({ id: line.id, countedCents: 20000 })), actor,
    { editReported: true, editCounted: true });
  await finalizeCashClosure(value.id, actor);
  value.coupon.valortotal = 210;
  value.coupon.formaPgtos[0].valortotal = 210;
  value.native[0].itens[0].valorpdv = 210;
  value.native[0].itens[0].valorinformado = 210;
  value.native.push({ ...value.native[0], codigo: 902, dt_inicial: `${date}T22:30:00`, dt_final: null });
  const partial = await withSyncProvider(value, input => syncCashClosure(input));
  assert.equal(partial.closure.pdvChangedAfterApproval, true);
  assert.deepEqual(partial.closure.pdvOpenRegisterOperatorIds, ["42"]);
  assert.equal(partial.closure.pdvOperatorSourceReviews[0].observedHash, null);
  const { reopenCashClosureWithDepositHandling } = await import("../../src/features/financial/cash-deposits/repository.server.ts");
  await withSyncProvider(value, input => reopenCashClosureWithDepositHandling({ workspaceId: input.workspaceId, closureId: value.id,
    operatorId: "42", reason: "Revisão com turno aberto", actor, authorizationContext: input.context }));
  assert.equal((await getCashClosure(value.id)).lines[0].pdvSales.amountCents, 20000);
  await assert.rejects(finalizeCashClosure(value.id, actor), error => error.code === "CASH_CLOSURE_PDV_SOURCE_REVIEW_REQUIRED");
  value.native.pop();
  const complete = await withSyncProvider(value, input => syncCashClosure(input));
  assert.deepEqual(complete.closure.pdvOpenRegisterOperatorIds, []);
  assert.equal(complete.lines[0].pdvSales.amountCents, 21000);
  assert.equal(complete.closure.pdvChangedAfterApproval, true);
});

test("review recovery POST uses resync permission and permits approval with current source", async () => {
  const value = fixture("review-recovery-post", false);
  value.raw.withdrawals = [];
  value.native[0].itens[0] = { ...value.native[0].itens[0], valorpdv: 200, valorinformado: 200 };
  const { POST: recover } = await import("../../src/app/api/financial/cash-closures/sync/route.ts");
  const { authAdmin } = await import("../../src/lib/firebase-admin.ts");
  const { reopenCashClosureWithDepositHandling } = await import("../../src/features/financial/cash-deposits/repository.server.ts");
  const { finalizeCashClosureOperator } = await import("../../src/features/financial/cash-closures/repository.server.ts");
  const initial = await withSyncProvider(value, input => syncCashClosure(input));
  await saveCashClosureDraft(value.id, [{ id: "42_cash", countedCents: 20000 }], actor, { editReported: true, editCounted: true });
  await finalizeCashClosure(value.id, actor);
  value.coupon.valortotal = 210;
  value.coupon.formaPgtos[0].valortotal = 210;
  value.native[0].itens[0].valorpdv = 210;
  value.native[0].itens[0].valorinformado = 210;
  await withSyncProvider(value, input => syncCashClosure(input));
  await value.parent.collection("pdvOperatorReviewSources").doc("42").delete();
  await withSyncProvider(value, input => reopenCashClosureWithDepositHandling({ workspaceId: "coala", closureId: value.id,
    operatorId: "42", reason: "Recuperação de fonte", actor, authorizationContext: input.context }));
  assert.equal((await getCashClosure(value.id)).lines[0].pdvSales.amountCents, initial.lines[0].pdvSales.amountCents);

  const uid = "recovery-pdv-real-post", email = `${uid}@example.test`, password = "demo-pdv-review-post";
  const profile = main.collection("profiles").doc(uid), user = main.collection("users").doc(uid);
  await authAdmin.createUser({ uid, email, password });
  const setResync = resync => profile.set({ permissions: { financial: { view: true, cashClosures: { view: true, reopen: true, resync } } } });
  try {
    await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
    await setResync(false);
    await user.set({ email, username: "Demo", profileId: uid, isActive: true, sessionVersion: 0,
      unitAccessScope: "selected", unitAccessUnitIds: [value.kioskId], profileCompliance: { status: "complete", policyVersion: 1 } });
    const auth = await fetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`,
      { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email, password, returnSecureToken: true }) });
    assert.equal(auth.status, 200);
    const { idToken } = await auth.json();
    const call = () => recover(new NextRequest("http://localhost/api/financial/cash-closures/sync", {
      method: "POST", headers: { Authorization: `Bearer ${idToken}`, "Content-Type": "application/json" },
      body: JSON.stringify({ kioskId: value.kioskId, date, recoverPdvReview: true }),
    }), { params: Promise.resolve({}) });
    assert.equal((await call()).status, 403);
    await setResync(true);
    const response = await withSyncProvider(value, call);
    assert.equal(response.status, 200);
    const refreshed = await response.json();
    assert.equal(refreshed.lines[0].pdvSales.amountCents, 21000);
    const token = refreshed.operators.find(operator => operator.operatorId === "42").pdvApprovalSourceVersion;
    assert.match(token, /^[a-f0-9]{64}$/);
    await saveCashClosureDraft(value.id, [{ id: "42_cash", countedCents: 21000 }], actor, { editReported: true, editCounted: true });
    await finalizeCashClosureOperator(value.id, "42", actor, { legacyImmediateAllocation: true,
      requirePresentedPdvVersion: true, presentedPdvSourceVersion: token });
    assert.equal((await value.parent.get()).get("pdvChangedAfterApproval"), false);
  } finally {
    await Promise.all([authAdmin.deleteUser(uid), profile.delete(), user.delete()]);
  }
});

test("scheduled recovery resumes only unfinished unit dates and retains attempt history", async t => {
  let trackedDate = "2026-11-30";
  const invocationDate = "2026-12-04";
  const complete = fixture("queue-complete"), waiting = fixture("queue-waiting");
  const tracked = [complete, waiting];
  for (const [index, value] of tracked.entries()) {
    const filialId = String(975 + index);
    value.scope = { ...value.scope, pdvFilialId: filialId, date: trackedDate };
    value.parent = own(db.collection("cashClosures").doc(`${value.kioskId}_${trackedDate}`));
    closures.push({ id: value.parent.id, kioskId: value.kioskId });
    own(db.collection("cashClosureSyncUnits").doc(createHash("sha256").update(JSON.stringify(["coala", value.kioskId, trackedDate])).digest("hex")));
  }
  await recordCashClosureSyncError({ ...waiting.scope, error: "synthetic early attempt" });

  const environment = { CASH_CLOSURE_JOB_SECRET: "demo-queue-secret", PDVLEGAL_COD_EMPRESA: "demo",
    PDVLEGAL_TOKEN: "demo", PDVLEGAL_USERNAME: "demo", PDVLEGAL_PASSWORD: "demo" };
  const previous = Object.fromEntries(Object.keys(environment).map(key => [key, process.env[key]]));
  Object.assign(process.env, environment);
  const originalFetch = globalThis.fetch, nativeCalls = [];
  let phase = "open";
  globalThis.fetch = async (input, init) => {
    const url = String(input);
    const target = new URL(input instanceof Request ? input.url : url);
    if (target.origin !== "https://api.tabletcloud.com.br") {
      assert.ok(["localhost", "127.0.0.1", "[::1]"].includes(target.hostname), "Destino externo inesperado no teste");
      return originalFetch(input, init);
    }
    if (url.endsWith("/token")) return Response.json({ access_token: "demo" });
    if (url.includes("/conferenciacaixa/get/")) {
      const value = tracked.find(item => url.endsWith("/" + item.scope.pdvFilialId));
      assert.ok(value); nativeCalls.push(value.kioskId);
      const source = { ...value.native[0], codloja: Number(value.scope.pdvFilialId), dt_inicial: `${trackedDate}T12:00:00`,
        dt_final: `${trackedDate}T22:00:00`, itens: [{ ...value.native[0].itens[0], valorpdv: 200, valorinformado: 200 }] };
      if (value === waiting && phase === "open") return Response.json([{ ...source, dt_final: null }]);
      if (value === waiting && phase === "absent") return Response.json([]);
      return Response.json([source]);
    }
    if (url.includes("/cupom/")) return Response.json([{ ...complete.coupon, dtrecebimento: `${trackedDate}T18:00:00` }]);
    if (url.includes("forma")) return Response.json(complete.raw.paymentMethods);
    return Response.json([]);
  };
  const invoke = async (body, expectedStatus = 200) => {
    const response = await JOB(new NextRequest("http://localhost/api/jobs/cash-closures/daily-sync", { method: "POST",
      headers: { Authorization: "Bearer demo-queue-secret", "Content-Type": "application/json" }, body: JSON.stringify(body) }), {});
    assert.equal(response.status, expectedStatus);
    return response.json();
  };
  t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-01T09:00:00Z") });
  try {
    const { cashSyncUnitRef } = await import("../../src/features/financial/cash-closures/daily-sync-attempts.server.ts");
    const discovery = own(cashSyncUnitRef({ workspaceId: "coala", kioskId: "", date: trackedDate }));
    const noFilial = own(main.collection("kiosks").doc("queue-without-filial"));
    await noFilial.set({ workspaceId: "coala" });
    const unavailable = await invoke({ mode: "daily", date: trackedDate }, 503);
    assert.deepEqual(unavailable.unconfiguredUnitIds, [noFilial.id]);
    own(db.collection("cashClosureJobRuns").doc(unavailable.runId));
    assert.equal((await discovery.get()).get("reason"), "COALA_NO_ELIGIBLE_UNITS");
    for (const value of tracked) await own(main.collection("kiosks").doc(value.kioskId)).set({ workspaceId: "coala", pdvFilialId: value.scope.pdvFilialId });
    t.mock.timers.setTime(new Date("2026-12-01T12:00:00Z").getTime());
    const discovered = await invoke({ mode: "recover" });
    assert.equal(discovered.discoveryAttempts, 1);
    assert.deepEqual(discovered.results, []);
    assert.equal((await discovery.get()).get("status"), "success");
    assert.deepEqual(nativeCalls, []);
    t.mock.timers.setTime(new Date("2026-12-01T15:00:00Z").getTime());
    const first = await invoke({ mode: "recover" });
    assert.equal(first.results.find(row => row.kioskId === complete.kioskId).status, "success");
    assert.equal(first.results.find(row => row.kioskId === waiting.kioskId).pendingReason, "REGISTER_OPEN");
    assert.equal((await waiting.parent.get()).get("status"), "sync_error");
    const waitingAttempt = own(cashSyncUnitRef({ workspaceId: "coala", kioskId: waiting.kioskId, date: trackedDate }));
    assert.deepEqual((await waitingAttempt.get()).get("openRegisterOperatorIds"), ["42"]);
    const completeBefore = (await complete.parent.get()).data();
    phase = "absent";
    nativeCalls.length = 0;
    t.mock.timers.setTime(new Date("2026-12-01T21:00:00Z").getTime());
    const second = await invoke({ mode: "recover" });
    assert.equal(second.results.find(row => row.kioskId === waiting.kioskId).pendingReason, "OFFICIAL_CONFERENCE_MISSING");
    assert.deepEqual(nativeCalls, [waiting.kioskId]);

    phase = "ready"; nativeCalls.length = 0;
    t.mock.timers.setTime(new Date(`${invocationDate}T15:00:00Z`).getTime());
    const third = await invoke({ mode: "recover" });
    assert.equal(third.results.find(row => row.kioskId === waiting.kioskId).date, trackedDate);
    assert.equal(third.results.find(row => row.kioskId === waiting.kioskId).status, "success");
    assert.deepEqual(nativeCalls, [waiting.kioskId]);
    assert.deepEqual((await complete.parent.get()).data(), completeBefore);
    const recovered = (await waiting.parent.get()).data();
    assert.equal(recovered.status, "draft");
    assert.equal(recovered.syncError, null);
    assert.equal((await waitingAttempt.get()).get("openRegisterOperatorIds"), undefined);
    await recordCashClosureSyncError({ ...waiting.scope, error: "synthetic late failure" });
    assert.deepEqual((await waiting.parent.get()).data(), recovered);
    const unitAttempt = await waitingAttempt.collection("attempts").orderBy("startedAt").get();
    assert.deepEqual(unitAttempt.docs.map(doc => [doc.get("status"), doc.get("reason"), doc.get("missingInformation")]), [
      ["partial", "REGISTER_OPEN", "PDV_REGISTER_END"],
      ["partial", "OFFICIAL_CONFERENCE_MISSING", "PDV_OFFICIAL_CONFERENCE"],
      ["success", null, null],
    ]);
    nativeCalls.length = 0;
    assert.deepEqual((await invoke({ mode: "recover" })).results, []);
    assert.deepEqual(nativeCalls, []);

    // A blocked daily request leaves no discovery document at all.
    const marker = date => own(cashSyncUnitRef({ workspaceId: "coala", kioskId: "", date }));
    t.mock.timers.setTime(Date.parse("2026-12-20T15:00:00Z"));
    await invoke({ mode: "recover" });
    assert.equal((await marker("2026-12-19").get()).exists, false);
    trackedDate = "2026-12-20";
    const missing = marker(trackedDate);
    t.mock.timers.setTime(Date.parse("2026-12-21T11:59:00Z"));
    await invoke({ mode: "recover" });
    assert.equal((await missing.get()).exists, false);
    const parents = tracked.map(({ kioskId }) => {
      own(cashSyncUnitRef({ workspaceId: "coala", kioskId, date: trackedDate }));
      const parent = own(db.collection("cashClosures").doc(kioskId + "_" + trackedDate));
      closures.push({ id: parent.id, kioskId });
      return parent;
    });
    for (const outside of ["2026-12-21T12:05:00Z", "2026-12-21T13:00:00Z"]) {
      t.mock.timers.setTime(Date.parse(outside));
      await invoke({ mode: "recover" });
      assert.equal((await missing.get()).exists, false);
    }
    t.mock.timers.setTime(Date.parse("2026-12-22T02:00:00Z")); // First successful request at 23h Belém
    await invoke({ mode: "recover", date: trackedDate }, 400);
    assert.equal((await missing.get()).exists, false);
    const runs = await Promise.all([invoke({ mode: "recover" }), invoke({ mode: "recover" })]);
    assert.equal((await missing.get()).get("status"), "success");
    const rows = runs.flatMap(run => run.results);
    assert.equal(rows.length, tracked.length);
    assert.ok(rows.every(row => row.date === trackedDate && row.status === "success"));
    assert.deepEqual(nativeCalls.sort(), tracked.map(value => value.kioskId).sort());
    const readParents = () => Promise.all(parents.map(async ref => (await ref.get()).data()));
    const saved = await readParents();
    assert.ok(saved.every(item => item.status === "draft"));
    nativeCalls.length = 0;
    t.mock.timers.setTime(Date.parse("2026-12-22T02:01:00Z"));
    assert.deepEqual((await invoke({ mode: "recover" })).results, []);
    assert.equal((await marker("2026-12-21").get()).exists, false);
    assert.deepEqual(nativeCalls, []);
    assert.deepEqual(await readParents(), saved);
    assert.deepEqual((await complete.parent.get()).data(), completeBefore);

    // A retried discovery can be due before a previously queued older unit.
    trackedDate = "2026-12-21";
    const scope = { workspaceId: "coala", date: trackedDate, kioskId: "" };
    await marker(trackedDate).set({ ...scope, status: "failed", nextAttemptAt: "2026-12-22T12:15:00Z" });
    const older = { ...scope, kioskId: noFilial.id, date: "2026-12-20" };
    await own(cashSyncUnitRef(older)).set({ ...older, status: "queued", nextAttemptAt: "2026-12-22T15:15:00Z" });
    for (const { kioskId } of tracked) {
      own(cashSyncUnitRef({ ...scope, kioskId }));
      const parent = own(db.collection("cashClosures").doc(kioskId + "_" + trackedDate));
      closures.push({ id: parent.id, kioskId });
    }
    t.mock.timers.setTime(Date.parse("2026-12-23T02:00:00Z"));
    const mixed = await invoke({ mode: "recover" });
    assert.equal(mixed.results[0].kioskId, older.kioskId);
    assert.equal(mixed.results[0].pendingReason, "COALA_UNIT_UNCONFIGURED");
    assert.equal(mixed.results.length, 1 + tracked.length);
    assert.ok(mixed.results.slice(1).every(row => row.date === trackedDate && row.status === "success"));
    assert.deepEqual(await readParents(), saved);

    // A discovery retry can find an existing unit and a new unit for the same date.
    // Only one collection/reconciliation budget is allowed per date and invocation.
    await cashSyncUnitRef(older).delete(); // remove the synthetic unconfigured unit from the queue
    trackedDate = "2026-12-22";
    const queued = { ...scope, date: trackedDate, kioskId: complete.kioskId };
    const fresh = own(cashSyncUnitRef({ ...queued, kioskId: waiting.kioskId }));
    await marker(trackedDate).set({ ...scope, date: trackedDate, status: "failed", nextAttemptAt: "2026-12-23T10:00:00Z" });
    await own(cashSyncUnitRef(queued)).set({ ...queued, status: "queued", nextAttemptAt: "2026-12-23T11:00:00Z" });
    for (const { kioskId } of tracked) {
      const parent = own(db.collection("cashClosures").doc(kioskId + "_" + trackedDate));
      closures.push({ id: parent.id, kioskId });
    }
    nativeCalls.length = 0;
    t.mock.timers.setTime(Date.parse("2026-12-23T12:00:00Z"));
    const sameDay = await invoke({ mode: "recover" });
    assert.deepEqual(sameDay.results.map(row => [row.kioskId, row.status]), [[complete.kioskId, "success"]]);
    assert.deepEqual(nativeCalls, [complete.kioskId]);
    assert.equal((await fresh.get()).get("status"), "queued");
    t.mock.timers.setTime(Date.parse("2026-12-23T15:00:00Z"));
    const nextWindow = await invoke({ mode: "recover" });
    assert.deepEqual(nextWindow.results.map(row => [row.kioskId, row.status]), [[waiting.kioskId, "success"]]);
    assert.deepEqual(nativeCalls, [complete.kioskId, waiting.kioskId]);
    assert.equal((await fresh.get()).get("status"), "success");
  } finally {
    t.mock.timers.reset();
    globalThis.fetch = originalFetch;
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key]; else process.env[key] = value;
    }
  }
});

test("monthly closing list includes all scoped units and retains the optional unit filter", async () => {
  const space = "demo-scope-monthly";
  const month = "2026-05";
  const fixtures = [
    ["scope-month-older", `${month}-03`, space, 400],
    ["scope-month-newer", `${month}-08`, space, 600],
    ["scope-month-outsider", `${month}-09`, "outside-workspace", 800],
    ["scope-month-different", "2026-06-01", space, 900],
  ];
  for (const [kioskId, date, workspaceId, cents] of fixtures) {
    const coupon = { codcupom: 1, usuariorecebimento_id: 42, terminal_id: "A", dtrecebimento: `${date}T18:00:00`,
      valortotal: cents / 100, formaPgtos: [{ nome: "DINHEIRO", valortotal: cents / 100 }] };
    own(db.collection("cashClosures").doc(`${kioskId}_${date}`));
    closures.push({ id: `${kioskId}_${date}`, kioskId });
    await upsertClosureFromPdv(buildCashClosureFromPdv([coupon], { workspaceId, kioskId, kioskName: kioskId, date, pdvFilialId: "101" }), actor);
  }
  const filter = { workspaceId: space, year: 2026, month: 5 };
  const all = await listCashClosures(filter), one = await listCashClosures({ ...filter, kioskId: "scope-month-older" });
  assert.deepEqual(all.map(row => row.kioskId), ["scope-month-newer", "scope-month-older"]);
  assert.equal(all.reduce((sum, row) => sum + row.expectedTotalCents, 0), 1000);
  assert.deepEqual(one.map(row => [row.kioskId, row.expectedTotalCents]), [["scope-month-older", 400]]);
});
