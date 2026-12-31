"use client";

import { useEffect, useState, type ReactNode } from "react";
import { AlertTriangle, Loader2 } from "lucide-react";

import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiFetch, ErrorLine } from "@/components/hr/recruitment/recruitment-shared";
import { presentOnboardingDocumentForAnswers } from "@/features/hr/onboarding/document-applicability";
import { dataStageHistory } from "@/features/hr/onboarding/data-stage-history";
import { OnboardingDocumentWorkbench } from "@/features/hr/onboarding/document-workbench";
import { onboardingReturnReason } from "@/lib/hr/employee-document-options";
import {
  fieldCorrectionReason,
  formatCorrectionField,
  onboardingCorrectionFields,
  ONBOARDING_FIELD_NOTE_MAX,
  ONBOARDING_FIELD_REASONS,
  readFieldCorrections,
  type CorrectionField,
  type FieldCorrection,
} from "@/lib/hr/onboarding-field-corrections";
import { cn } from "@/lib/utils";
import type { OnboardingDocument, OnboardingProcess } from "@/types";

export type DataStageTab = "conference" | "aso" | "history";

export type DataStageLink = {
  tone: "active" | "warn" | "bad" | "closed";
  label: string;
};

type Props = {
  process: OnboardingProcess;
  documents: OnboardingDocument[];
  documentsToReturn: OnboardingDocument[];
  getToken: () => Promise<string>;
  patch: (payload: Record<string, unknown>) => Promise<unknown> | unknown;
  busyAction: string | null;
  canReviewDocuments: boolean;
  /** Conferência liberada: etapa atual, depois do envio e com permissão. */
  reviewOpen: boolean;
  returnOpen: boolean;
  /** Há algo que ainda pode ser devolvido à pessoa (documento, campo ou CTPS). */
  canDevolve: boolean;
  ctpsPending: boolean;
  link: DataStageLink;
  /** Cartão de gestão do link; nulo quando não há o que fazer com ele. */
  linkCard: ReactNode;
  consents: ReactNode;
  extraRows: Array<[string, string]>;
  aso: { badge: string; panel: ReactNode } | null;
  missing: string[];
};

type Person = { id: number; title: string; name: string };

const documentChild = (id: string) => Number(/^child_(\d+)_/.exec(id)?.[1] ?? 0);
const hasFile = (document: OnboardingDocument) => Boolean(document.fileUrl || document.filePath);
const toReview = (document: OnboardingDocument) => hasFile(document) && !["approved", "rejected"].includes(document.status);
const SENSITIVE_FIELDS = /^(cpf|pix|ctps|child_\d+_cpf)$/;
const CHILD_DOCUMENT_LABELS: Record<string, string> = {
  birth_certificate: "Certidão de nascimento",
  vaccination: "Caderneta de vacinação",
  school_attendance: "Frequência escolar",
};

const dateTime = (value: string) => {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Belem", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(date);
};

