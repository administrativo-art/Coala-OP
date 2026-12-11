"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Send } from "lucide-react";

import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { errorMessageOf } from "@/components/patterns/panel-form";
import { SidePanel } from "@/components/patterns/side-panel";
import { Button } from "@/components/ui/button";
import type { StatusPillVariant } from "@/components/ui/status-pill";
import { competenceLabel } from "../time-adjustments/closure-year-overview";
import { PayrollCard } from "./payroll-cards";
import { receiptRequestDraft, type ReceiptRequestState, type ReceiptRequestView } from "./receipt-request-model";

type Request = <T>(path: string, init: { method?: string; json?: unknown; fallbackError: string }) => Promise<T>;
const PATH = "/api/dp/payroll-cycles/receipt-request";

const PILL: Record<Exclude<ReceiptRequestState, "not_approved">, { label: string; variant: StatusPillVariant }> = {
  not_requested: { label: "Aprovado · não solicitado", variant: "warn" },
  sending: { label: "Enviando", variant: "info" },
  uncertain: { label: "Sem confirmação", variant: "warn" },
  expired: { label: "Sem confirmação · conferir envio", variant: "danger" },
  needs_reconciliation: { label: "Precisa de conferência", variant: "danger" },
  sent: { label: "Aguardando recibos", variant: "info" },
};
const dateTimeBR = (value: string) => new Date(value).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Belem" });
const explanation = (view: ReceiptRequestView) => ({
  not_approved: "",
  not_requested: "O extrato foi aprovado, mas não há pedido de recibos registrado por aqui. A aprovação não envia e-mail.",
  sending: "O pedido está sendo enviado. Atualize a situação em instantes.",
  uncertain: "Não foi possível confirmar se o pedido saiu. A aprovação continua válida e só o mesmo pedido pode ser retomado.",
  expired: "Passaram 23 horas sem confirmação. O sistema não reenvia: confira no serviço de e-mail se a mensagem saiu.",
  needs_reconciliation: "O serviço de e-mail aceitou o pedido, mas o extrato, o fechamento ou o contato mudou durante o envio. Confira com o contador qual versão vale.",
  sent: `Pedido aceito pelo serviço de e-mail${view.sentAt ? ` em ${dateTimeBR(view.sentAt)}` : ""}. A tela não confirma a entrega ao contador.`,
})[view.state];

