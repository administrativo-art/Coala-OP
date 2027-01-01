"use client";

import { useEffect, useState, type ReactNode } from "react";
import { Download, ExternalLink, Loader2, Paperclip, Pencil, Send } from "lucide-react";

import { readHrJsonResponse } from "@/features/hr/lib/client-response";
import { accountantReadOnlyRows } from "@/features/hr/accountant/read-only-rows";
import { onboardingDocumentPreviewKind } from "@/features/hr/onboarding/document-preview";
import { ONBOARDING_REJECTION_REASONS } from "@/lib/hr/employee-document-options";
import type { OnboardingDocument, OnboardingProcess } from "@/types";

export type AccountantStageField = {
  key: string;
  label: string;
  /** Valor salvo, como aparece na tela. */
  saved: string;
  draft: string;
  input: "text" | "date" | "select" | "textarea";
  options?: readonly string[];
  /** Aviso mostrado enquanto o campo é corrigido. */
  hint?: string;
  editable: boolean;
  onChange: (value: string) => void;
  onBlur?: () => void;
  onReset: () => void;
};

type Props = {
  process: OnboardingProcess;
  getToken: () => Promise<string>;
  canManage: boolean;
  canViewAso: boolean;
  canViewDocuments: boolean;
  canReturnDocuments: boolean;
  busy: string | null;
  fields: AccountantStageField[];
  editing: boolean;
  setEditing: (value: boolean) => void;
  saveFieldsError: string | null;
  onSaveFields: () => void;
  flags: {
    generationBlockers?: string[];
    missingGenerationFields: string[];
    formValidated: boolean;
    requiresRegeneration: boolean;
    selectionConfirmed: boolean;
    /** A seleção confirmada é a do formulário atual e a marcada na tela. */
    selectionCurrent: boolean;
    sentOutdated: boolean;
    salaryReady: boolean;
  };
  automaticDocuments: OnboardingDocument[];
  optionalDocuments: OnboardingDocument[];
  selectedIds: string[];
  setSelectedIds: (ids: string[]) => void;
  email: string;
  setEmail: (value: string) => void;
  tracking: ReactNode;
  onGenerate: () => void;
  onValidate: () => void;
  onConfirm: () => void;
  onSend: () => void;
  onReview: (decision: "approved" | "rejected", reason?: string) => void;
  onUploadRegistry: (file: File) => void;
  onOpenAsset: (asset: "form" | "registry") => void;
  onReturnDocument: (documentId: string, reason: string, personNote: string) => Promise<boolean>;
};

type Item = {
  id: string;
  name: string;
  kind: "form" | "aso" | "auto" | "optional";
  document?: OnboardingDocument;
};

const CARD = "rounded-2xl border border-stone-200 bg-white p-4 shadow-xs";
const BUTTON = "inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-xs font-black disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY = `${BUTTON} bg-pink-600 text-white hover:bg-pink-700`;
const GHOST = `${BUTTON} border border-stone-200 bg-white text-slate-800 hover:bg-stone-50`;
const DANGER = `${BUTTON} border border-rose-200 bg-white text-rose-700 hover:bg-rose-50`;
const KICKER = "text-[10px] font-black uppercase tracking-[0.08em] text-stone-500";
const INPUT = "mt-1 h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm font-bold normal-case text-slate-900";
const NOTE = {
  warn: "rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-bold text-amber-900",
  bad: "rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-bold text-rose-800",
  info: "rounded-xl border border-blue-100 bg-blue-50 p-3 text-xs font-bold text-blue-800",
  ok: "rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs font-bold text-emerald-800",
};

const EVENT_LABELS: Record<string, string> = {
  ACCOUNTANT_REMUNERATION_UPDATED: "Remuneração corrigida",
  ACCOUNTANT_FORM_DATA_UPDATED: "Dados do formulário corrigidos",
  ACCOUNTANT_FORM_GENERATED: "Formulário gerado",
  ACCOUNTANT_FORM_VALIDATED: "Formulário validado",
  ACCOUNTANT_DOCUMENT_RETURNED: "Documento devolvido à pessoa",
  ACCOUNTANT_DOCUMENTS_CONFIRMED: "Documentos do pacote confirmados",
  ACCOUNTANT_EMAIL_SENT: "Pacote enviado ao contador",
  ACCOUNTANT_REGISTRY_UPLOADED: "Ficha de Registro recebida",
  ACCOUNTANT_REGISTRY_UPLOADED_BY_HR: "Ficha de Registro anexada pelo RH",
  ACCOUNTANT_REGISTRY_APPROVED: "Ficha de Registro aprovada",
  ACCOUNTANT_REGISTRY_REJECTED: "Ficha de Registro rejeitada",
};

