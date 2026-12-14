"use client";

import { useEffect, useId, useState } from "react";
import { ChevronDown } from "lucide-react";
import { z } from "zod";
import { Button } from "@/components/ui/button";
import { CnpjValidator } from "@/lib/company/cnpj-validator";
import { AuthenticatedApiError } from "@/lib/authenticated-api-client";
import { payrollPortalUrl, type PayrollDeliveryPreview, type RhPayrollRequest } from "@/features/service-portal/payroll-portal-client";
import { deliveryConfirmationSchema, deliveryConfirmationsSchema, sendPayrollCycleSchema } from "./model";

export type DeliveryConfirmation = z.infer<typeof deliveryConfirmationSchema>;
type Draft = { launched: "" | "yes" | "no"; reference: string; reason: string };
type Person = { id: string; username: string; jobRoleName: string | null; cpfLastFour: string | null };
const emptyDraft: Draft = { launched: "", reference: "", reason: "" };
const path = "/api/dp/payroll-cycles/statement/candidates";
const digest = deliveryConfirmationSchema.shape.antecedentHash;
const version = z.number().int().positive();
const reviewMessages: Partial<Record<string, string>> = {
  DP_PAYROLL_DELIVERY_LIMIT: "A remessa excedeu o limite desta conferência. Confira o lote com o RH.",
  DP_PAYROLL_SEND_CONFLICT: "A instrução do envio mudou. Confira o estado do ciclo antes de uma nova ação.",
  DP_PAYROLL_PREVIEW_PARTS_CHANGED: "As partes do fechamento mudaram ou estão incompletas. Atualize a conferência.",
};
const deliveryPreviewFields = z.object({
  cycleId: sendPayrollCycleSchema.shape.cycleId, expectedRevision: version, previewHash: digest, deliveryHash: digest.optional(),
  rectifications: z.array(z.object({
    uid: deliveryConfirmationSchema.shape.uid, employerCnpj: z.string().regex(/^\d{14}$/), confirmed: z.boolean(), copy: z.boolean(),
    antecedent: z.object({ cycleId: digest, closureVersion: version, revision: version, exposureId: digest, hash: digest }).strict(),
  }).strict()).max(500),
});

export function isDeliveryPreview(value: unknown, cycleId: string): value is PayrollDeliveryPreview {
  const parsed = deliveryPreviewFields.safeParse(value);
  if (!parsed.success) return false;
  const preview = parsed.data;
  return preview.cycleId === cycleId && (!preview.deliveryHash || preview.deliveryHash === preview.previewHash)
    && new Set(preview.rectifications.map(({ uid }) => uid)).size === preview.rectifications.length;
}

export function payrollReviewError(cause: unknown, fallback: string) {
  const status = cause instanceof AuthenticatedApiError ? cause.status : null;
  const code = cause instanceof AuthenticatedApiError
    ? (cause.payload as { error?: { code?: string } } | null)?.error?.code : undefined;
  const material = code === "DP_PAYROLL_RECTIFICATION_MATERIAL_TREATMENT";
  const detail = cause instanceof Error && !(cause instanceof TypeError) ? cause.message || fallback : fallback;
  const message = status === 401 || status === 403 ? "Você não tem acesso a esta operação. Confira sua sessão e suas permissões."
    : material ? "Há pagamento, assinatura ou efeito sem confirmação na versão anterior. RH, Financeiro, contador e advogado devem documentar o tratamento. A conferência técnica pode continuar."
      : code && Object.hasOwn(reviewMessages, code) ? reviewMessages[code] ?? detail : detail;
  const retryable = !material && (cause instanceof TypeError || status !== null && status >= 500);
  return { message, material, retryable };
}

