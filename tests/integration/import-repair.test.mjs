import assert from "node:assert/strict";
import test from "node:test";
import { NextRequest } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";
assertFirestoreEmulatorSafety({ projectId: "demo-coala-repository", databaseId: "coala-financeiro" });
const { financialDbAdmin: db } = await import("../../src/lib/firebase-financial-admin.ts");
const { dbAdmin: main, authAdmin } = await import("../../src/lib/firebase-admin.ts");
const { buildCashClosureFromPdv } = await import("../../src/features/financial/cash-closures/build-cash-closure.ts");
const { parsePdvCashMovements } = await import("../../src/features/financial/cash-closures/pdv-cash-movements.ts");
const { upsertClosureFromPdv } = await import("../../src/features/financial/cash-closures/repository.server.ts");
const { createCashConferenceCollector } = await import("../../src/features/financial/cash-closures/daily-conference.server.ts");
const { repairCashImport } = await import("../../src/features/financial/cash-closures/import-repair.server.ts");
const { countKey } = await import("../../src/features/financial/cash-counting-sessions/deposit-source.server.ts");
const { POST: SYNC } = await import("../../src/app/api/financial/cash-closures/sync/route.ts");
const { PATCH } = await import("../../src/app/api/financial/cash-closures/[closureId]/route.ts");
const { stoneCashProof } = await import("../../src/features/financial/cash-closures/stone-cash-evidence.ts");
const { createCashCountingSession } = await import("../../src/features/financial/cash-counting-sessions/repository.server.ts");
const { POST } = await import("../../src/app/api/financial/cash-closures/[closureId]/repair-import/route.ts");
const date = "2026-11-28", uid = "repair-demo", context = { decoded: { uid }, userDoc: {}, permissions: {}, isDefaultAdmin: true, workspace_id: "coala" }, owned = [], closures = [];
const originalFetch = globalThis.fetch, env = { PDVLEGAL_COD_EMPRESA: "demo", PDVLEGAL_TOKEN: "demo", PDVLEGAL_USERNAME: "demo", PDVLEGAL_PASSWORD: "demo" }, previousEnv = Object.fromEntries(Object.keys(env).map(key => [key, process.env[key]]));
let active, token, providerCalls = 0;
const limitedUsers = [], limitedTokens = [], syncKiosks = [];
function coupon(id, value, day = date) { return { codcupom: id, usuariorecebimento_id: 42, terminal_id: "A", dtrecebimento: `${day}T${id === 1 ? "16:00:00" : "21:55:00"}`, valortotal: value, formaPgtos: [{ nome: "DINHEIRO", valortotal: value }] }; }
async function fixture(name, legacy = false, refDate = date) {
  const date = refDate;
  const unit = `repair-${name}`, id = `${unit}_${date}`, scope = { workspaceId: "coala", kioskId: unit, kioskName: "Demo", pdvFilialId: "101", date };
  const native = [{ codigo: 901, codloja: 101, codusuario: 42, terminal_id: "A", dt_inicial: `${date}T15:00:00`, dt_final: `${date}T22:00:00`, itens: [{ codformapgto: 1, descricaoformapgto: "DINHEIRO", valorpdv: 132, valorinformado: 120, diferenca: -12 }] }];
  const raw = { withdrawals: [], supplies: [{ codigo: 1, codloja: 101, codusuario: 42, terminal_id: "A", data: `${date}T15:00:00`, valor: 40, codformapgto: 0 }], paymentMethods: [{ codigo: 1, nome: "DINHEIRO" }] };
  const old = buildCashClosureFromPdv([coupon(1,80,date)], { ...scope, nativeConferences: native, collectedDates: [date], movementDates: [date], cashMovements: parsePdvCashMovements({ ...raw, date, filialId: "101", strict: true }) });
  const result = await upsertClosureFromPdv(old, { userId: uid, userName: "Demo" }, { nativeConferences: native });
  const parent = db.collection("cashClosures").doc(id), line = parent.collection("lines").doc("42_cash"); owned.push(parent); closures.push({ id, unit, month: date.slice(5,7) });
  await line.update({ countedCents: 8100, countedBy: "counter-original", countedAt: "2026-12-01T12:00:00Z", note: "Preserve draft", ...(legacy ? { importEvidence: FieldValue.delete() } : {}) });
  return { id, unit, parent, line, scope, native, raw, coupons: [coupon(1,80,date),coupon(2,12,date)], result };
}
const collect = value => createCashConferenceCollector({ token: async () => "demo", conferences: async () => value.native, coupons: async () => value.coupons, movements: async () => value.raw, users: async () => [] });
const preview = value => repairCashImport({ id: value.id, context, action: "preview", collector: collect(value) });
const apply = (value, hash, collector = collect(value)) => repairCashImport({ id: value.id, context, action: "apply", previewHash: hash, collector });
async function financial(value) { return { parent: (await value.parent.get()).data(), line: (await value.line.get()).data(), operators: (await value.parent.collection("cashClosureOperators").get()).docs.map(row => row.data()) }; }
function createPdvMockFetch(fallback) {
  return async (input, init) => {
    let parsed;
    try { parsed = new URL(input instanceof Request ? input.url : input instanceof URL ? input.href : input); }
    catch { return new Response(null, { status: 400 }); }
    if (parsed.origin !== "https://api.tabletcloud.com.br") return fallback(input, init);
    const url = parsed.href; providerCalls++;
    if (url.endsWith("/token")) return Response.json({ access_token: "demo" });
    if (url.includes("/conferenciacaixa/")) return Response.json(active.native);
    if (url.includes("/cupom/")) {
      if(active.beforeCoupons){const callback=active.beforeCoupons;delete active.beforeCoupons;await callback();}
      return active.failCoupons ? new Response("provider-body-must-not-leak",{status:503}) : Response.json(active.coupons);
    }
    if (url.includes("getSuprimento")) return Response.json(active.raw.supplies);
    if (url.includes("getSangria")) return Response.json(active.raw.withdrawals);
    if (url.includes("forma")) return Response.json(active.raw.paymentMethods);
    if (url.includes("/usuariopdv/get")) return Response.json([]);
    throw Error("Unexpected mock endpoint");
  };
}
test.before(async () => {
  Object.assign(process.env, env);
  await authAdmin.createUser({ uid, email: "repair-demo@example.test", password: "demo-only-password" });
  await authAdmin.setCustomUserClaims(uid, { profileId: uid, sessionVersion: 0 });
  await main.collection("profiles").doc(uid).set({ isDefaultAdmin: true, permissions: { financial: { view: true, cashClosures: { view: true, resync: true, edit: true, approve: true } } } });
  await main.collection("users").doc(uid).set({ email: "repair-demo@example.test", username: "Demo", profileId: uid, isActive: true, sessionVersion: 0, unitAccessScope: "all", profileCompliance: { status: "complete", policyVersion: 1 } });
  const signed = await originalFetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "repair-demo@example.test", password: "demo-only-password", returnSecureToken: true }) });
  assert.equal(signed.status,200); token = (await signed.json()).idToken;
  for (const [name,resync,unitAccess] of [["viewer",false,"all"],["outsider",true,"selected"]]) {
    const id=`${uid}-${name}`,email=`${id}@example.test`; limitedUsers.push(id);
    await authAdmin.createUser({uid:id,email,password:"demo-only-password"}); await authAdmin.setCustomUserClaims(id,{profileId:id,sessionVersion:0});
    await main.collection("profiles").doc(id).set({permissions:{financial:{view:true,cashClosures:{view:true,resync}}}});
    await main.collection("users").doc(id).set({email,username:"Demo",profileId:id,isActive:true,sessionVersion:0,unitAccessScope:unitAccess,unitAccessUnitIds:["another-unit"],profileCompliance:{status:"complete",policyVersion:1}});
    const signed=await originalFetch(`http://${process.env.FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo`,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({email,password:"demo-only-password",returnSecureToken:true})});
    assert.equal(signed.status,200); limitedTokens.push((await signed.json()).idToken);
  }
  globalThis.fetch = createPdvMockFetch(originalFetch);
});
test.after(async () => {
  globalThis.fetch = originalFetch;
  for (const [key,value] of Object.entries(previousEnv)) if (value === undefined) delete process.env[key]; else process.env[key] = value;
  for (const ref of owned.reverse()) await db.recursiveDelete(ref);
  for (const {id,unit,month} of closures) {
    for (const doc of (await db.collection("cashClosureAuditLogs").where("closureId","==",id).limit(100).get()).docs) await doc.ref.delete();
    await db.collection("cashClosureMonthlySummaries").doc(`coala_${unit}_2026_${month}`).delete(); await db.collection("cashClosureUnitSummaries").doc(`coala_${unit}`).delete();
  }
  for (const id of syncKiosks) await main.collection("kiosks").doc(id).delete();
  for (const id of limitedUsers) { await main.collection("users").doc(id).delete(); await main.collection("profiles").doc(id).delete(); await authAdmin.deleteUser(id); }
  await main.collection("users").doc(uid).delete(); await main.collection("profiles").doc(uid).delete(); await authAdmin.deleteUser(uid);
});
const request = (value, body, authenticated = true) => POST(new NextRequest(`http://localhost/api/financial/cash-closures/${value.id}/repair-import`, { method: "POST", headers: { "Content-Type": "application/json", ...(authenticated ? { Authorization: `Bearer ${typeof authenticated === "string" ? authenticated : token}` } : {}) }, body: JSON.stringify(body) }), { params: Promise.resolve({ closureId: value.id }) });

