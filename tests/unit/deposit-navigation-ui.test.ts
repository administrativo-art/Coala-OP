import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import { countingHubView, legacyCountingHref, COUNTING_HUB } from "../../src/features/financial/cash-counting-sessions/navigation";
import { sessionKioskCards, closureDayStatus, monthDayStatuses, unitMonthStats, aggregateMonthlySummaries } from "../../src/features/financial/cash-closures/analysis";
const read=(p:string)=>readFileSync(p,"utf8");
test("two simple views keep count-only and bank-only mounts separate",()=>{
 assert.equal(countingHubView(true,false,"depositos"),"counts");assert.equal(countingHubView(false,true,null),"deposits");assert.equal(countingHubView(true,true,null),"counts");assert.equal(countingHubView(true,true,"depositos"),"deposits");assert.equal(countingHubView(false,false,null),"denied");
 const hub=read("src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx");assert.match(hub,/showWaiting=\{false\}/);assert.match(hub,/useState\("__all__"\)/);assert.doesNotMatch(hub,/cash-closures\/months|method:\s*"POST"/);assert.match(hub,/deposits\?<><p[\s\S]*?<CashDepositsPage embedded[\s\S]*?:<CountingSessions\/>/);
});
test("legacy local aliases preserve session, filters and deposit fragment without external redirects",()=>{
 assert.equal(legacyCountingHref("?sessionId=S1&filter=paid","#deposit-old",{deposits:true}),COUNTING_HUB+"?sessionId=S1&filter=paid&aba=depositos#deposit-old");assert.equal(legacyCountingHref("?tab=x","",{sessionId:"S1/a"}),COUNTING_HUB+"/S1%2Fa?tab=x");assert.equal(legacyCountingHref("?returnTo=https://evil.test","",{newSession:true}),COUNTING_HUB+"/new?returnTo=https%3A%2F%2Fevil.test");
});
test("historical audit excludes missing days without inventing approvals or changing finance",()=>{
 const days=monthDayStatuses(2026,9,[],"2026-12-13");assert.equal(days.length,30);assert.equal(days.every(d=>d.status==="historical"&&!d.closure),true);assert.deepEqual(unitMonthStats(days),{elapsed:30,closed:0,pending:0,future:0,differenceDays:0,historical:30});
 assert.equal(closureDayStatus({status:"pending_review",differenceTotalCents:0,workspaceId:"other"},"2026-09-01","2026-12-13"),"pending");assert.equal(closureDayStatus(undefined,"2026-10-01","2026-12-13"),"missing");
 const [sum]=aggregateMonthlySummaries([{kioskId:"demo",summaries:[]}],[{year:2026,month:9}],"2026-12-13");assert.equal(sum.approvedDays,0);assert.equal(sum.pendingDays,0);assert.equal(sum.historicalDays,30);assert.equal(sum.paidCashCents,0);
});
test("real navigation separates main financial counting from audit",()=>{
 const sidebar=read("src/components/sidebar.tsx");assert.ok(sidebar.indexOf('label: "Contagem para depósito"')<sidebar.indexOf('href: "__group:reconciliation"'));assert.match(sidebar,/label: "Auditoria de caixa"/);
 const audit=read("src/features/financial/cash-closures/components/cash-closures-overview-page.tsx");assert.match(audit,/<CashClosuresAnalysisTab/);assert.doesNotMatch(audit,/<CashClosuresSessionsTab|sessions\/new|api<.*cash-counting-sessions/);
 const detail=read("src/features/financial/cash-counting-sessions/components/cash-counting-session-page.tsx");assert.match(detail,/cash-counting-sessions\?aba=depositos&sessionId=/);assert.doesNotMatch(detail,/<CashDepositsPage/);
});

test("new session cards use its linked units before the first dated count",()=>{
 const session={id:"S1",scopes:[],finalizedOperatorCountsByScope:{},kioskIds:["demo"],kioskNames:["Unidade Demo"],finalizedOperatorCount:0};
 assert.deepEqual(sessionKioskCards(session),[{sessionId:"S1",kioskId:"demo",kioskName:"Unidade Demo",periods:[],finalizedOperators:0}]);assert.equal(sessionKioskCards({...session,finalizedOperatorCount:2})[0].finalizedOperators,null);
});
