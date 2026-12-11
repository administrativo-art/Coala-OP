"use client";

import { useEffect, useRef, useState } from "react";
import { FileText, Send } from "lucide-react";

import { SidePanel } from "@/components/patterns/side-panel";
import { Button } from "@/components/ui/button";
import type { StatusPillVariant } from "@/components/ui/status-pill";
import { payrollPortalUrl, type PayrollDeliveryPreview, type RhPayrollRequest } from "@/features/service-portal/payroll-portal-client";
import type { z } from "zod";
import { competenceLabel } from "../time-adjustments/closure-year-overview";
import type { sendPayrollCycleSchema } from "./model";
import { PayrollCard } from "./payroll-cards";
import { isDeliveryPreview, payrollReviewError, PayrollDeliveryReview, type DeliveryConfirmation } from "./payroll-delivery-review";

export const CYCLE_STATUS_LABELS: Record<string, string> = { prepared: "Pronto para enviar", preparing_send: "Envio em andamento", send_uncertain: "Envio sem confirmação", awaiting_statement: "Aguardando extrato", statement_review: "Extrato em revisão", preparing_correction: "Ajuste em envio", correction_uncertain: "Ajuste sem confirmação", awaiting_receipts: "Aguardando recibos", receipts_not_requested: "Recibos não solicitados", receipt_request_sending: "Solicitando recibos", receipt_request_unconfirmed: "Pedido de recibos sem confirmação", receipt_review: "Recibos em conferência", financial_handoff: "Encaminhamento financeiro", documents_available: "Documentos disponíveis" };
const UNCONFIRMED = ["send_uncertain", "correction_uncertain", "preparing_send", "preparing_correction"];
const NOT_SENT = ["prepared", "preparing_send", "send_uncertain"];

type Recipient = { companyName: string; department: string; email: string };
type SendReview = {
  cycleId: string; revision: number; organizationKey: string; contactId: string; contactVersion: number;
  canIdentify: boolean; request: RhPayrollRequest;
  onRefresh: (signal: AbortSignal, sent: boolean) => Promise<void>;
};
type SendInput = z.infer<typeof sendPayrollCycleSchema>;
const SEND_PATH = "/api/dp/payroll-cycles/send";