export function OnboardingDataStage(props: Props) {
  const { process, documents, link, aso } = props;
  const [tab, setTab] = useState<DataStageTab>("conference");
  const [personId, setPersonId] = useState(0);
  useEffect(() => { setTab("conference"); setPersonId(0); }, [process.id]);

  const submitted = Boolean(process.publicFormSubmittedAt);
  const pendingReview = documents.filter(toReview).length;
  const marked = readFieldCorrections(process);
  const items = props.documentsToReturn.length + marked.length + (props.ctpsPending ? 1 : 0);
  const conferenceBadge = !submitted || props.returnOpen ? "aguardando" : pendingReview ? String(pendingReview) : items ? String(items) : "✓";

  const tabs: Array<{ id: DataStageTab; label: string; badge?: string }> = [
    { id: "conference", label: "Conferência", badge: conferenceBadge },
    ...(aso ? [{ id: "aso" as const, label: "ASO", badge: aso.badge }] : []),
    { id: "history", label: "Histórico" },
  ];

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-950 p-1.5 text-white">
        <nav className="flex flex-wrap gap-1" aria-label="Partes desta etapa">
          {tabs.map(item => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              aria-current={tab === item.id ? "page" : undefined}
              className={cn("inline-flex h-8 items-center gap-2 rounded-lg px-3 text-[13px] font-bold", tab === item.id ? "bg-white/15 text-white" : "text-slate-300 hover:text-white")}
            >
              {item.label}
              {item.badge ? <span className="text-[11px] font-black text-pink-300">{item.badge}</span> : null}
            </button>
          ))}
        </nav>
        <span className="flex-1" />
        {props.missing.length ? <span className="px-2 text-[11.5px] font-semibold text-slate-300">Falta: {props.missing.join(", ")}</span> : null}
        <button
          type="button"
          onClick={() => setTab("conference")}
          className={cn("inline-flex h-8 items-center gap-2 px-2 text-[12px] font-bold", link.tone === "active" ? "text-emerald-300" : link.tone === "warn" ? "text-amber-300" : link.tone === "bad" ? "text-rose-300" : "text-slate-400")}
        >
          <span aria-hidden className={cn("h-2 w-2 rounded-full", link.tone === "active" ? "bg-emerald-400" : link.tone === "warn" ? "bg-amber-400" : link.tone === "bad" ? "bg-rose-500" : "bg-slate-500")} />
          {link.label}
        </button>
      </div>

      {tab === "conference" ? (
        <Conference {...props} personId={personId} onPerson={setPersonId} pendingReview={pendingReview} marked={marked} />
      ) : tab === "aso" && aso ? aso.panel : (
        <History process={process} />
      )}
    </div>
  );
}

function History({ process }: { process: OnboardingProcess }) {
  const events = dataStageHistory(process);
  return (
    <section className="rounded-2xl border border-slate-200 bg-white p-4">
      {events.length ? (
        <ul className="divide-y divide-slate-100">
          {events.map((event, index) => (
            <li key={`${event.at}-${index}`} className="flex gap-4 py-2 text-[13px]">
              <span className="w-32 shrink-0 text-xs font-semibold text-slate-500">{dateTime(event.at)}</span>
              <span className={cn("min-w-0 font-semibold", event.failed ? "text-rose-700" : "text-slate-800")}>{event.text}</span>
            </li>
          ))}
        </ul>
      ) : <p className="text-sm text-slate-500">Nenhum acontecimento registrado.</p>}
    </section>
  );
}

type Draft = { answers: Record<string, unknown>; savedDocumentIds: string[] };

/** Antes do envio, o que a pessoa já salvou só aparece por esta leitura. */
function useDraft(process: OnboardingProcess, getToken: () => Promise<string>) {
  const submitted = Boolean(process.publicFormSubmittedAt);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState<string | null>(null);
  const savedAt = process.publicDraftProgress?.at;
  useEffect(() => {
    setDraft(null);
    setError(null);
    if (submitted) return;
    let active = true;
    apiFetch(`/api/hr/onboarding/${process.id}`, getToken)
      .then(payload => { if (active) setDraft((payload as { formPreview: Draft }).formPreview); })
      .catch(caught => { if (active) setError(caught instanceof Error ? caught.message : "Não foi possível ler o que já foi preenchido."); });
    return () => { active = false; };
    // getToken muda a cada render da tela; a leitura depende do processo e do que foi salvo.
  }, [process.id, submitted, savedAt]); // eslint-disable-line react-hooks/exhaustive-deps
  return { draft, error, loading: !submitted && !draft && !error };
}