test("HTTP coupon-only repair shows legacy aggregate80→92, preserves raw132/120/human81/fund and replays without writes or fetch", async () => {
  const value = active = await fixture("http", true), before = await financial(value);
  assert.equal((await request(value,{action:"preview"},false)).status,401);
  const response = await request(value,{action:"preview"}); assert.equal(response.status,200);
  const first = (await response.json()).preview; assert.equal(first.eligible,true); assert.equal(first.rows[0].legacyApplied,true);
  assert.equal(first.rows[0].appliedSalesCents,8000); assert.equal(first.rows[0].candidateSalesCents,9200); assert.equal(first.rows[0].importedCashPositionCents,12000); assert.equal(first.rows[0].candidateCashPositionCents,13200);
  const repeated = await request(value,{action:"preview"}); assert.equal((await repeated.json()).preview.previewHash, first.previewHash); assert.deepEqual(await financial(value),before);
  assert.equal((await request(value,{action:"apply",previewHash:first.previewHash})).status,200);
  const after = await financial(value); assert.equal(after.line.pdvSales.amountCents,9200); assert.equal(after.line.expectedCents,13200); assert.equal(after.line.reportedCents,12000);
  for (const key of ["countedCents","countedBy","countedAt","nativeConference","note","differenceCents","conferenceDifferenceCents"]) assert.deepEqual(after.line[key],before.line[key]);
  for (const key of ["cashMovements","supplyClassifications","supplyCents","withdrawalCents"]) assert.deepEqual(after.line.metadata[key],before.line.metadata[key]);
  assert.deepEqual(after.operators,before.operators); for (const key of ["cashDeposit","cashDepositPolicy","status","pdvChangedAfterApproval","sourceHash"]) assert.deepEqual(after.parent[key],before.parent[key]);
  const calls = providerCalls, replay = await request(value,{action:"apply",previewHash:first.previewHash}); assert.equal((await replay.json()).outcome,"already_applied");
  assert.equal(providerCalls,calls); assert.deepEqual(await financial(value),after);
  const audits = (await db.collection("cashClosureAuditLogs").where("closureId","==",value.id).limit(50).get()).docs.filter(row => row.get("action")==="coupon_import_repaired"); assert.equal(audits.length,1);
});
test("movement changes, unknown identity and approved operators make repair ineligible without effects", async () => {
  for (const kind of ["movement","identity","approved"]) {
    const value = await fixture(kind), before = await financial(value);
    if (kind === "movement") value.raw.supplies[0].valor = 41;
    if (kind === "identity") delete value.coupons[1].terminal_id;
    if (kind === "approved") await value.parent.collection("cashClosureOperators").doc("42").update({status:"approved"});
    const snapshot = kind === "approved" ? await financial(value) : before, result = await preview(value);
    assert.equal(result.preview.eligible,false); await assert.rejects(apply(value,result.preview.previewHash), error => error.code === "CASH_IMPORT_REPAIR_INELIGIBLE");
    assert.deepEqual(await financial(value),snapshot);
  }
});
test("human, approval and deposit-version races after preview conflict before repair writes", async () => {
  for (const kind of ["human","approval","deposit"]) {
    const value = await fixture(`race-${kind}`), first = await preview(value); assert.equal(first.preview.eligible,true);
    const collector = collect(value), original = collector.collect; let expected;
    collector.collect = async (...args) => { const output = await original(...args);
      if (kind === "human") await value.line.update({countedCents:8200,countedBy:"new-human"});
      if (kind === "approval") await value.parent.collection("cashClosureOperators").doc("42").update({status:"approved"});
      if (kind === "deposit") { const sessionId = `session-${value.unit}`, session = db.collection("cashCountingSessions").doc(sessionId), key = db.collection("cashCountingOperatorKeys").doc(countKey({...value.scope,refDate:date,operatorId:"42"})); owned.push(session,key);
        await session.set({workspaceId:"coala",kioskIds:[value.unit],batchIds:[]}); await key.set({workspaceId:"coala",kioskId:value.unit,refDate:date,version:2,sessionId}); }
      expected = await financial(value); return output; };
    await assert.rejects(apply(value,first.preview.previewHash,collector), error => error.code === "CASH_IMPORT_REPAIR_CONFLICT"); assert.deepEqual(await financial(value),expected);
  }
});
test("source failure is not zero and cannot write a repair", async () => {
  const value = await fixture("source-failed"), first = await preview(value), before = await financial(value), collector = collect(value);
  collector.collect = async () => { throw Error("provider unavailable"); };
  await assert.rejects(apply(value,first.preview.previewHash,collector), error => error.code === "CASH_IMPORT_REPAIR_SOURCE_UNAVAILABLE");
  assert.deepEqual(await financial(value),before);
});


