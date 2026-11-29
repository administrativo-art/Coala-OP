"use client";

import { useCallback, useEffect, useState } from "react";
import type { User as FirebaseUser } from "firebase/auth";

import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { errorMessageOf } from "@/components/patterns/panel-form";
import { Button } from "@/components/ui/button";
import { StatusPill } from "@/components/ui/status-pill";
import { authenticatedApiRequest } from "@/lib/authenticated-api-client";
import { AccountantReleaseCard } from "./accountant-release-card";
import { PayslipReconciliationPanel } from "./payslip-reconciliation-panel";

type PackageState = {
  closure: { status: "open" | "closed"; version: number } | null;
  payslip: { documentId: string; name: string } | null;
  email: boolean;
  reconciliation?: { status: "missing" | "match" | "divergent" | "stale" | "restricted" };
  package: { status: "sending" | "sent" | "signed" | "refused" | "failed"; sentAt: string | null; signedAt: string | null; lastError: string | null; viewedAt?: string | null; reconciliationId?: string | null } | null;
};
const STATUS: Record<NonNullable<PackageState["package"]>["status"], { label: string; variant: "ok" | "warn" | "danger" | "neutral" }> = {
  sending: { label: "Enviando", variant: "neutral" },
  sent: { label: "Aguardando assinatura", variant: "warn" },
  signed: { label: "Assinado", variant: "ok" },
  refused: { label: "Recusado", variant: "danger" },
  failed: { label: "Falha no envio", variant: "danger" },
};
// Prazo da assinatura: 24 horas depois do envio (decisão do programador).
const DEADLINE_MS = 24 * 60 * 60_000;
const whenBR = (value: string) => `${value.slice(8, 10)}/${value.slice(5, 7)} às ${value.slice(11, 16)}`;

/**
 * Pacote do fechamento da pessoa: espelho de ponto e contracheque do mês num único PDF, assinado pela empresa (e-CNPJ)
 * e enviado à Autentique para a assinatura do trabalhador. Mostra o que falta (contracheque, e-mail) e a situação.
 */