function PayrollEmailReview({ review, recipient, portalEnabled, onClose }: {
  review: SendReview; recipient: Recipient; portalEnabled: boolean; onClose: () => void;
}) {
  const { cycleId, revision, organizationKey, contactId, contactVersion, request } = review;
  const [preview, setPreview] = useState<PayrollDeliveryPreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [blocked, setBlocked] = useState(false);
  const [material, setMaterial] = useState(false);
  const [sent, setSent] = useState(false);
  const [retry, setRetry] = useState(0);
  const [frozen, setFrozen] = useState<SendInput | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    const controller = new AbortController();
    async function read() {
      const next = await request<unknown>(payrollPortalUrl(SEND_PATH, { cycleId }), {
        signal: controller.signal, fallbackError: "Não foi possível conferir o envio ao contador.",
      });
      if (!isDeliveryPreview(next, cycleId)) throw new Error("A prévia do envio veio incompleta. Atualize a conferência.");
      const { contact: current } = await request<{ contact: { accountantEntityId: string; version: number; recipient: Recipient | null } | null }>(
        payrollPortalUrl("/api/dp/payroll-contacts", { organizationKey }),
        { signal: controller.signal, fallbackError: "Não foi possível conferir o destinatário do e-mail." },
      );
      if (next.expectedRevision !== revision || current?.version !== contactVersion || current.accountantEntityId !== contactId
        || current.recipient?.email !== recipient.email || current.recipient.companyName !== recipient.companyName
        || current.recipient.department !== recipient.department) throw new Error("O ciclo ou o destinatário mudou. Atualize a conferência.");
      if (!controller.signal.aborted) setPreview(next);
    }
    void read().catch((cause) => {
      if (controller.signal.aborted) return;
      const issue = payrollReviewError(cause, "Não foi possível carregar a prévia do envio.");
      setError(issue.message);
      setMaterial(issue.material);
    }).finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [cycleId, revision, organizationKey, contactId, contactVersion, recipient, request, retry]);

  async function send(confirmations: DeliveryConfirmation[]) {
    if (!preview || blocked || active.current) return;
    const controller = new AbortController();
    active.current = controller;
    const input = frozen ?? { cycleId, expectedRevision: preview.expectedRevision, previewHash: preview.previewHash,
      operationId: crypto.randomUUID(), confirmations };
    setFrozen(input);
    setBusy(true);
    setError("");
    try {
      await request(SEND_PATH, { method: "POST", json: input, signal: controller.signal,
        fallbackError: "O envio ficou sem confirmação. Confira o estado atualizado." });
      if (controller.signal.aborted) return;
      setSent(true);
      await review.onRefresh(controller.signal, true);
    } catch (cause) {
      if (controller.signal.aborted) return;
      const issue = payrollReviewError(cause, "O envio ficou sem confirmação. Confira o estado atualizado.");
      setError(issue.message);
      setMaterial(issue.material);
      // A resposta de erro do servidor pode exigir reconciliação do despacho.
      if (!(cause instanceof TypeError)) {
        setBlocked(true);
        setFrozen(null);
      }
    } finally {
      if (active.current === controller) active.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  async function refresh() {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setPreview(null);
    setFrozen(null);
    setBlocked(false);
    setError("");
    setLoading(true);
    try {
      await review.onRefresh(controller.signal, sent);
      if (!controller.signal.aborted) {
        if (sent) onClose();
        else setRetry((old) => old + 1);
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        setError(payrollReviewError(cause, "Não foi possível atualizar o ciclo e o contato.").message);
        setLoading(false);
      }
    } finally {
      if (active.current === controller) active.current = null;
    }
  }

  return <SidePanel open onOpenChange={(open) => { if (!open && !busy) onClose(); }} title="Revisar envio ao contador">
    <div className="min-w-0 space-y-3 text-sm">
      <p className="wrap-anywhere">Enviar o PDF geral da equipe para <strong>{recipient.companyName} ({recipient.email})</strong>.</p>
      {portalEnabled ? <p>Para quem já recebeu esta remessa pelo portal, o e-mail é uma cópia da mesma instrução. O lançamento é único.</p> : null}
      {loading ? <p role="status">Conferindo a remessa…</p> : null}
      {sent ? <p role="status" className="text-ds-ok">Envio solicitado. Confira o estado atualizado.</p> : null}
      {error ? <p role="alert" className="text-ds-danger">{error}</p> : null}
      {error && !material && !frozen ? <Button type="button" variant="ds-secondary" disabled={busy || loading}
        onClick={() => void refresh()}>Atualizar conferência</Button> : null}
      {preview && !sent && !material ? <PayrollDeliveryReview preview={preview} canIdentify={review.canIdentify}
        request={request} blocked={blocked} frozen={!!frozen} busy={busy} label={frozen ? "Retomar envio" : "Enviar ao contador"}
        busyLabel="Enviando…" onConfirm={(confirmations) => void send(confirmations)} onCancel={onClose} /> : null}
    </div>
  </SidePanel>;
}

/** Um cartão por estado do envio. Só mostra o que a tela recebe: sem data, corpo ou entrega do e-mail. */
export function PayrollAccountantCard({ competence, personCount, regionClosed, cycleStatus, stale, busy, contactRegistered, recipient, canSend, canManageContact, sendReview, pdfBusy,
  onPrepare, onEditContact, onSeeStatement, onViewPdf, portalEnabled, onEnablePortal }: {
  competence: string; personCount: number | null; regionClosed: boolean; cycleStatus: string | null; stale: boolean; busy: boolean;
  contactRegistered: boolean; recipient: Recipient | null; canSend: boolean; canManageContact: boolean; sendReview?: SendReview; pdfBusy: boolean;
  onPrepare: () => void; onEditContact: () => void; onSeeStatement: () => void;
  onViewPdf?: () => void; portalEnabled?: boolean; onEnablePortal?: () => void;
}) {
  const [reviewOpen, setReviewOpen] = useState(false);
  const reviewButton = useRef<HTMLButtonElement>(null);
  if (regionClosed && personCount === 0 && !stale) return <PayrollCard title="Enviar ao contador"
    status={{ label: "Sem lançamentos", variant: "neutral" }}>
    <p>Nenhuma pessoa tem o mês completo atribuído a esta regional nesta versão.</p>
  </PayrollCard>;
  const unconfirmed = !!cycleStatus && UNCONFIRMED.includes(cycleStatus);
  const sent = !!cycleStatus && Object.hasOwn(CYCLE_STATUS_LABELS, cycleStatus) && !NOT_SENT.includes(cycleStatus);
  const status: { label: string; variant: StatusPillVariant } = stale ? { label: "Desatualizado", variant: "danger" }
    : unconfirmed ? { label: "Sem confirmação", variant: "warn" }
    : !cycleStatus ? busy ? { label: "Consultando ciclo…", variant: "neutral" } : !regionClosed ? { label: "Aguardando ponto", variant: "neutral" } : { label: "Não preparada", variant: "neutral" }
    : cycleStatus === "prepared" ? recipient ? { label: "Pronto para enviar", variant: "info" }
      : portalEnabled ? { label: "Portal disponibilizado", variant: "info" }
        : busy ? { label: "Consultando contato…", variant: "neutral" } : { label: "Falta o contato", variant: "warn" }
    : { label: CYCLE_STATUS_LABELS[cycleStatus] ?? "Situação indisponível", variant: cycleStatus === "documents_available" ? "ok" : "info" };
  const canPrepare = !cycleStatus && !busy && regionClosed && canSend && Boolean(personCount);
  const sendable = cycleStatus === "prepared" && canSend && !stale && Boolean(personCount);
  const actions = <>
      {onViewPdf ? <Button type="button" variant="ds-secondary" disabled={pdfBusy} loading={pdfBusy} loadingLabel="Gerando…" onClick={onViewPdf}>Ver o PDF</Button> : null}
      {canPrepare ? <Button type="button" disabled={busy} onClick={onPrepare}>Preparar folha da regional</Button> : null}
      {sendable ? <Button ref={reviewButton} type="button" variant={recipient ? undefined : "ds-secondary"} disabled={busy || !recipient || !sendReview}
        onClick={() => setReviewOpen(true)}><Send aria-hidden="true" className="h-4 w-4" />Revisar envio ao contador</Button> : null}
      {onEnablePortal ? <Button type="button" variant={sendable && !recipient && !portalEnabled ? "primary-page" : "ds-secondary"}
        disabled={busy} onClick={onEnablePortal}>{portalEnabled ? "Revisar disponibilização no portal" : "Disponibilizar no portal do contador"}</Button> : null}
      {(sent || portalEnabled) && !unconfirmed && !stale ? <Button type="button" variant={cycleStatus === "awaiting_statement" || cycleStatus === "statement_review" ? undefined : "ds-secondary"} onClick={onSeeStatement}>Ver extrato</Button> : null}
    </>;
  const hasActions = !!onViewPdf || !!onEnablePortal || portalEnabled || canPrepare || sendable || (sent && !unconfirmed && !stale);
  return <PayrollCard title={sent ? "Conversa com o contador" : "Enviar ao contador"} status={status} actions={hasActions ? actions : undefined}>
    <p className="text-[15px] font-extrabold">Fechamento geral de {competenceLabel(competence)}{personCount !== null ? ` · ${personCount} ${personCount === 1 ? "pessoa" : "pessoas"} para lançamento` : ""}</p>
    {regionClosed && personCount === null && !stale ? <p>Equipe de lançamento indisponível. Confira o fechamento antes de preparar a folha.</p> : null}
    {portalEnabled ? <p role="status" className="font-semibold">Disponível no portal para a seleção já confirmada. Novas liberações exigem nova conferência do RH.</p> : null}
    {sent && !portalEnabled ? <ol aria-label="Registro do envio" className="border-l-2 border-ds-border pl-3"><li className="font-semibold">Fechamento enviado</li></ol> : null}
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="min-w-0 break-words">{recipient ? `${sent ? "Contato atual:" : "Para"} ${recipient.companyName} · ${recipient.department} · ${recipient.email}` : contactRegistered ? "Contato indisponível; confira o cadastro." : "Nenhum contato selecionado"}</p>
      {canManageContact ? <button type="button" disabled={busy} onClick={onEditContact} className="min-h-9 text-sm font-bold text-ds-accent-ink underline-offset-2 hover:underline focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ds-accent-ink disabled:text-ds-ink-muted">
        {contactRegistered ? "Alterar contato e prazo" : "Escolher contato cadastrado"}</button> : null}
    </div>
    {onViewPdf ? <div className="flex items-start gap-3 rounded-ds-btn border border-ds-border bg-ds-muted p-3">
      <FileText aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-ds-ink-muted" />
      <p><strong className="block">Fechamento geral da equipe (PDF)</strong><span className="text-xs text-ds-ink-muted">Gerado agora a partir do fechamento atual, com o download registrado. Não é a cópia do arquivo que foi ou será enviado.</span></p>
    </div> : null}
    {stale ? <p role="alert" className="text-ds-danger">O fechamento mudou. Este ciclo está desatualizado; confira a versão antes de prosseguir.</p> : null}
    {!regionClosed ? <p className="text-ds-ink-muted">A folha só pode ser preparada após o fechamento do ponto.</p> : null}
    {cycleStatus === "prepared" && canSend && !contactRegistered ? <p className="text-ds-ink-muted">Selecione o contato do contador para enviar por e-mail.</p> : null}
    {cycleStatus === "prepared" && !canSend ? <p className="text-ds-ink-muted">Seu perfil pode consultar a folha. O envio e a disponibilização exigem permissão do RH.</p> : null}
    {unconfirmed ? <p role="alert" className="text-ds-danger">Resultado do envio ainda não confirmado. Solicite reconciliação antes de tentar novamente.</p> : null}
    {reviewOpen && sendable && recipient && sendReview ? <PayrollEmailReview review={sendReview} recipient={recipient}
      portalEnabled={!!portalEnabled} onClose={() => { setReviewOpen(false); requestAnimationFrame(() => reviewButton.current?.focus()); }} /> : null}
  </PayrollCard>;
}