test("historical cutoff is preview-only and direct HTTP apply is denied with zero financial writes", async () => {
  const value = active = await fixture("history", false, "2026-09-30"), before = await financial(value), calls = providerCalls;
  const response = await request(value,{action:"preview"}); assert.equal(response.status,200);
  const data = (await response.json()).preview; assert.equal(data.eligible,false); assert.deepEqual(data.reasons,["historical_cutoff"]);
  assert.equal((await request(value,{action:"apply",previewHash:data.previewHash})).status,409);
  assert.equal(providerCalls,calls); assert.deepEqual(await financial(value),before); assert.notEqual(before.parent.status,"approved");
});

test("partial approval preserves approved projection exactly while applied source versions describe only repaired open lines", async () => {
  const value = await fixture("partial"), otherOld = {...coupon(3,50),usuariorecebimento_id:43};
  value.native.push({...value.native[0],codigo:902,codusuario:43,itens:[{codformapgto:1,descricaoformapgto:"DINHEIRO",valorpdv:50,valorinformado:50,diferenca:0}]});
  const old = buildCashClosureFromPdv([coupon(1,80),otherOld],{...value.scope,nativeConferences:value.native,collectedDates:[date],movementDates:[date],cashMovements:parsePdvCashMovements({...value.raw,date,filialId:"101",strict:true})});
  await upsertClosureFromPdv(old,{userId:uid,userName:"Demo"},{nativeConferences:value.native});
  const other = value.parent.collection("lines").doc("43_cash"), operator = value.parent.collection("cashClosureOperators").doc("43");
  await other.update({countedCents:5000,countedBy:"other-human",countedAt:"2026-12-01T12:00:00Z"}); await operator.update({status:"approved",approvedBy:"approver",approvedAt:"2026-12-01T13:00:00Z"});
  await value.parent.update({status:"pending_review",finalizedOperatorCount:1}); const frozen=[(await other.get()).data(),(await operator.get()).data()];
  value.coupons.push({...coupon(3,62),usuariorecebimento_id:43});
  const first=await preview(value); assert.equal(first.preview.eligible,true); assert.equal(first.preview.rows.find(row=>row.operatorId==="43").eligible,false);
  await apply(value,first.preview.previewHash);
  assert.deepEqual([(await other.get()).data(),(await operator.get()).data()],frozen);
  assert.equal((await value.line.get()).get("pdvSales.amountCents"),9200); assert.equal((await value.parent.get()).get("pdvSales.amountCents"),14200);
  assert.equal((await value.parent.get()).get("status"),"pending_review");
});


