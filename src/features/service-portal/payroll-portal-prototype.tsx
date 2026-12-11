"use client";

/**
 * Prévia local com dados fictícios e estado em memória.
 * Não consulta APIs, não lê bytes de arquivos e não altera o portal autenticado.
 */
import { useRef, useState } from "react";
import { ArrowDownAZ, ArrowUpAZ, Check, ChevronDown, ChevronRight, FileText, MessageSquare, Paperclip, Reply, Search, X } from "lucide-react";
import { LiftRow } from "@/components/patterns/lift-row";
import { PanelField, PanelSection, SidePanel } from "@/components/patterns/side-panel";
import { Button } from "@/components/ui/button";
import { StatusPill, type StatusPillVariant } from "@/components/ui/status-pill";
import { PayrollDisclosure } from "@/features/dp/payroll-cycle/payroll-cards";
import type { PrintedLine } from "@/features/dp/payroll-cycle/payroll-printed-values";
import { PayrollStatementPersonPanel } from "@/features/dp/payroll-cycle/payroll-statement-person-panel";
import { sortByTitle } from "@/lib/sort-by-title";
import { cn } from "@/lib/utils";
import { RUBRIC_NATURES, type RubricNature } from "./payroll-rubrics";

type Scenario = "ajuste_solicitado" | "aguardando_extrato" | "recibos_solicitados";
type FileKind = "extrato" | "recibos";
type Unit = "minutes" | "days" | "cents";
type FileStatus = "em_conferencia" | "conferido" | "substituido" | "ajuste_solicitado";
type DemoFile = { id: string; kind: FileKind; version: number; name: string; size: number; sentAt: string; author: string; status: FileStatus; note?: string };
type Message = { id: string; personId: string | null; findingId?: string; replyToId?: string; side: "rh" | "contabilidade"; sentAt: string; text: string; fileId?: string };
type CaseState = { files: DemoFile[]; messages: Message[] };
type Closure = { id: string; companyId: string; competence: string; releasedAt: string; scenario: Scenario };
type Evidence = { day: number; label: string; detail: string };
type Entry = { id: string; code: string; label: string; nature: RubricNature | null; unit: Unit; coala: number; statement: number; dates: number[]; instruction: string; equivalentMinutes?: number };
type Finding = { id: string; entryId: string; title: string; reason: string; request: string; evidence: Evidence[] };
type Person = { id: string; name: string; registration: string; role: string; unit: string; admission: string; salary: number; scheduledDays: number; workedDays: number; absences: number; nightMinutes: number; bankMinutes: number; entries: Entry[]; findings: Finding[] };
type Panel = { type: "source"; finding: Finding } | { type: "point" } | { type: "summary" } | { type: "file"; fileId: string } | { type: "attach"; kind: FileKind } | { type: "history" };
type PersonFilter = "all" | "pending" | "checked";

const OFFICE = "Escritório Exemplo Contábil";
const ACCOUNTANT = "Contadora Fictícia";
const HR = "Equipe de RH · demonstração";
const MAX_BYTES = 20 * 1024 * 1024;
const MAX_COMMENT = 2000;
const card = "min-w-0 rounded-ds-card border border-ds-border bg-ds-surface";
const kicker = "text-[10.5px] font-extrabold uppercase tracking-[0.12em] text-ds-ink-faint";
const COMPANIES = [
  { id: "aurora", name: "Regional Aurora · fictícia" },
  { id: "horizonte", name: "Regional Horizonte · fictícia" },
];
const DEMO_CLOSURES: Closure[] = [
  { id: "aurora-2026-11", companyId: "aurora", competence: "2026-11", releasedAt: "2026-12-03T09:15:00-03:00", scenario: "ajuste_solicitado" },
  { id: "aurora-2026-10", companyId: "aurora", competence: "2026-10", releasedAt: "2026-11-04T10:00:00-03:00", scenario: "recibos_solicitados" },
  { id: "horizonte-2026-11", companyId: "horizonte", competence: "2026-11", releasedAt: "2026-12-02T14:30:00-03:00", scenario: "aguardando_extrato" },
];
const SCENARIOS: Record<Scenario, string> = {
  ajuste_solicitado: "Divergências por colaborador",
  aguardando_extrato: "Dados prontos para lançar",
  recibos_solicitados: "Conferência concluída · recibos",
};
const KIND_LABEL: Record<FileKind, string> = { extrato: "Extrato da folha", recibos: "Recibos de pagamento" };
const FILE_STATUS: Record<FileStatus, { label: string; variant: StatusPillVariant }> = {
  em_conferencia: { label: "Em conferência pelo RH", variant: "info" },
  conferido: { label: "Conferido pelo RH", variant: "ok" },
  substituido: { label: "Versão anterior", variant: "neutral" },
  ajuste_solicitado: { label: "Ajuste solicitado", variant: "warn" },
};
const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const civilDate = (value: string) => value.split("-").reverse().join("/");
const dayDate = (month: string, day: number) => civilDate(month + "-" + String(day).padStart(2, "0"));
const dateTime = (value: string) => new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit", timeZone: "America/Belem" }).format(new Date(value));
const monthLabel = (value: string) => {
  const text = new Intl.DateTimeFormat("pt-BR", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(value + "-15T12:00:00Z"));
  return text.charAt(0).toUpperCase() + text.slice(1);
};
function quantity(value: number, unit: Unit, signed = false) {
  const absolute = Math.abs(value);
  const result = unit === "cents" ? money(absolute) : unit === "days"
    ? absolute.toLocaleString("pt-BR") + (absolute === 1 ? " dia" : " dias")
    : Math.floor(absolute / 60) + "h" + String(absolute % 60).padStart(2, "0");
  return (value < 0 ? "−" : signed && value > 0 ? "+" : "") + result;
}
const fileSize = (bytes: number) => bytes >= 1024 * 1024
  ? (bytes / (1024 * 1024)).toLocaleString("pt-BR", { maximumFractionDigits: 1 }) + " MB"
  : Math.max(1, Math.round(bytes / 1024)).toLocaleString("pt-BR") + " KB";

