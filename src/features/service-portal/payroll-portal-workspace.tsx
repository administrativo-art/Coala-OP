"use client";

import { useCallback, useState, type ReactNode } from "react";
import { ChevronDown, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PersonAvatar } from "@/components/patterns/person-avatar";
import { LiftRow } from "@/components/patterns/lift-row";
import { sortByTitle } from "@/lib/sort-by-title";
import {
  mergePortalItems, portalErrorText, portalMonthLabel, readPortalPayroll,
  type FileKind, type PortalCycle, type PortalCyclesPage, type PortalPeoplePage, type PortalPerson,
} from "./payroll-portal-client";
import { PayrollPortalFiles, type UploadAttempt, type UploadAttempts } from "./payroll-portal-files";
import { PayrollPortalPerson } from "./payroll-portal-person";
import { usePayrollPortalPage } from "./use-payroll-portal-page";

const card = "min-w-0 rounded-ds-card border border-ds-border bg-ds-surface";
const cycleKey = (row: PortalCycle) => row.cycleId;
const personKey = (row: PortalPerson) => row.employee.uid;
const mergeCycles = (old: PortalCyclesPage, next: PortalCyclesPage): PortalCyclesPage =>
  ({ ...next, cycles: mergePortalItems(old.cycles, next.cycles, cycleKey) });
const mergePeople = (old: PortalPeoplePage, next: PortalPeoplePage): PortalPeoplePage =>
  ({ ...next, people: mergePortalItems(old.people, next.people, personKey) });

function Select({ label, value, onChange, disabled, children }: {
  label: string; value: string; onChange: (value: string) => void; disabled?: boolean; children: ReactNode;
}) {
  return <label className="block min-w-0 space-y-1 text-xs font-bold text-ds-on-dark-muted">
    <span>{label}</span><span className="relative block">
      <select value={value} onChange={(event) => onChange(event.target.value)} disabled={disabled}
        className="min-h-11 w-full appearance-none truncate rounded-ds-btn border border-ds-border-input bg-ds-surface pl-3 pr-9 text-sm text-ds-ink focus-visible:ring-2 focus-visible:ring-ds-accent-ink">
        {children}
      </select>
      <ChevronDown aria-hidden className="pointer-events-none absolute right-3 top-3.5 h-4 w-4 text-ds-ink-muted" />
    </span>
  </label>;
}

export function PayrollPortalWorkspace({ months, onExpired, attempts, setAttempt }: {
  months: string[]; onExpired: () => void; attempts: Record<string, UploadAttempts>;
  setAttempt: (cycleId: string, kind: FileKind, attempt: UploadAttempt | null) => void;
}) {
  const [chosenMonth, setChosenMonth] = useState("");
  const competence = months.includes(chosenMonth) ? chosenMonth : months[0] ?? "";
  if (!competence) return <p className={card + " p-4 text-sm"}>O RH ainda não liberou empresas e competências para sua conta.</p>;
  return <CompetenceWorkspace key={competence} competence={competence} months={months} onMonth={setChosenMonth}
    attempts={attempts} setAttempt={setAttempt} onExpired={onExpired} />;
}

