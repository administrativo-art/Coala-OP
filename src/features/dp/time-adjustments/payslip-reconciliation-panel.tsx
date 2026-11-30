"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { User } from "firebase/auth";
import { ChevronDown } from "lucide-react";
import { Button } from "@/components/ui/button";
import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { StatusPill } from "@/components/ui/status-pill";
import { authenticatedApiRequest, type AuthenticatedApiRequestInit } from "@/lib/authenticated-api-client";
import { saveFile } from "@/features/dp/rep-p/marking-ui";
import { reconciliationRows, type DeclaredReconciliationKind, type PayslipComparison, type ReconciliationKind, type ReconciliationLine, type ReconciliationPreviewInput } from "./payslip-reconciliation";
import type { readPayslipReconciliation, previewPayslipReconciliation } from "./payslip-reconciliation.server";

type State = Awaited<ReturnType<typeof readPayslipReconciliation>>;
type Preview = Awaited<ReturnType<typeof previewPayslipReconciliation>>;
const endpoint = "/api/dp/time-recording/payslip-reconciliation";
const kinds: DeclaredReconciliationKind[] = ["overtime", "discount", "expired_credit", "bank_payroll"];
const label: Record<ReconciliationKind, string> = { overtime: "Horas extras na folha", discount: "Tempo para desconto", expired_credit: "Créditos vencidos para folha", bank_payroll: "Banco encaminhado à folha", break_indemnity: "Intervalo intrajornada não concedido", rest_indemnity: "Descanso de 11h entre jornadas não concedido" };
/** Parcelas indenizatórias: o campo só aparece quando a entrega as traz, e as duas nunca se somam. */
const INDEMNITY_FIELDS = [
  { kind: "break_indemnity", flag: "hasBreakIndemnity", rateLabel: "Percentual do intervalo", minutesLabel: "Minutos do intervalo", missingRate: "Informe o percentual do intervalo não concedido." },
  { kind: "rest_indemnity", flag: "hasRestIndemnity", rateLabel: "Percentual do descanso de 11h", minutesLabel: "Minutos do descanso de 11h", missingRate: "Informe o percentual do descanso de 11h não concedido." },
] as const;
const emptyIndemnities = () => ({ break_indemnity: { absent: false, rate: "", quantity: "" }, rest_indemnity: { absent: false, rate: "", quantity: "" } });
const field = "h-10 w-full rounded-md border border-ds-border bg-ds-surface px-3 text-sm";
const hours = (minutes: number) => `${Math.floor(minutes / 60)}h${minutes % 60 ? String(minutes % 60).padStart(2, "0") : ""}`;
/** Quantidade como se lê no contracheque, com os minutos que o formulário recebe. */
const amount = (minutes: number | null) => minutes === null ? "Não consta" : `${hours(minutes)} (${minutes} min)`;
// A comparação guarda como zero a rubrica declarada ausente: no contracheque não dá para afirmar qual dos dois foi.
const payslipAmount = (minutes: number | null) => minutes === 0 ? "Zero ou não consta" : amount(minutes);
const REASONS = { rate: "Percentual diferente", quantity: "Quantidade diferente", missing: "Rubrica ausente", unexpected: "Rubrica inesperada" } as const;
function Comparison({ value }: { value: PayslipComparison }) {
  return <div className="space-y-3">
    <StatusPill variant={value.status === "match" ? "ok" : "danger"}>{value.status === "match" ? "Quantidades conferidas" : "Divergência no retorno"}</StatusPill>
    <div className="overflow-x-auto"><table className="w-full min-w-[520px] text-sm">
      <thead><tr className="border-b border-ds-divider text-left text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-ds-ink-faint">
        {["Item", "Enviado ao contador", "No contracheque", "Resultado"].map((title) => <th key={title} scope="col" className="py-2 pr-3">{title}</th>)}
      </tr></thead>
      <tbody>{reconciliationRows(value).map((row) => <tr key={row.key} className="border-b border-ds-divider last:border-0">
        <th scope="row" className="py-2 pr-3 text-left font-bold text-ds-ink">{label[row.kind]}{row.ratePercent === null ? "" : ` · ${row.ratePercent.toLocaleString("pt-BR")}%`}</th>
        <td className="py-2 pr-3 font-ds-mono">{amount(row.sent)}</td>
        <td className="py-2 pr-3 font-ds-mono">{payslipAmount(row.payslip)}</td>
        <td className="py-2"><StatusPill variant={row.result === "equal" ? "ok" : "danger"}>{row.result === "equal" ? "Igual" : "Diferente"}</StatusPill>{row.reason ? <span className="block text-xs text-ds-ink-muted">{REASONS[row.reason]}</span> : null}</td>
      </tr>)}</tbody>
    </table></div>
    <p className="text-xs text-ds-ink-muted">Referências do ponto: {value.references.unjustifiedAbsenceDates.length} dias de falta injustificada; {value.references.nightMinutes} minutos noturnos. A conversão dessas referências e a conferência de valores permanecem com o RH e o contador.</p>
  </div>;
}
export function PayslipReconciliationPanel({ firebaseUser, competence, employeeUid, onChanged }: { firebaseUser: User | null; competence: string; employeeUid: string; onChanged?: () => void }) {
  // A mudança de pessoa/competência desmonta todos os dados e operações da consulta anterior.
  return <ReconciliationForm key={`${competence}/${employeeUid}`} {...{ firebaseUser, competence, employeeUid, onChanged }} />;
}
function ReconciliationForm({ firebaseUser, competence, employeeUid, onChanged }: { firebaseUser: User | null; competence: string; employeeUid: string; onChanged?: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const [releaseId, setReleaseId] = useState("");
  const [documentId, setDocumentId] = useState("");
  const [absent, setAbsent] = useState<DeclaredReconciliationKind[]>([]);
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  const [overtime, setOvertime] = useState([{ rate: "", quantity: "" }]);
  const [bankRows, setBankRows] = useState<Record<string, { rate: string; quantity: string }>>({});
  const [indemnities, setIndemnities] = useState(emptyIndemnities);
  const [acknowledged, setAcknowledged] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const requestId = useRef<string | null>(null);
  const active = useRef(true);
  useEffect(() => { active.current = true; return () => { active.current = false; }; }, []);
  const request = useCallback(<T,>(input: string, init?: AuthenticatedApiRequestInit) => authenticatedApiRequest<T>(input, { ...init, getIdToken: () => firebaseUser?.getIdToken() ?? Promise.resolve(null) }), [firebaseUser]);
  const document = state?.documents.find((item) => item.id === documentId);
  const release = state?.releases.find((item) => item.id === releaseId);
  function invalidate() { setPreview(null); setConfirming(false); requestId.current = null; setMessage(""); }
  async function load() {
    setBusy(true); setError(""); invalidate();
    try {
      const result = await request<State>(`${endpoint}?competence=${competence}&employeeUid=${encodeURIComponent(employeeUid)}`);
      if (!active.current) return;
      setState(result);
      setDocumentId(result.documents[0]?.id ?? "");
      const releases = [...result.releases].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
      setReleaseId(result.current && result.current.status !== "stale" ? result.current.releaseId : releases[0]?.id ?? "");
    } catch (cause) { if (active.current) { setState(null); setError(cause instanceof Error ? cause.message : "Não foi possível consultar a conferência."); } }
    finally { if (active.current) setBusy(false); }
  }
  /** Hora do banco paga por faixa: uma parcela para cada linha enviada. Nulo = um total só, sem percentual. */
  function bankParts(kind: DeclaredReconciliationKind) {
    if (kind !== "expired_credit" && kind !== "bank_payroll") return null;
    const rates = release?.bankByRate?.[kind] ?? [];
    return rates.some((rate) => rate !== null) ? rates : null;
  }
  function input(): ReconciliationPreviewInput {
    if (!document || !releaseId || !acknowledged) throw new Error("Selecione a entrega, o documento e confirme a leitura do retorno.");
    const number = (text: string | undefined) => { if (text === undefined || text.trim() === "" || !/^\d+$/.test(text)) throw new Error("Informe os minutos inteiros ou marque que a rubrica não consta."); return Number(text); };
    const lines: ReconciliationLine[] = kinds.flatMap((kind): ReconciliationLine[] => absent.includes(kind) ? [] : kind === "overtime"
      ? overtime.map((row) => { if (!row.rate.trim() || !/^\d+(?:[.,]\d+)?$/.test(row.rate)) throw new Error("Informe o percentual de cada parcela de hora extra."); return { kind, unit: "minutes", quantity: number(row.quantity), ratePercent: Number(row.rate.replace(",", ".")) }; })
      : bankParts(kind) ? bankParts(kind)!.map((sentRate, index) => {
        const row = bankRows[`${kind}:${index}`] ?? { rate: "", quantity: "" };
        const rate = row.rate.trim();
        if (rate ? !/^\d+(?:[.,]\d+)?$/.test(rate) : sentRate !== null) throw new Error("Informe o percentual de cada parcela do banco paga na folha.");
        return { kind, unit: "minutes", quantity: number(row.quantity), ...(rate ? { ratePercent: Number(rate.replace(",", ".")) } : {}) } as ReconciliationLine;
      })
      : [{ kind, unit: "minutes", quantity: number(quantities[kind]) } as ReconciliationLine]);
    for (const { kind, flag, missingRate } of INDEMNITY_FIELDS) {
      const indemnity = indemnities[kind];
      if (!release?.[flag] || indemnity.absent) continue;
      if (!indemnity.rate.trim() || !/^\d+(?:[.,]\d+)?$/.test(indemnity.rate)) throw new Error(missingRate);
      lines.push({ kind, unit: "minutes", quantity: number(indemnity.quantity), ratePercent: Number(indemnity.rate.replace(",", ".")) });
    }
    return { competence, employeeUid, releaseId, documentId: document.id, documentHash: document.sha256, lines, absentKinds: absent, acknowledgment: true };
  }
  async function compare() {
    setBusy(true); setError(""); invalidate();
    try { const result = await request<Preview>(endpoint, { method: "POST", json: { action: "preview", input: input() } }); if (active.current) { setPreview(result); requestId.current = crypto.randomUUID(); } }
    catch (cause) { if (active.current) setError(cause instanceof Error ? cause.message : "Não foi possível comparar o retorno."); }
    finally { if (active.current) setBusy(false); }
  }
  async function submit() {
    if (!state || !preview || !requestId.current) return;
    setBusy(true); setError("");
    try {
      await request(endpoint, { method: "POST", json: { action: "submit", input: { ...input(), expectedVersion: state.version, requestId: requestId.current } } });
      if (!active.current) return;
      const status = preview.comparison.status;
      await load();
      setMessage(status === "match" ? "Conferência registrada. Os eventos deste escopo correspondem à entrega." : "Divergência registrada. Corrija o retorno ou o fechamento antes de enviar para assinatura.");
      onChanged?.();
    } catch (cause) { if (active.current) setError(cause instanceof Error ? cause.message : "Não foi possível registrar a conferência."); }
    finally { if (active.current) setBusy(false); }
  }
  async function download() {
    if (!document) return;
    setBusy(true); setError("");
    try { const blob = await request<Blob>(endpoint, { method: "POST", responseType: "blob", json: { action: "download", input: { competence, employeeUid, documentId, documentHash: document.sha256 } } }); if (active.current) await saveFile(new File([blob], `contracheque-${competence}.pdf`, { type: "application/pdf" })); }
    catch (cause) { if (active.current) setError(cause instanceof Error ? cause.message : "Não foi possível baixar o documento."); }
    finally { if (active.current) setBusy(false); }
  }
  return <section className="space-y-3 border-t border-ds-border pt-3">
    <Button size="sm" variant="ds-secondary" disabled={busy} onClick={() => { setExpanded(!expanded); if (!expanded) void load(); }}>Conferir retorno do contador</Button>
    {expanded ? <div className="space-y-4 rounded-ds-md bg-ds-page p-3">
      <p className="text-sm">Registre as quantidades lidas no contracheque. Esta conferência cobre os eventos de tempo enviados à folha. Salário, tributos e líquido serão conferidos no fluxo financeiro.</p>
      {error ? <p role="alert" className="text-sm text-ds-danger">{error}</p> : null}{message ? <p role="status" className="text-sm">{message}</p> : null}
      {busy ? <p role="status" className="text-sm">Conferindo…</p> : null}
      {state ? <>
        {state.current ? <div className="space-y-2 rounded-ds-md border border-ds-border bg-ds-surface p-3"><p className="text-sm font-bold">Última conferência · {new Date(state.current.createdAt).toLocaleString("pt-BR")}</p>{state.current.status === "stale" ? <p className="text-sm text-ds-danger">A fonte mudou. Registre uma nova conferência.</p> : <Comparison value={state.current.comparison} />}</div> : null}
        {!state.releases.length ? <p className="text-sm">Use primeiro “Liberar ao contador” para esta pessoa.</p> : null}
        {!state.documents.length ? <p className="text-sm">Cadastre o contracheque retornado nos documentos da pessoa, com a competência correta.</p> : null}
        <label className="block space-y-1 text-sm">Entrega enviada ao contador<span className="relative block"><select aria-label="Entrega enviada ao contador" className={`${field} appearance-none pr-9`} disabled={busy} value={releaseId} onChange={(event) => { invalidate(); setIndemnities(emptyIndemnities()); setBankRows({}); setReleaseId(event.target.value); }}><option value="">Selecione a entrega</option>{[...state.releases].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map((release) => <option key={release.id} value={release.id}>{release.employerName} · versão {release.closureVersion} · {new Date(release.createdAt).toLocaleString("pt-BR")}</option>)}</select><ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-3 h-4 w-4" /></span></label>
        <p className="text-sm">Contracheque ativo mais recente: <strong>{document ? `${document.name} · revisão ${document.version}` : "Indisponível"}</strong></p>
        {document ? <Button size="sm" variant="ds-secondary" disabled={busy} onClick={() => void download()}>Baixar contracheque para conferir</Button> : null}
        {release?.launchQuantities ? <p className="text-sm">Nesta entrega, hora extra, hora do banco paga na folha e as parcelas de intervalo ou descanso que houver foram enviadas <strong>com o adicional já incluído</strong>. Informe a quantidade enviada, como 1h30 (90 minutos) para 1h a 50%. Em “Tempo para desconto”, some faltas, atrasos e saldo negativo do banco.</p> : null}
        {kinds.map((kind) => <fieldset key={kind} disabled={busy} className="space-y-2 border-t border-ds-border pt-3"><legend className="pt-3 text-sm font-bold">{label[kind]}</legend>
          <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={absent.includes(kind)} onChange={(event) => { invalidate(); setAbsent(event.target.checked ? [...absent, kind] : absent.filter((item) => item !== kind)); }} />Não consta no retorno</label>
          {!absent.includes(kind) ? kind === "overtime" ? <>{overtime.map((row, index) => <div key={index} className="flex flex-wrap items-end gap-2"><label className="min-w-0 flex-1 text-sm">Percentual da parcela {index + 1}<input aria-label={`Percentual da parcela ${index + 1}`} className={field} inputMode="decimal" value={row.rate} onChange={(event) => { invalidate(); setOvertime(overtime.map((item, position) => position === index ? { ...item, rate: event.target.value } : item)); }} /></label><label className="min-w-0 flex-1 text-sm">Minutos da parcela {index + 1}<input aria-label={`Minutos da parcela ${index + 1}`} className={field} inputMode="numeric" value={row.quantity} onChange={(event) => { invalidate(); setOvertime(overtime.map((item, position) => position === index ? { ...item, quantity: event.target.value } : item)); }} /></label>{overtime.length > 1 ? <Button size="sm" variant="ds-secondary" onClick={() => { invalidate(); setOvertime(overtime.filter((_, position) => position !== index)); }}>Remover parcela {index + 1}</Button> : null}</div>)}<Button size="sm" variant="ds-secondary" disabled={overtime.length >= 50} onClick={() => { invalidate(); setOvertime([...overtime, { rate: "", quantity: "" }]); }}>Adicionar parcela</Button></> : bankParts(kind) ? <>{bankParts(kind)!.map((_, index) => {
            const key = `${kind}:${index}`;
            const row = bankRows[key] ?? { rate: "", quantity: "" };
            const change = (patch: Partial<typeof row>) => { invalidate(); setBankRows({ ...bankRows, [key]: { ...row, ...patch } }); };
            return <div key={key} className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 text-sm">Percentual · {label[kind]} {index + 1}<input aria-label={`Percentual · ${label[kind]} ${index + 1}`} className={field} inputMode="decimal" value={row.rate} onChange={(event) => change({ rate: event.target.value })} /></label>
              <label className="min-w-0 flex-1 text-sm">Minutos · {label[kind]} {index + 1}<input aria-label={`Minutos · ${label[kind]} ${index + 1}`} className={field} inputMode="numeric" value={row.quantity} onChange={(event) => change({ quantity: event.target.value })} /></label>
            </div>;
          })}{bankParts(kind)!.includes(null) ? <p className="text-xs text-ds-ink-muted">Uma das parcelas foi enviada sem faixa de origem: nela, deixe o percentual vazio.</p> : null}</> : <label className="block text-sm">Minutos · {label[kind]}<input aria-label={`Minutos · ${label[kind]}`} className={field} inputMode="numeric" value={quantities[kind] ?? ""} onChange={(event) => { invalidate(); setQuantities({ ...quantities, [kind]: event.target.value }); }} /></label> : null}
        </fieldset>)}
        {INDEMNITY_FIELDS.filter(({ flag }) => release?.[flag]).map(({ kind, rateLabel, minutesLabel }) => {
          const indemnity = indemnities[kind];
          const change = (patch: Partial<typeof indemnity>) => { invalidate(); setIndemnities({ ...indemnities, [kind]: { ...indemnity, ...patch } }); };
          return <fieldset key={kind} disabled={busy} className="space-y-2 border-t border-ds-border pt-3"><legend className="pt-3 text-sm font-bold">{label[kind]}</legend>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={indemnity.absent} onChange={(event) => change({ absent: event.target.checked })} />Não consta no retorno</label>
            {!indemnity.absent ? <div className="flex flex-wrap items-end gap-2">
              <label className="min-w-0 flex-1 text-sm">{rateLabel}<input aria-label={rateLabel} className={field} inputMode="decimal" value={indemnity.rate} onChange={(event) => change({ rate: event.target.value })} /></label>
              <label className="min-w-0 flex-1 text-sm">{minutesLabel}<input aria-label={minutesLabel} className={field} inputMode="numeric" value={indemnity.quantity} onChange={(event) => change({ quantity: event.target.value })} /></label>
            </div> : null}
          </fieldset>;
        })}
        <p className="text-xs text-ds-ink-muted">Exemplo: 8h = 480 minutos; 6h30 = 390 minutos. Se o documento não discrimina uma quantidade necessária, solicite o detalhamento ao contador.</p>
        <label className="flex items-start gap-2 text-sm"><input type="checkbox" className="mt-1" checked={acknowledged} disabled={busy} onChange={(event) => { invalidate(); setAcknowledged(event.target.checked); }} />Li o documento selecionado e informei todas as parcelas pedidas acima, incluindo as que não constam.</label>
        <Button size="sm" variant="ds-secondary" disabled={busy || !document || !releaseId || !acknowledged} onClick={() => void compare()}>Comparar retorno</Button>
        {preview ? <div className="space-y-3 rounded-ds-md border border-ds-border bg-ds-surface p-3"><Comparison value={preview.comparison} />{!confirming ? <Button size="sm" variant="primary-modal" disabled={busy} onClick={() => setConfirming(true)}>Registrar conferência</Button> : <InlineConfirm message="Registrar esta conferência e preservar a anterior no histórico? Divergências continuam bloqueando novos envios para assinatura." confirmLabel="Registrar" loadingLabel="Registrando…" loading={busy} onConfirm={() => void submit()} onCancel={() => setConfirming(false)} />}</div> : null}
        <Button size="sm" variant="ds-secondary" disabled={busy} onClick={() => void load()}>Atualizar documentos e entregas</Button>
      </> : null}
    </div> : null}
  </section>;
}