function dateTime(value: unknown) {
  if (typeof value !== "string" || !value) return "";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Fortaleza" });
}

/** Arquivo protegido: baixa com o token e entrega um endereço local para o visor. */
function useProtectedFile(url: string | null, getToken: () => Promise<string>) {
  const [state, setState] = useState<{ url: string | null; src: string; type: string; error: string }>({ url: null, src: "", type: "", error: "" });
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    let objectUrl = "";
    void (async () => {
      try {
        const response = await fetch(url, { headers: { Authorization: `Bearer ${await getToken()}` } });
        if (!response.ok) await readHrJsonResponse(response, "Falha ao abrir o documento.");
        const blob = await response.blob();
        if (cancelled) return;
        objectUrl = URL.createObjectURL(blob);
        setState({ url, src: objectUrl, type: blob.type, error: "" });
      } catch (caught) {
        if (!cancelled) setState({ url, src: "", type: "", error: caught instanceof Error ? caught.message : "Falha ao abrir o documento." });
      }
    })();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // getToken muda a cada render da tela; o arquivo depende do endereço.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);
  return url && state.url === url ? { ...state, loading: false } : { url, src: "", type: "", error: "", loading: Boolean(url) };
}

function FileFrame({ src, kind, title, downloadName }: { src: string; kind: "pdf" | "image" | "unknown"; title: string; downloadName: string }) {
  return (
    <div className="space-y-2">
      <div className="flex justify-end gap-2">
        <a href={src} target="_blank" rel="noreferrer" className={GHOST}><ExternalLink className="h-3.5 w-3.5" />Abrir</a>
        <a href={src} download={downloadName} target="_blank" rel="noreferrer" className={GHOST}><Download className="h-3.5 w-3.5" />Baixar</a>
      </div>
      <div className="overflow-hidden rounded-xl border border-stone-200 bg-stone-100">
        {kind === "image" ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={src} alt={title} className="block max-h-[70vh] w-full object-contain p-3" />
        ) : kind === "pdf" ? (
          <iframe src={src} title={title} className="h-[70vh] w-full bg-white" />
        ) : (
          <p className="p-6 text-center text-xs font-bold text-stone-600">Este formato não tem prévia. Use Abrir.</p>
        )}
      </div>
    </div>
  );
}

function ProtectedPreview({ url, getToken, title, downloadName }: { url: string; getToken: () => Promise<string>; title: string; downloadName: string }) {
  const file = useProtectedFile(url, getToken);
  if (file.loading) return <p className="flex items-center gap-2 p-6 text-xs font-bold text-stone-600"><Loader2 className="h-4 w-4 animate-spin" />Abrindo o arquivo...</p>;
  if (file.error) return <p role="alert" className={NOTE.bad}>{file.error}</p>;
  return <FileFrame src={file.src} kind={file.type.startsWith("image/") ? "image" : "pdf"} title={title} downloadName={downloadName} />;
}

function ReadOnlyRows({ rows }: { rows: [string, string][] }) {
  if (!rows.length) return <p className="rounded-xl bg-stone-100 p-3 text-xs font-bold text-stone-600">Este documento não tem dado preenchido para conferir. Confira pelo arquivo.</p>;
  return (
    <dl>
      {rows.map(([label, value]) => (
        <div key={label} className="grid grid-cols-[minmax(0,42%)_minmax(0,1fr)] items-center gap-3 border-b border-l-4 border-b-slate-100 border-l-transparent px-2.5 py-2 hover:border-l-pink-600 hover:bg-pink-50">
          <dt className="text-[13px] text-slate-500">{label}</dt>
          <dd className="text-[13px] font-bold text-slate-900">{value || "em branco"}</dd>
        </div>
      ))}
    </dl>
  );
}