/** Explicit request for receipts after approval. Rendering only reads; sending needs review and confirmation. */
export function PayrollReceiptRequest({ cycleId, competence, regionName, canSend, request, onChanged, portalEnabled }: {
  cycleId: string; competence: string; regionName: string; portalEnabled?: boolean; canSend: boolean; request: Request; onChanged: () => Promise<void>;
}) {
  const [view, setView] = useState<ReceiptRequestView | null>(null);
  const [loadError, setLoadError] = useState("");
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The parent remounts on region, competence or revision change; late answers of the old instance are dropped.
  const alive = useRef(true);
  const load = useCallback(async () => {
    try {
      const result = await request<ReceiptRequestView>(`${PATH}?${new URLSearchParams({ cycleId })}`, { fallbackError: "Não foi possível consultar o pedido de recibos." });
      if (alive.current) { setView(result); setLoadError(""); }
    } catch (cause) {
      if (alive.current) { setView(null); setLoadError(errorMessageOf(cause, "Não foi possível consultar o pedido de recibos.")); }
    }
  }, [cycleId, request]);
  useEffect(() => { alive.current = true; void load(); return () => { alive.current = false; }; }, [load]);
  const refresh = () => { setBusy(true); setError(""); void load().finally(() => { if (alive.current) setBusy(false); }); };

  if (!view) return <PayrollCard title="Pedido de recibos" actions={loadError ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={refresh}>Tentar novamente</Button> : undefined}>
    {loadError ? <p role="alert" className="text-ds-danger">{loadError}</p> : <p role="status" className="text-ds-ink-muted">Consultando pedido de recibos…</p>}
  </PayrollCard>;
  if (view.state === "not_approved" || view.receiptsReceived) return null;
  if (portalEnabled && view.state === "not_requested" && view.blocker) return <PayrollCard title="Recebimento de recibos pelo portal">
    <p>Extrato aprovado. O envio dos recibos fica disponível no portal do contador conforme a cobertura da regional.</p>
  </PayrollCard>;

  const { statement, recipient, resume } = view;
  const draft = resume?.message ?? message ?? (statement ? receiptRequestDraft({ competenceLabel: competenceLabel(competence), regionName, version: statement.version }) : "");
  const startable = view.state === "not_requested" || !!resume;
  const ready = canSend && !view.blocker && !!recipient && !!statement && view.contactVersion !== null;
  const send = () => {
    if (!ready || !statement) return;
    // A resumed send repeats the frozen operation; the server never accepts a second one for the same version.
    const body = { cycleId, version: statement.version, statementHash: statement.statementHash, approvalHash: statement.approvalHash,
      expectedRevision: resume?.expectedRevision ?? view.cycleRevision, expectedContactVersion: resume?.expectedContactVersion ?? view.contactVersion,
      message: draft.trim(), confirmed: true, operationId: resume?.operationId ?? crypto.randomUUID() };
    setBusy(true); setError("");
    void (async () => {
      try { await request(PATH, { method: "POST", json: body, fallbackError: "Pedido sem confirmação. Confira a situação antes de tentar novamente." }); }
      catch (cause) { if (alive.current) setError(errorMessageOf(cause, "Pedido sem confirmação. Confira a situação antes de tentar novamente.")); }
      if (!alive.current) return;
      setOpen(false);
      await load();
      await onChanged().catch(() => undefined);
      if (alive.current) setBusy(false);
    })();
  };
  const actions = startable
    ? <Button type="button" disabled={busy || !ready} onClick={() => { setError(""); setOpen(true); }}><Send aria-hidden="true" className="h-4 w-4" />{resume ? "Retomar pedido de recibos" : "Solicitar recibos"}</Button>
    : view.state === "sending" || view.state === "uncertain" ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={refresh}>Atualizar situação</Button> : undefined;

  return <>
    <PayrollCard title="Pedido de recibos" status={PILL[view.state]} actions={actions}>
      {statement ? <p className="text-[15px] font-extrabold">Extrato versão {statement.version} aprovado · {regionName} · {competenceLabel(competence)}</p> : null}
      <p className="break-words">{recipient ? `${view.state === "not_requested" ? "Para" : "Contato atual:"} ${recipient.companyName} · ${recipient.department} · ${recipient.email}` : "Nenhum destinatário disponível."}</p>
      <p className="text-ds-ink-muted">{explanation(view)}</p>
      {view.blocker && (view.state === "not_requested" || view.state === "uncertain") ? <p role="alert" className="text-ds-danger">{view.blocker}</p> : null}
      {view.state === "uncertain" && !resume && !view.blocker ? <p className="text-ds-ink-muted">A retomada cabe a quem iniciou o envio.</p> : null}
      {startable && !canSend ? <p className="text-ds-ink-muted">Seu perfil não permite enviar mensagens ao contador.</p> : null}
      {error ? <p role="alert" className="text-ds-danger">{error}</p> : null}
    </PayrollCard>
    <SidePanel open={open && startable && ready} onOpenChange={setOpen} kicker="Folha regional" title="Revisar pedido de recibos" subtitle="Resposta na mesma conversa do contador, somente após a sua confirmação.">
      {recipient && statement ? <div className="space-y-3 text-sm">
        <dl className="space-y-2">
          <div><dt className="text-xs text-ds-ink-muted">Destinatário cadastrado</dt><dd className="break-words font-semibold">{recipient.companyName} · {recipient.department} · {recipient.email}</dd></div>
          <div><dt className="text-xs text-ds-ink-muted">Regional e competência</dt><dd className="font-semibold">{regionName} · {competenceLabel(competence)}</dd></div>
          <div><dt className="text-xs text-ds-ink-muted">Extrato aprovado</dt><dd className="font-semibold">Versão {statement.version}</dd></div>
        </dl>
        {resume ? <><p className="text-ds-ink-muted">Retomada do envio já iniciado: a mensagem não pode ser alterada.</p>
          <div className="whitespace-pre-wrap rounded-ds-sm bg-ds-surface p-3">{resume.message}</div></>
          : <label className="block">Mensagem ao contador<textarea className="mt-1 min-h-40 w-full rounded-ds-sm border border-ds-border-input bg-ds-surface p-2" maxLength={5000} value={draft} onChange={(event) => setMessage(event.target.value)} /></label>}
        {draft.trim().length >= 20
          ? <InlineConfirm className="flex-wrap" message={`Enviar o pedido de recibos para ${recipient.email}?`} confirmLabel="Enviar pedido de recibos" loadingLabel="Enviando…" loading={busy} onConfirm={send} onCancel={() => setOpen(false)} />
          : <p className="text-ds-ink-muted">Escreva pelo menos 20 caracteres antes de enviar.</p>}
      </div> : null}
    </SidePanel>
  </>;
}