function demoPeople(scenario: Scenario, competence: string): Person[] {
  const salary = (value: number): Entry => ({ id: "salario", code: "DEM-SAL", label: "Salário contratual", nature: null, unit: "cents", coala: value, statement: value, dates: [], instruction: "Valor de cadastro demonstrativo. Esta prévia não calcula tributos ou descontos." });
  const extra = (id: string, rate: number, minutes: number, statement: number, dates: number[]): Entry => ({
    id, code: "DEM-HE" + rate, label: "Horas extras " + rate + "%", nature: "1003", unit: "minutes", coala: minutes, statement, dates,
    equivalentMinutes: Math.ceil(minutes * (100 + rate) / 100),
    instruction: "A comparação usa horas apuradas. Se a rubrica aplicar " + rate + "%, use essas horas. A quantidade equivalente já inclui o adicional e só serve para rubrica sem novo acréscimo. Não aplique duas vezes.",
  });
  const absence = (days: number, statement: number, dates: number[]): Entry => ({ id: "faltas", code: "DEM-FALTA", label: "Faltas sem abono", nature: "9207", unit: "days", coala: days, statement, dates, instruction: "Dias com efeito de desconto na folha. Não inclui reflexos ou informação médica." });
  const people: Person[] = [
    {
      id: "ana-demo", name: "Ana Exemplo", registration: "DEMO-001", role: "Operadora", unit: "Unidade Centro · exemplo",
      admission: "2025-02-10", salary: 185000, scheduledDays: 22, workedDays: 22, absences: 0, nightMinutes: 90, bankMinutes: 60,
      entries: [salary(185000), extra("he50", 50, 630, 480, [12, 21]), extra("he100", 100, 120, 120, [23]), { id: "noturno", code: "DEM-NOT", label: "Adicional noturno · tempo de relógio", nature: "1205", unit: "minutes", coala: 90, statement: 90, dates: [6, 14], instruction: "Referência de tempo de relógio, antes de eventual hora reduzida. Use a base e a conversão previstas na rubrica; esta prévia não calcula o adicional." }, absence(0, 0, [])],
      findings: [{
        id: "ana-he50", entryId: "he50", title: "Horas extras 50% incompletas",
        reason: "Dois ajustes de ponto aprovados pelo RH após a primeira remessa não foram considerados no extrato.",
        request: "Corrigir a referência da DEM-HE50 de 8h00 para 10h30 e anexar o extrato corrigido. O adicional de 50% deve ser aplicado uma única vez.",
        evidence: [
          { day: 12, label: "Ajuste de ponto aprovado", detail: "A conferência incorporou mais 1h30 de horas extras ao fechamento." },
          { day: 21, label: "Horas extras aprovadas para a folha", detail: "Mais 1h00 aprovada pelo RH. Somada à outra correção, a diferença é de 2h30." },
        ],
      }],
    },
    {
      id: "bruno-demo", name: "Bruno Exemplo", registration: "DEMO-002", role: "Atendente", unit: "Unidade Centro · exemplo",
      admission: "2024-08-05", salary: 185000, scheduledDays: 22, workedDays: 21, absences: 1, nightMinutes: 0, bankMinutes: -30,
      entries: [salary(185000), extra("he50", 50, 120, 120, [8]), absence(1, 2, [5])],
      findings: [{
        id: "bruno-falta", entryId: "faltas", title: "Uma falta foi descontada a mais",
        reason: "A ocorrência de " + dayDate(competence, 19) + " foi regularizada pelo RH e não deve gerar desconto. Só uma falta sem abono permanece na competência.",
        request: "Manter 1 dia na rubrica DEM-FALTA e retirar o desconto da ocorrência regularizada. Enviar o extrato para nova conferência.",
        evidence: [
          { day: 5, label: "Falta sem abono", detail: "Permanece com efeito de desconto de 1 dia na folha." },
          { day: 19, label: "Ocorrência regularizada pelo RH", detail: "Sem desconto na folha. O motivo pessoal e os documentos da ocorrência não são compartilhados." },
        ],
      }],
    },
    {
      id: "carla-demo", name: "Carla Exemplo", registration: "DEMO-003", role: "Líder de unidade", unit: "Unidade Centro · exemplo",
      admission: "2023-06-15", salary: 230000, scheduledDays: 22, workedDays: 22, absences: 0, nightMinutes: 0, bankMinutes: 0,
      entries: [salary(230000), extra("he100", 100, 60, 60, [15]), { id: "premio", code: "DEM-PREM", label: "Prêmio informado pelo RH", nature: null, unit: "cents", coala: 35000, statement: 35000, dates: [], instruction: "Premiação fictícia informada na remessa. A prévia não realiza apuração de metas ou enquadramento fiscal." }, absence(0, 0, [])],
      findings: [],
    },
  ];
  return scenario === "recibos_solicitados"
    ? people.map((person) => ({ ...person, entries: person.entries.map((entry) => ({ ...entry, statement: entry.coala })), findings: [] }))
    : people;
}

function seedCase(closure: Closure, scenario: Scenario, people: Person[]): CaseState {
  const after = (hours: number) => new Date(Date.parse(closure.releasedAt) + hours * 3_600_000).toISOString();
  const files: DemoFile[] = scenario === "aguardando_extrato" ? [] : [
    { id: "extrato-1", kind: "extrato", version: 1, name: "extrato-demonstracao-" + closure.competence + ".pdf", size: 248000, sentAt: after(24), author: ACCOUNTANT, status: scenario === "recibos_solicitados" ? "substituido" : "ajuste_solicitado" },
  ];
  if (scenario === "recibos_solicitados") files.push({ ...files[0], id: "extrato-2", version: 2, name: "extrato-demonstracao-corrigido.pdf", status: "conferido", sentAt: after(48) });
  const messages: Message[] = people.flatMap((person) => person.findings.length && scenario !== "aguardando_extrato"
    ? person.findings.flatMap((finding) => [
      { id: "rh-" + finding.id, personId: person.id, findingId: finding.id, side: "rh" as const, sentAt: after(30), text: finding.reason },
      { id: "rh-pedido-" + finding.id, personId: person.id, findingId: finding.id, side: "rh" as const, sentAt: after(30.1), text: "Ajuste solicitado: " + finding.request },
    ])
    : [{ id: "rh-" + person.id, personId: person.id, side: "rh" as const, sentAt: after(30), text: scenario === "aguardando_extrato" ? "Dados do fechamento disponíveis para lançar. Envie o extrato para o RH conferir as referências desta pessoa." : "Referências desta pessoa conferidas pelo RH no extrato de demonstração." }]);
  return { files, messages };
}

/** Documento fictício já transcrito. Estes valores fixos não são um cálculo de folha. */
function demoPrinted(person: Person, corrected: boolean) {
  const fixture = person.id === "ana-demo"
    ? { amounts: { salario: 185000, he50: corrected ? 21000 : 16000, he100: 4000, noturno: 2000, faltas: 0 } as Record<string, number>, inss: 15000, irrf: 2000, gross: corrected ? 212000 : 207000, deductions: 17000, net: corrected ? 195000 : 190000, base: corrected ? 212000 : 207000 }
    : person.id === "bruno-demo"
      ? { amounts: { salario: 185000, he50: 2500, faltas: corrected ? 6000 : 12000 } as Record<string, number>, inss: 14000, irrf: 0, gross: 187500, deductions: corrected ? 20000 : 26000, net: corrected ? 167500 : 161500, base: 187500 }
      : { amounts: { salario: 230000, he100: 3000, premio: 35000, faltas: 0 } as Record<string, number>, inss: 20000, irrf: 7000, gross: 268000, deductions: 27000, net: 241000, base: 268000 };
  const lines: PrintedLine[] = person.entries.map((entry) => ({
    code: entry.code, description: entry.label, side: entry.id === "faltas" ? "deduction" : "earning",
    reference: entry.unit === "cents" ? entry.id === "salario" ? "Mensal" : "Informado" : quantity(entry.statement, entry.unit),
    amountCents: fixture.amounts[entry.id] ?? null,
  }));
  lines.push({ code: "DEM-INSS", description: "INSS · exemplo", side: "deduction", reference: "Demonstrativo", amountCents: fixture.inss });
  if (fixture.irrf) lines.push({ code: "DEM-IRRF", description: "IRRF · exemplo", side: "deduction", reference: "Demonstrativo", amountCents: fixture.irrf });
  return { registration: person.registration, employerCnpj: "00.000.000/0000-00 · fictício", lines, totals: [{ label: "Proventos", amountCents: fixture.gross }, { label: "Descontos", amountCents: fixture.deductions }, { label: "Líquido", amountCents: fixture.net }], bases: [{ label: "Base INSS · exemplo", amountCents: fixture.base }, { label: "Base FGTS · exemplo", amountCents: fixture.base }] };
}

