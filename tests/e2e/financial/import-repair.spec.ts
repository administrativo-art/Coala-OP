import { expect,test,type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { E2E_USER } from "../support/global-setup";
import { demoCountAudit,countUnit,countNow } from "../../helpers/deposit-count-ui-fixture";
import { conferenceUiFixture } from "../../helpers/cash-conference-ui-fixture";
import type { ImportRepairPreview } from "../../../src/features/financial/cash-closures/import-repair";
import type { CashClosureWithLines } from "../../../src/features/financial/cash-closures/types";

async function login(page:Page){await page.goto("/login");await page.getByLabel("E-mail").fill(E2E_USER.email);await page.getByLabel("Senha").fill(E2E_USER.password);await page.getByRole("button",{name:"Entrar no sistema"}).click();await expect(page).toHaveURL(/\/dashboard(?:$|\/)/,{timeout:180_000});}
async function fixture(page:Page){
 const model=demoCountAudit(E2E_USER.uid);model.depositCountEvidence=[];delete model.lines.find(l=>l.channel==="cash")!.independentCountReference;
 model.operators[0]={...model.operators[0],status:"draft",approvedAt:null,approvedBy:null,approvedDepositCountReference:undefined,depositCountAuditState:undefined};
 const debit=model.lines.find(l=>l.channel==="debit_card")!;
 for(const [channel,amount] of [["credit_card",0],["pix",21300]] as const)model.lines.push({...structuredClone(debit),id:`101_${channel}`,channel,channelLabel:channel,expectedCents:amount,reportedCents:0,countedCents:null});
 const second={...structuredClone(model.lines.find(l=>l.channel==="cash")!),id:"102_cash",operatorId:"102",operatorName:"Operadora Segunda Demo"};delete second.independentCountReference;model.lines.push(second);
 model.operators.push({...structuredClone(model.operators[0]),id:"operator-102",operatorId:"102",operatorName:second.operatorName,status:"approved",approvedAt:countNow,approvedBy:E2E_USER.uid});
 model.electronicChannels=[{lineId:debit.id,operatorId:"101",channel:"debit_card",expectedPdvCents:20100,state:"confirmed",reason:"strong_stone_proof",proof:{provider:"stone",reviewId:"demo-stone",reviewRevision:1,checkedAt:countNow,evidenceHash:"a".repeat(64),grossAmountCents:20100,factCount:1,saleCount:1},bankReceived:false},{lineId:"101_credit_card",operatorId:"101",channel:"credit_card",expectedPdvCents:0,state:"pending",reason:"proof_missing",proof:null,bankReceived:false},{lineId:"101_pix",operatorId:"101",channel:"pix",expectedPdvCents:null,state:"stone_stale",reason:"proof_stale",proof:null,bankReceived:false}];
 let previewCount=0,applyCount=0,applyMode:"ok"|"conflict"|"network"="ok",failPreview=false,hold=false,applied=false,checked=false;
 let lastApplyHash="",receiptStatus:"applied"|"not_found"="not_found",detailReads=0;const receiptHashes:string[]=[];let releaseReceipt=()=>{},releasePatch=()=>{};let receiptGate=Promise.resolve(),patchGate=Promise.resolve();
 let release=()=>{};let gate=Promise.resolve();const writes:Array<{path:string;body:Record<string,unknown>}>=[];
 const source=()=>{const dto=conferenceUiFixture({closureId:model.closure.id,kioskId:countUnit.id,operatorId:"101",knownFund:applied&&checked});if(applied&&!checked)dto.diagnostic!.status="superseded";return dto;};
 const preview=():ImportRepairPreview=>({version:1,closureId:model.closure.id,previewHash:previewCount.toString(16).padStart(64,"0"),eligible:!applied,reasons:applied?["unchanged"]:[],effects:{couponProjectionOnly:true,movementsUnchanged:true,preservesNativeDeclaredHumanStone:true,autoLinkApp:false},rows:model.lines.map(l=>({lineId:l.id,operatorId:l.operatorId,operatorNamespace:"pdvlegal.usuariopdv",channel:l.channel,appliedSalesCents:l.channel==="cash"?8000:l.channel==="credit_card"?0:20100,candidateSalesCents:l.channel==="cash"?9200:l.channel==="credit_card"?0:20100,officialPdvCents:l.channel==="cash"?13200:l.channel==="credit_card"?0:l.channel==="pix"?null:20100,importedCashPositionCents:l.channel==="cash"?12000:null,candidateCashPositionCents:l.channel==="cash"?13200:null,salesDeltaCents:l.channel==="cash"?1200:0,changed:l.channel==="cash",legacyApplied:true,eligible:!applied&&l.operatorId==="101"&&l.channel==="cash",reasons:l.operatorId==="102"?["approved"]:applied||l.channel!=="cash"?["unchanged"]:[]}))});
 await page.route("**/api/financial/**",async route=>{
  const req=route.request(),path=new URL(req.url()).pathname,method=req.method();expect(req.headers().authorization).toMatch(/^Bearer /);
  if(path==="/api/financial/bootstrap")return route.fulfill({json:{ok:true}});
  const body=method==="GET"?{}:req.postDataJSON();if(method!=="GET")writes.push({path,body});
  const base=`/api/financial/cash-closures/${model.closure.id}`;
  if(path===`${base}/repair-import`){if(body.action==="preview"){previewCount++;const snapshot=preview();if(hold){hold=false;await gate;}if(failPreview){failPreview=false;return route.fulfill({status:503,json:{error:{message:"provider detail must not be shown"}}});}return route.fulfill({json:{outcome:"preview",preview:snapshot}});}if(body.action==="receipt"){expect(Object.keys(body).sort()).toEqual(["action","previewHash"]);expect(body.previewHash).toBe(lastApplyHash);receiptHashes.push(body.previewHash);await receiptGate;return route.fulfill({json:receiptStatus==="applied"?{outcome:"receipt",status:"applied",receiptId:"demo-repair",previewHash:body.previewHash,appliedAt:countNow}:{outcome:"receipt",status:"not_found",previewHash:body.previewHash,uncertain:true}});}applyCount++;lastApplyHash=body.previewHash;expect(Object.keys(body).sort()).toEqual(["action","previewHash"]);if(applyMode==="conflict"){applyMode="ok";return route.fulfill({status:409,json:{error:{code:"CONFLICT"}}});}if(applyMode==="network"){applyMode="ok";return route.abort("failed");}receiptStatus="applied";applied=true;checked=false;model.closure.sourceHash="after-coupon-repair";const cash=model.lines.find(l=>l.operatorId==="101"&&l.channel==="cash")!;cash.metadata.grossCashCents=11200;cash.pdvSales={version:1,amountCents:9200};return route.fulfill({json:{outcome:"applied",repairId:"demo-repair",previewHash:body.previewHash,requiresRecheck:true}});}
  if(path===`${base}/daily-conference`){if(method==="POST"){checked=true;return route.fulfill({json:{status:"stored",dto:source(),attempt:{state:"completed",attemptedAt:countNow}}});}return route.fulfill({json:source()});}
  if(path===base){if(method==="GET")detailReads++;if(method==="PATCH"){await patchGate;expect(body.lines.every((l:{id:string})=>model.lines.find(x=>x.id===l.id)?.channel==="cash")).toBe(true);for(const input of body.lines){const line=model.lines.find(l=>l.id===input.id);if(line&&line.operatorId==="101"){line.countedCents=input.countedCents;line.countedBy=E2E_USER.uid;}}}return route.fulfill({json:{...model,activeCountingSessionId:"demo-session"}});}
  if(path.endsWith("/withdrawals"))return route.fulfill({json:{sources:[],classifications:[],preLinks:[],issues:[]}});
  if(path.endsWith("_2026-11-29")){const next:CashClosureWithLines=structuredClone(model);next.closure.id=`${countUnit.id}_2026-11-29`;next.closure.date="2026-11-29";return route.fulfill({json:{...next,activeCountingSessionId:"demo-session"}});}
  if(path.endsWith("_2026-11-29/daily-conference"))return route.fulfill({json:conferenceUiFixture({kioskId:countUnit.id,date:"2026-11-29",operatorId:"101"})});
  if(method!=="GET")throw new Error(`Unexpected demo mutation: ${path}`);
  return route.fulfill({json:{}});
 });
 return {model,writes,detailReads:()=>detailReads,receiptHashes,currentHash:()=>lastApplyHash,markReceiptApplied:()=>{receiptStatus="applied";applied=true;model.closure.sourceHash="after-coupon-repair";},holdReceipt:()=>{receiptGate=new Promise<void>(r=>{releaseReceipt=r;});},releaseReceipt:()=>releaseReceipt(),holdPatch:()=>{patchGate=new Promise<void>(r=>{releasePatch=r;});},releasePatch:()=>releasePatch(),applyCount:()=>applyCount,holdPreview:()=>{hold=true;gate=new Promise<void>(r=>{release=r;});},releasePreview:()=>release(),failPreview:()=>{failPreview=true;},mode:(value:typeof applyMode)=>{applyMode=value;},previewCount:()=>previewCount};
}

test("global preview repair preserves physical count, electronic proof and drafts; recheck and races stay explicit",async({page},info)=>{
 test.setTimeout(480_000);const state=await fixture(page),evidence=process.env.PDV_REPAIR_EVIDENCE_DIR??info.outputDir;await mkdir(evidence,{recursive:true});await login(page);
 await page.goto(`/dashboard/financial/cash-closures/${countUnit.id}/2026/11/28`);
 const repair=page.getByRole("region",{name:"Consulta informativa das fontes"}), panel=page.getByLabel("Reparo da importação do dia");
 const cash=page.getByLabel("Valor conferido pelo Financeiro em Dinheiro líquido para Operador Demo 101",{exact:true});
 await expect(cash).toHaveValue("81,00",{timeout:120_000});await expect(cash).toBeEnabled();
 for(const channel of ["Débito","Crédito","Pix"]){const row=page.getByRole("region",{name:`Consulta de ${channel}`,exact:true});await expect(row.locator("input")).toHaveCount(0);await expect(row).not.toContainText("Falta");}
 await expect(page.getByRole("region",{name:"Consulta de Débito",exact:true})).toContainText("Conciliação confirmada pela Stone");await expect(page.getByRole("region",{name:"Consulta de Crédito",exact:true})).toContainText("R$ 0,00");await expect(page.getByRole("region",{name:"Consulta de Pix",exact:true})).toContainText("Não comprovado");
 await repair.getByRole("button",{name:"Conferir fontes",exact:true}).click();await expect(repair.getByRole("button",{name:"Conferir fontes",exact:true})).toBeEnabled();
 const preview=panel.getByRole("button",{name:"Ver prévia da importação",exact:true}),apply=panel.getByRole("button",{name:"Aplicar reparo elegível",exact:true});
 await preview.click();await expect(panel).toContainText("5 canais · 2 operadores");await expect(panel).toContainText("Operadora Segunda Demo");await expect(panel).toContainText("Operador aprovado · somente consulta");await expect(panel).toContainText("R$ 120,00");await expect(panel).toContainText("R$ 132,00");await expect(apply).toBeEnabled();
 await repair.screenshot({path:`${evidence}/repair-desktop.png`});await page.setViewportSize({width:390,height:844});expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1)).toBe(true);await repair.screenshot({path:`${evidence}/repair-mobile.png`});await page.setViewportSize({width:1280,height:900});
 state.holdPreview();await preview.click();await expect(panel.getByText("Consultando prévia…",{exact:true})).toBeVisible();await cash.fill("83");await expect(cash).toHaveValue("83,00");state.releasePreview();await expect(preview).toBeEnabled();await expect(apply).toBeDisabled();await expect(page.getByText("Salvo automaticamente",{exact:true})).toBeVisible();await expect(cash).toHaveValue("83,00");await cash.fill("81");await expect(page.getByText("Salvo automaticamente",{exact:true})).toBeVisible();
 state.failPreview();await preview.click();await expect(panel).toContainText("A fonte está indisponível");await expect(panel).toContainText("Prévia anterior");await expect(apply).toBeDisabled();await preview.click();await expect(apply).toBeEnabled();
 state.mode("conflict");await apply.click();await expect(panel).toContainText("Gere uma nova prévia");await expect(apply).toBeDisabled();await preview.click();await expect(apply).toBeEnabled();
 const originalElectronic=structuredClone(state.model.electronicChannels);await apply.click();await expect(panel).toContainText("Confira as fontes novamente");await expect(cash).toHaveValue("81,00");expect(state.model.electronicChannels).toEqual(originalElectronic);expect(state.model.lines.find(l=>l.operatorId==="101"&&l.channel==="cash")!.reportedCents).toBe(12000);await expect(repair).toContainText("A origem mudou");
 await repair.getByRole("button",{name:"Conferir fontes",exact:true}).click();await expect(repair.getByRole("button",{name:"Conferir fontes",exact:true})).toBeEnabled();await preview.click();await expect(panel).toContainText("Sem atualização da importação");await expect(apply).toBeDisabled();
 await page.getByRole("region",{name:"Consulta de Débito",exact:true}).screenshot({path:`${evidence}/electronic-readonly.png`});
 state.holdPreview();await preview.click();await expect(panel.getByText("Consultando prévia…",{exact:true})).toBeVisible();await page.goto(`/dashboard/financial/cash-closures/${countUnit.id}/2026/11/29`);state.releasePreview();await expect(page.getByLabel("Reparo da importação do dia")).not.toContainText("5 canais");await expect(cash).toHaveValue("81,00",{timeout:120_000});expect(state.writes.some(w=>w.path.includes("cash-deposits")||w.path.endsWith("/finalize"))).toBe(false);
});

