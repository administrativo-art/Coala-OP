"use client";

import type { ReactNode } from "react";
import { FileText, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { CashConferenceDto } from "../conference-dto";
import type { ConferenceComparison, SourceAmounts } from "../conference-types";
import type { CashClosureLine } from "../types";
import type { CashConferenceResource } from "../use-cash-conference";
import { conferenceChannel, conferenceComparisonLabel, conferenceMoney, conferenceTime } from "../conference-presentation";
import { cashCountOrigin } from "../stone-count-origin";

function MoneyRow({ label, value, strong = false }: { label: string; value: number | null | undefined; strong?: boolean }) {
  return <div className={cn("flex items-baseline justify-between gap-3 py-1", strong && "border-t border-dashed border-ds-border pt-2 font-bold")}><dt className="min-w-0">{label}</dt><dd className={cn("shrink-0 text-right font-mono tabular-nums", value == null && "text-[11px] font-medium text-ds-ink-muted")}>{conferenceMoney(value)}</dd></div>;
}

function Composition({ amounts }: { amounts: SourceAmounts }) {
  const complete = [amounts.receivedCents, amounts.changeCents, amounts.supplyCents, amounts.withdrawalCents, amounts.expectedCents].every(value => value !== null);
  return <><dl className="mt-2 text-xs"><MoneyRow label="Recebido em dinheiro" value={amounts.receivedCents} /><MoneyRow label="− Troco" value={amounts.changeCents} /><MoneyRow label="+ Suprimentos" value={amounts.supplyCents} /><MoneyRow label="− Sangrias" value={amounts.withdrawalCents} /><MoneyRow label="Total desta base" value={amounts.expectedCents} strong /></dl><p className="mt-1 text-[10px] leading-4 text-ds-ink-muted">{complete ? "Recebido − troco + suprimentos − sangrias. Valores da base aplicada, antes da retirada do fundo." : "Composição parcial: valores sem evidência não foram tratados como zero."}</p></>;
}

function Comparison({ row }: { row: ConferenceComparison }) {
  return <div data-testid="conference-comparison" className="rounded-lg border border-ds-border bg-white/60 px-2.5 py-2 text-[11px]">
    <div className="flex flex-wrap items-center justify-between gap-2"><strong>{conferenceChannel(row.channel)}</strong><span className={cn("rounded-full px-2 py-0.5 font-semibold", row.state === "diverge" ? "bg-ds-danger-bg text-ds-danger" : row.state === "confere" && row.coverageComplete ? "bg-ds-ok-bg text-ds-ok" : "bg-ds-warn-bg text-ds-alert-ink")}>{conferenceComparisonLabel(row)}</span></div>
    <p className="mt-1 leading-4 text-ds-ink-muted">{row.window ? <>Terminal {row.window.terminalId}<br />{conferenceTime(row.window.startedAt)} → {conferenceTime(row.window.endedAt)} · horário de Belém</> : "Consolidado diário · sem recorte de janela comprovado."}</p>
    <dl className="mt-1"><MoneyRow label={row.scope === "operator-aggregate" ? "Total diário reconstruído" : "Total na janela"} value={row.imported?.expectedCents} /><MoneyRow label="Esperado no PDV" value={row.officialExpectedCents} />{row.differenceCents !== null && <MoneyRow label="Diferença" value={row.differenceCents} />}</dl>
    {!row.coverageComplete && <p className="mt-1 leading-4 text-ds-ink-muted">Sem cobertura completa por cupom e janela. O agregado não certifica os cupons originais.</p>}
  </div>;
}

export function CashConferenceToolbar({ resource, canObserve, children }: { resource: CashConferenceResource; canObserve: boolean; children?: ReactNode }) {
  const diagnostic = resource.dto?.diagnostic;
  const failed = resource.attempt?.state === "failed";
  return <section className="rounded-xl border border-ds-border bg-white px-4 py-3" aria-label="Consulta informativa das fontes">
    <div className="flex flex-wrap items-center justify-between gap-3"><div className="min-w-0"><p className="flex items-center gap-2 text-sm font-semibold"><FileText className="h-4 w-4 text-ds-ink-muted" />Conferência das fontes <span className="rounded-full bg-ds-muted px-2 py-0.5 text-[10px] text-ds-ink-muted">Informativa</span></p><p className="mt-1 text-xs text-ds-ink-muted">{diagnostic ? `Comparação de ${conferenceTime(diagnostic.observedAt)}` : "Ainda não há uma comparação registrada."} A ficha não bloqueia a contagem ou a finalização.</p></div>
      <div className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" disabled={resource.loading} onClick={() => resource.reload()}>{resource.loading ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}Recarregar ficha</Button>{canObserve && <Button type="button" variant="ds-secondary" size="sm" disabled={resource.loading} onClick={() => resource.reload(true)}>Conferir fontes</Button>}</div>
    </div>
    {(resource.error || failed) && <p role="status" className="mt-2 rounded-lg bg-ds-warn-bg px-3 py-2 text-xs text-ds-alert-ink">{resource.error ?? `A tentativa de ${conferenceTime(resource.attempt?.attemptedAt)} não obteve as fontes.`}{diagnostic && ` Resultado anterior de ${conferenceTime(diagnostic.observedAt)} preservado.`}</p>}
    {(resource.outdated || diagnostic?.status === "superseded" || resource.attempt?.state === "superseded") && <p className="mt-2 text-xs font-medium text-ds-alert-ink">A origem mudou após esta consulta. Recarregue a ficha para rever o diagnóstico; os campos financeiros permanecem independentes.</p>}
    {children}
  </section>;
}

type OperatorDto = CashConferenceDto["operators"][number];
function ImportVersion({ operator }: { operator: OperatorDto }) {
  const version = operator.importVersion;
  return <div data-testid="conference-import-version" className="mt-1 text-[10px] leading-4 text-ds-ink-muted">
    <p>{version.committedAt ? `Importação comprovada do operador: ${conferenceTime(version.committedAt)}.` : version.committedTimes.length > 1 ? "Múltiplos horários de importação neste operador. Consulte a origem de cada canal abaixo." : "Horário único de importação do operador não comprovado."}</p>
    {version.unprovenLineCount > 0 && <p>Horário de importação indisponível em {version.unprovenLineCount} {version.unprovenLineCount === 1 ? "canal" : "canais"}.</p>}
  </div>;
}
function ChannelImportTime({ committedAt }: { committedAt: string | null }) {
  return <p className="text-[10px] leading-4 text-ds-ink-muted">{committedAt ? `Importação comprovada deste canal: ${conferenceTime(committedAt)}.` : "Horário de importação deste canal não comprovado."}</p>;
}
function OfficialWindow({ conference }: { conference: OperatorDto["conferences"][number] }) {
  const cash = conference.channels.find(row => row.channel === "cash");
  return <section className="space-y-2 border-t border-dashed border-ds-border pt-3">
    <p className="text-[10px] font-bold uppercase tracking-wide text-ds-ink-muted">Encerramento oficial do PDV</p>
    <p className="text-[11px] leading-5 text-ds-ink-muted">Caixa #{conference.conferenceId} · terminal {conference.terminalId}<br />{conferenceTime(conference.startedAt)} → {conferenceTime(conference.endedAt)}<br />{conference.observedAt ? `Consultado em ${conferenceTime(conference.observedAt)}` : "Não conferido: horário de consulta indisponível."}</p>
    {cash && <><dl className="text-xs"><MoneyRow label="Dinheiro esperado na origem" value={cash.rawExpectedCents} /><MoneyRow label="Declarado no PDV · total" value={cash.rawReportedCents} /></dl><p className="text-[10px] leading-4 text-ds-ink-muted">O PDV fornece o total declarado. Não informa a divisão entre venda, fundo e demais parcelas.</p>
      <div className="rounded-lg border border-ds-border bg-white/70 px-3 py-2" data-testid="conference-fund">
        <dl className="text-xs"><MoneyRow label="Fundo retido nesta janela" value={cash.fund?.amountCents} /></dl>
        {!cash.fund?.known && <p className="mt-1 text-[10px] leading-4 text-ds-alert-ink">Total do fundo não comprovado: falta cobertura completa da janela. Não foi considerado zero.</p>}
        {!!cash.fund?.movements.length && <ul className="mt-2 space-y-1 text-[10px] leading-4 text-ds-ink-muted">{cash.fund.movements.map(movement => <li key={`${movement.id}:${movement.fingerprint}`}><span className="font-semibold">{conferenceMoney(movement.amountCents)}</span> · {movement.classification === "cash_fund" ? "classificado como fundo de caixa" : movement.classification === "supply" ? "classificado como suprimento" : "classificação pendente"}{movement.inWindow ? " · movimento na janela" : " · vínculo com a janela não confirmado"}{movement.classifiedAt && ` · ${conferenceTime(movement.classifiedAt)}`}</li>)}</ul>}
        {!cash.fund?.known && !!cash.fund?.movements.length && <p className="mt-2 text-[10px] leading-4 text-ds-ink-muted">As parcelas identificadas não comprovam o total de fundo deste encerramento.</p>}
        {cash.withoutFund && <><dl className="mt-2 border-t border-dashed border-ds-border pt-1 text-xs"><MoneyRow label="PDV sem fundo" value={cash.withoutFund.expectedCents} /><MoneyRow label="Declarado sem fundo" value={cash.withoutFund.reportedCents} /></dl><p className="mt-1 text-[10px] leading-4 text-ds-ink-muted">Dedução Coala: total de origem − fundo comprovado. Não é uma decomposição do declarado recebida do PDV.</p></>}
      </div>
    </>}
    {conference.channels.some(row => row.channel !== "cash") && <details className="text-[11px]"><summary className="cursor-pointer font-semibold text-ds-ink-muted">Outros canais deste encerramento</summary><dl className="mt-2">{conference.channels.filter(row => row.channel !== "cash").map(row => <div key={row.channel} className="border-t border-ds-border py-1"><MoneyRow label={`${conferenceChannel(row.channel)} · PDV`} value={row.rawExpectedCents} /><MoneyRow label="Declarado no PDV" value={row.rawReportedCents} /></div>)}</dl></details>}
    <div className="space-y-2"><p className="text-[10px] font-bold uppercase tracking-wide text-ds-ink-muted">Coleta atual consultada · não aplicada</p>{conference.channels.some(row => row.candidateWindow) ? conference.channels.filter(row => row.candidateWindow).map(row => <Comparison key={row.channel} row={row.candidateWindow!} />) : <p className="text-[11px] text-ds-ink-muted">Sem coleta candidata para esta janela.</p>}</div>
  </section>;
}

export function CashConferenceSheet({ resource, operatorId, operatorName, lines, draftPending = false }: {
  resource: CashConferenceResource; operatorId: string; operatorName: string; lines: CashClosureLine[]; draftPending?: boolean;
}) {
  const dto = resource.dto;
  const operator = dto?.operators.find(row => row.operatorId === operatorId);
  const cash = lines.find(line => line.channel === "cash");
  const origin = cash ? cashCountOrigin(cash) : null;
  const importedCash = operator?.dailyChannels.find(row => row.channel === "cash");
  const legacy = operator?.dailyChannels.some(row => row.imported.provenance === "legacy-aggregates");
  const mixed = legacy && operator?.dailyChannels.some(row => row.imported.provenance !== "legacy-aggregates");
  return <article aria-label={`Ficha de composição de ${operatorName}`} data-testid="cash-conference-sheet" className="min-w-0 space-y-4 rounded-xl border border-ds-border border-b-4 border-b-double bg-ds-input p-4 shadow-[0_3px_10px_rgba(15,23,42,.04)] sm:p-5">
    <header className="border-b border-dashed border-ds-border pb-3"><p className="text-[10px] font-extrabold uppercase tracking-[.14em] text-ds-ink-muted">Ficha de composição</p><h3 className="mt-1 text-base font-bold">{operatorName}</h3><p className="mt-1 text-[11px] text-ds-ink-muted">{dto?.date ? dto.date.split("-").reverse().join("/") : "Consulta informativa"} · operador PDV {operatorId}</p></header>
    {(resource.outdated || dto?.diagnostic?.status === "superseded") && <p className="text-[11px] font-semibold text-ds-alert-ink">Ficha anterior · a origem mudou após a consulta.</p>}
    {resource.loading && !operator ? <div role="status" className="space-y-3 py-3 text-xs text-ds-ink-muted"><p>Carregando ficha…</p><div className="h-4 animate-pulse rounded bg-ds-muted" /><div className="h-4 w-4/5 animate-pulse rounded bg-ds-muted" /></div> : !operator ? <p className="text-xs leading-5 text-ds-ink-muted">{resource.error ? "Ficha indisponível. Os valores da conferência ao lado continuam disponíveis." : "Ainda não há evidência disponível para este operador. Use a conferência informativa das fontes quando necessário."}</p> : <>
      <section><p className="text-[10px] font-bold uppercase tracking-wide text-ds-ink-muted">Base aplicada no fechamento</p><p className="mt-1 text-xs font-semibold">{mixed ? "Base mista · inclui agregados legados" : legacy ? "Agregados legados · sem identificação por cupom" : "Projeção dos cupons efetivamente importados"}</p><ImportVersion operator={operator} /><p className="mt-1 text-[10px] leading-4 text-ds-ink-muted">{legacy ? "Os canais legados reconstroem totais salvos; não certificam IDs ou cupons históricos." : "A coleta atual permanece separada desta base."}</p>
        {importedCash && <><p className="mt-2 text-[10px] font-semibold text-ds-ink-muted">Dinheiro · {importedCash.imported.provenance === "legacy-aggregates" ? "agregado diário reconstruído" : "cupons aplicados"}</p><ChannelImportTime committedAt={importedCash.imported.committedAt} /><Composition amounts={importedCash.imported.amounts} /></>}
        <dl className="mt-2 text-[11px]">{operator.dailyChannels.filter(row => row.channel !== "cash").map(row => <div key={row.channel}><MoneyRow label={`${conferenceChannel(row.channel)} · ${row.imported.provenance === "legacy-aggregates" ? "vendas legadas" : "vendas aplicadas"}`} value={row.imported.amounts.salesCents} /><ChannelImportTime committedAt={row.imported.committedAt} /></div>)}</dl>
      </section>
      <section className="space-y-2 border-t border-dashed border-ds-border pt-3"><p className="text-[10px] font-bold uppercase tracking-wide text-ds-ink-muted">Base aplicada × PDV oficial</p>{operator.importedComparison.length ? operator.importedComparison.map((row, index) => <Comparison key={`${row.channel}:${row.window?.conferenceId ?? "daily"}:${index}`} row={row} />) : <p className="text-[11px] text-ds-ink-muted">Ainda não conferido. Nenhuma igualdade foi inferida.</p>}</section>
      {operator.conferences.length ? operator.conferences.map(conference => <OfficialWindow key={`${conference.conferenceId}:${conference.terminalId}:${conference.startedAt}`} conference={conference} />) : <section className="border-t border-dashed border-ds-border pt-3 text-xs text-ds-ink-muted">Encerramento oficial ainda indisponível.</section>}
      <details className="border-t border-dashed border-ds-border pt-3 text-[10px] leading-5 text-ds-ink-muted"><summary className="cursor-pointer font-semibold">Origem e qualidade dos dados</summary><p className="mt-2">{dto?.diagnostic ? `Comparação registrada em ${conferenceTime(dto.diagnostic.observedAt)}.` : "Sem comparação registrada."}</p><p>{legacy ? "Referência reconstruída de agregados; não é identidade dos cupons originais." : "Referência da projeção aplicada ao fechamento."}</p>{dto?.sourceVersion.legacySnapshotSyncedAt && <p className="mt-1">Registro do cabeçalho legado: {conferenceTime(dto.sourceVersion.legacySnapshotSyncedAt)}. Não comprova o horário de importação destes canais.</p>}{dto?.diagnostic?.candidate && <p className="mt-2">Consulta candidata separada · dias {dto.diagnostic.candidate.collectedDates.map(day => day.split("-").reverse().join("/")).join(", ")}</p>}</details>
    </>}
    <section className="border-t-2 border-dashed border-ds-border pt-3"><p className="text-[10px] font-bold uppercase tracking-wide text-ds-ink-muted">Financeiro · valor diário do operador</p><dl className="mt-2 text-xs"><MoneyRow label={origin?.kind === "human" ? "Dinheiro contado no malote" : "Dinheiro no Financeiro"} value={cash?.countedCents} strong /></dl><p className="mt-1 text-[10px] leading-4 text-ds-ink-muted">{draftPending ? "Valor do rascunho · aguardando salvar." : cash?.countedCents == null ? "Contagem física ainda não informada." : `${origin?.label ?? "Origem não informada"}${cash?.countedAt ? ` · ${conferenceTime(cash.countedAt)}` : ""}.`} Não distribuído entre turnos ou janelas.</p></section>
  </article>;
}