test("repair HTTP denies missing resync, inaccessible unit and unknown fields before provider calls or writes", async () => {
  const value=active=await fixture("acl"),before=await financial(value),calls=providerCalls;
  for (const limited of limitedTokens) assert.equal((await request(value,{action:"preview"},limited)).status,403);
  assert.equal((await request(value,{action:"apply",previewHash:"a".repeat(64),reportedCents:0})).status,400);
  await assert.rejects(repairCashImport({id:value.id,context:{...context,workspace_id:"foreign"},action:"preview",collector:collect(value)}),error=>error.code==="CASH_IMPORT_REPAIR_SCOPE");
  assert.equal(providerCalls,calls); assert.deepEqual(await financial(value),before);
});


test("P1 repair rejects unassigned terminal/window facts and reports fresh changed or absent official without writes",async()=>{
  for(const kind of ["outside","terminal","movement-window","official-changed","official-absent"]){
    const value=await fixture(`p1-${kind}`);let before=await financial(value);
    if(kind==="outside")value.coupons[1].dtrecebimento=`${date}T23:00:00`;
    if(kind==="terminal")value.coupons[1].terminal_id="B";
    if(kind==="movement-window"){value.raw.supplies[0].data=`${date}T23:00:00`;const movements=before.line.metadata.cashMovements.map(row=>({...row,occurredAt:`${date}T23:00:00`}));await value.line.update({"metadata.cashMovements":movements});before=await financial(value);}
    if(kind==="official-changed")value.native[0].itens[0].valorpdv=133;
    if(kind==="official-absent")value.native=[];
    const {preview:result}=await preview(value);assert.equal(result.eligible,false,kind);
    assert.equal(result.rows[0].officialPdvCents,kind==="official-changed"?13300:kind==="official-absent"?null:13200);
    assert.ok(result.rows[0].reasons.includes(kind.startsWith("official")?"native_changed":"coverage_unknown"));
    active=value;const response=await request(value,{action:"apply",previewHash:result.previewHash});assert.equal(response.status,409);
    assert.deepEqual(await financial(value),before);
  }
});

