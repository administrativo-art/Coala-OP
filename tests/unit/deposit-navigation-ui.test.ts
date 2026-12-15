import assert from "node:assert/strict";
import test from "node:test";
import {readFileSync} from "node:fs";
import * as ReactNamespace from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CashClosuresAnalysisTab } from "../../src/features/financial/cash-closures/components/cash-closures-analysis-tab";
import type { CashClosureMonthlySummary } from "../../src/features/financial/cash-closures/types";
import { countingHubView, legacyCountingHref, countingCardHref, countingSessionHref, countingDepositHref, COUNTING_HUB } from "../../src/features/financial/cash-counting-sessions/navigation";
import { CountingKanban } from "../../src/features/financial/cash-counting-sessions/components/counting-kanban";
import { CountingKanbanReturn } from "../../src/features/financial/cash-counting-sessions/components/counting-kanban-return";
import { demoCountSession } from "../helpers/deposit-count-ui-fixture";
import { sessionKioskCards, closureDayStatus, monthDayStatuses, unitMonthStats, aggregateMonthlySummaries } from "../../src/features/financial/cash-closures/analysis";
const read=(p:string)=>readFileSync(p,"utf8");
Object.assign(globalThis, { React: ReactNamespace });
test("two simple views keep count-only and bank-only mounts separate",()=>{
 assert.equal(countingHubView(true,false,"depositos"),"counts");assert.equal(countingHubView(false,true,null),"deposits");assert.equal(countingHubView(true,true,null),"counts");assert.equal(countingHubView(true,true,"depositos"),"counts");assert.equal(countingHubView(false,false,null),"denied");
 const hub=read("src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx");assert.doesNotMatch(hub,/CashClosuresSessionsTab/);assert.match(hub,/aria-label="Período das concluídas"/);assert.match(hub,/sessões canceladas/);assert.match(hub,/useState\("__all__"\)/);assert.doesNotMatch(hub,/cash-closures\/months|method:\s*"POST"/);assert.match(hub,/deposits\?<><PageHero[\s\S]*?<CashDepositsPage embedded[\s\S]*?:<CountingSessions\/>/);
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
 const detail=read("src/features/financial/cash-counting-sessions/components/cash-counting-session-page.tsx");assert.match(detail,/countingDepositHref\(session\.id\)/);assert.doesNotMatch(detail,/<CashDepositsPage/);
});

test("each kanban card resumes its authorized destination, including completed sessions", () => {
 const cases = [
  { phase: "count", status: "open", batch: "locked" },
  { phase: "composition", status: "counted", batch: "locked" },
  { phase: "assembly", status: "deposit_ready", batch: "locked" },
  { phase: "payment", status: "deposit_ready", batch: "issued" },
  { phase: "done", status: "completed", batch: "paid" },
 ] as const;
 for (const { phase, status, batch } of cases) {
  const session = { ...demoCountSession(), status, batchIds: ["bag"], paidBatchCount: batch === "paid" ? 1 : 0 };
  for (const canSeeDeposits of [true, false]) {
   const expected = phase === "count" || !canSeeDeposits ? countingSessionHref(session.id) : countingDepositHref(session.id);
   assert.equal(countingCardHref(session.id, phase, canSeeDeposits), expected);
   const html = renderToStaticMarkup(createElement(CountingKanban, { sessions: [session], batches: [{ id: "bag", status: batch }], canSeeDeposits, period: "all" }));
   const links = [...html.matchAll(/<a[^>]+href="([^"]+)"/g)].map(match => match[1].replaceAll("&amp;", "&"));
   assert.deepEqual(links, [expected], `${phase}, deposit access: ${canSeeDeposits}`);
  }
 }
 assert.equal(countingSessionHref("S1/a"), COUNTING_HUB + "/S1%2Fa");
 assert.equal(countingDepositHref("S1/a"), COUNTING_HUB + "?aba=depositos&sessionId=S1%2Fa");
});

test("named return is a fixed kanban link, independent of history", () => {
 const html = renderToStaticMarkup(createElement(CountingKanbanReturn));
 assert.match(html, /Voltar ao Kanban/);
 assert.ok(html.includes(`href="${COUNTING_HUB}"`));
});

test("new session cards use its linked units before the first dated count",()=>{
 const session={id:"S1",scopes:[],finalizedOperatorCountsByScope:{},kioskIds:["demo"],kioskNames:["Unidade Demo"],finalizedOperatorCount:0};
 assert.deepEqual(sessionKioskCards(session),[{sessionId:"S1",kioskId:"demo",kioskName:"Unidade Demo",periods:[],finalizedOperators:0}]);assert.equal(sessionKioskCards({...session,finalizedOperatorCount:2})[0].finalizedOperators,null);
});

test("historical month situation says cutoff without documentation and retains zero real approvals",()=>{
 const summary={workspaceId:"coala",kioskId:"demo",year:2026,month:9,approvedCount:0,closureCount:1,expectedTotalCents:14800,countedTotalCents:0,differenceTotalCents:0} as CashClosureMonthlySummary;
 const before=structuredClone(summary);
 const props={units:[{id:"demo",name:"Unidade Demo",pdvFilialId:"101"}],summariesByUnit:[{kioskId:"demo",summaries:[summary]}],summariesLoading:false,closuresByUnit:{},closuresLoading:false,canViewDays:false,sessionScopeKeys:new Set<string>(),year:2026,month:9,today:"2026-12-13",onOpenSessions:()=>{}};
 const html=renderToStaticMarkup(createElement(CashClosuresAnalysisTab,props));
 const monthly=html.slice(html.indexOf('id="months-title"'));
 assert.match(monthly,/Encerrado por corte histórico — sem documentação/);assert.doesNotMatch(monthly,/>Fechado</);assert.match(monthly,/0\/30/);
 assert.match(monthly,/Dias aprovados são aprovações reais/);assert.deepEqual(summary,before);
 assert.match(renderToStaticMarkup(createElement(CashClosuresAnalysisTab,{...props,month:10})),/Faltam 31 dias/);
});

test("bank-only has no session link and cannot start a detail or pagination GET",()=>{
 const deposits=read("src/features/financial/cash-deposits/cash-deposits-page.tsx");
 assert.match(deposits,/permissions\.financial\.cashClosures\.view && detail\.countingSessionId && <Link href=\{`\/dashboard\/financial\/cash-counting-sessions\//);
 const page=read("src/features/financial/cash-counting-sessions/components/cash-counting-session-page.tsx");
 assert.match(page,/const canViewSession = permissions\.financial\?\.cashClosures\?\.view === true;/);
 assert.match(page,/const load = useCallback\(async \(background = false\) => \{\s*if \(!canViewSession\) return;\s*const request = readGuard\.beginFull\(\)/);
 assert.match(page,/\[api, sessionId, readGuard, canViewSession\]/);
 assert.match(page,/async function loadMoreOperators\(\) \{\s*if \(!canViewSession \|\| !data\?\.nextOperatorCursor\) return;/);
 assert.match(page,/if \(!canViewSession\) return null;/);
});