function CompetenceWorkspace({ competence, months, onMonth, attempts, setAttempt, onExpired }: {
  competence: string; months: string[]; onMonth: (value: string) => void; attempts: Record<string, UploadAttempts>;
  setAttempt: (cycleId: string, kind: FileKind, attempt: UploadAttempt | null) => void; onExpired: () => void;
}) {
  const [cycleId, setCycleId] = useState("");
  const read = useCallback((signal: AbortSignal, cursor?: string) =>
    readPortalPayroll<PortalCyclesPage>({ view: "cycles", competence, cursor }, signal), [competence]);
  const { data, error, loading, load } = usePayrollPortalPage(read, mergeCycles, onExpired);
  const cycles = sortByTitle(data?.cycles ?? [], (item) => item.regionName);
  const cycle = cycles.find((item) => item.cycleId === cycleId) ?? cycles[0];
  return <div className="space-y-4">
    <section aria-label="Fechamento selecionado" className="space-y-3 rounded-ds-card bg-ds-dark px-4 py-3 text-ds-on-dark">
      <div className="grid items-end gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
        <Select label="Regional" value={cycle?.cycleId ?? ""} onChange={setCycleId} disabled={!cycles.length}>
          {!cycles.length ? <option value="">Selecione uma regional</option> : null}
          {cycles.map((item) => <option key={item.cycleId} value={item.cycleId}>{item.regionName}</option>)}
        </Select>
        <Select label="Competência" value={competence} onChange={onMonth}>
          {months.map((month) => <option key={month} value={month}>{portalMonthLabel(month)}</option>)}
        </Select>
        {cycle ? <div className="self-center text-xs"><p className="font-bold">{cycle.personCount} {cycle.personCount === 1 ? "colaborador" : "colaboradores"} na regional</p>
          <p className="text-ds-on-dark-muted">Fechamento do ponto · versão {cycle.closureVersion}</p></div> : null}
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {loading ? <p role="status" className="text-xs">Carregando regionais…</p> : null}
        {data?.nextCursor ? <Button type="button" variant="on-dark-secondary" size="sm" disabled={loading}
          onClick={() => { if (cycle) setCycleId(cycle.cycleId); void load(data.nextCursor!); }}>Carregar mais regionais</Button> : null}
        {error || !cycle && !loading ? <Button type="button" variant="on-dark-secondary" size="sm" disabled={loading}
          onClick={() => void load()}>Atualizar regionais</Button> : null}
      </div>
    </section>
    {error ? <p role="alert" className="text-sm text-ds-danger">{portalErrorText(error, "Não foi possível consultar as regionais.")}</p> : null}
    {!cycle && !loading && !error && !data?.nextCursor ? <p className={card + " p-4 text-sm"}>Nenhum ciclo de folha disponível nesta competência. Consulte também os fechamentos individuais já liberados.</p> : null}
    {cycle ? <CycleWorkspace key={cycle.cycleId} cycleId={cycle.cycleId} attempts={attempts[cycle.cycleId] ?? {}}
      setAttempt={(kind, attempt) => setAttempt(cycle.cycleId, kind, attempt)} onExpired={onExpired} /> : null}
  </div>;
}

