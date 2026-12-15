"use client";

import React, { useEffect, useState } from "react";
import { CnpjValidator } from "@/lib/company/cnpj-validator";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { cn } from "@/lib/utils";
import { PanelSection, SidePanel } from "@/components/patterns/side-panel";
import { PayrollDisclosure, payrollMoney } from "@/features/dp/payroll-cycle/payroll-cards";
import { PayrollStatementPersonPanel } from "@/features/dp/payroll-cycle/payroll-statement-person-panel";
import { closureMinutes, PayrollRubrics } from "./closure-content";
import {
  portalDateTime, portalErrorText, portalFindingLabel, portalMonthLabel, readPortalPayroll,
  type FindingReference, type PortalCycle, type PortalMessage, type PortalPersonDetail, type PortalRubricRequest, type PortalStatement,
} from "./payroll-portal-client";
import { PayrollPortalConversation } from "./payroll-portal-conversation";

const civilDate = (date: string) => date.split("-").reverse().join("/");
const findingLabel = (finding: PortalStatement["findings"][number]) =>
  [finding.code, finding.description || portalFindingLabel[finding.issue] || "Achado do extrato"].filter(Boolean).join(" · ");

function LaunchData({ launch, defaultOpen }: { launch: PortalPersonDetail["launch"]; defaultOpen: boolean }) {
  const [originsOpen, setOriginsOpen] = useState(false);
  const { payroll, mirror } = launch;
  return <PayrollDisclosure title="Dados do Coala para lançamento" defaultOpen={defaultOpen}>
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {[
          ["Dias escalados / trabalhados", `${payroll.scheduledDays} / ${payroll.workedDays}`],
          ["Faltas sem abono", payroll.unjustifiedAbsenceDates.length],
          ["Tempo noturno de relógio", closureMinutes(payroll.nightMinutes)],
          ["Movimento do banco no mês", closureMinutes(payroll.monthBalanceMinutes)],
        ].map(([label, value]) => <div key={label} className="rounded-ds-sm border border-ds-border bg-ds-surface p-2">
          <dt className="text-xs text-ds-ink-muted">{label}</dt><dd className="font-bold">{value}</dd>
        </div>)}
      </dl>
      {payroll.rubrics ? <PayrollRubrics rubrics={payroll.rubrics} /> : <p className="text-sm text-ds-ink-muted">As rubricas de lançamento estão indisponíveis nesta versão. Solicite os dados ao RH.</p>}
      <Button type="button" variant="ds-secondary" size="sm" onClick={() => setOriginsOpen(true)}>Ver dias de origem</Button>
    </div>
    <SidePanel open={originsOpen} onOpenChange={setOriginsOpen} title="Dias de origem do fechamento">
      {mirror.days.length ? <PanelSection title="Jornadas apuradas"><ul className="divide-y divide-ds-divider px-3 text-sm">{mirror.days.map((day) => <li key={day.date} className="space-y-1 py-2">
        <p className="font-semibold">{civilDate(day.date)} · {day.pairedMinutes === null ? "Tempo apurado indisponível" : closureMinutes(day.pairedMinutes)}</p>
        <p className="text-xs text-ds-ink-muted">{day.punches.length ? day.punches.map(({ time, state }) =>
          state === "original" ? time : `${time} (${state === "included" ? "incluída" : "descartada"})`).join(" · ") : "Sem marcações nesta entrega."}</p>
      </li>)}</ul></PanelSection> : <p className="text-sm">Dias de origem indisponíveis.</p>}
    </SidePanel>
  </PayrollDisclosure>;
}