function Select({ label, value, onChange, children, dark = false }: { label: string; value: string; onChange: (value: string) => void; children: React.ReactNode; dark?: boolean }) {
  return <label className={cn("block min-w-0 space-y-1 text-xs font-bold", dark ? "text-ds-on-dark-muted" : "text-ds-ink-2")}>
    <span>{label}</span><span className="relative block">
      <select value={value} onChange={(event) => onChange(event.target.value)} className="h-10 w-full min-w-0 appearance-none truncate rounded-ds-btn border border-ds-border-input bg-ds-surface pl-3 pr-9 text-[13px] font-semibold text-ds-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ds-accent-ink">{children}</select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-3 h-4 w-4 text-ds-ink-muted" />
    </span>
  </label>;
}

export default function PayrollPortalPrototype() {
  const [closureId, setClosureId] = useState(DEMO_CLOSURES[0].id);
  const [scenarios, setScenarios] = useState<Record<string, Scenario>>({});
  const [cases, setCases] = useState<Record<string, CaseState>>({});
  const closure = DEMO_CLOSURES.find((item) => item.id === closureId) ?? DEMO_CLOSURES[0];
  const scenario = scenarios[closure.id] ?? closure.scenario;
  const people = demoPeople(scenario, closure.competence);
  const caseKey = closure.id + ":" + scenario;
  const state = cases[caseKey] ?? seedCase(closure, scenario, people);
  return <main className="min-h-screen bg-ds-page px-3 py-4 font-ds text-ds-ink sm:px-6 lg:px-7">
    <div className="mx-auto max-w-[1540px] space-y-4">
      <aside aria-label="Controles da prévia" className="flex flex-wrap items-center justify-between gap-3 rounded-ds-md border border-dashed border-ds-alert-border bg-ds-alert-bg px-4 py-3 text-ds-alert-ink">
        <div className="text-xs"><p className="font-extrabold">Prévia com dados fictícios</p><p>Comentários e anexos ficam só nesta tela e somem ao recarregar.</p></div>
        <div className="w-full sm:w-[255px]"><Select label="Cenário da prévia" value={scenario} onChange={(value) => setScenarios((current) => ({ ...current, [closure.id]: value as Scenario }))}>{Object.entries(SCENARIOS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}</Select></div>
      </aside>
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><p className="text-xs text-ds-ink-muted">Coala · Contabilidade</p><h1 className="mt-0.5 text-2xl font-extrabold tracking-tight">Portal do Contador</h1></div>
        <div className="text-xs sm:text-right"><p className="font-bold">{OFFICE}</p><p className="text-ds-ink-muted">{ACCOUNTANT} · acesso à contabilidade</p></div>
      </header>
      <section aria-label="Fechamento selecionado" className="grid items-center gap-3 rounded-ds-card bg-ds-dark px-4 py-3 text-ds-on-dark sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <Select label="Regional" value={closure.companyId} dark onChange={(value) => setClosureId(DEMO_CLOSURES.find((item) => item.companyId === value)?.id ?? closure.id)}>{COMPANIES.map((company) => <option key={company.id} value={company.id}>{company.name}</option>)}</Select>
        <Select label="Competência" value={closure.id} dark onChange={setClosureId}>{DEMO_CLOSURES.filter((item) => item.companyId === closure.companyId).map((item) => <option key={item.id} value={item.id}>{monthLabel(item.competence)}</option>)}</Select>
        <div className="text-xs sm:px-3"><p className="font-bold">{people.length} colaboradores</p><p className="text-ds-on-dark-muted">Fechamento do ponto · versão 2</p></div>
      </section>
      <Workspace key={caseKey} closure={closure} scenario={scenario} people={people} state={state} onChange={(next) => setCases((current) => ({ ...current, [caseKey]: next }))} />
    </div>
  </main>;
}

function employeeStatus(person: Person, hasStatement: boolean, awaitingAnalysis: boolean): { label: string; variant: StatusPillVariant } {
  if (!hasStatement) return { label: "Para lançar", variant: "neutral" };
  if (awaitingAnalysis) return { label: "Nova versão com o RH", variant: "info" };
  if (!person.findings.length) return { label: "Conferido pelo RH", variant: "ok" };
  return { label: "Ajuste solicitado", variant: "warn" };
}

function Workspace({ closure, scenario, people, state, onChange }: { closure: Closure; scenario: Scenario; people: Person[]; state: CaseState; onChange: (state: CaseState) => void }) {
  const [panel, setPanel] = useState<Panel | null>(null);
  const [fileNotice, setFileNotice] = useState("");
  const [selectedId, setSelectedId] = useState(people.find((person) => person.findings.length)?.id ?? people[0].id);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<PersonFilter>("all");
  const [reverse, setReverse] = useState(false);
  const hasStatement = state.files.some((file) => file.kind === "extrato");
  const analysisVersion = scenario === "aguardando_extrato" ? 0 : scenario === "recibos_solicitados" ? 2 : 1;
  const hasAnalysis = analysisVersion > 0;
  const latestStatementVersion = Math.max(0, ...state.files.filter((file) => file.kind === "extrato").map((file) => file.version));
  const awaitingAnalysis = latestStatementVersion > analysisVersion;
  const findingCount = hasAnalysis ? people.reduce((total, person) => total + person.findings.length, 0) : 0;
  const filtered = sortByTitle(people.filter((person) => (person.name + " " + person.registration).toLocaleLowerCase("pt-BR").includes(query.trim().toLocaleLowerCase("pt-BR")))
    .filter((person) => filter === "all" || (filter === "pending" ? hasAnalysis && person.findings.length > 0 : hasAnalysis && person.findings.length === 0)), (item) => item.name, reverse ? "desc" : "asc");
  const person = filtered.find((item) => item.id === selectedId) ?? filtered[0];
  const company = COMPANIES.find((item) => item.id === closure.companyId)?.name ?? "";
  const receiptsOpen = scenario === "recibos_solicitados";
  const file = panel?.type === "file" ? state.files.find((item) => item.id === panel.fileId) : undefined;
  function choosePerson(id: string) { setPanel(null); setSelectedId(id); }
  function attach(kind: FileKind, picked: { name: string; size: number }, note: string) {
    const version = Math.max(0, ...state.files.filter((item) => item.kind === kind).map((item) => item.version)) + 1;
    const nextFile: DemoFile = { id: kind + "-" + version, kind, version, name: picked.name, size: picked.size, sentAt: new Date().toISOString(), author: ACCOUNTANT, status: "em_conferencia", note: note || undefined };
    onChange({ ...state, files: [...state.files.map((item) => item.kind === kind ? { ...item, status: "substituido" as const } : item), nextFile] });
    setPanel(null); setFileNotice("Arquivo de demonstração registrado na competência. A conferência continua com o RH; não houve envio.");
  }
  return <div className="space-y-4">
    <section aria-label="Revisão dos documentos" className={cn(card, "flex flex-wrap items-center justify-between gap-3 px-4 py-3")}>
      <div><h2 className="text-sm font-extrabold">{receiptsOpen ? "Revisão dos recibos" : "Revisão do extrato"}</h2><p className="mt-1 text-xs text-ds-ink-muted">{receiptsOpen ? "Extrato aprovado pelo RH. Envie os recibos para a próxima conferência." : "Após a aprovação do extrato pelo RH, segue a revisão dos recibos."}</p></div>
      <div className="flex flex-wrap gap-2"><Button variant="ds-secondary" onClick={() => setPanel({ type: "history" })}>Arquivos e versões</Button><Button variant="primary-modal" onClick={() => setPanel({ type: "attach", kind: receiptsOpen ? "recibos" : "extrato" })}><Paperclip aria-hidden className="h-4 w-4" />{receiptsOpen ? "Anexar recibos" : "Anexar novo extrato"}</Button></div>
    </section>
    {fileNotice ? <p role="status" className="rounded-ds-md bg-ds-info-bg px-4 py-3 text-sm text-ds-info">{fileNotice}</p> : null}
    <div className="grid items-start gap-4 lg:grid-cols-[255px_minmax(0,1fr)]">
    <aside aria-label="Colaboradores da competência" className={cn(card, "lg:sticky lg:top-4")}>
      <div className="space-y-3 rounded-t-ds-card bg-ds-dark p-4 text-ds-on-dark">
        <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-extrabold">Colaboradores <span className="text-ds-on-dark-muted">· {people.length}</span></h2>
          <button type="button" className="hidden rounded-ds-sm p-1.5 hover:bg-ds-dark-hover lg:block" aria-label={reverse ? "Ordenar colaboradores A–Z" : "Ordenar colaboradores Z–A"} onClick={() => setReverse(!reverse)}>{reverse ? <ArrowUpAZ aria-hidden className="h-4 w-4" /> : <ArrowDownAZ aria-hidden className="h-4 w-4" />}</button>
        </div>
        <p className="text-xs text-ds-on-dark-muted">{hasAnalysis ? findingCount + (findingCount === 1 ? " divergência apontada pelo RH" : " divergências apontadas pelo RH") : hasStatement ? "Extrato aguardando conferência do RH" : "Dados disponíveis para lançamento"}</p>
        <label className="relative hidden lg:block"><span className="sr-only">Buscar colaborador</span><Search aria-hidden className="absolute left-3 top-3 h-4 w-4 text-ds-on-dark-muted" /><input aria-label="Buscar colaborador" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Nome ou matrícula" className="h-10 w-full rounded-ds-btn border border-ds-on-dark-sub bg-ds-dark-hover pl-9 pr-3 text-[13px] text-ds-on-dark placeholder:text-ds-on-dark-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ds-accent" /></label>
        <div className="hidden grid-cols-3 gap-1 lg:grid" role="group" aria-label="Filtrar colaboradores">{([["all", "Todos"], ["pending", "Divergências"], ["checked", "Conferidos"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => setFilter(value)} className={cn("min-h-9 rounded-ds-sm px-1 text-[10.5px] font-bold focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ds-accent", filter === value ? "bg-ds-surface text-ds-ink" : "text-ds-on-dark-muted hover:bg-ds-dark-hover")}>{label}</button>)}</div>
        <div className="lg:hidden"><Select label="Colaborador" value={person?.id ?? ""} dark onChange={choosePerson}>{people.map((item) => <option key={item.id} value={item.id}>{item.name} · {hasAnalysis && item.findings.length ? item.findings.length + " divergência" : item.registration}</option>)}</Select></div>
      </div>
      <nav aria-label="Escolher colaborador" className="hidden divide-y divide-ds-divider lg:block">
        {filtered.map((item) => {
          const status = employeeStatus(item, hasStatement, awaitingAnalysis);
          return <button key={item.id} type="button" aria-current={person?.id === item.id ? "true" : undefined} aria-label={item.name + (hasAnalysis && item.findings.length ? " · " + item.findings.length + " divergência" : " · " + item.registration)} onClick={() => choosePerson(item.id)} className={cn("flex w-full items-start gap-3 px-4 py-4 text-left transition-colors focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ds-accent-ink", person?.id === item.id ? "bg-ds-accent-row shadow-[inset_3px_0_0_var(--ds-accent)]" : "hover:bg-ds-muted")}>
            <span aria-hidden className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-ds-neutral-bg text-xs font-extrabold text-ds-neutral">{item.name.split(" ").map((part) => part[0]).slice(0, 2).join("")}</span>
            <span className="min-w-0 flex-1"><span className="block text-[13px] font-extrabold">{item.name}</span><span className="block text-xs text-ds-ink-muted">{item.registration}</span><StatusPill variant={status.variant} className="mt-2">{status.label}</StatusPill>{hasAnalysis && item.findings.length > 0 ? <span className="mt-1 block text-[11px] font-semibold text-ds-warn">{item.findings.length} {item.findings.length === 1 ? "divergência" : "divergências"}</span> : null}</span>
          </button>;
        })}
        {!filtered.length ? <p className="p-4 text-[13px] text-ds-ink-muted">Nenhum colaborador corresponde aos filtros.</p> : null}
      </nav>
    </aside>
    {person ? <PersonWorkspace key={person.id} person={person} closure={closure} company={company} scenario={scenario} state={state} onChange={onChange} panel={panel} setPanel={setPanel} hasStatement={hasStatement} analysisVersion={analysisVersion} awaitingAnalysis={awaitingAnalysis} /> : <div className={cn(card, "p-6 text-sm text-ds-ink-muted")}>Nenhum resultado. Ajuste a busca ou os filtros de colaboradores.</div>}
    </div>

    <SidePanel open={panel?.type === "history"} onOpenChange={(open) => { if (!open) setPanel(null); }} kicker="Arquivos da competência" title="Arquivos e versões" subtitle={company + " · " + monthLabel(closure.competence)}>
      <p className="text-sm text-ds-ink-muted">Histórico da regional inteira. Anexar um arquivo preserva as versões anteriores e não conclui a conferência.</p>
      {(["extrato", "recibos"] as const).map((kind) => <PanelSection key={kind} title={KIND_LABEL[kind]}>{state.files.filter((item) => item.kind === kind).slice().reverse().map((item) => <LiftRow key={item.id} onClick={() => setPanel({ type: "file", fileId: item.id })} className="flex items-start gap-2"><FileText aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ds-ink-muted" /><div className="min-w-0 flex-1"><p className="break-all text-xs font-extrabold">{item.name}</p><p className="mt-1 text-[11px] text-ds-ink-muted">Versão {item.version} · {dateTime(item.sentAt)}</p><StatusPill variant={FILE_STATUS[item.status].variant} className="mt-1.5">{FILE_STATUS[item.status].label}</StatusPill></div><ChevronRight aria-hidden className="mt-1 h-4 w-4 shrink-0 text-ds-ink-faint" /></LiftRow>)}{!state.files.some((item) => item.kind === kind) ? <p className="text-xs text-ds-ink-muted">Nenhum arquivo anexado.</p> : null}</PanelSection>)}
    </SidePanel>
    <SidePanel open={Boolean(file)} onOpenChange={(open) => { if (!open) setPanel(null); }} kicker="Arquivo da competência" title={file ? KIND_LABEL[file.kind] + " · versão " + file.version : "Arquivo"} subtitle={company + " · " + monthLabel(closure.competence)}>
      {file ? <><div className="grid grid-cols-2 gap-4"><div className="col-span-2 break-all"><PanelField label="Arquivo">{file.name}</PanelField></div><PanelField label="Anexado por">{file.author}</PanelField><PanelField label="Data">{dateTime(file.sentAt)}</PanelField><PanelField label="Tamanho">{fileSize(file.size)}</PanelField><PanelField label="Escopo">{people.length} colaboradores da competência</PanelField></div><p className="mt-4 rounded-ds-md bg-ds-info-bg p-3 text-sm text-ds-info">Arquivo de demonstração. O conteúdo não é lido, armazenado ou enviado.</p>{file.note ? <PanelSection title="Comentário sobre o anexo"><p className="whitespace-pre-wrap break-words text-sm">{file.note}</p></PanelSection> : null}<PanelSection title="Histórico de versões">{state.files.filter((item) => item.kind === file.kind).slice().reverse().map((item) => <button key={item.id} type="button" onClick={() => setPanel({ type: "file", fileId: item.id })} className="flex min-h-11 w-full items-center justify-between gap-2 border-b border-ds-divider text-left text-xs last:border-b-0"><span className="font-bold">Versão {item.version}</span><StatusPill variant={FILE_STATUS[item.status].variant}>{FILE_STATUS[item.status].label}</StatusPill></button>)}</PanelSection></> : null}
    </SidePanel>
    <SidePanel open={panel?.type === "attach"} onOpenChange={(open) => { if (!open) setPanel(null); }} kicker="Simulação local de anexo" title={panel?.type === "attach" && panel.kind === "recibos" ? "Anexar recibos" : "Anexar extrato"} subtitle={company + " · " + monthLabel(closure.competence)}>
      {panel?.type === "attach" ? <AttachForm kind={panel.kind} onCancel={() => setPanel(null)} onAttach={attach} /> : null}
    </SidePanel>
  </div>;
}

function PersonWorkspace({ person, closure, company, scenario, state, onChange, panel, setPanel, hasStatement, analysisVersion, awaitingAnalysis }: { person: Person; closure: Closure; company: string; scenario: Scenario; state: CaseState; onChange: (state: CaseState) => void; panel: Panel | null; setPanel: (panel: Panel | null) => void; hasStatement: boolean; analysisVersion: number; awaitingAnalysis: boolean }) {
  const [activeId, setActiveId] = useState(person.findings[0]?.id ?? "");
  const [draft, setDraft] = useState("");
  const [replyToId, setReplyToId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const summaryRef = useRef<HTMLTextAreaElement>(null);
  const commentRef = useRef<HTMLTextAreaElement>(null);
  const hasAnalysis = analysisVersion > 0;
  const findings = hasAnalysis ? person.findings : [];
  const finding = findings.find((item) => item.id === activeId) ?? findings[0];
  const entry = finding ? person.entries.find((item) => item.id === finding.entryId) : undefined;
  const status = employeeStatus(person, hasStatement, awaitingAnalysis);
  const printed = hasAnalysis ? demoPrinted(person, scenario === "recibos_solicitados") : null;
  const messages = state.messages.filter((message) => message.personId === person.id);
  const replyTo = messages.find((message) => message.id === replyToId);
  const summary = [
    company + " · " + monthLabel(closure.competence),
    person.name + " · matrícula " + person.registration,
    "Fechamento do ponto v2 · " + person.scheduledDays + " dias escalados · " + person.workedDays + " dias com trabalho",
    ...person.entries.map((item) => item.code + " | " + item.label + " | Coala: " + quantity(item.coala, item.unit) + " | Extrato: " + (hasAnalysis ? quantity(item.statement, item.unit) : hasStatement ? "aguardando conferência" : "não recebido") + (item.unit === "minutes" ? " (horas apuradas)" : "")),
    ...person.entries.filter((item) => item.equivalentMinutes !== undefined).map((item) => item.code + ": " + quantity(item.equivalentMinutes!, "minutes") + " equivalentes com adicional já incluído. Não aplicar percentual de novo."),
    ...findings.flatMap((item) => ["Divergência: " + item.title, "Motivo do RH: " + item.reason, "Ajuste solicitado: " + item.request]),
  ].join("\n");

  function addComment(event: React.FormEvent) {
    event.preventDefault();
    const text = draft.trim();
    if (!text) { setError("Escreva um comentário para o RH."); return; }
    onChange({ ...state, messages: [...state.messages, { id: "local-" + (state.messages.length + 1), personId: person.id, findingId: replyTo?.findingId, replyToId: replyTo?.id, side: "contabilidade", sentAt: new Date().toISOString(), text }] });
    setDraft(""); setError(""); setReplyToId(null);
    setNotice("Comentário adicionado apenas à conversa de " + person.name + " nesta prévia.");
  }
  function selectFinding(id: string) { setActiveId(id); }
  function replyToMessage(message: Message) { setReplyToId(message.id); setError(""); commentRef.current?.focus(); }
  function showOriginal(id: string) {
    const original = document.getElementById("comment-" + person.id + "-" + id);
    original?.scrollIntoView({ block: "center" });
    original?.focus({ preventScroll: true });
  }

  return <div className="min-w-0 space-y-4">
    {awaitingAnalysis ? <p role="status" className="rounded-ds-md border border-ds-info-bg bg-ds-info-bg px-4 py-3 text-[13px] text-ds-info">{hasAnalysis ? "Há um novo extrato aguardando o RH. A comparação abaixo preserva a última análise, da versão " + analysisVersion + "; não representa análise do arquivo recém-anexado." : "Extrato recebido para conferência do RH. Os valores ainda não foram analisados."}</p> : null}
    {notice ? <p role="status" className="rounded-ds-md bg-ds-info-bg px-4 py-3 text-[13px] font-semibold text-ds-info">{notice}</p> : null}
    <section aria-label="Colaborador selecionado">
      <PayrollStatementPersonPanel name={person.name} registration={person.registration} printed={printed} defaultOpen
        identityHint={"Extrato v" + analysisVersion + " · valores impressos fictícios, sem cálculo de folha nesta prévia."}
        chips={<><StatusPill variant={status.variant}>{status.label}</StatusPill>{findings.length ? <StatusPill variant="danger">{findings.length} {findings.length === 1 ? "ponto exige correção" : "pontos exigem correção"}</StatusPill> : null}</>}
        needsCorrection={findings.length > 0} findingsAside={findings.length ? findings.length + " para correção" : undefined}
        findings={findings.length ? <ul className="list-disc pl-5">{findings.map((item) => <li key={item.id}>{item.title} · {person.entries.find((entry) => entry.id === item.entryId)?.code}</li>)}</ul> : null}
        lineAction={(line) => {
          const issue = findings.find((item) => person.entries.find((reference) => reference.id === item.entryId)?.code === line.code);
          return issue ? <Button type="button" size="xs" variant="ds-secondary" onClick={() => { selectFinding(issue.id); setPanel({ type: "source", finding: issue }); }}>Ver divergência</Button> : null;
        }}>
        <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-xs text-ds-ink-muted">{person.unit} · {monthLabel(closure.competence)}</p><Button variant="ds-secondary" size="sm" onClick={() => setPanel({ type: "summary" })}>Resumo para lançamento</Button></div>

        <PayrollDisclosure title="Resolução das divergências" tone={findings.length ? "attention" : "plain"} defaultOpen
          aside={findings.length ? findings.length + " para correção" : hasAnalysis ? "Sem divergências apontadas" : "Aguardando extrato e conferência"}>
      <section aria-labelledby="divergencias" className="min-w-0">
        <h3 id="divergencias" className="sr-only">Divergências desta pessoa · {findings.length}</h3>
        {finding && entry ? <div className="space-y-4">
          {findings.length > 1 ? <Select label="Divergência" value={finding.id} onChange={selectFinding}>{findings.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</Select> : null}
          <div><StatusPill variant={awaitingAnalysis ? "info" : "warn"}>{awaitingAnalysis ? "Aguardando conferência do RH" : "Ajuste solicitado"}</StatusPill><h4 className="mt-2 text-[15px] font-extrabold">{finding.title}</h4><p className="mt-1 text-xs text-ds-ink-muted">{entry.code} · extrato v{analysisVersion}</p></div>
          <div className="grid grid-cols-3 gap-2 rounded-ds-md bg-ds-muted p-3 text-xs"><div><p className="text-ds-ink-muted">Coala</p><p className="mt-1 font-extrabold tabular-nums">{quantity(entry.coala, entry.unit)}</p></div><div><p className="text-ds-ink-muted">No extrato</p><p className="mt-1 font-extrabold tabular-nums">{quantity(entry.statement, entry.unit)}</p></div><div><p className="text-ds-ink-muted">Diferença</p><p className="mt-1 font-extrabold tabular-nums text-ds-warn">{quantity(entry.coala - entry.statement, entry.unit, true)}</p></div></div>
          <div><p className={kicker}>Motivo informado pelo RH</p><p className="mt-1.5 text-[13px] leading-relaxed">{finding.reason}</p></div>
          <div className="rounded-ds-md border border-ds-warn-bg bg-ds-warn-bg p-3"><p className="text-xs font-extrabold text-ds-warn">O que precisa ser ajustado</p><p className="mt-1.5 text-[13px] leading-relaxed">{finding.request}</p></div>
          <div className="text-xs text-ds-ink-muted"><p className="font-semibold">Origem: fechamento do ponto v2</p><p className="mt-1">Apontado pelo RH em {dateTime(new Date(Date.parse(closure.releasedAt) + 30 * 3_600_000).toISOString())}.</p></div>
          <Button variant="ds-secondary" size="sm" className="w-full" onClick={() => setPanel({ type: "source", finding })}>Ver origem da divergência</Button>
          <p className="text-[11px] leading-relaxed text-ds-ink-muted">Sua resposta ou um novo anexo não encerra a divergência. O RH precisa conferir a correção.</p>
        </div> : <div className="py-2 text-[13px] leading-relaxed">{hasAnalysis ? <><Check aria-hidden className="mb-2 h-7 w-7 text-ds-ok" /><p className="font-bold">Nenhuma divergência apontada para {person.name}.</p><p className="mt-2 text-ds-ink-muted">{awaitingAnalysis ? "O novo arquivo ainda depende da conferência do RH." : "As referências desta pessoa foram conferidas pelo RH no extrato de demonstração."}</p></> : <><p className="font-bold">{hasStatement ? "Extrato aguardando conferência do RH." : "Primeiro, faça o lançamento."}</p><p className="mt-2 text-ds-ink-muted">{hasStatement ? "O RH ainda não apontou resultados para este arquivo. Anexar um PDF não confirma as referências." : "Use os dados ao lado e anexe o extrato. A comparação será feita depois; ausência de extrato não significa que os valores conferem."}</p></>}</div>}
      </section>
        </PayrollDisclosure>
        {!printed ? <p className="rounded-ds-btn bg-ds-muted p-3 text-sm text-ds-ink-muted">{hasStatement ? "O extrato recebido ainda aguarda a conferência do RH. Valores e totais ainda não estão disponíveis." : "Extrato ainda não recebido. Use os dados do Coala abaixo para lançar a folha."}</p> : null}
        <PayrollDisclosure title="Dados do Coala para lançamento" aside="Apuração, referências e dias de origem" defaultOpen={!hasAnalysis}>
      <dl className="mt-4 grid grid-cols-2 gap-x-5 gap-y-3 border-t border-ds-divider pt-3 text-xs sm:grid-cols-4">
        <div><dt className="text-ds-ink-muted">CPF demonstrativo</dt><dd className="mt-0.5 font-semibold">•••.•••.•••-••</dd></div>
        <div><dt className="text-ds-ink-muted">Admissão</dt><dd className="mt-0.5 font-semibold">{civilDate(person.admission)}</dd></div>
        <div><dt className="text-ds-ink-muted">Salário contratual</dt><dd className="mt-0.5 font-semibold">{money(person.salary)}</dd></div>
        <div><dt className="text-ds-ink-muted">Origem da conferência</dt><dd className="mt-0.5 font-semibold">Ponto v2 · {hasAnalysis ? "extrato v" + analysisVersion : hasStatement ? "extrato em conferência" : "sem extrato"}</dd></div>
      </dl>
    <section aria-label="Resumo para a folha" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {[
        ["Dias escalados / trabalhados", person.scheduledDays + " / " + person.workedDays],
        ["Faltas sem abono", quantity(person.absences, "days")],
        ["Noturno · tempo de relógio", quantity(person.nightMinutes, "minutes")],
        ["Movimento do banco no mês", quantity(person.bankMinutes, "minutes", true)],
      ].map(([label, value]) => <div key={label} className={cn(card, "px-3 py-3")}><p className="text-[10.5px] font-semibold text-ds-ink-muted">{label}</p><p className="mt-1 text-lg font-extrabold tabular-nums">{value}</p></div>)}
    </section>
      <section aria-labelledby="lancamentos" className={cn(card, "overflow-hidden")}>
        <header className="flex flex-wrap items-start justify-between gap-2 border-b border-ds-divider px-4 py-3.5">
          <div><h3 id="lancamentos" className="text-[15px] font-extrabold">Dados para lançamento</h3><p className="mt-1 text-xs text-ds-ink-muted">Referências de {person.name}. Os códigos DEM são fictícios.</p></div>
          <Button variant="ds-ghost" size="sm" onClick={() => setPanel({ type: "point" })}>Ver dias de origem</Button>
        </header>
        <div className="hidden grid-cols-[minmax(0,1.8fr)_0.75fr_0.75fr_0.8fr] gap-2 border-b border-ds-divider bg-ds-muted px-4 py-2 text-[10px] font-extrabold uppercase tracking-wider text-ds-ink-muted md:grid">
          <span>Rubrica / referência</span><span className="text-right">Coala</span><span className="text-right">Extrato{hasAnalysis ? " v" + analysisVersion : ""}</span><span className="text-right">Diferença</span>
        </div>
        <div role="list" aria-label="Rubricas para lançamento">
          {person.entries.map((item) => {
            const rowFinding = findings.find((issue) => issue.entryId === item.id);
            const difference = item.coala - item.statement;
            return <div key={item.id} role="listitem" className={cn("border-b border-ds-divider px-4 py-3 last:border-b-0", rowFinding && "bg-ds-warn-bg/40")}>
              <div className="grid gap-2 md:grid-cols-[minmax(0,1.8fr)_0.75fr_0.75fr_0.8fr] md:items-center">
                <div className="min-w-0"><p className="text-[13px] font-extrabold">{item.label}</p><p className="mt-0.5 text-[10.5px] text-ds-ink-muted">{item.code}{item.nature ? " · eSocial " + item.nature : ""}</p></div>
                <dl className="grid grid-cols-3 gap-2 md:contents">
                  <div className="md:text-right"><dt className="text-[10px] text-ds-ink-muted md:hidden">Coala</dt><dd className="mt-0.5 text-[13px] font-bold tabular-nums">{quantity(item.coala, item.unit)}</dd></div>
                  <div className="md:text-right"><dt className="text-[10px] text-ds-ink-muted md:hidden">Extrato</dt><dd className="mt-0.5 text-[13px] font-semibold tabular-nums text-ds-ink-2">{hasAnalysis ? quantity(item.statement, item.unit) : hasStatement ? "Em conferência" : "Não recebido"}</dd></div>
                  <div className="md:text-right"><dt className="text-[10px] text-ds-ink-muted md:hidden">Diferença</dt><dd className={cn("mt-0.5 text-[13px] font-extrabold tabular-nums", rowFinding ? "text-ds-warn" : "text-ds-ok")}>{!hasAnalysis ? "—" : difference ? quantity(difference, item.unit, true) : "Confere"}</dd></div>
                </dl>
              </div>
              {item.unit === "minutes" ? <p className="mt-1.5 text-[10.5px] text-ds-ink-muted">Horas apuradas{item.equivalentMinutes !== undefined ? " · " + quantity(item.equivalentMinutes, "minutes") + " equivalentes, já com adicional" : ""}</p> : null}
              {rowFinding ? <button type="button" onClick={() => selectFinding(rowFinding.id)} className="mt-2 inline-flex min-h-8 items-center gap-1 rounded-ds-sm text-xs font-extrabold text-ds-accent-ink focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ds-accent-ink">Entender divergência <ChevronRight aria-hidden className="h-3.5 w-3.5" /></button> : null}
              <details className="mt-1.5 text-xs text-ds-ink-muted"><summary className="cursor-pointer py-1 font-semibold">Orientação para lançar</summary><p className="mt-1 leading-relaxed">{item.instruction}</p>{item.nature ? <p className="mt-1">Natureza {item.nature}: {RUBRIC_NATURES[item.nature]}. O código da rubrica é o do cadastro da empresa.</p> : null}{item.dates.length ? <p className="mt-1">Dias: {item.dates.map((day) => dayDate(closure.competence, day)).join(", ")}.</p> : null}</details>
            </div>;
          })}
        </div>
        <p className="border-t border-ds-divider bg-ds-muted px-4 py-3 text-[11px] leading-relaxed text-ds-ink-muted">Horas apuradas e horas equivalentes são grandezas diferentes. A quantidade equivalente já inclui o adicional: não aplique o percentual novamente. Noturno e movimento do banco têm seus próprios critérios no fechamento.</p>
      </section>
        </PayrollDisclosure>
      </PayrollStatementPersonPanel>
    </section>

    <div>
      <section aria-labelledby="conversa" className={card}>
        <header className="border-b border-ds-divider px-4 py-3.5"><div className="flex items-center gap-2"><MessageSquare aria-hidden className="h-4 w-4 text-ds-accent-ink" /><h3 id="conversa" className="text-[15px] font-extrabold">Conversa sobre {person.name}</h3></div><p className="mt-1 text-xs text-ds-ink-muted">Lançamento, divergências e correções · horário de Belém</p></header>
        <ol aria-label={"Comentários de " + person.name} className="space-y-3 p-4">{messages.map((message) => {
          const relatedFile = state.files.find((item) => item.id === message.fileId);
          const original = messages.find((item) => item.id === message.replyToId);
          const messageFinding = person.findings.find((item) => item.id === message.findingId);
          return <li key={message.id} id={"comment-" + person.id + "-" + message.id} data-comment-id={message.id} tabIndex={-1} className={cn("rounded-ds-btn-lg border border-ds-border p-3", message.side === "contabilidade" ? "ml-5 bg-ds-muted sm:ml-10" : "mr-5 bg-ds-surface sm:mr-10")}>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1"><StatusPill variant={message.side === "rh" ? "info" : "neutral"}>{message.side === "rh" ? "RH" : "Contabilidade"}</StatusPill><span className="text-[11px] font-bold">{message.side === "rh" ? HR : ACCOUNTANT}</span><time dateTime={message.sentAt} className="text-[10.5px] text-ds-ink-muted">{dateTime(message.sentAt)}</time></div>
            {messageFinding ? <p className="mt-2 text-[11px] font-semibold text-ds-ink-muted">Sobre: {messageFinding.title}</p> : null}
            {original ? <button type="button" aria-label={"Ver comentário respondido de " + (original.side === "rh" ? "RH" : "Contabilidade")} onClick={() => showOriginal(original.id)} className="mt-2 block w-full rounded-r-ds-sm border-l-[3px] border-ds-accent bg-ds-muted px-3 py-2 text-left focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ds-accent-ink"><span className="block text-[11px] font-extrabold text-ds-accent-ink">{original.side === "rh" ? HR : ACCOUNTANT}</span><span className="mt-1 line-clamp-2 whitespace-pre-wrap break-words text-xs text-ds-ink-2">{original.text}</span></button> : null}
            <p className="mt-2 whitespace-pre-wrap break-words text-[13px] leading-relaxed">{message.text}</p>
            {relatedFile ? <button type="button" onClick={() => setPanel({ type: "file", fileId: relatedFile.id })} className="mt-2 flex min-h-10 w-full items-center gap-2 rounded-ds-sm border border-ds-border-input bg-ds-surface px-3 text-left text-xs font-bold"><Paperclip aria-hidden className="h-4 w-4 shrink-0" />{KIND_LABEL[relatedFile.kind]} · versão {relatedFile.version}</button> : null}
            <div className="mt-2 flex justify-end"><Button type="button" variant="ds-ghost" size="xs" onClick={() => replyToMessage(message)}><Reply aria-hidden className="h-3.5 w-3.5" />Responder</Button></div>
          </li>;
        })}</ol>
        <form onSubmit={addComment} noValidate className="space-y-3 border-t border-ds-divider p-4">
          <p className="text-xs font-semibold text-ds-ink-2">Uma conversa para todos os assuntos de {person.name}. Use “Responder” para citar uma mensagem.</p>
          {replyTo ? <div aria-label="Comentário selecionado para resposta" className="flex items-start gap-2 rounded-ds-btn border-l-[3px] border-ds-accent bg-ds-muted p-3"><div className="min-w-0 flex-1"><p className="text-[11px] font-extrabold text-ds-accent-ink">Respondendo a {replyTo.side === "rh" ? HR : ACCOUNTANT}</p><p className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-xs text-ds-ink-2">{replyTo.text}</p></div><button type="button" aria-label="Cancelar resposta" onClick={() => { setReplyToId(null); commentRef.current?.focus(); }} className="rounded-ds-sm p-1 text-ds-ink-muted focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ds-accent-ink"><X aria-hidden className="h-4 w-4" /></button></div> : null}
          <label className="block space-y-1.5 text-xs font-bold text-ds-ink-2"><span>Comentário para o RH</span><textarea ref={commentRef} rows={3} maxLength={MAX_COMMENT} value={draft} onChange={(event) => { setDraft(event.target.value); setError(""); }} placeholder="Escreva um comentário" aria-invalid={error ? true : undefined} className="w-full resize-y rounded-ds-btn border border-ds-border-input bg-ds-input p-3 text-sm font-normal focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ds-accent-ink" /></label>
          {error ? <p role="alert" className="text-xs text-ds-danger">{error}</p> : null}
          <div className="flex flex-wrap items-center justify-between gap-2"><p className="max-w-sm text-[11px] text-ds-ink-muted">Simulação local. O RH não recebe esta mensagem.</p><Button type="submit" variant="primary-modal" size="lg">Adicionar comentário</Button></div>
        </form>
      </section>


    </div>

    <SidePanel open={panel?.type === "source"} onOpenChange={(open) => { if (!open) setPanel(null); }} kicker={person.registration} title={panel?.type === "source" ? panel.finding.title : "Origem da divergência"} subtitle={person.name + " · " + monthLabel(closure.competence)}>
      {panel?.type === "source" ? <><PanelSection title="Apontamento do RH"><p className="text-sm leading-relaxed">{panel.finding.reason}</p></PanelSection><PanelSection title="Dias e registros de origem">{panel.finding.evidence.map((evidence) => <article key={evidence.day} className="border-b border-ds-divider py-3 last:border-b-0"><p className="text-xs font-extrabold">{dayDate(closure.competence, evidence.day)} · {evidence.label}</p><p className="mt-2 text-sm text-ds-ink-2">{evidence.detail}</p><p className="mt-2 text-xs text-ds-ink-muted">Fechamento v2 · conferência do RH · dados fictícios</p></article>)}</PanelSection><PanelSection title="Correção solicitada"><p className="text-sm">{panel.finding.request}</p></PanelSection><p className="text-xs text-ds-ink-muted">A prévia apresenta apenas o efeito contábil da ocorrência. Não compartilha documentos pessoais.</p></> : null}
    </SidePanel>
    <SidePanel open={panel?.type === "point"} onOpenChange={(open) => { if (!open) setPanel(null); }} kicker="Dados do fechamento" title={person.name} subtitle={person.registration + " · " + monthLabel(closure.competence)}>
      <div className="grid grid-cols-2 gap-4"><PanelField label="Regional">{company}</PanelField><PanelField label="Versão">Ponto v2</PanelField><PanelField label="Dias escalados">{person.scheduledDays}</PanelField><PanelField label="Dias com trabalho">{person.workedDays}</PanelField></div>
      <PanelSection title="Rubricas e dias de origem">{person.entries.filter((item) => item.dates.length).map((item) => <article key={item.id} className="border-b border-ds-divider py-3 last:border-b-0"><p className="text-sm font-bold">{item.code} · {item.label}</p><p className="mt-1 text-sm">{quantity(item.coala, item.unit)} apurados</p><p className="mt-1 text-xs text-ds-ink-muted">Dias: {item.dates.map((day) => dayDate(closure.competence, day)).join(", ")}</p><p className="mt-2 text-xs leading-relaxed text-ds-ink-2">{item.instruction}</p></article>)}</PanelSection>
      <PanelSection title="Banco e noturno"><p className="text-sm">Movimento do banco no mês: {quantity(person.bankMinutes, "minutes", true)}. Não é o saldo total nem uma ordem de pagamento.</p><p className="mt-2 text-sm">Tempo noturno de relógio: {quantity(person.nightMinutes, "minutes")}. A conversão e a base devem seguir a rubrica do fechamento.</p></PanelSection>
    </SidePanel>
    <SidePanel open={panel?.type === "summary"} onOpenChange={(open) => { if (!open) setPanel(null); }} kicker="Texto de referência" title="Resumo para lançamento" subtitle={person.name + " · " + person.registration}>
      <p className="text-sm">Resumo da pessoa e da competência selecionadas. É um texto para conferência, não um arquivo de importação do software contábil.</p>
      <label className="mt-4 block space-y-2 text-xs font-bold"><span>Dados para copiar</span><textarea ref={summaryRef} rows={14} value={summary} readOnly className="w-full rounded-ds-btn border border-ds-border-input bg-ds-input p-3 font-mono text-xs font-normal" /></label>
      <Button variant="ds-secondary" className="mt-3" onClick={() => { summaryRef.current?.focus(); summaryRef.current?.select(); }}>Selecionar resumo</Button>
    </SidePanel>

  </div>;
}

function AttachForm({ kind, person, onCancel, onAttach }: { kind: FileKind; person?: string; onCancel: () => void; onAttach: (kind: FileKind, picked: { name: string; size: number }, note: string) => void }) {
  const [picked, setPicked] = useState<{ name: string; size: number } | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  function pick(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setPicked(null);
    if (!file.name.toLowerCase().endsWith(".pdf") || (file.type && file.type !== "application/pdf")) { setError("Escolha um arquivo PDF."); return; }
    if (file.size === 0) { setError("O arquivo está vazio. Escolha outro PDF."); return; }
    if (file.size > MAX_BYTES) { setError("O arquivo passa de 20 MB. Escolha um PDF menor."); return; }
    setError(""); setPicked({ name: file.name, size: file.size });
  }
  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!picked) { setError("Escolha um arquivo PDF antes de registrar."); return; }
    onAttach(kind, picked, note.trim());
  }
  return <form onSubmit={submit} noValidate className="space-y-4">
    <p className="rounded-ds-md border border-ds-alert-border bg-ds-alert-bg p-3 text-[13px] text-ds-alert-ink">Prévia: o arquivo não sai do computador. Use um PDF fictício. Só o nome, o tamanho e o tipo são usados.</p>
    <p className="text-sm">O PDF pertence à regional e à competência selecionadas.{person ? <> Referência: <strong>{person}</strong>.</> : " O histórico fica em Arquivos e versões."}</p>
    <label className="block space-y-2 text-xs font-bold"><span>{KIND_LABEL[kind]} em PDF, até 20 MB</span><input type="file" accept="application/pdf,.pdf" onChange={pick} className="block w-full min-w-0 rounded-ds-btn border border-dashed border-ds-border-input bg-ds-surface p-3 text-xs file:mr-3 file:rounded-ds-sm file:border-0 file:bg-ds-seg file:px-3 file:py-2 file:font-bold file:text-ds-ink" /></label>
    {picked ? <p role="status" className="break-all text-xs font-semibold">{picked.name} · {fileSize(picked.size)}</p> : null}
    {error ? <p role="alert" className="text-xs text-ds-danger">{error}</p> : null}
    <label className="block space-y-2 text-xs font-bold"><span>Comentário sobre o anexo</span><textarea rows={3} maxLength={MAX_COMMENT} value={note} onChange={(event) => setNote(event.target.value)} className="w-full rounded-ds-btn border border-ds-border-input bg-ds-input p-3 text-sm font-normal" /></label>
    <div className="flex flex-wrap justify-between gap-2"><Button type="button" variant="ds-ghost" onClick={onCancel}>Cancelar</Button><Button type="submit" variant="primary-modal">Registrar na prévia</Button></div>
  </form>;
}