function ReturnForm({ name, busy, onCancel, onConfirm }: { name: string; busy: boolean; onCancel: () => void; onConfirm: (reason: string, personNote: string) => void }) {
  const [reason, setReason] = useState("");
  const [personNote, setPersonNote] = useState("");
  return (
    <div className="space-y-2 rounded-xl border border-rose-200 bg-rose-50 p-3">
      <p className="text-[13px] font-black text-slate-900">O que está errado em “{name}”?</p>
      <div className="flex flex-wrap gap-2">
        {ONBOARDING_REJECTION_REASONS.map(option => (
          <button key={option} type="button" aria-pressed={reason === option} onClick={() => setReason(option)} className={`rounded-full border px-3 py-1 text-[11.5px] font-bold ${reason === option ? "border-rose-600 bg-rose-600 text-white" : "border-stone-300 bg-white text-slate-700"}`}>{option}</button>
        ))}
      </div>
      <textarea rows={2} maxLength={500} value={personNote} onChange={event => setPersonNote(event.target.value)} aria-label="Explicação para a pessoa" placeholder="Explique para a pessoa (opcional)" className="w-full rounded-lg border border-stone-200 bg-white px-3 py-2 text-xs font-semibold text-slate-900" />
      <p className="text-[11.5px] font-semibold text-slate-700">A pessoa recebe o e-mail para reenviar. O processo volta para Dados e ASO e retorna ao Contador depois que você aprovar o novo arquivo.</p>
      <div className="flex justify-end gap-2">
        <button type="button" className={GHOST} onClick={onCancel}>Cancelar</button>
        <button type="button" className={PRIMARY} disabled={!reason || busy} onClick={() => onConfirm(reason, personNote.trim())}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}Devolver e avisar a pessoa</button>
      </div>
    </div>
  );
}