export function ClosingPackageCard({ firebaseUser, competence, employeeUid, onChanged }: { firebaseUser: FirebaseUser | null; competence: string; employeeUid: string; onChanged?: () => void }) {
  return <ClosingPackageCardContent key={`${competence}/${employeeUid}`} {...{ firebaseUser, competence, employeeUid, onChanged }} />;
}
function ClosingPackageCardContent({ firebaseUser, competence, employeeUid, onChanged }: { firebaseUser: FirebaseUser | null; competence: string; employeeUid: string; onChanged?: () => void }) {
  const [state, setState] = useState<PackageState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  /** Muda a cada liberação ao contador: a conferência do retorno relê as entregas. */
  const [releases, setReleases] = useState(0);
  const request = useCallback(<T,>(input: string, init: { method?: string; json?: unknown; fallbackError: string }) =>
    authenticatedApiRequest<T>(input, { ...init, getIdToken: () => firebaseUser?.getIdToken() ?? Promise.resolve(null) }), [firebaseUser]);
  const load = useCallback(async () => {
    setError(null);
    try { setState(await request<PackageState>(`/api/dp/time-recording/closing-packages?competence=${competence}&employeeUid=${encodeURIComponent(employeeUid)}`, { fallbackError: "Não foi possível ler o pacote." })); }
    catch (cause) { setError(errorMessageOf(cause, "Não foi possível ler o pacote.")); }
  }, [competence, employeeUid, request]);
  useEffect(() => { void load(); }, [load]);

  async function send() {
    if (!state?.closure) return;
    setBusy(true);
    setError(null);
    try {
      await request("/api/dp/time-recording/closing-packages", { method: "POST", json: { action: "send", competence, expectedVersion: state.closure.version, employeeUid },
        fallbackError: "Não foi possível enviar o pacote." });
      setConfirming(false);
      await load();
      onChanged?.();
    } catch (cause) {
      setError(errorMessageOf(cause, "Não foi possível enviar o pacote."));
    } finally {
      setBusy(false);
    }
  }

  if (!state) return error ? <p role="alert" className="text-xs font-semibold text-ds-danger">{error}</p> : null;
  if (state.closure?.status !== "closed") return null;
  const status = state.package ? STATUS[state.package.status] : null;
  const overdue = state.package?.status === "refused" || (state.package?.status === "sent" && Boolean(state.package.sentAt) && Date.now() - Date.parse(state.package.sentAt!) > DEADLINE_MS);
  const canSend = (!state.package || state.package.status === "failed" || overdue) && state.payslip && state.email && state.reconciliation?.status === "match";
  return (
    <div className="space-y-2 rounded-ds-card border border-ds-border bg-ds-surface p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm font-extrabold text-ds-ink">Fechamento individual</p>
        {status ? <StatusPill variant={status.variant}>{status.label}{state.package?.signedAt ? ` em ${whenBR(state.package.signedAt)}` : ""}</StatusPill> : <StatusPill variant="neutral">Não enviado</StatusPill>}
      </div>
      <ul className="space-y-1 text-xs text-ds-ink-muted">
        <li>Espelho: gerado na versão {state.closure.version} do fechamento e assinado pela empresa com o e-CNPJ.</li>
        <li>Contracheque: {state.payslip ? state.payslip.name : <strong className="text-ds-danger">ainda não está nos documentos da pessoa</strong>}.</li>
        {state.reconciliation?.status === "match" ? <li className="text-ds-ok">Eventos de tempo do retorno conferidos.</li> : <li className="text-ds-danger">{state.reconciliation?.status === "divergent" ? "Há divergências no retorno. Corrija e registre nova conferência antes de enviar." : state.reconciliation?.status === "stale" ? "O documento ou a entrega mudou. Registre nova conferência antes de enviar." : state.reconciliation?.status === "restricted" ? "A conferência exige revisão e fechamento do RH com acesso a todas as unidades." : "Confira o retorno do contador antes de enviar para assinatura."}</li>}
        {state.package && !state.package.reconciliationId ? <li>Pacote enviado antes da implantação da conferência de eventos.</li> : null}
        {!state.email ? <li><strong className="text-ds-danger">A pessoa não tem e-mail cadastrado.</strong></li> : null}
        {state.package?.sentAt ? <li>Enviado em {whenBR(state.package.sentAt)}{state.package.viewedAt ? ` · aberto pela pessoa em ${whenBR(state.package.viewedAt)}` : " · ainda não aberto pela pessoa"}.</li> : null}
        {state.package?.status === "refused" ? <li><strong className="text-ds-danger">A pessoa recusou a assinatura. Trate a divergência e, se preciso, reabra o mês.</strong></li> : null}
        {overdue && state.package?.status === "sent" ? <li><strong className="text-ds-danger">Sem assinatura há mais de 24 horas: este fechamento individual e o fechamento geral continuam pendentes.</strong></li> : null}
        {state.package?.status === "signed" ? <li><strong className="text-ds-ok">Fechamento individual concluído pela assinatura.</strong></li> : null}
        {state.package?.lastError && state.package.status === "failed" ? <li className="text-ds-danger">{state.package.lastError}</li> : null}
      </ul>
      {error ? <p role="alert" className="text-xs font-semibold text-ds-danger">{error}</p> : null}
      <div className="flex flex-wrap gap-2">
        {canSend && !confirming ? <Button variant="primary-page" size="sm" onClick={() => setConfirming(true)}>{overdue ? "Reenviar para assinatura" : state.package?.status === "failed" ? "Tentar enviar de novo" : "Enviar para assinatura"}</Button> : null}
      </div>
      {confirming ? <InlineConfirm message="Enviar o espelho e o contracheque num único documento para a pessoa assinar na Autentique? O envio fica registrado e não é desfeito."
        confirmLabel="Enviar" loadingLabel="Enviando…" loading={busy} onConfirm={() => void send()} onCancel={() => setConfirming(false)} /> : null}
      {state.reconciliation?.status !== "restricted" && !["sending", "sent", "signed"].includes(state.package?.status ?? "") ? <AccountantReleaseCard firebaseUser={firebaseUser} competence={competence} employeeUid={employeeUid} onReleased={() => { setReleases((value) => value + 1); onChanged?.(); }} /> : null}
      {state.reconciliation?.status !== "restricted" ? <PayslipReconciliationPanel key={releases} firebaseUser={firebaseUser} competence={competence} employeeUid={employeeUid} onChanged={() => { void load(); onChanged?.(); }} /> : null}
    </div>
  );
}