const REQUEST_STATE: Record<PortalRubricRequest["state"], { label: string; variant: "warn" | "ok" | "neutral"; hint: string }> = {
  awaiting_employee: { label: "Aguardando a colaboradora", variant: "warn", hint: "A colaboradora ainda vai confirmar o resumo do RH. Aguarde antes de corrigir." },
  confirmed: { label: "Corrigir", variant: "ok", hint: "A colaboradora confirmou. Corrija as rubricas abaixo e informe o RH na conversa desta pessoa." },
  superseded: { label: "Substituída", variant: "neutral", hint: "O RH mudou o resumo. Esta solicitação não vale mais." },
};
export function PortalRubricRequests({ requests }: { requests: PortalRubricRequest[] }) {
  if (!requests.length) return null;
  return <section aria-label="Correção solicitada pelo RH" className="space-y-3">
    {requests.map((request) => {
      const state = REQUEST_STATE[request.state] ?? REQUEST_STATE.superseded;
      return <article key={request.id} className={cn("space-y-2 rounded-ds-card border p-4 text-sm", request.state === "confirmed" ? "border-ds-ok bg-ds-ok-bg" : "border-ds-border bg-ds-surface")}>
        <header className="flex flex-wrap items-center gap-2"><h3 className="font-bold">Correção solicitada pelo RH</h3><StatusPill variant={state.variant}>{state.label}</StatusPill></header>
        <p className="text-ds-ink-muted">{state.hint}</p>
        <ul className="space-y-1">{request.items.map((item) => <li key={item.code}><strong>{item.name}</strong>{item.conclusion ? ` · ${item.conclusion}` : ""}</li>)}</ul>
        <p className="text-xs text-ds-ink-muted">Pedido de {request.requestedBy} em {portalDateTime(request.createdAt)}</p>
      </article>;
    })}
  </section>;
}
function Resolution({ statement, messages }: { statement: PortalStatement; messages: PortalMessage[] }) {
  const matches = (reference: FindingReference | null, id: string) => reference?.findingId === id
    && reference.analysisHash === statement.analysisHash && reference.versionId === statement.versionId
    && reference.statementHash === statement.statementHash && reference.entryId === statement.entryId;
  return <PayrollDisclosure title="Resolução das divergências" defaultOpen={statement.findings.length > 0}>
    <div className="space-y-3">
      <p className="text-xs text-ds-ink-muted">
        A conferência automática cobre a aritmética do documento. A comparação de quantidades e o cálculo fiscal estão indisponíveis.
        O RH confirma a correção após revisar o extrato.
      </p>
      {statement.comparison ? <dl className="grid grid-cols-3 gap-2 text-xs">
        {([
          ["Resolvidos", statement.comparison.resolved],
          ["Continuam", statement.comparison.continued],
          ["Novos", statement.comparison.fresh],
        ] as const).map(([label, findings]) => <div key={label} className="rounded-ds-sm border border-ds-border p-2">
          <dt className="font-bold">{label}</dt><dd>{findings.length}</dd>
          {findings.length ? <dd><ul className="mt-1 space-y-1 break-words">{findings.map((finding, index) => <li key={index}>
            {[finding.code, finding.description || portalFindingLabel[finding.issue] || "Achado do extrato"].filter(Boolean).join(" · ")}
          </li>)}</ul></dd> : null}
        </div>)}
      </dl> : statement.version > 1 ? <p className="text-xs text-ds-ink-muted">Comparação com a versão anterior indisponível.</p> : null}
      {!statement.findings.length ? <p>Nenhum achado nesta versão do extrato.</p> : statement.findings.map((finding) => {
        const published = messages.filter((message) => message.author.kind === "rh" && matches(message.finding, finding.id));
        return <article key={finding.id} className="space-y-2 rounded-ds-btn border border-ds-border bg-ds-surface p-3">
          <h4 className="font-bold">{findingLabel(finding)}</h4>
          <p>{portalFindingLabel[finding.issue] ?? "Achado para conferência"}</p>
          <dl className="grid gap-2 text-xs sm:grid-cols-2">
            <div><dt className="text-ds-ink-muted">Referência impressa</dt><dd>{finding.reference || "Indisponível"}</dd></div>
            <div><dt className="text-ds-ink-muted">Valor impresso</dt><dd>{finding.amountCents === null ? "Indisponível" : payrollMoney(finding.amountCents)}</dd></div>
          </dl>
          <p className="text-xs font-semibold">Motivo e ajuste solicitado pelo RH</p>
          {published.length ? <ul className="space-y-2">{published.map((message) => <li key={message.id} className="rounded-ds-sm bg-ds-muted p-2">
            <p className="text-xs text-ds-ink-muted">{message.author.name} · {portalDateTime(message.createdAt)}</p>
            <p className="whitespace-pre-wrap break-words text-sm">{message.text}</p>
          </li>)}</ul> : <p className="text-xs text-ds-ink-muted">Nenhum comentário publicado para este achado no histórico carregado.</p>}
        </article>;
      })}
    </div>
  </PayrollDisclosure>;
}