test("exact repair receipt preserves original hash and drafts before or during lookup",async({page},info)=>{
 test.setTimeout(480_000);const evidence=process.env.PDV_REPAIR_EVIDENCE_DIR??info.outputDir;await mkdir(evidence,{recursive:true});await fixture(page);await login(page);
 for(const scenario of ["clean","dirty-before","edit-during"] as const){
  await page.goto("/dashboard");await page.unroute("**/api/financial/**");const state=await fixture(page);
  await page.goto(`/dashboard/financial/cash-closures/${countUnit.id}/2026/11/28`);
  const cash=page.getByLabel("Valor conferido pelo Financeiro em Dinheiro líquido para Operador Demo 101",{exact:true}),panel=page.getByLabel("Reparo da importação do dia"),preview=panel.getByRole("button",{name:"Ver prévia da importação",exact:true}),apply=panel.getByRole("button",{name:"Aplicar reparo elegível",exact:true});
  await expect(cash).toHaveValue("81,00",{timeout:120_000});await expect(page.getByRole("button",{name:"Finalizar operador",exact:true})).toBeDisabled();await expect(page.getByText(/Auditoria legada pendente em/)).toBeVisible();
  for(const channel of ["Débito","Crédito","Pix"])await expect(page.getByRole("region",{name:`Consulta de ${channel}`,exact:true}).locator("input")).toHaveCount(0);
  await preview.click();await expect(apply).toBeEnabled();state.mode("network");await apply.click();await expect(panel).toContainText("Não foi possível confirmar o resultado");const originalHash=state.currentHash();await expect(preview).toBeDisabled();
  const receipt=panel.getByRole("button",{name:"Consultar recibo do reparo",exact:true});
  if(scenario==="clean"){
   await receipt.click();await expect(panel).toContainText("Recibo ainda não encontrado");await expect(preview).toBeDisabled();
   await page.getByRole("button",{name:"Recarregar ficha",exact:true}).click();await expect(page.getByRole("button",{name:"Recarregar ficha",exact:true})).toBeEnabled();await expect(preview).toBeDisabled();expect(state.applyCount()).toBe(1);
   const reads=state.detailReads();state.markReceiptApplied();await receipt.click();await expect(panel).toContainText("Reparo confirmado pelo recibo");await expect.poll(state.detailReads).toBe(reads+1);await expect(cash).toHaveValue("81,00");
  }else{
   state.markReceiptApplied();state.holdPatch();const reads=state.detailReads();
   if(scenario==="dirty-before"){
    await cash.fill("83");await expect(page.getByText("Salvando automaticamente",{exact:true})).toBeVisible();await receipt.click();
   }else{
    state.holdReceipt();await receipt.click();await expect(panel.getByText("Consultando recibo…",{exact:true})).toBeVisible();await cash.fill("84");await expect(page.getByText("Salvando automaticamente",{exact:true})).toBeVisible();state.releaseReceipt();
   }
   await expect(panel).toContainText("Suas alterações foram mantidas");const expected=scenario==="dirty-before"?"83,00":"84,00";await expect(cash).toHaveValue(expected);expect(state.detailReads()).toBe(reads);
   const refresh=panel.getByRole("button",{name:"Atualizar ficha após salvar",exact:true});await expect(refresh).toBeDisabled();
   if(scenario==="dirty-before"){await panel.screenshot({path:`${evidence}/receipt-draft-desktop.png`});await page.setViewportSize({width:390,height:844});await panel.screenshot({path:`${evidence}/receipt-draft-mobile.png`});await page.setViewportSize({width:1280,height:720});}
   state.releasePatch();await expect(page.getByText("Salvo automaticamente",{exact:true})).toBeVisible();await expect(refresh).toBeEnabled();await refresh.click();await expect(panel).toContainText("Confira as fontes novamente");await expect(cash).toHaveValue(expected);expect(state.detailReads()).toBe(reads+1);
  }
  expect(state.receiptHashes.length).toBeGreaterThan(0);expect(state.receiptHashes.every(hash=>hash===originalHash)).toBe(true);expect(state.applyCount()).toBe(1);expect(state.writes.some(row=>row.path.endsWith("/finalize")||row.path.includes("cash-deposits"))).toBe(false);
 }
});