export function PayrollDeliveryReview({ preview, coverage, canIdentify, request, busy, blocked, frozen, label, busyLabel, onConfirm, onCancel }: {
  preview: PayrollDeliveryPreview; coverage?: { people: number; teamSize: number }; canIdentify: boolean; request: RhPayrollRequest;
  busy: boolean; blocked: boolean; frozen?: boolean; label: string; busyLabel: string;
  onConfirm: (confirmations: DeliveryConfirmation[]) => void; onCancel?: () => void;
}) {
  const headingId = useId();
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [roster, setRoster] = useState<Person[] | null>(null);
  const [rosterError, setRosterError] = useState("");
  const [retry, setRetry] = useState(0);
  const fullCoverage = !!coverage && coverage.people === coverage.teamSize;
  const needsRoster = fullCoverage || preview.rectifications.length > 0;
  const { cycleId, rectifications } = preview;

  useEffect(() => {
    if (!canIdentify || !needsRoster) return;
    const controller = new AbortController();
    async function load() {
      const people = new Map<string, Person>();
      let cursor: string | undefined;
      // The delivery contract permits at most 500 people. The roster returns at most 50 per page.
      for (let index = 0; index < 10; index += 1) {
        const page = await request<{ candidates: Person[]; nextCursor: string | null }>(
          payrollPortalUrl(path, { cycleId, limit: 50, cursor }),
          { signal: controller.signal, fallbackError: "Não foi possível identificar a equipe fechada." },
        );
        if (controller.signal.aborted) return;
        for (const person of page.candidates) if (person.username?.trim()) people.set(person.id, person);
        if (!page.nextCursor || !fullCoverage && rectifications.every(({ uid }) => people.has(uid))) break;
        cursor = page.nextCursor;
      }
      setRoster([...people.values()]);
    }
    void load().catch((cause) => {
      if (!controller.signal.aborted) setRosterError(payrollReviewError(cause, "Não foi possível identificar a equipe fechada.").message);
    });
    return () => controller.abort();
  }, [canIdentify, cycleId, fullCoverage, needsRoster, rectifications, request, retry]);

  const people = new Map((roster ?? []).map((person) => [person.id, person]));
  const pending = rectifications.filter((row) => !row.confirmed);
  const identified = rectifications.every(({ uid }) => people.has(uid));
  const loadingRoster = canIdentify && needsRoster && !roster && !rosterError;
  const result = deliveryConfirmationsSchema.safeParse(pending.map(({ uid, antecedent }) => {
    const draft = Object.hasOwn(drafts, uid) ? drafts[uid] : emptyDraft;
    return { uid, antecedentHash: antecedent.hash, launched: draft.launched === "" ? undefined : draft.launched === "yes",
      reference: draft.reference, reason: draft.reason };
  }));
  const canConfirm = !busy && !blocked && !loadingRoster && identified && result.success;
  const fieldClass = "block min-h-11 w-full min-w-0 rounded-ds-sm border border-ds-border-input bg-ds-input px-3 py-2 font-normal focus-visible:ring-2 focus-visible:ring-ds-accent-ink";

  return <form aria-labelledby={headingId} className="min-w-0 space-y-3" onSubmit={(event) => {
    event.preventDefault();
    if (canConfirm && result.success) onConfirm(result.data);
  }}>
    <h3 id={headingId} className="font-extrabold">{rectifications.length ? "Conferir retificações por pessoa" : "Confirmar entrega"}</h3>
    {loadingRoster ? <p role="status">Identificando colaboradores da equipe…</p> : null}
    {rosterError ? <>
      <p role="alert" className="text-ds-danger">{rosterError}</p>
      <Button type="button" variant="ds-secondary" disabled={busy || blocked} onClick={() => {
        setRosterError(""); setRetry((old) => old + 1);
      }}>Atualizar identificação</Button>
    </> : null}
    {fullCoverage && roster?.length === coverage.people ? <details className="rounded-ds-btn border border-ds-border p-3">
      <summary className="cursor-pointer font-semibold">Pessoas incluídas na entrega</summary>
      <ul className="mt-2 list-inside list-disc space-y-1">
        {roster.map((person) => <li key={person.id} className="wrap-anywhere">{person.username}</li>)}
      </ul>
    </details> : null}
    {coverage && !loadingRoster && !(fullCoverage && roster?.length === coverage.people) ? <p className="text-ds-ink-muted">
      {fullCoverage ? "Toda a equipe está incluída. A relação nominal completa está indisponível nesta conferência."
        : "A prévia lista nominalmente apenas as retificações que puderem ser identificadas. As demais liberações aparecem na contagem e nos empregadores acima."}
    </p> : null}
    {!identified && !loadingRoster ? <p role="alert" className="text-ds-danger">
      {canIdentify ? "Há retificação sem identificação suficiente na equipe fechada. Confira o vínculo antes de prosseguir."
        : "A prévia não identifica nominalmente todos os envolvidos na retificação. Solicite a conferência a um RH com acesso à equipe fechada."}
    </p> : null}
    {rectifications.map((row) => {
      const person = people.get(row.uid);
      if (!person) return null;
      const values = Object.hasOwn(drafts, row.uid) ? drafts[row.uid] : emptyDraft;
      const change = (patch: Partial<Draft>) => setDrafts((old) => ({
        ...old, [row.uid]: { ...(Object.hasOwn(old, row.uid) ? old[row.uid] : emptyDraft), ...patch },
      }));
      return <fieldset key={row.uid} disabled={busy || blocked || frozen} className="min-w-0 space-y-3 rounded-ds-btn border border-ds-border p-3">
        <legend className="max-w-full wrap-anywhere px-1 font-bold">{person.username}</legend>
        <p className="wrap-anywhere text-ds-ink-muted">{[person.jobRoleName, person.cpfLastFour && `CPF final ${person.cpfLastFour}`, CnpjValidator.format(row.employerCnpj)].filter(Boolean).join(" · ")}</p>
        <p>Retificação do fechamento versão {row.antecedent.closureVersion}.</p>
        {row.copy ? <p className="font-semibold">Cópia da mesma instrução. O escritório deve processar a remessa uma única vez.</p> : null}
        {row.confirmed ? <p>Conferência com o contador já registrada para esta instrução.</p> : <>
          <label className="block space-y-1 font-semibold">O contador fez o lançamento anterior?
            <span className="relative block">
              <select className={`${fieldClass} appearance-none truncate pr-12`} required value={values.launched} onChange={(event) => {
                const value = event.target.value;
                if (value === "" || value === "yes" || value === "no") change({ launched: value });
              }}>
                <option value="">Selecione após conferir</option>
                <option value="yes">Sim, já foi lançado</option>
                <option value="no">Não, o lançamento estava pendente</option>
              </select>
              <span aria-hidden="true" className="pointer-events-none absolute top-1/2 right-1.5 grid size-8 -translate-y-1/2 place-items-center rounded-ds-sm border border-ds-border bg-ds-surface shadow-xs">
                <ChevronDown className="size-4" strokeWidth={2.25} />
              </span>
            </span>
          </label>
          <label className="block space-y-1 font-semibold">Referência da conferência com o contador
            <input className={fieldClass} required minLength={3} maxLength={160} value={values.reference}
              onChange={(event) => change({ reference: event.target.value })} />
          </label>
          <label className="block space-y-1 font-semibold">Motivo da retificação
            <textarea className={fieldClass} required rows={3} minLength={10} maxLength={450} value={values.reason}
              onChange={(event) => change({ reason: event.target.value })} />
          </label>
        </>}
      </fieldset>;
    })}
    {identified && pending.length && !result.success && !blocked ? <p className="text-ds-ink-muted">
      Confirme o lançamento anterior de cada pessoa. Informe uma referência com pelo menos 3 caracteres e um motivo com pelo menos 10.
    </p> : null}
    <div className="flex flex-wrap gap-2">
      {onCancel ? <Button type="button" variant="ds-secondary" disabled={busy} onClick={onCancel}>Cancelar</Button> : null}
      <Button type="submit" variant="primary-modal" disabled={!canConfirm} loading={busy} loadingLabel={busyLabel}>{label}</Button>
    </div>
  </form>;
}