type PersonProps = {
  cycle: PortalCycle; uid: string; refresh: number; onExpired: () => void;
};

export function PayrollPortalPerson(props: PersonProps) {
  return <PersonDetail key={`${props.cycle.cycleId}/${props.uid}`} {...props} />;
}

function PersonDetail({ cycle, uid, refresh, onExpired }: PersonProps) {
  const [loaded, setLoaded] = useState<{ sourceKey: string; detail: PortalPersonDetail } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [retry, setRetry] = useState(0);
  const { cycleId, competence } = cycle;
  const sourceKey = `${cycle.selectedStatementVersionId ?? ""}/${cycle.approvedStatement}/${refresh}`;
  const detail = loaded?.detail ?? null;
  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError("");
    void readPortalPayroll<PortalPersonDetail>({ view: "person", cycleId, uid }, controller.signal).then((next) => {
      if (controller.signal.aborted) return;
      if (!next || next.employee?.uid !== uid || next.competence !== competence) {
        setLoaded(null);
        setError("A conferência não corresponde ao colaborador selecionado.");
        return;
      }
      if (next.statement && next.statement.versionId !== next.selectedStatementVersionId) {
        setError("O extrato selecionado mudou. Atualize o colaborador para conferir novamente.");
        return;
      }
      setLoaded({ sourceKey, detail: next });
    }).catch((cause) => {
      if (controller.signal.aborted) return;
      if ([401, 403, 404, 409].includes(cause?.status)) setLoaded(null);
      if (cause?.status === 401) onExpired();
      setError(portalErrorText(cause, "Não foi possível abrir o colaborador."));
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [cycleId, competence, uid, sourceKey, retry, onExpired]);

  if (!detail) return <section className="space-y-2 rounded-ds-card border border-ds-border bg-ds-surface p-4">
    {loading ? <p role="status">Carregando colaborador…</p> : null}
    {error ? <><p role="alert" className="text-ds-danger">{error}</p><Button type="button" variant="ds-secondary"
      onClick={() => setRetry((old) => old + 1)}>Tentar novamente</Button></> : null}
  </section>;

  const { employee, employer, statement: receivedStatement, launch, delivery } = detail;
  const sourceCurrent = loaded?.sourceKey === sourceKey;
  const statement = sourceCurrent && !loading && !error ? receivedStatement : null;
  const initial = delivery?.kind === "initial" && delivery.previousVersion === null && delivery.launched === null;
  const rectification = delivery?.kind === "rectification" && Number.isInteger(delivery.previousVersion)
    && Number(delivery.previousVersion) > 0 && typeof delivery.launched === "boolean";
  const deliveryKnown = (initial || rectification) && typeof delivery.copy === "boolean";
  const options = statement?.findings.map((finding) => ({
    label: findingLabel(finding), reference: { findingId: finding.id, versionId: statement.versionId,
      statementHash: statement.statementHash, entryId: statement.entryId, analysisHash: statement.analysisHash },
  })) ?? [];
  const state = !statement ? cycle.statementVersion ? "Extrato em conferência pelo RH" : "Dados para lançamento"
    : statement.approved ? "Extrato aprovado pelo RH" : statement.review.status === "confirmed" ? "Revisão individual confirmada" : "Em revisão pelo RH";
  return <div className="min-w-0 space-y-4">
    {loading ? <p role="status" className="text-xs text-ds-ink-muted">Atualizando colaborador…</p> : null}
    {statement && cycle.statementVersion > statement.version ? <p role="status" className="text-xs text-ds-ink-muted">
      Há um novo extrato em recebimento ou aguardando seleção pelo RH. Este painel mostra a versão selecionada.
    </p> : null}
    {error ? <><p role="alert" className="text-sm text-ds-danger">{error}</p>
      <Button type="button" variant="ds-secondary" disabled={loading} onClick={() => setRetry((old) => old + 1)}>Atualizar colaborador</Button></> : null}
    <div className="min-w-0 space-y-4" hidden={loading || !!error || !sourceCurrent} inert={loading || !!error || !sourceCurrent}>
    <PortalRubricRequests requests={detail.rubricRequests ?? []} />
    <PayrollPortalConversation cycleId={cycleId} uid={uid} name={employee.name} mode={{ kind: "accountant", onExpired }} findings={options}
      beforeConversation={(messages) => <PayrollStatementPersonPanel name={employee.name} defaultOpen printed={statement?.printed ?? null}
        chips={<>
          <StatusPill variant={statement?.approved ? "ok" : "info"}>{state}</StatusPill>
          {deliveryKnown && rectification ? <StatusPill variant="warn">Retificação</StatusPill> : null}
          {deliveryKnown && delivery.copy ? <StatusPill variant="neutral">Cópia</StatusPill> : null}
        </>}
        identityHint={statement ? `Extrato versão ${statement.version} · página ${statement.pageNumber}.` : ""}
        identity={<>
          <p className="text-ds-ink-muted">{employer.name} · {CnpjValidator.format(employer.cnpj)}
            {employee.cpfMasked ? ` · CPF ${employee.cpfMasked}` : ""}</p>
          {deliveryKnown ? <section aria-label="Instrução de lançamento" className="space-y-1 rounded-ds-btn border border-ds-border bg-ds-muted p-3">
            <p className="font-bold">{rectification ? "Retificação do fechamento" : "Primeira remessa"} · {portalMonthLabel(competence)}</p>
            {rectification ? <p>Versão anterior {delivery.previousVersion}. {delivery.launched
              ? "Lançamento anterior confirmado. Ajuste o registro existente."
              : "Lançamento anterior conferido como pendente. Use somente esta versão."}</p> : null}
            {delivery.copy ? <p className="font-semibold">Cópia da mesma instrução. Processe esta remessa uma única vez.</p> : null}
          </section> : <p role="alert" className="text-ds-danger">Instrução de lançamento indisponível. Confirme a remessa com o RH antes de lançar.</p>}
        </>}
        needsCorrection={!!statement?.findings.length} findingsAside={statement ? `${statement.findings.length} nesta versão` : undefined}
        findings={statement ? <ul className="space-y-1">{statement.findings.length ? statement.findings.map((finding) =>
          <li key={finding.id}>{portalFindingLabel[finding.issue] ?? "Achado para conferência"} · {findingLabel(finding)}</li>)
          : <li>Nenhum achado nesta versão.</li>}</ul> : undefined}>
        {statement ? <Resolution statement={statement} messages={messages} /> : <p className="rounded-ds-btn bg-ds-muted p-3 text-sm text-ds-ink-muted">
          {cycle.statementVersion ? "O RH ainda não disponibilizou o extrato desta pessoa." : "Extrato ainda indisponível. Consulte os dados para lançamento."}
        </p>}
        <LaunchData launch={launch} defaultOpen={!statement} />
      </PayrollStatementPersonPanel>} />
    </div>
  </div>;
}