test("P1 split payment facts bind once per channel to the same closing window",async()=>{
  const value=await fixture("p1-split");value.native[0].itens.push({codformapgto:2,descricaoformapgto:"CARTAO DEBITO",valorpdv:12,valorinformado:0,diferenca:-12});
  const card={...coupon(3,8),formaPgtos:[{nome:"CARTAO DEBITO",valortotal:8}]};
  await upsertClosureFromPdv(buildCashClosureFromPdv([coupon(1,80),card],{...value.scope,nativeConferences:value.native,collectedDates:[date],movementDates:[date],cashMovements:parsePdvCashMovements({...value.raw,date,filialId:"101",strict:true})}),{userId:uid,userName:"Demo"},{nativeConferences:value.native});
  value.coupons[1].valortotal=24;value.coupons[1].formaPgtos=[{nome:"DINHEIRO",valortotal:12},{nome:"CARTAO DEBITO",valortotal:12}];
  const {preview:result}=await preview(value);assert.equal(result.eligible,true);assert.equal(result.rows.length,2);assert.ok(result.rows.every(row=>!row.reasons.includes("coverage_unknown")));
});

test("P1 batch metadata validates every declared unit independently of a known session before provider access",async()=>{
  const value=await fixture("p1-batch"),sid="repair-p1-scope-session",bid="repair-p1-scope-batch";
  const session=db.collection("cashCountingSessions").doc(sid),batch=db.collection("cashDepositBatches").doc(bid);owned.push(session,batch);
  await session.set({workspaceId:"coala",kioskIds:[value.unit],batchIds:[bid]});
  await value.parent.collection("cashClosureOperators").doc("42").update({countingSessionId:sid});
  await main.collection("users").doc(limitedUsers[1]).update({unitAccessUnitIds:[value.unit]});
  active=value;
  for(const extra of [{kioskIds:[value.unit,"foreign"]},{kioskId:"foreign"},{kioskIds:null},{kioskIds:[]},{kioskIds:[value.unit],kioskId:17},{kioskId:value.unit,countingSessionId:"foreign-session"}]){
    await batch.set({workspaceId:"coala",countingSessionId:sid,...extra,privateActor:"not-needed"});
    const before=await financial(value),calls=providerCalls,response=await request(value,{action:"preview"},limitedTokens[1]);
    assert.equal(response.status,403);assert.equal(providerCalls,calls);assert.deepEqual(await financial(value),before);
  }
  await batch.set({workspaceId:"coala",countingSessionId:sid,kioskId:value.unit});
  assert.equal((await request(value,{action:"preview"},limitedTokens[1])).status,200);
});