function Conference(props: Props & {
  personId: number;
  onPerson: (id: number) => void;
  pendingReview: number;
  marked: FieldCorrection[];
}) {
  const { process, documents, patch, marked } = props;
  const submitted = Boolean(process.publicFormSubmittedAt);
  const { draft, error, loading } = useDraft(process, props.getToken);
  const answers = (submitted ? process.publicFormAnswers : draft?.answers) ?? {};
  const fields = onboardingCorrectionFields(answers, process.employmentRelationshipType);
  const [editing, setEditing] = useState<CorrectionField | null>(null);
  const canMark = props.reviewOpen && props.canReviewDocuments;

  const children = Array.isArray((answers as Record<string, unknown>).children) ? (answers as { children: Array<{ name?: unknown }> }).children : [];
  const savedIds = draft?.savedDocumentIds ?? [];
  const childCount = Math.max(children.length, ...documents.map(document => documentChild(document.id)), ...savedIds.map(documentChild), 0);
  const people: Person[] = [
    { id: 0, title: "Candidato(a)", name: process.candidateName ?? "" },
    ...Array.from({ length: childCount }, (_, index) => ({ id: index + 1, title: `Filho ${index + 1}`, name: String(children[index]?.name ?? "") })),
  ];
  const person = people.find(item => item.id === props.personId) ?? people[0];
  const personDocuments = documents.filter(document => documentChild(document.id) === person.id);
  const personFields = fields.filter(field => (field.child ?? 0) === person.id);
  const entryFor = (id: string) => marked.find(entry => entry.id === id);
  const attention = (id: number) => documents.filter(document => documentChild(document.id) === id && (toReview(document) || document.status === "rejected")).length
    + marked.filter(entry => (fields.find(field => field.id === entry.id)?.child ?? 0) === id).length;

  const preSubmissionDocuments = [
    ...personDocuments.map(document => ({ id: document.id, label: presentOnboardingDocumentForAnswers(document, answers).label })),
    ...savedIds.filter(id => documentChild(id) === person.id && !personDocuments.some(document => document.id === id))
      .map(id => ({ id, label: CHILD_DOCUMENT_LABELS[/^child_\d+_(.+)$/.exec(id)?.[1] ?? ""] ?? id })),
  ];

  return (
    <div className="space-y-3">
      {people.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Pessoas">
          {people.map(item => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={item.id === person.id}
              onClick={() => props.onPerson(item.id)}
              className={cn("min-w-40 rounded-xl border px-3 py-2 text-left", item.id === person.id ? "border-pink-600 bg-pink-50" : "border-slate-200 bg-white hover:border-slate-300")}
            >
              <span className="flex items-center justify-between gap-2 text-[10.5px] font-black uppercase tracking-wide text-slate-500">
                {item.title}
                {attention(item.id) ? <span className="rounded-full bg-pink-100 px-1.5 text-pink-700">{attention(item.id)}</span> : null}
              </span>
              <span className="block truncate text-[13px] font-black text-slate-900">{item.name || "Sem nome"}</span>
            </button>
          ))}
        </div>
      ) : null}

      {error ? <ErrorLine msg={error} /> : null}

      <div className="grid items-start gap-3 min-[1180px]:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        {submitted ? (
          personDocuments.length ? (
            <OnboardingDocumentWorkbench
              key={person.id}
              compact
              documents={personDocuments}
              canReview={props.canReviewDocuments}
              disabled={!props.reviewOpen}
              busyAction={props.busyAction}
              onStatusChange={(documentId, status, note, personNote) => patch({ action: "document_status", documentId, status, note, personNote })}
              onBulkStatusChange={(documentIds, status, note) => patch({ action: "document_status_bulk", documentIds, status, note })}
              onConfirmField={(documentId, fieldKey) => patch({ action: "confirm_document_field", documentId, fieldKey })}
              onCorrectField={(documentId, fieldKey, value) => patch({ action: "correct_document_field", documentId, fieldKey, value })}
            />
          ) : <section className="rounded-2xl border border-slate-200 bg-white p-4 text-sm text-slate-500">Nenhum documento para esta pessoa.</section>
        ) : (
          <section className="rounded-2xl border border-slate-200 bg-white p-4">
            <p className="text-[10.5px] font-black uppercase tracking-wide text-slate-500">Documentos</p>
            {loading ? <Loader2 className="mx-auto mt-3 h-5 w-5 animate-spin text-slate-400" /> : (
              <ul className="mt-1 divide-y divide-slate-100">
                {preSubmissionDocuments.map(document => (
                  <li key={document.id} className="flex justify-between gap-3 py-2 text-[13px]">
                    <span className="font-semibold text-slate-800">{document.label}</span>
                    <span className={cn("shrink-0 text-xs font-bold", savedIds.includes(document.id) ? "text-blue-700" : "text-amber-700")}>{savedIds.includes(document.id) ? "anexado, não enviado" : "em branco"}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )}

        <section className="rounded-2xl border border-slate-200 bg-white p-4">
          {canMark ? (
            <p className="mb-2 flex items-center gap-2 rounded-xl bg-rose-600 px-3 py-2 text-[13px] font-black text-white">
              <AlertTriangle className="h-4 w-4 shrink-0" /> Clique no que estiver errado e justifique.
            </p>
          ) : null}
          {loading ? <Loader2 className="mx-auto h-5 w-5 animate-spin text-slate-400" /> : (
            <div className="divide-y divide-slate-100">
              {personFields.map(field => {
                const entry = entryFor(field.id);
                const value = formatCorrectionField(field, answers);
                const hidden = !value && Boolean(process.sensitiveHidden) && SENSITIVE_FIELDS.test(field.id);
                const label = field.child === null ? field.label : field.inputs[0].label;
                return (
                  <button
                    key={field.id}
                    type="button"
                    disabled={!canMark}
                    onClick={() => setEditing(field)}
                    className={cn(
                      "grid w-full grid-cols-[42%_minmax(0,1fr)] gap-3 px-2 py-2 text-left text-[13px] enabled:hover:bg-slate-50",
                      entry?.status === "answered" ? "bg-blue-50" : entry ? "bg-rose-50" : !value && !submitted ? "bg-amber-50" : "",
                    )}
                  >
                    <span className="text-slate-500">{label}</span>
                    <span className="min-w-0 wrap-break-word font-bold text-slate-800">
                      {value || (hidden ? "oculto pelo seu perfil" : "em branco")}
                      {entry ? (
                        <span className={cn("block text-[11.5px] font-bold", entry.status === "answered" ? "text-blue-700" : "text-rose-700")}>
                          {entry.status === "answered" ? "Corrigido pela pessoa. Confirme." : `${entry.status === "requested" ? "Pedido: " : ""}${fieldCorrectionReason(entry)}`}
                        </span>
                      ) : null}
                    </span>
                  </button>
                );
              })}
              {person.id === 0 ? props.extraRows.map(([label, value]) => (
                <div key={label} className="grid grid-cols-[42%_minmax(0,1fr)] gap-3 px-2 py-2 text-[13px]">
                  <span className="text-slate-500">{label}</span>
                  <span className="font-bold text-slate-800">{value}</span>
                </div>
              )) : null}
            </div>
          )}
          {person.id === 0 ? props.consents : null}
        </section>
      </div>

      {submitted ? <Devolution {...props} fields={fields} /> : null}
      {props.linkCard}

      {editing ? (
        <CorrectionDialog
          key={editing.id}
          field={editing}
          entry={entryFor(editing.id)}
          busy={Boolean(props.busyAction)}
          onClose={() => setEditing(null)}
          // A tela devolve null quando a ação falha: o diálogo fica com o que foi escrito.
          onMark={async (reason, note) => { if (await patch({ action: "mark_field_correction", fieldKey: editing.id, reason, note }) !== null) setEditing(null); }}
          onClear={async () => { if (await patch({ action: "clear_field_correction", fieldKey: editing.id }) !== null) setEditing(null); }}
        />
      ) : null}
    </div>
  );
}

/** Resumo do que volta para a pessoa e o único botão que devolve. */
function Devolution(props: Props & { pendingReview: number; marked: FieldCorrection[]; fields: CorrectionField[] }) {
  const { process, marked, fields, returnOpen } = props;
  const answers = process.publicFormAnswers;
  const [confirming, setConfirming] = useState(false);
  const answered = marked.filter(entry => entry.status === "answered").length;
  const items: Array<{ key: string; label: string; reason: string; fresh: boolean }> = [
    ...props.documentsToReturn.map(document => ({
      key: document.id,
      label: presentOnboardingDocumentForAnswers(document, answers).label,
      reason: onboardingReturnReason(document),
      fresh: !process.documentResubmissionIds?.includes(document.id),
    })),
    ...marked.filter(entry => entry.status !== "answered").map(entry => ({
      key: entry.id,
      label: fields.find(field => field.id === entry.id)?.label ?? entry.id,
      reason: fieldCorrectionReason(entry),
      fresh: entry.status === "marked",
    })),
    ...(props.ctpsPending && !marked.some(entry => entry.id === "ctps")
      ? [{ key: "ctps-missing", label: "Número e série da Carteira de Trabalho", reason: "Ainda não informados.", fresh: false }]
      : []),
  ];
  if (!props.reviewOpen) return null;

  const changed = items.some(item => item.fresh);
  const waiting = returnOpen && !changed;
  const emailFailed = returnOpen && process.documentResubmissionEmail?.status === "failed";

  if (!items.length) {
    return (
      <section className="rounded-2xl border border-slate-200 bg-white p-4">
        <p className="text-sm font-black text-slate-900">{answered ? `Confirme ${answered} campo(s) corrigido(s) pela pessoa` : props.pendingReview ? `Faltam ${props.pendingReview} documento(s) para analisar` : "Nada a devolver"}</p>
      </section>
    );
  }

  const busy = props.busyAction === `${process.id}:allow_document_resubmission`;
  return (
    <section className="rounded-2xl border border-pink-600 bg-white p-4">
      <p className="text-[10.5px] font-black uppercase tracking-wide text-pink-700">{waiting ? "Aguardando a pessoa" : "Resumo da devolução"}</p>
      <ul className="mt-1 divide-y divide-slate-100">
        {items.map(item => (
          <li key={item.key} className="py-2 text-[13px]">
            <span className="block font-bold text-slate-900">{item.label}</span>
            <span className="block text-xs text-slate-500">{item.reason}</span>
          </li>
        ))}
      </ul>
      {emailFailed ? <p className="text-xs font-bold text-rose-700">O e-mail não foi enviado. Confira o endereço {process.candidateEmail} e reenvie.</p> : null}
      <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
        {props.pendingReview ? <span className="text-xs font-semibold text-slate-500">Faltam {props.pendingReview} documento(s) para analisar.</span> : null}
        {confirming ? (
          <InlineConfirm
            message={`Enviar o e-mail com ${items.length} item(ns) para ${process.candidateEmail ?? "a pessoa"}?`}
            confirmLabel="Enviar"
            loadingLabel="Enviando…"
            loading={busy}
            onCancel={() => setConfirming(false)}
            onConfirm={async () => { await props.patch({ action: "allow_document_resubmission" }); setConfirming(false); }}
          />
        ) : (
          <Button type="button" disabled={!props.canDevolve || Boolean(props.pendingReview) || busy} onClick={() => setConfirming(true)}>
            {waiting ? "Reenviar e-mail" : returnOpen ? "Atualizar devolução" : `Devolver tudo de uma vez (${items.length})`}
          </Button>
        )}
      </div>
    </section>
  );
}

function CorrectionDialog({ field, entry, busy, onClose, onMark, onClear }: {
  field: CorrectionField;
  entry: FieldCorrection | undefined;
  busy: boolean;
  onClose: () => void;
  onMark: (reason: string | null, note: string) => void;
  onClear: () => void;
}) {
  const answered = entry?.status === "answered";
  const [reason, setReason] = useState<string | null>(answered ? null : entry?.reason ?? null);
  const [note, setNote] = useState(answered ? "" : entry?.note ?? "");
  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{field.label}</DialogTitle>
          <DialogDescription>A pessoa vai ler a justificativa.</DialogDescription>
        </DialogHeader>
        <div className="grid gap-1.5">
          {ONBOARDING_FIELD_REASONS.map(option => (
            <button
              key={option}
              type="button"
              aria-pressed={reason === option}
              onClick={() => setReason(current => current === option ? null : option)}
              className={cn("rounded-lg border px-3 py-2 text-left text-[13px] font-bold", reason === option ? "border-pink-600 bg-pink-50 text-pink-800" : "border-slate-200 bg-white text-slate-700")}
            >
              {option}
            </button>
          ))}
        </div>
        <label className="block text-xs font-bold text-slate-600">
          Justificativa livre, se precisar
          <textarea value={note} rows={3} maxLength={ONBOARDING_FIELD_NOTE_MAX} onChange={event => setNote(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-200 p-2 text-sm font-normal" />
        </label>
        <div className="flex flex-wrap justify-end gap-2">
          {entry ? <Button type="button" variant="outline" disabled={busy} onClick={onClear}>{answered ? "Confirmar correção" : "Remover marcação"}</Button> : null}
          <Button type="button" disabled={busy || (!reason && !note.trim())} onClick={() => onMark(reason, note.trim())}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}{answered ? "Pedir de novo" : "Marcar para correção"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