export function AccountantStage(props: Props) {
  const { process, flags, fields, busy, canManage, automaticDocuments, optionalDocuments, selectedIds } = props;
  const workflow = process.accountantWorkflow;
  const registry = workflow?.registryDocument;
  const sent = Boolean(workflow?.email?.sentAt);
  const [tab, setTab] = useState<"check" | "send" | "history">(sent ? "send" : "check");
  const [mode, setMode] = useState<"one" | "package">("one");
  const [view, setView] = useState<"pdf" | "data">("pdf");
  const [selected, setSelected] = useState("form");
  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [returning, setReturning] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState("");
  const [events, setEvents] = useState<{ id: string; type?: string; at?: string }[] | null>(null);
  const [eventsError, setEventsError] = useState("");

  const items: Item[] = [
    { id: "form", name: "Formulário de admissão", kind: "form" },
    { id: "aso", name: "ASO admissional", kind: "aso" },
    ...automaticDocuments.map(document => ({ id: document.id, name: document.label, kind: "auto" as const, document })),
    ...optionalDocuments.map(document => ({ id: document.id, name: document.label, kind: "optional" as const, document })),
  ];
  const current = items.find(item => item.id === selected) ?? items[0];
  const formReady = Boolean(workflow?.latestFormId) && !flags.requiresRegeneration;
  // O pacote junta o ASO e os documentos: exige abrir os dois.
  const canOpenPackage = props.canViewAso && props.canViewDocuments;
  const endpoint = `/api/hr/onboarding/${process.id}`;
  // A versão do formulário entra no endereço para o visor recarregar depois de uma correção.
  const formUrl = `${endpoint}/accountant-workflow?asset=form&v=${workflow?.latestFormId ?? ""}`;
  const packageUrl = `${endpoint}/accountant-workflow?asset=package&ids=${encodeURIComponent(selectedIds.join(","))}&v=${workflow?.latestFormId ?? ""}`;

  useEffect(() => {
    if (tab !== "history") return;
    let cancelled = false;
    void (async () => {
      try {
        const response = await fetch(`${endpoint}/accountant-workflow`, { headers: { Authorization: `Bearer ${await props.getToken()}` } });
        const payload = await readHrJsonResponse<{ events?: { id: string; type?: string; at?: string }[] }>(response, "Falha ao carregar o histórico.");
        if (!cancelled) { setEvents(payload.events ?? []); setEventsError(""); }
      } catch (caught) {
        if (!cancelled) setEventsError(caught instanceof Error ? caught.message : "Falha ao carregar o histórico.");
      }
    })();
    return () => { cancelled = true; };
    // getToken muda a cada render; o histórico depende da aba e do processo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, endpoint, workflow?.updatedAt]);

  const status: [string, "ok" | "warn" | "bad" | "info"] = registry?.status === "approved" ? ["Ficha aprovada", "ok"]
    : flags.sentOutdated ? ["Versão corrigida ainda não enviada", "warn"]
    : registry?.status === "rejected" ? ["Ficha rejeitada", "bad"]
      : registry?.storagePath ? ["Ficha recebida · falta revisar", "warn"]
        : !workflow?.latestFormId ? ["Gere o formulário", "warn"]
          : flags.requiresRegeneration ? ["Versão desatualizada", "warn"]
            : !flags.formValidated ? ["Formulário a conferir", "warn"]
              : !flags.selectionCurrent ? [sent ? "Confirme os documentos para reenviar" : "Monte o pacote", "info"]
                : sent ? [`Enviado em ${dateTime(workflow?.email?.sentAt)}${workflow?.email?.deliveredAt ? " · entregue" : ""}`, "info"]
                  : ["Pronto para enviar", "info"];
  const statusColor = status[1] === "ok" ? "text-emerald-300" : status[1] === "bad" ? "text-rose-300" : status[1] === "info" ? "text-sky-300" : "text-amber-300";
  const statusDot = status[1] === "ok" ? "bg-emerald-400" : status[1] === "bad" ? "bg-rose-500" : status[1] === "info" ? "bg-sky-400" : "bg-amber-400";
  const tabs: [typeof tab, string, string][] = [
    ["check", "Conferir", flags.formValidated ? "✓" : ""],
    ["send", "Enviar e receber", registry?.status === "approved" ? "✓" : registry?.storagePath && registry.status !== "rejected" ? "1" : ""],
    ["history", "Histórico", ""],
  ];

  const openField = (field: AccountantStageField) => {
    fields.forEach(other => other.onReset());
    props.setEditing(true);
    setEditingKey(field.key);
  };
  const closeField = () => {
    fields.forEach(other => other.onReset());
    props.setEditing(false);
    setEditingKey(null);
  };

  const fieldRow = (field: AccountantStageField) => {
    if (props.editing && editingKey === field.key) {
      return (
        <div key={field.key} className="rounded-xl border border-pink-600 bg-pink-50 p-2 sm:col-span-2">
          <label className="block text-[10px] font-black uppercase tracking-wide text-slate-600">{field.label}
            {field.input === "textarea" ? (
              <textarea autoFocus rows={2} value={field.draft} onChange={event => field.onChange(event.target.value)} className={`${INPUT} h-auto py-2`} />
            ) : field.input === "select" ? (
              <select autoFocus value={field.draft} onChange={event => field.onChange(event.target.value)} className={INPUT}>
                <option value="">Confirme o estado civil</option>
                {field.options?.map(option => <option key={option} value={option}>{option}</option>)}
              </select>
            ) : (
              <input autoFocus type={field.input} value={field.draft} onChange={event => field.onChange(event.target.value)} onBlur={field.onBlur} className={INPUT} />
            )}
          </label>
          <p className="mt-1 text-[11px] font-semibold text-slate-600">Você pode salvar um campo por vez. O formulário só é gerado quando todos os campos obrigatórios estão preenchidos.</p>
          {field.hint ? <p className="mt-1 text-[11px] font-bold text-amber-800">{field.hint}</p> : null}
          {props.saveFieldsError ? <p role="status" className={NOTE.warn}>{props.saveFieldsError}</p> : null}
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className={GHOST} disabled={!!busy} onClick={closeField}>Cancelar</button>
            <button type="button" className={PRIMARY} disabled={!!busy || !field.draft.trim() || Boolean(props.saveFieldsError)} onClick={props.onSaveFields}>{busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}Salvar correção</button>
          </div>
        </div>
      );
    }
    const locked = !field.editable || registry?.status === "approved";
    return (
      <button key={field.key} type="button" disabled={locked || !!busy} onClick={() => openField(field)} className="group grid w-full grid-cols-[minmax(0,42%)_minmax(0,1fr)_22px] items-center gap-2 border-b border-l-4 border-b-slate-100 border-l-transparent px-2.5 py-2 text-left enabled:hover:border-l-pink-600 enabled:hover:bg-pink-50 disabled:cursor-default">
        <span className="text-[13px] text-slate-500">{field.label}</span>
        <span className={`text-[13px] font-bold ${field.saved ? "text-slate-900" : "text-rose-600"}`}>{field.saved || "em branco"}</span>
        {locked ? <span /> : <span aria-hidden className="grid h-[22px] w-[22px] place-items-center rounded-full bg-pink-600 text-white opacity-0 group-hover:opacity-100 group-focus-visible:opacity-100"><Pencil className="h-3 w-3" /></span>}
      </button>
    );
  };

  const generateButton = (className: string) => (
    <button type="button" className={className} disabled={!!busy || flags.generationBlockers?.length !== 0 || flags.missingGenerationFields.length > 0} onClick={props.onGenerate}>
      {busy === "generate_form" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}{workflow?.latestFormId ? "Gerar nova versão" : "Gerar formulário"}
    </button>
  );
  const formActions = () => {
    const validated = <span className="rounded-full bg-emerald-100 px-3 py-1 text-[11px] font-black text-emerald-700">Versão validada</span>;
    if (!canManage) return flags.formValidated ? validated : null;
    if (!formReady) return generateButton(PRIMARY);
    return (
      <>
        {generateButton(GHOST)}
        {flags.formValidated ? validated : <button type="button" className={PRIMARY} disabled={!!busy || !flags.salaryReady} onClick={props.onValidate}>{busy === "validate_form" ? "Validando..." : "Validar formulário"}</button>}
      </>
    );
  };

  const formWarnings = (
    <>
      {flags.sentOutdated ? <p className={NOTE.bad}>O contador já recebeu a versão anterior. Valide a nova e envie de novo.</p> : null}
      {flags.requiresRegeneration ? <p className={NOTE.warn}>Os dados mudaram depois da última versão. Gere uma nova versão e valide.</p> : null}
      {flags.missingGenerationFields.length ? <p role="status" className={NOTE.warn}>Confira os campos obrigatórios em Ver dados: {flags.missingGenerationFields.join(", ")}.</p> : null}
      {flags.generationBlockers?.length ? <p role="status" className={NOTE.warn}>Confira as pendências antes de gerar: {flags.generationBlockers.join("; ")}.</p> : null}
      {canManage && !flags.generationBlockers ? <p role="status" className={NOTE.warn}>Atualize os dados da integração para conferir se o formulário pode ser gerado.</p> : null}
      {!flags.salaryReady ? <p className={NOTE.warn}>Falta a remuneração mensal. Ela é preenchida por quem tem acesso a dados sensíveis.</p> : null}
    </>
  );

  const mark = (item: Item) => {
    if (item.kind !== "optional") return <span className="whitespace-nowrap rounded-full bg-emerald-100 px-2.5 py-0.5 text-[11px] font-bold text-emerald-700">vai sempre</span>;
    const approved = item.document?.status === "approved";
    if (!approved) return <span className="whitespace-nowrap rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-bold text-amber-800">sem aprovação</span>;
    return (
      <input type="checkbox" aria-label={`Enviar ${item.name} ao contador`} className="h-4 w-4 accent-pink-600" checked={selectedIds.includes(item.id)}
        disabled={!flags.formValidated || !canManage || !!busy}
        onClick={event => event.stopPropagation()}
        onChange={event => props.setSelectedIds(event.target.checked ? [...new Set([...selectedIds, item.id])] : selectedIds.filter(id => id !== item.id))} />
    );
  };

  const viewer = () => {
    const returnable = current.document && props.canReturnDocuments && !sent && !registry?.storagePath;
    const viewButton = (id: typeof view, label: string) => (
      <button type="button" aria-pressed={view === id} onClick={() => { closeField(); setView(id); }} className={`rounded-lg px-3 py-1.5 text-xs font-black ${view === id ? "bg-white text-slate-900 shadow-xs" : "text-stone-500"}`}>{label}</button>
    );
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h4 className="text-sm font-black text-slate-900">{current.name}</h4>
          <div className="flex gap-1 rounded-xl bg-stone-100 p-1">{viewButton("pdf", "Ver PDF")}{viewButton("data", "Ver dados")}</div>
        </div>
        {current.kind === "form" ? formWarnings : null}
        {view === "pdf" ? (
          current.kind === "form" ? (
            formReady ? <ProtectedPreview url={formUrl} getToken={props.getToken} title={current.name} downloadName="formulario-admissao.pdf" />
              : <p className={NOTE.info}>{workflow?.latestFormId ? "Gere a nova versão para ver o PDF atualizado." : "O PDF aparece aqui depois de gerar o formulário."}</p>
          ) : current.kind === "aso" ? (
            props.canViewAso ? <ProtectedPreview url={`${endpoint}/aso-workflow?asset=aso`} getToken={props.getToken} title={current.name} downloadName="aso" />
              : <p className={NOTE.info}>Você não tem permissão para abrir o ASO.</p>
          ) : current.document?.fileUrl ? (
            <FileFrame src={current.document.fileUrl} kind={onboardingDocumentPreviewKind(current.document)} title={current.name} downloadName={current.name} />
          ) : <p className={NOTE.warn}>Arquivo indisponível.</p>
        ) : current.kind === "form" ? (
          <>
            {registry?.status !== "approved" && fields.some(field => field.editable) ? <p className="text-[11.5px] font-bold text-pink-700">Clique no dado que estiver errado para corrigir.</p> : null}
            <div className="grid gap-x-4 sm:grid-cols-2">{fields.map(fieldRow)}</div>
          </>
        ) : <ReadOnlyRows rows={accountantReadOnlyRows(current, process)} />}
        {current.kind === "form" ? (
          <div className="flex flex-wrap justify-end gap-2">
            {view === "pdf" && registry?.status !== "approved" && fields.some(field => field.editable) ? <button type="button" className={GHOST} onClick={() => setView("data")}>Corrigir dados</button> : null}
            {formActions()}
          </div>
        ) : returnable ? (
          returning === current.id ? (
            <ReturnForm name={current.name} busy={!!busy} onCancel={() => setReturning(null)}
              onConfirm={(reason, personNote) => { void props.onReturnDocument(current.id, reason, personNote).then(done => { if (done) setReturning(null); }); }} />
          ) : <div className="flex justify-end"><button type="button" className={DANGER} onClick={() => setReturning(current.id)}>Este documento está errado</button></div>
        ) : null}
      </div>
    );
  };

  const modeButton = (id: typeof mode, label: string) => (
    <button type="button" aria-pressed={mode === id} onClick={() => { closeField(); setMode(id); }} className={`flex-1 rounded-lg px-2 py-1.5 text-xs font-black ${mode === id ? "bg-white text-slate-900 shadow-xs" : "text-stone-500"}`}>{label}</button>
  );

  const checkTab = (
    <div className="grid items-start gap-3 lg:grid-cols-[320px_minmax(0,1fr)]">
      <div className={`${CARD} space-y-2`}>
        {canOpenPackage ? <div className="flex gap-1 rounded-xl bg-stone-100 p-1">{modeButton("one", "Um por vez")}{modeButton("package", "PDF montado")}</div> : null}
        {items.map(item => (
          <div key={item.id} className={`flex items-center gap-2 rounded-xl border pr-2.5 ${mode === "one" && current.id === item.id ? "border-pink-200 bg-pink-50" : "border-transparent hover:bg-stone-50"}`}>
            <button type="button" aria-current={mode === "one" && current.id === item.id ? "true" : undefined} onClick={() => { closeField(); setReturning(null); setMode("one"); setSelected(item.id); }} className="min-w-0 flex-1 px-2.5 py-2 text-left text-[12.5px] font-bold text-slate-900">{item.name}</button>
            {mark(item)}
          </div>
        ))}
      </div>
      <div className={CARD}>
        {mode === "one" ? viewer() : (
          <div className="space-y-3">
            <h4 className="text-sm font-black text-slate-900">PDF montado</h4>
            <p className="text-xs font-semibold text-slate-600">Junta o formulário, o ASO e os documentos marcados, só para conferência. O contador continua recebendo os arquivos separados.</p>
            {formReady ? <ProtectedPreview url={packageUrl} getToken={props.getToken} title="PDF montado" downloadName="pacote-admissional.pdf" />
                : <p className={NOTE.info}>Gere o formulário atualizado para montar o PDF.</p>}
          </div>
        )}
      </div>
    </div>
  );

  const registryFile = registry?.storagePath ? (
    <div className="space-y-2">
      <p className="text-[13px] font-bold text-slate-900">{registry.fileName}<span className="block text-[11px] font-semibold text-slate-500">{registry.uploadSource === "rh" ? "Anexada pelo RH" : "Recebida da contabilidade"} · {dateTime(registry.uploadedAt)}</span></p>
      {registry.rejectionReason && registry.status === "rejected" ? <p className={NOTE.bad}>Motivo: {registry.rejectionReason}. O contador não é avisado automaticamente.</p> : null}
      <button type="button" className={GHOST} onClick={() => props.onOpenAsset("registry")}>Abrir ficha</button>
    </div>
  ) : null;

  const uploadButton = (label: string) => (
    <label className={`${GHOST} cursor-pointer`}>
      {busy === "upload_registry" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}
      {busy === "upload_registry" ? "Anexando..." : label}
      <input type="file" accept="application/pdf,.pdf" disabled={!!busy} className="sr-only" onChange={event => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) props.onUploadRegistry(file); }} />
    </label>
  );

  const sendTab = (
    <div className="grid items-start gap-3 lg:grid-cols-2">
      <div className={`${CARD} space-y-3`}>
        <p className={KICKER}>Envio ao contador</p>
        {flags.sentOutdated ? <p className={NOTE.bad}>O contador já recebeu a versão anterior. Confirme os documentos e envie de novo.</p> : null}
        <label className="block text-[10px] font-black uppercase tracking-wide text-stone-500">Destinatário
          <input type="email" value={props.email} onChange={event => props.setEmail(event.target.value)} disabled={!flags.selectionCurrent || !!busy} placeholder="E-mail do contador" className={`${INPUT} text-xs disabled:bg-slate-100`} />
        </label>
        {workflow?.suggestedRecipientEmail ? <p className="text-[11px] font-semibold text-slate-500">Contato sugerido pelo cadastro: {workflow.suggestedRecipientDepartment ?? "Setor"} · {workflow.suggestedRecipientCompanyName ?? "Empresa"}.</p> : null}
        {!flags.formValidated ? <p className="rounded-xl bg-stone-100 p-3 text-xs font-bold text-stone-600">Valide o formulário na aba Conferir para liberar o envio.</p> : null}
        <p className="text-xs font-semibold text-slate-600">{2 + automaticDocuments.length + selectedIds.length} arquivos separados: o formulário, o ASO e os documentos que vão sempre ou estão marcados.</p>
        {workflow?.package?.attachmentCount ? <p className="text-[11px] font-semibold text-slate-500">Último pacote: {workflow.package.attachmentCount} anexos.</p> : null}
        {canManage ? (
          <div className="flex flex-wrap justify-end gap-2">
            {!flags.selectionCurrent ? (
              <button type="button" className={PRIMARY} disabled={!!busy || !flags.formValidated} onClick={props.onConfirm}>{busy === "confirm_documents" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}Confirmar documentos</button>
            ) : (
              <button type="button" className={sent ? GHOST : PRIMARY} disabled={!!busy || !props.email || !flags.formValidated} onClick={props.onSend}><Send className="h-3.5 w-3.5" />{busy === "send_email" ? "Enviando..." : sent ? "Reenviar ao contador" : "Enviar ao contador"}</button>
            )}
          </div>
        ) : null}
      </div>
      <div className={`${CARD} space-y-3`}>
        <p className={KICKER}>Ficha de Registro de Empregado</p>
        {sent || registry?.storagePath ? props.tracking : <p className="text-xs font-semibold text-stone-500">O acompanhamento aparece depois do envio.</p>}
        {registryFile}
        {registry?.storagePath && canManage && registry.status !== "approved" ? (
          <div className="space-y-2">
            <textarea rows={2} value={rejecting} onChange={event => setRejecting(event.target.value)} aria-label="Motivo da rejeição" placeholder="Motivo, se for rejeitar" className="w-full rounded-lg border border-stone-200 px-3 py-2 text-xs font-semibold text-slate-900" />
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className={DANGER} disabled={!!busy || rejecting.trim().length < 3} onClick={() => props.onReview("rejected", rejecting.trim())}>Rejeitar ficha</button>
              <button type="button" className={`${BUTTON} bg-emerald-600 text-white`} disabled={!!busy} onClick={() => props.onReview("approved")}>Aprovar ficha</button>
            </div>
          </div>
        ) : null}
        {canManage && registry?.status === "rejected" ? <div className="flex justify-end">{uploadButton("Substituir pelo RH")}</div> : null}
        {canManage && !registry?.storagePath && flags.selectionConfirmed ? (
          <div className="space-y-2">
            <p className={NOTE.info}>Aguardando o contador enviar a ficha pelo link. Se o RH receber por outro canal, pode anexar aqui.</p>
            <div className="flex flex-wrap items-center justify-end gap-2"><span className="text-[11px] font-semibold text-stone-500">PDF de até 15 MB · o anexo conclui esta etapa.</span>{uploadButton("Anexar ficha pelo RH")}</div>
          </div>
        ) : null}
      </div>
    </div>
  );

  // A devolução fica marcada no próprio documento; entra na lista junto com os eventos da etapa.
  const history: { id: string; type?: string; at?: string; detail?: string }[] | null = events && [
    ...events,
    ...(process.documents ?? []).filter(document => document.accountantReturnedAt)
      .map(document => ({ id: `return_${document.id}`, type: "ACCOUNTANT_DOCUMENT_RETURNED", at: document.accountantReturnedAt ?? undefined, detail: document.label })),
  ].sort((a, b) => (b.at ?? "").localeCompare(a.at ?? ""));

  const historyTab = (
    <div className={CARD}>
      <p className={KICKER}>Acontecimentos</p>
      {eventsError ? <p role="alert" className={`${NOTE.bad} mt-2`}>{eventsError}</p> : history === null ? <p className="mt-2 text-xs font-bold text-stone-500">Carregando...</p> : !history.length ? <p className="mt-2 text-xs font-bold text-stone-500">Nada registrado ainda.</p> : (
        <ul className="mt-2 divide-y divide-slate-100">
          {history.map(event => (
            <li key={event.id} className="flex gap-4 py-2 text-[13px]"><span className="w-32 shrink-0 text-xs font-semibold text-slate-500">{dateTime(event.at)}</span><span className="font-semibold text-slate-800">{EVENT_LABELS[event.type ?? ""] ?? "Registro na etapa do contador"}{event.detail ? `: ${event.detail}` : ""}</span></li>
          ))}
        </ul>
      )}
    </div>
  );

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-1 rounded-xl bg-slate-950 p-1.5 text-white">
        <nav className="flex flex-wrap gap-1" aria-label="Etapas do envio para a contabilidade">
          {tabs.map(([id, label, badge]) => (
            <button key={id} type="button" aria-current={tab === id ? "page" : undefined} onClick={() => { closeField(); setTab(id); }} className={`inline-flex h-8 items-center gap-2 rounded-lg px-3 text-[13px] font-bold ${tab === id ? "bg-white/15 text-white" : "text-slate-300 hover:text-white"}`}>{label}{badge ? <span className="text-[11px] font-black text-pink-300">{badge}</span> : null}</button>
          ))}
        </nav>
        <span className="flex-1" />
        <span role="status" className={`inline-flex h-8 items-center gap-2 px-2 text-[12px] font-bold ${statusColor}`}><span className={`h-2 w-2 rounded-full ${statusDot}`} />{status[0]}</span>
      </div>
      {tab === "check" ? checkTab : tab === "send" ? sendTab : historyTab}
    </div>
  );
}