test("P1 exact receipt lookup preserves uncertainty until the authorized original repair receipt exists",async()=>{
  const value=active=await fixture("p1-receipt",true),first=(await preview(value)).preview,before=await financial(value),calls=providerCalls;
  let response=await request(value,{action:"receipt",previewHash:first.previewHash});assert.equal(response.status,200);assert.deepEqual(await response.json(),{outcome:"receipt",status:"not_found",previewHash:first.previewHash,uncertain:true});
  assert.equal(providerCalls,calls);assert.deepEqual(await financial(value),before);
  assert.equal((await request(value,{action:"receipt",previewHash:first.previewHash},limitedTokens[1])).status,403);
  await apply(value,first.previewHash);const after=await financial(value),afterCalls=providerCalls;
  response=await request(value,{action:"receipt",previewHash:first.previewHash});const receipt=await response.json();assert.equal(receipt.status,"applied");assert.equal(receipt.receiptId,`import-repair-${first.previewHash}`);assert.equal(receipt.previewHash,first.previewHash);assert.ok(receipt.appliedAt);
  assert.deepEqual(Object.keys(receipt).sort(),["outcome","status","receiptId","previewHash","appliedAt"].sort());assert.equal(providerCalls,afterCalls);assert.deepEqual(await financial(value),after);
  const other=active=await fixture("p1-receipt-other");response=await request(other,{action:"receipt",previewHash:first.previewHash});assert.equal((await response.json()).status,"not_found");
});

test("P1 real PATCH returns recalculated strong Stone projection while saving physical input and preserving native provenance",async()=>{
  const value=await fixture("p1-patch"),cardCoupon={...coupon(3,50),formaPgtos:[{nome:"CARTAO DEBITO",valortotal:50}]};
  value.native[0].itens.push({codformapgto:2,descricaoformapgto:"CARTAO DEBITO",valorpdv:50,valorinformado:0,diferenca:-50});
  await upsertClosureFromPdv(buildCashClosureFromPdv([coupon(1,80),cardCoupon],{...value.scope,nativeConferences:value.native}),{userId:uid,userName:"Demo"},{nativeConferences:value.native});
  const cardRef=value.parent.collection("lines").doc("42_debit_card"),line=(await cardRef.get()).data();
  const proof=stoneCashProof({line,evidence:{eligible:true,reason:"complete_individual_gross",pdvFactIds:["demo-fact"],stoneSaleIds:["demo-sale"],grossAmountCents:5000},reviewId:"demo-review",reviewRevision:1,reviewFingerprint:"review",pdvFactsFingerprint:"facts",pdvAttributionFingerprint:"attr",mappingFingerprint:"map",now:"2026-12-14T12:00:00Z"});
  await cardRef.update({stoneCountProof:proof,countedCents:5000,countedBy:"system:stone-cash-proof",countedAt:proof.checkedAt});
  const session=await createCashCountingSession({workspaceId:"coala",units:[{id:value.unit,name:"Demo"}],actor:{userId:uid,userName:"Demo"}});owned.push(db.collection("cashCountingSessions").doc(session.id));
  const invoke=()=>PATCH(new NextRequest(`http://localhost/api/financial/cash-closures/${value.id}`,{method:"PATCH",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({countingSessionId:session.id,lines:[{id:"42_cash",countedCents:8200}]})}),{params:Promise.resolve({closureId:value.id})});
  const before=(await cardRef.get()).data(),response=await invoke();assert.equal(response.status,200);const result=await response.json();assert.equal(result.electronicChannels[0].state,"confirmed");
  const cash=result.lines.find(row=>row.channel==="cash");assert.equal(cash.countedCents,8200);assert.equal(cash.countedBy,uid);assert.equal(cash.reportedCents,12000);assert.equal(cash.expectedCents,13200);assert.deepEqual((await cardRef.get()).data().stoneCountProof,before.stoneCountProof);
  await cardRef.update({"nativeConference.expectedCents":5100});const changed=await invoke();assert.equal(changed.status,200);assert.notEqual((await changed.json()).electronicChannels[0].state,"confirmed");
});


