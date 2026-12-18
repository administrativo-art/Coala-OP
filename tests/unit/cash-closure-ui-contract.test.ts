import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";

const dayPageSource = readFileSync(
  path.join(process.cwd(), "src/features/financial/cash-closures/components/cash-closure-day-page.tsx"),
  "utf8",
);
const countingDialogSource = readFileSync(
  path.join(process.cwd(), "src/features/financial/cash-counting-sessions/components/cash-counting-dialog.tsx"),
  "utf8",
);
const conferenceLayoutSource = readFileSync(
  path.join(process.cwd(), "src/features/financial/cash-closures/components/cash-conference-layout.module.css"),
  "utf8",
);
const sessionNewPageSource = readFileSync(
  path.join(process.cwd(), "src/features/financial/cash-counting-sessions/components/cash-counting-session-new-page.tsx"),
  "utf8",
);
const sessionPageSource = readFileSync(
  path.join(process.cwd(), "src/features/financial/cash-counting-sessions/components/cash-counting-session-page.tsx"),
  "utf8",
);
const closuresOverviewSource = readFileSync(
  path.join(process.cwd(), "src/features/financial/cash-closures/components/cash-closures-overview-page.tsx"),
  "utf8",
);
const sessionsTabSource = readFileSync(
  path.join(process.cwd(), "src/features/financial/cash-closures/components/cash-closures-sessions-tab.tsx"),
  "utf8",
);
const depositsPageSource = readFileSync(
  path.join(process.cwd(), "src/features/financial/cash-deposits/cash-deposits-page.tsx"),
  "utf8",
);
const depositsRouteSource = readFileSync(
  path.join(process.cwd(), "src/app/api/financial/cash-deposits/route.ts"),
  "utf8",
);
const cashControlNavigationSource = readFileSync(
  path.join(process.cwd(), "src/features/financial/cash-closures/components/cash-control-navigation.tsx"),
  "utf8",
);
const withdrawalsPanelSource = readFileSync(
  path.join(process.cwd(), "src/features/financial/cash-closures/components/cash-withdrawals-panel.tsx"),
  "utf8",
);
const suppliesPanelSource = readFileSync(
  path.join(process.cwd(), "src/features/financial/cash-closures/components/cash-supplies-panel.tsx"),
  "utf8",
);

test("contagem do Caixa não oferece atalho para copiar o esperado do PDV", () => {
  assert.doesNotMatch(dayPageSource, /Usar esperado/);
  assert.doesNotMatch(dayPageSource, /reportedCents:\s*line\.expectedCents/);
});

