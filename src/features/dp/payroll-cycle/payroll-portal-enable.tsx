"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { SidePanel } from "@/components/patterns/side-panel";
import { CnpjValidator } from "@/lib/company/cnpj-validator";
import { sortByTitle } from "@/lib/sort-by-title";
import {
  PAYROLL_PORTAL_RH, mergePortalItems, payrollPortalUrl,
  type EnableInput, type PortalEnablePreview, type PortalOptionsPage, type RhPayrollRequest,
} from "@/features/service-portal/payroll-portal-client";
import { usePayrollPortalPage } from "@/features/service-portal/use-payroll-portal-page";
import { isDeliveryPreview, payrollReviewError, PayrollDeliveryReview, type DeliveryConfirmation } from "./payroll-delivery-review";

const mergeOptions = (old: PortalOptionsPage, next: PortalOptionsPage): PortalOptionsPage =>
  ({ ...next, options: mergePortalItems(old.options, next.options, (item) => item.memberId) });

type Enabled = { cycleId: string; memberId: string; revision: number; replayed: boolean };

export function PayrollPortalEnable({ cycleId, revision, regionName, canIdentify, portalEnabled, request, onClose, onEnabled, onRefresh }: {
  cycleId: string; revision: number; regionName: string; canIdentify: boolean; portalEnabled: boolean; request: RhPayrollRequest;
  onClose: () => void; onEnabled: (result: Enabled, signal: AbortSignal) => Promise<void>; onRefresh: (signal: AbortSignal) => Promise<void>;
}) {
  const [memberId, setMemberId] = useState("");
  const [preview, setPreview] = useState<PortalEnablePreview | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [confirmed, setConfirmed] = useState<Enabled | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const [retryPreview, setRetryPreview] = useState(0);
  const [confirming, setConfirming] = useState(false);
  const [blocked, setBlocked] = useState(false);
  const [material, setMaterial] = useState(false);
  const attempt = useRef<EnableInput | null>(null);
  const write = useRef<AbortController | null>(null);
  const read = useCallback((signal: AbortSignal, cursor?: string) =>
    request<PortalOptionsPage>(payrollPortalUrl(PAYROLL_PORTAL_RH, { view: "options", cycleId, cursor }), {
      signal, fallbackError: "Não foi possível carregar os destinatários do portal.",
    }), [request, cycleId]);
  const options = usePayrollPortalPage(read, mergeOptions);
  useEffect(() => () => write.current?.abort(), []);
  useEffect(() => {
    if (!memberId) return;
    const controller = new AbortController();
    void request<PortalEnablePreview>(payrollPortalUrl(PAYROLL_PORTAL_RH, { view: "preview", cycleId, memberId }), {
      signal: controller.signal, fallbackError: "Não foi possível consultar as liberações do destinatário.",
    }).then((next) => {
      if (controller.signal.aborted) return;
      if (!isDeliveryPreview(next, cycleId) || next.recipient?.memberId !== memberId
        || typeof next.recipient.name !== "string" || typeof next.recipient.email !== "string"
        || typeof next.canEnable !== "boolean" || typeof next.canUpload !== "boolean"
        || !Array.isArray(next.employers) || !next.employers.every((item) => typeof item === "string" && /^\d{14}$/.test(item))
        || !Number.isInteger(next.people) || !Number.isInteger(next.teamSize) || next.people < 0 || next.people > next.teamSize
        || next.canEnable !== (next.people > 0) || next.canUpload !== (next.people === next.teamSize)
        || next.rectifications.length > next.people) throw new Error("A prévia de liberações veio incompleta. Atualize a conferência.");
      if (next.expectedRevision !== revision) throw new Error("O ciclo mudou. Atualize a conferência antes de disponibilizar.");
      setPreview(next);
    }).catch((cause) => {
      if (!controller.signal.aborted) {
        const issue = payrollReviewError(cause, "Não foi possível consultar as liberações.");
        setError(issue.message);
        setMaterial(issue.material);
      }
    }).finally(() => { if (!controller.signal.aborted) setPreviewBusy(false); });
    return () => controller.abort();
  }, [cycleId, memberId, revision, request, retryPreview]);

  function reset() {
    setPreview(null);
    setError("");
    setConfirming(false);
    setBlocked(false);
    setMaterial(false);
    attempt.current = null;
  }

  async function refresh() {
    if (write.current) return;
    const controller = new AbortController();
    write.current = controller;
    setPending(true);
    reset();
    try {
      if (confirmed) await onEnabled(confirmed, controller.signal);
      else {
        await onRefresh(controller.signal);
        if (!controller.signal.aborted) {
          setPreviewBusy(true);
          setRetryPreview((old) => old + 1);
        }
      }
    } catch (cause) {
      if (!controller.signal.aborted) setError(payrollReviewError(cause, "Não foi possível atualizar o ciclo.").message);
    } finally {
      if (write.current === controller) write.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  async function enable(confirmations: DeliveryConfirmation[]) {
    if (!preview?.canEnable || preview.recipient.memberId !== memberId || blocked || write.current) return;
    const frozen = attempt.current ?? { action: "enable", cycleId, memberId, operationId: crypto.randomUUID(),
      expectedRevision: preview.expectedRevision, previewHash: preview.previewHash, confirmations };
    attempt.current = frozen;
    const controller = new AbortController();
    write.current = controller;
    setPending(true);
    setError("");
    try {
      const result = await request<Enabled>(PAYROLL_PORTAL_RH, {
        method: "POST", json: frozen, signal: controller.signal, headers: { "X-Request-Id": frozen.operationId },
        fallbackError: "Não foi possível disponibilizar o ciclo.",
      });
      if (!controller.signal.aborted) {
        if (result.memberId !== memberId || result.cycleId !== cycleId || typeof result.replayed !== "boolean"
          || !Number.isSafeInteger(result.revision) || result.revision < 1)
          throw new Error("O resultado da disponibilização está incompleto. Atualize a conferência.");
        setConfirmed(result);
        await onEnabled(result, controller.signal);
      }
    } catch (cause) {
      if (!controller.signal.aborted) {
        const issue = payrollReviewError(cause, "Não foi possível atualizar a disponibilização.");
        setError(issue.message);
        setMaterial(issue.material);
        if (!issue.retryable) {
          setBlocked(true);
          attempt.current = null;
        }
      }
    } finally {
      if (write.current === controller) write.current = null;
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return <SidePanel open onOpenChange={(open) => { if (!open && !pending) onClose(); }} title="Disponibilizar no portal do contador" subtitle={regionName}>
    <div className="space-y-3 text-sm">
      <p>Escolha uma conta com liberações vigentes para esta competência. O portal disponibiliza a seleção confirmada com os acessos existentes.</p>
      {portalEnabled ? <p>Esta remessa já está no portal. Confira a seleção atual para incluir novas liberações.</p>
        : <p>Se alguém já recebeu esta remessa por e-mail, o portal é uma cópia da mesma instrução para essa pessoa.</p>}
      {options.loading ? <p role="status">Carregando destinatários…</p> : null}
      {options.error ? <><p role="alert" className="text-ds-danger">{payrollReviewError(options.error, "Não foi possível carregar os destinatários.").message}</p>
        <Button type="button" variant="ds-secondary" disabled={pending} onClick={() => void options.load()}>Atualizar destinatários</Button></> : null}
      {options.data?.options.length ? <label className="block space-y-1">
        <span className="font-semibold">Destinatário do portal</span><span className="relative block">
          <select value={memberId} disabled={pending || material || !!confirmed} onChange={(event) => { reset(); setPreviewBusy(!!event.target.value); setMemberId(event.target.value); }}
            className="block min-h-11 w-full appearance-none truncate rounded-ds-sm border border-ds-border-input bg-ds-surface pl-3 pr-9">
            <option value="">Selecione</option>
            {sortByTitle(options.data.options, (option) => option.name).map((option) => <option key={option.memberId} value={option.memberId}>
              {option.name} · {option.email}{options.data?.currentMemberId === option.memberId ? " · atual" : ""}
            </option>)}
          </select><ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-3 h-4 w-4" />
        </span>
      </label> : !options.loading && options.data && !options.data.nextCursor ? <p>Nenhuma conta tem colaboradores liberados nesta regional.</p> : null}
      {options.data?.nextCursor ? <Button type="button" variant="ds-secondary" disabled={options.loading || pending}
        onClick={() => void options.load(options.data?.nextCursor ?? undefined)}>Carregar mais destinatários</Button> : null}
      {previewBusy ? <p role="status">Conferindo as liberações…</p> : null}
      {preview ? <div className="space-y-2 rounded-ds-btn border border-ds-border bg-ds-surface p-3">
        <p className="wrap-anywhere font-bold">{preview.recipient.name} · {preview.recipient.email}</p>
        <p>{preview.people} de {preview.teamSize} colaboradores liberados.</p>
        {preview.employers.length ? <p className="wrap-anywhere">Empregadores liberados · {preview.employers.map((cnpj) => CnpjValidator.format(cnpj)).join(", ")}</p> : null}
        {!preview.canEnable ? <p role="alert" className="text-ds-danger">Esta conta não tem liberações vigentes para o ciclo.</p>
          : !preview.canUpload ? <p className="text-ds-warn">Cobertura parcial. A conta poderá consultar as pessoas incluídas. O anexo regional exige liberação da equipe inteira.</p>
            : <p>Cobertura integral. A conta poderá consultar a equipe e anexar arquivos quando a etapa permitir.</p>}
      </div> : null}
      {error ? <p role="alert" className="text-ds-danger">{error}</p> : null}
      {error && memberId && !confirmed && !material && !attempt.current ? <Button type="button" variant="ds-secondary" disabled={pending || previewBusy}
        onClick={() => void refresh()}>Consultar nova prévia</Button> : null}
      {confirmed ? <><p role="status">Ciclo disponibilizado no portal do contador.</p>
        <Button type="button" variant="ds-secondary" disabled={pending} onClick={() => void refresh()}>Atualizar ciclo</Button></>
        : preview?.canEnable && !material ? confirming
          ? <PayrollDeliveryReview key={preview.previewHash} preview={preview} coverage={preview} canIdentify={canIdentify}
            request={request} blocked={blocked} frozen={!!attempt.current} busy={pending}
            label={attempt.current ? "Retomar disponibilização" : "Confirmar disponibilização"} busyLabel="Disponibilizando…"
            onConfirm={(confirmations) => void enable(confirmations)} onCancel={() => {
              if (attempt.current) void refresh();
              else setConfirming(false);
            }} />
          : <Button type="button" variant="primary-modal" onClick={() => setConfirming(true)}>Revisar disponibilização</Button>
        : null}
    </div>
  </SidePanel>;
}