test("item5 rejects blank or padded session and batch units even for a global administrator before provider calls or writes",async()=>{
  const value=active=await fixture("item5-blank"),sid="repair-item5-session",bid="repair-item5-batch";
  const session=db.collection("cashCountingSessions").doc(sid),batch=db.collection("cashDepositBatches").doc(bid);owned.push(session,batch);
  await value.parent.collection("cashClosureOperators").doc("42").update({countingSessionId:sid});
  for(const position of ["session","batch","legacy"]){
    for(const invalid of ["","   ",` ${value.unit}`,`${value.unit} `]){
      await session.set({workspaceId:"coala",kioskIds:position==="session"?[value.unit,invalid]:[value.unit],batchIds:[bid]});
      await batch.set({workspaceId:"coala",countingSessionId:sid,...(position==="legacy"?{kioskId:invalid}:{kioskIds:position==="batch"?[value.unit,invalid]:[value.unit]})});
      const before=await financial(value),sessionBefore=(await session.get()).data(),batchBefore=(await batch.get()).data(),calls=providerCalls;
      const response=await request(value,{action:"preview"});assert.equal(response.status,403,`${position}:${JSON.stringify(invalid)}`);
      assert.equal(providerCalls,calls);assert.deepEqual(await financial(value),before);assert.deepEqual((await session.get()).data(),sessionBefore);assert.deepEqual((await batch.get()).data(),batchBefore);
    }
  }
  await session.set({workspaceId:"coala",kioskIds:[value.unit],batchIds:[bid]});
  await batch.set({workspaceId:"coala",countingSessionId:sid,kioskId:value.unit});
  assert.equal((await request(value,{action:"preview"})).status,200);
});


async function syncRequest(value){
  return SYNC(new NextRequest("http://localhost/api/financial/cash-closures/sync",{method:"POST",headers:{Authorization:`Bearer ${token}`,"Content-Type":"application/json"},body:JSON.stringify({kioskId:value.unit,date:value.scope.date,createOnly:true})}),{params:Promise.resolve({})});
}
async function syncKiosk(value){await main.collection("kiosks").doc(value.unit).set({workspaceId:"coala",pdvFilialId:"101"});syncKiosks.push(value.unit);}