test("modal de contagem salva rascunho sem polling nem refresh durante a digitação", () => {
  assert.match(countingDialogSource, /persistLatestDraft/);
  assert.match(countingDialogSource, /isCurrentDraftLoad/);
  assert.match(countingDialogSource, /setTimeout\(.*800/);
  assert.doesNotMatch(countingDialogSource, /setInterval|router\.refresh|window\.location\.reload/);
  assert.match(countingDialogSource, /dirtyLineIds\.current\.size > 0 \|\| saveInFlight\.current/);
  assert.match(countingDialogSource, /draft\.lines\.filter\(\(line\) => dirtyIds\.has\(line\.id\)\)/);
});

test("modal mostra todos os canais, diferenças calculadas e permite conferir apenas os valores", () => {
  assert.match(countingDialogSource, /manualLines\.map/);
  assert.match(countingDialogSource, /automaticLines\.map/);
  assert.doesNotMatch(countingDialogSource, /Justificativa do Caixa/);
  for (const source of [countingDialogSource, dayPageSource]) {
    assert.doesNotMatch(source, /<Textarea value=\{line\.note|Falta justificativa/);
  }
  assert.match(countingDialogSource, /PDV esperado/);
  assert.match(countingDialogSource, /Caixa declarado/);
  assert.match(countingDialogSource, /Financeiro contado/);
  assert.match(countingDialogSource, /Resultado final/);
  assert.match(countingDialogSource, /Financeiro × malote esperado/);
  assert.match(countingDialogSource, /ETAPA 3 DE 4 · CONFERÊNCIA/);
  assert.match(countingDialogSource, /CashWithdrawalsPanel[\s\S]*operatorId=\{activeGroup\.operatorId\}/);
  assert.doesNotMatch(countingDialogSource, /Classifique sangrias/);
});

test("operadores usam mestre-detalhe e canais automáticos ficam resumidos", () => {
  assert.match(countingDialogSource, /aria-label="Operadores do malote"/);
  assert.match(countingDialogSource, /groups\.map\(\(group, index\)/);
  assert.match(countingDialogSource, /Conferidos automaticamente pelo PDV/);
  assert.match(countingDialogSource, /automaticChannelsExpanded/);
  assert.match(countingDialogSource, /Canal manual/);
});

test("classificação da sangria mostra a justificativa informada no PDV", () => {
  assert.match(withdrawalsPanelSource, /Justificativa informada no PDV/);
  assert.match(withdrawalsPanelSource, /setDescription\(selectedSource\?\.pdvReason \?\? ""\)/);
  assert.match(withdrawalsPanelSource, /isWithdrawalClassifiableAccount/);
  assert.match(withdrawalsPanelSource, /Esta sangria sempre cria uma nova despesa já quitada em espécie/);
  assert.match(withdrawalsPanelSource, /action: "create"/);
  assert.doesNotMatch(withdrawalsPanelSource, /Vincular despesa|Buscar despesas em aberto|existingExpenseId|mode === "link"/);
  assert.match(withdrawalsPanelSource, /Sangrias deste operador/);
});

test("modal permite selecionar e reabrir o operador sem paginação manual", () => {
  assert.match(countingDialogSource, /groups\.map\(\(group, index\)/);
  assert.doesNotMatch(countingDialogSource, /Próximo operador|>Anterior</);
  assert.match(countingDialogSource, /\/reopen`/);
  assert.match(countingDialogSource, /operatorId: target\.operatorId, reason: reopenReason\.trim\(\)/);
});

test("sangrias aparecem junto da contagem e os cards principais não criam divisor vertical", () => {
  assert.match(countingDialogSource, /activeStep === 3[\s\S]*CashWithdrawalsPanel/);
  assert.match(countingDialogSource, /CashWithdrawalsPanel[\s\S]*operatorId=\{activeGroup\.operatorId\}/);
  assert.match(sessionPageSource, /rounded-\[18px\] border-0 bg-ds-warm shadow-none/);
  assert.doesNotMatch(sessionPageSource, /Unidades da sessão[\s\S]{0,300}border-b border-ds-border/);
});

test("suprimentos são classificados por operador entre fundo de caixa e suprimento", () => {
  assert.match(countingDialogSource, /<CashSuppliesPanel/);
  assert.match(countingDialogSource, /missingSupplyClassification/);
  assert.match(countingDialogSource, /operatorStatus: activeOperator\?\.status/);
  assert.match(countingDialogSource, /Financeiro × malote esperado/);
  assert.match(suppliesPanelSource, /Fundo de caixa/);
  assert.match(suppliesPanelSource, /Suprimento/);
  assert.match(suppliesPanelSource, /não vai no malote/);
  assert.match(suppliesPanelSource, /Finalizado · histórico preservado/);
  assert.match(suppliesPanelSource, /não foi alterado pela nova regra/);
});

test("modal de contagem respeita a viewport e o fluxo interno usa o retorno canônico", () => {
  const modalClassName = /<DialogContent\b[^>]*\bclassName="([^"]*)"/.exec(countingDialogSource)?.[1];
  assert.ok(modalClassName, "O modal deve declarar seus limites na própria superfície.");
  const classes = modalClassName.split(/\s+/);
  assert.ok(classes.includes("w-[calc(100vw-1rem)]"), "O modal deve preservar a margem lateral no móvel.");
  const viewportLimit = /^sm:max-w-\[min\(([1-9]\d*)px,calc\(100vw-2rem\)\)\]$/;
  const desktopLimit = classes.map(value => viewportLimit.exec(value)).find(value => value !== null);
  assert.ok(desktopLimit, "A largura máxima deve usar o menor valor entre o teto desktop e a viewport com margem.");
  assert.ok(classes.includes(`max-w-[${desktopLimit[1]}px]`), "O teto base deve corresponder ao limite desktop.");
  assert.ok(classes.includes("min-w-0") && classes.includes("overflow-hidden"), "O conteúdo não pode expandir a superfície além da viewport.");
  assert.match(countingDialogSource, /md:grid-cols-\[minmax\(240px,300px\)_minmax\(0,1fr\)\]/);
  assert.match(countingDialogSource, /bg-ds-dark[\s\S]*Contar malote/);
  assert.match(countingDialogSource, /conferenceLayout\.comparison\b/);
  assert.match(conferenceLayoutSource, /\.comparison\s*\{\s*display:\s*grid;\s*grid-template-columns:\s*minmax\(0,\s*1fr\)/);
  assert.match(conferenceLayoutSource, /@container cash-finance \(min-width: \d+px\) \{[\s\S]*?\.comparison \{ grid-template-columns: minmax\(0, 1fr\) auto minmax\(0, 1fr\) auto minmax\(0, 1fr\) auto minmax\(0, 1\.1fr\);/);
  assert.match(countingDialogSource, /overflow-x-auto/);
  assert.match(cashControlNavigationSource, /<BackButton/);
  assert.match(cashControlNavigationSource, /fallbackHref/);
  assert.doesNotMatch(cashControlNavigationSource, /Depósitos|Coala · Financeiro/);
});

test("contagem usa Inter Tight e reserva JetBrains Mono para dados operacionais", () => {
  assert.match(countingDialogSource, /font-ds/);
  assert.match(countingDialogSource, /font-ds-mono/);
  assert.match(withdrawalsPanelSource, /font-ds text-ds-ink/);
  assert.match(withdrawalsPanelSource, /font-ds-mono/);
  assert.doesNotMatch(countingDialogSource, /font-mono|font-black/);
  assert.doesNotMatch(withdrawalsPanelSource, /font-mono|font-black/);
});

test("seletor do malote usa calendário próprio e bloqueia datas futuras", () => {
  assert.match(countingDialogSource, /<Calendar mode="single" locale=\{ptBR\}/);
  assert.match(countingDialogSource, /disabled=\{dateUnavailable \? true : \{ after: today \}\}/);
  assert.match(countingDialogSource, /toMonth=\{today\}/);
  assert.match(countingDialogSource, /formatTypedDate/);
  assert.match(countingDialogSource, /dateKeyFromTypedDate/);
  assert.match(countingDialogSource, /modifiersClassNames=\{\{ lastBag:/);
  assert.match(countingDialogSource, /table: "w-full border-collapse"/);
  assert.doesNotMatch(countingDialogSource, /captionLayout=/);
  assert.match(countingDialogSource, /"Hoje"[\s\S]*"Ontem"[\s\S]*"Há 7 dias"[\s\S]*"Último malote"/);
  assert.doesNotMatch(countingDialogSource, /type="date"/);
});

test("seleção e progresso dentro do modal usam o acento índigo canônico", () => {
  assert.match(countingDialogSource, /day_selected: "bg-ds-modal text-white/);
  assert.match(countingDialogSource, /border-ds-modal bg-ds-modal-soft text-ds-modal-ink/);
  assert.match(countingDialogSource, /current \? "bg-ds-modal text-white"/);
  assert.match(suppliesPanelSource, /border-ds-modal bg-ds-modal-soft text-ds-modal-ink/);
});

test("emissão sugere D+7 e permite vencimento personalizado em calendário limitado", () => {
  assert.match(depositsPageSource, /D\+\{inter\.issueSettings\?\.dueBusinessDays \?\? 7\}/);
  assert.match(depositsPageSource, /Personalizado/);
  assert.match(depositsPageSource, /maximumDueDate/);
  assert.match(depositsPageSource, /customDueDateEnabled \? \{ dueDate: customDueDate \} : \{\}/);
  assert.doesNotMatch(depositsPageSource, /type="date"/);
});

test("nova sessão escolhe somente unidades", () => {
  assert.match(sessionNewPageSource, /json: \{ kioskIds: selectedUnits \}/);
  assert.doesNotMatch(sessionNewPageSource, /periods:|Competências|selectorYear/);
});

test("contagem e emissão mantêm permissões próprias enquanto o atalho de depósitos permite consulta", () => {
  assert.doesNotMatch(sessionPageSource, /ID da sessão:/);
  assert.match(sessionPageSource, /Responsável: \{session\.openedByName\}/);
  assert.match(sessionsTabSource, /Responsável: \{session\.openedByName\}/);
  assert.doesNotMatch(closuresOverviewSource, /sessions\/new/);
  assert.match(readFileSync("src/features/financial/cash-counting-sessions/components/cash-counting-hub.tsx", "utf8"), /cash-counting-sessions\/new/);
  assert.match(countingDialogSource, /Responsável pela sessão:/);
  assert.match(countingDialogSource, /session\.openedByName/);
  assert.match(sessionPageSource, /cashClosures\.approve && canManageSession/);
  assert.match(sessionPageSource, /const canViewDeposits = permissions\.financial\.cashDeposits\.view === true;/);
  assert.doesNotMatch(sessionPageSource, /canComposeDeposit/);
  const flowSource = readFileSync("src/features/financial/cash-deposits/deposit-session-flow.tsx", "utf8");
  assert.match(flowSource, /const canIssue = permissions\.financial\.cashDeposits\.issue === true;/);
  assert.match(flowSource, /disabled=\{busy !== null \|\| !canIssue \|\| diff !== 0\}/);
  assert.match(depositsPageSource, /cashDeposits\.view && permissions\.financial\.cashDeposits\.issue && countingSessions\.length/);
});

test("sessão de contagem mantém o cabeçalho, etapas horizontais e colunas anteriores", () => {
  assert.match(sessionPageSource, /<PageHero/);
  assert.match(sessionPageSource, /<DepositCountEntryDialog/);
  assert.doesNotMatch(sessionPageSource, /<CashCountingDialog|<CashFlowStepper scope="counting"|\bisResume\b|\bresumeUnit\b/);
  assert.match(sessionPageSource, /Sessão de contagem finalizada/);
  assert.match(sessionPageSource, /Ir para depósitos/);
  assert.match(sessionPageSource, /xl:grid-cols-\[minmax\(0,1.6fr\)_minmax\(280px,.8fr\)\]/);
  assert.match(sessionPageSource, /aria-label="Resumo da sessão"/);
  assert.match(sessionPageSource, /Finalizar sessão de contagem/);
  assert.match(sessionPageSource, /aria-label="Confirmar finalização"/);
  assert.match(sessionPageSource, /Contar em/);
  assert.match(sessionPageSource, /Contagens registradas/);
  assert.match(sessionPageSource, /finalizedByDate\.map/);
  assert.match(sessionPageSource, /Malote de \$\{closureDate\.split/);
  assert.match(sessionPageSource, /Contagens registradas/);
  assert.doesNotMatch(sessionPageSource, /xl:grid-cols-\[240px_minmax\(0,1fr\)\]/);
});

test("redirecionamento para depósitos preserva a sessão mesmo com fila paginada", () => {
  assert.match(depositsPageSource, /params\.set\("sessionId", focusSessionId\)/);
  assert.match(depositsRouteSource, /getCashCountingSessionSummary\(focusSessionId\)/);
  assert.match(depositsRouteSource, /visibleCountingSessions\.unshift\(focusSession\)/);
});

test("malote mostra quantidades por cédula e reserva de moedas da sessão", () => {
  assert.match(depositsPageSource, /title="Cédulas do malote"/);
  assert.match(depositsPageSource, /cashDepositDenominationRows\(selected\.denominations, "note"\)/);
  assert.match(depositsPageSource, /title="Moedas retidas"/);
  assert.match(depositsPageSource, /reservedCoinDenominations/);
  assert.doesNotMatch(sessionPageSource, /Composição da sessão/);
});

test("depósitos listam malotes por etapa e abrem o detalhe no painel lateral", () => {
  assert.match(depositsPageSource, /<LiftRow key=\{batch\.id\} id=\{`deposit-\$\{batch\.id\}`\}/);
  assert.match(depositsPageSource, /title: "Aguardando boleto"[\s\S]*title: "Boleto emitido"[\s\S]*title: "Pago"/);
  assert.match(depositsPageSource, /window\.location\.hash\.startsWith\("#deposit-"\)/);
  assert.doesNotMatch(depositsPageSource, /cobranca\.situacao \?\? cobranca\.status/);
});

test("an open operator under PDV review uses full recovery before the native-only path", () => {
  const source = dayPageSource.slice(dayPageSource.indexOf("const sync = useCallback"), dayPageSource.indexOf("async function finalizeCount"));
  assert.match(source, /operator\.status !== "approved"/);
  assert.match(source, /pdvOperatorSourceReviews\?\.some/);
  assert.match(source, /if \(recoverPdvReview\) \{[\s\S]*?\/api\/financial\/cash-closures\/sync[\s\S]*?recoverPdvReview: true[\s\S]*?else if[\s\S]*?hydrateNativeOperator/);
});