function CycleWorkspace({ cycleId, attempts, setAttempt, onExpired }: {
  cycleId: string; attempts: UploadAttempts; setAttempt: (kind: FileKind, attempt: UploadAttempt | null) => void; onExpired: () => void;
}) {
  const [selected, setSelected] = useState("");
  const [search, setSearch] = useState("");
  const [descending, setDescending] = useState(false);
  const [refreshPerson, setRefreshPerson] = useState(0);
  const read = useCallback((signal: AbortSignal, cursor?: string) =>
    readPortalPayroll<PortalPeoplePage>({ view: "people", cycleId, cursor }, signal), [cycleId]);
  const invalidateSelection = useCallback(() => setSelected(""), []);
  const { data, error, loading, load } = usePayrollPortalPage(read, mergePeople, onExpired, invalidateSelection);
  const people = sortByTitle(data?.people ?? [], (item) => item.employee.name, descending ? "desc" : "asc");
  const matching = people.filter((item) => item.employee.name.toLocaleLowerCase("pt-BR").includes(search.trim().toLocaleLowerCase("pt-BR")));
  const selectedUid = selected || people[0]?.employee.uid || "";
  const person = people.find((item) => personKey(item) === selectedUid);
  function refresh() {
    setSelected(selectedUid);
    setRefreshPerson((old) => old + 1);
    void load();
  }

  return <div className="space-y-4">
    {data ? <PayrollPortalFiles page={data} attempts={attempts} setAttempt={setAttempt} onChanged={refresh} onExpired={onExpired} /> : null}
    <div className="grid items-start gap-4 lg:grid-cols-[255px_minmax(0,1fr)]">
      <aside aria-label="Colaboradores da competência" className={card}>
        <div className="space-y-3 rounded-t-ds-card bg-ds-dark p-4 text-ds-on-dark">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-extrabold">Colaboradores{data ? ` · ${data.coverage.authorizedPeople}` : ""}</h2>
            {data ? <Button type="button" variant="on-dark-secondary" size="sm" disabled={loading} onClick={() => { if (person) setSelected(personKey(person)); setDescending(!descending); }}
              aria-label={descending ? "Ordenar colaboradores A–Z" : "Ordenar colaboradores Z–A"}>{descending ? "Z–A" : "A–Z"}</Button> : null}
          </div>
          {data ? <>
            <label className="relative hidden lg:block"><span className="sr-only">Buscar colaborador por nome</span>
              <Search aria-hidden className="absolute left-3 top-3 h-4 w-4 text-ds-on-dark-muted" />
              <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar por nome"
                className="border-ds-on-dark-sub bg-ds-dark-hover pl-9 text-ds-on-dark placeholder:text-ds-on-dark-muted" />
            </label>
            {data.nextCursor ? <>
              <p className="hidden text-xs text-ds-on-dark-muted lg:block">Busca e ordem na lista de {people.length} {people.length === 1 ? "colaborador carregado" : "colaboradores carregados"}.</p>
              <p className="text-xs text-ds-on-dark-muted lg:hidden">Ordem na lista de {people.length} {people.length === 1 ? "colaborador carregado" : "colaboradores carregados"}.</p>
            </> : null}
            <div className="lg:hidden"><Select label="Colaborador" value={selectedUid} onChange={setSelected} disabled={!people.length}>
              {!people.length ? <option value="">Nenhum colaborador carregado</option> : null}
              {selectedUid && !person ? <option value={selectedUid}>Colaborador selecionado</option> : null}
              {people.map((item) => <option key={personKey(item)} value={personKey(item)}>{item.employee.name} · {item.employer.name}
                {item.employee.cpfMasked ? ` · ${item.employee.cpfMasked}` : ""}</option>)}
            </Select></div>
          </> : null}
        </div>
        {data ? <nav aria-label="Escolher colaborador" className="hidden lg:block">
          {matching.map((item) => <LiftRow key={personKey(item)} selected={personKey(item) === selectedUid}
            className="flex gap-2" onClick={() => setSelected(personKey(item))}>
            <PersonAvatar name={item.employee.name} size={36} />
            <div className="min-w-0 break-words"><p className="text-sm font-extrabold">{item.employee.name}</p>
              <p className="text-xs text-ds-ink-muted">{item.employer.name}{item.employee.cpfMasked ? ` · ${item.employee.cpfMasked}` : ""}</p></div>
          </LiftRow>)}
          {search && !matching.length ? <p className="p-3 text-xs text-ds-ink-muted">Nenhum colaborador carregado corresponde à busca.</p> : null}
        </nav> : null}
        <div className="space-y-2 p-3">
          {loading ? <p role="status" className="text-sm">Carregando colaboradores…</p> : null}
          {error ? <p role="alert" className="text-sm text-ds-danger">{portalErrorText(error, "Não foi possível consultar os colaboradores.")}</p> : null}
          {!loading && !error && data && !people.length && !data.nextCursor ? <p className="text-sm text-ds-ink-muted">Nenhum colaborador liberado.</p> : null}
          {data?.nextCursor ? <Button type="button" variant="ds-secondary" size="sm" disabled={loading}
            onClick={() => { if (person) setSelected(personKey(person)); void load(data.nextCursor!); }}>Carregar mais colaboradores</Button> : null}
          <Button type="button" variant="ds-ghost" size="sm" disabled={loading} onClick={refresh}>Atualizar fechamento</Button>
        </div>
      </aside>
      {data && selectedUid ? <PayrollPortalPerson key={selectedUid} cycle={data.cycle}
        uid={selectedUid} refresh={refreshPerson} onExpired={onExpired} /> : null}
    </div>
  </div>;
}