test("createOnly HTTP preserves a concurrent late-created approved closure byte-exact including human, Stone and deposit",async()=>{
  const value=active=await fixture("create-only-late");await syncKiosk(value);
  const cardCoupon={...coupon(3,50),formaPgtos:[{nome:"CARTAO DEBITO",valortotal:50}]};
  value.native[0].itens.push({codformapgto:2,descricaoformapgto:"CARTAO DEBITO",valorpdv:50,valorinformado:0,diferenca:-50});
  await upsertClosureFromPdv(buildCashClosureFromPdv([coupon(1,80),cardCoupon],{...value.scope,nativeConferences:value.native}),{userId:uid,userName:"Demo"},{nativeConferences:value.native});
  const cardRef=value.parent.collection("lines").doc("42_debit_card"),card=(await cardRef.get()).data();
  const proof=stoneCashProof({line:card,evidence:{eligible:true,reason:"complete_individual_gross",pdvFactIds:["late-fact"],stoneSaleIds:["late-sale"],grossAmountCents:5000},reviewId:"late-review",reviewRevision:1,reviewFingerprint:"review",pdvFactsFingerprint:"facts",pdvAttributionFingerprint:"attr",mappingFingerprint:"map",now:"2026-12-14T12:00:00Z"});
  await cardRef.update({stoneCountProof:proof,countedCents:5000,countedBy:"system:stone-cash-proof",countedAt:proof.checkedAt});
  await value.line.update({countedCents:8100,countedBy:"original-human",countedAt:"2026-12-01T12:00:00Z"});
  await value.parent.collection("cashClosureOperators").doc("42").update({status:"approved",approvedBy:"original-approver",approvedAt:"2026-12-01T13:00:00Z"});
  await value.parent.update({status:"approved",finalizedOperatorCount:1,"cashDeposit.eligibleCashCents":8100,"cashDeposit.batchId":"original-deposit"});
  const parent=(await value.parent.get()).data(),lines=(await value.parent.collection("lines").limit(10).get()).docs.map(doc=>({id:doc.id,data:doc.data()})),operators=(await value.parent.collection("cashClosureOperators").limit(10).get()).docs.map(doc=>({id:doc.id,data:doc.data()}));
  const auditBefore=(await db.collection("cashClosureAuditLogs").where("closureId","==",value.id).limit(50).get()).size;
  await db.recursiveDelete(value.parent);assert.equal((await value.parent.get()).exists,false);
  value.beforeCoupons=async()=>{const batch=db.batch();batch.set(value.parent,parent);for(const row of lines)batch.set(value.parent.collection("lines").doc(row.id),row.data);for(const row of operators)batch.set(value.parent.collection("cashClosureOperators").doc(row.id),row.data);await batch.commit();};
  const response=await syncRequest(value);assert.equal(response.status,200);const result=await response.json();
  assert.equal(result.created,false);assert.equal(result.didImport,false);assert.deepEqual(result.closure,parent);
  assert.deepEqual(result.lines.sort((a,b)=>a.id.localeCompare(b.id)),lines.map(row=>row.data).sort((a,b)=>a.id.localeCompare(b.id)));
  assert.deepEqual(result.operators,operators.map(row=>row.data));assert.deepEqual((await value.parent.get()).data(),parent);
  assert.equal((await db.collection("cashClosureAuditLogs").where("closureId","==",value.id).limit(50).get()).size,auditBefore);
});

test("createOnly HTTP rejects foreign metadata before unmasked transaction reads and never leaks or mutates payload",async()=>{
  const value=active=await fixture("create-only-foreign");await syncKiosk(value);await value.parent.update({workspaceId:"foreign",privateSentinel:"foreign-private-payload"});
  const before=await financial(value),originalTransaction=db.runTransaction.bind(db);let unmasked=0;
  db.runTransaction=(callback,options)=>originalTransaction(async transaction=>{const get=transaction.get.bind(transaction);transaction.get=(ref,...args)=>{if(ref.path===value.parent.path||ref.path?.startsWith(value.parent.path+"/"))unmasked++;return get(ref,...args);};return callback(transaction);},options);
  try{const response=await syncRequest(value);assert.equal(response.status,403);assert.equal((await response.text()).includes("foreign-private-payload"),false);assert.equal(unmasked,0);assert.deepEqual(await financial(value),before);}finally{db.runTransaction=originalTransaction;}
});

test("createOnly source failure writes neither a synthetic closure nor sync-error state",async()=>{
  const value=active=await fixture("create-only-fail");await syncKiosk(value);value.failCoupons=true;
  const before=await financial(value);let response=await syncRequest(value);assert.ok(response.status>=400);assert.deepEqual(await financial(value),before);
  await db.recursiveDelete(value.parent);response=await syncRequest(value);assert.ok(response.status>=400);assert.equal((await value.parent.get()).exists,false);
});


test("PDV mock uses exact parsed origin for string URL and Request, with intercepted fallback and no invalid-input network",async()=>{
  const seen=[],mock=createPdvMockFetch(async input=>{seen.push(input);return new Response(null,{status:204});});
  for(const input of ["https://api.tabletcloud.com.br/token",new URL("https://api.tabletcloud.com.br/token"),new Request("https://api.tabletcloud.com.br/token")]){
    assert.equal((await mock(input)).status,200);assert.equal(seen.length,0);
  }
  const rejected=["https://api.tabletcloud.com.br.evil.invalid/token","https://api.tabletcloud.com.br@evil.invalid/token","http://api.tabletcloud.com.br/token",new Request("https://api.tabletcloud.com.br.evil.invalid/token")];
  for(const input of rejected)assert.equal((await mock(input)).status,204);
  assert.deepEqual(seen,rejected);const before=seen.length;assert.equal((await mock("not a URL")).status,400);assert.equal(seen.length,before);
});
