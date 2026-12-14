"use client";

import { ChevronLeft, ClipboardCheck, Search, Users } from "lucide-react";

import { cn } from "@/lib/utils";

import type { ClosurePersonFlags } from "./closure-person-record-model";

export type ClosureSidebarPerson = { key: string; name: string; pending: number; meta?: string; flags?: ClosurePersonFlags; detail: string; selected?: boolean; onClick: () => void };
export type ClosureSidebarGroup = { organization: string; people: ClosureSidebarPerson[] };

/** Lista lateral do fechamento: pessoas por organização, no mesmo padrão da lateral das Escalas. */
export function ClosureSidebar({ mode, title, subtitle, groups, query, onQueryChange, onBack, onRegionalOverview, regionalOverviewActive = false, showBack, compactMobile = false,doneCount, totalCount, doneLabel = "sem pendência", organizationSwitch }: {
  mode: "organizations" | "people"; title: string; subtitle: string; groups: ClosureSidebarGroup[]; query: string; onQueryChange: (value: string) => void; onBack: () => void; showBack: boolean;
  onRegionalOverview: () => void;
  /** Nenhuma pessoa aberta. Não se deduz da lista, que a busca pode ter filtrado. */
  regionalOverviewActive?: boolean;
  compactMobile?: boolean;
  doneCount: number; totalCount: number;
  doneLabel?: string;
  /** Troca de organização no topo da lateral. É um filtro da lista; o fechamento continua de todas. */
  organizationSwitch?: { value: string; options: string[]; onChange: (value: string) => void };
}) {
  const pct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;
  const options = groups.flatMap((group) => group.people);
  const selectedKey = options.find((person) => person.selected)?.key ?? "";
  return (
    <aside className={cn("flex w-full shrink-0 flex-col overflow-hidden rounded-[12px] bg-[#0f172a] px-[11px] pb-[11px] pt-[15px] text-slate-100 lg:sticky lg:top-[68px] lg:max-h-[calc(100vh-84px)] lg:w-[230px]", !compactMobile && "max-h-[42vh]")}>
      <div className="flex items-center gap-2 px-[5px]">
        <ClipboardCheck className="h-[15px] w-[15px] shrink-0 text-[#db2777]" strokeWidth={2.4} />
        <div className="min-w-0">
          <p className="truncate text-[13.5px] font-black leading-4 tracking-[-0.01em] text-white">{title}</p>
          <p className="text-[10.5px] font-bold leading-[14px] text-[#67758c]">{subtitle}</p>
        </div>
      </div>
      {organizationSwitch && organizationSwitch.options.length > 1 ? <label className="mt-3 block px-[5px]">
        <span className="text-[10.5px] font-extrabold text-slate-400">Trocar organização</span>
        <select value={organizationSwitch.value} onChange={(event) => organizationSwitch.onChange(event.target.value)}
          className="mt-1 h-8 w-full rounded-[10px] border-0 bg-slate-800 px-2 text-xs font-bold text-slate-200">
          {organizationSwitch.options.map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
      </label> : null}
      {compactMobile ? <label className="mt-2 block px-[5px] text-[10.5px] font-extrabold text-slate-400 lg:hidden">
        {mode === "people" ? "Pessoa da regional" : "Regional da competência"}
        <select aria-label={mode === "people" ? "Pessoa da regional" : "Regional da competência"} value={selectedKey}
          onChange={(event) => { if (event.target.value === "" && mode === "people") onRegionalOverview();
            else options.find((person) => person.key === event.target.value)?.onClick(); }}
          className="mt-1 h-8 w-full rounded-[10px] border-0 bg-slate-800 px-2 text-xs font-bold text-slate-200">
          {mode === "people" || !selectedKey ? <option value="">{mode === "people" ? "Visão da regional" : "Selecione a regional"}</option> : null}
          {options.map((person) => <option key={person.key} value={person.key}>{person.name}</option>)}
        </select>
      </label> : null}
      {mode === "people" ? <label className={cn("mt-[14px] flex h-8 items-center gap-2 rounded-[10px] bg-[#1a2537] px-[10px]", compactMobile && "hidden lg:flex")}>
        <Search className="h-[13px] w-[13px] shrink-0 text-[#5b6a83]" strokeWidth={2.4} />
        <input value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="Buscar pessoa" aria-label="Buscar pessoa"
          className="h-full min-w-0 flex-1 border-0 bg-transparent p-0 text-xs font-semibold text-slate-200 outline-hidden placeholder:text-[#5b6a83] focus:ring-0" />
      </label> : null}
      {showBack ? <button type="button" onClick={onBack} className={cn("mt-3 flex items-center gap-[7px] px-[5px] text-[11.5px] font-extrabold text-[#7f8ea6] transition-colors hover:text-slate-200", compactMobile && "hidden lg:flex")}>
        <ChevronLeft className="h-3 w-3" strokeWidth={2.8} />Todos os meses
      </button> : null}
      {mode === "people" && showBack ? <button type="button" onClick={onRegionalOverview} aria-pressed={regionalOverviewActive}
        className={cn("mt-3 hidden h-8 shrink-0 items-center gap-[7px] rounded-[10px] px-[10px] text-left text-[11.5px] font-extrabold outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-ds-accent-kicker lg:flex",
          regionalOverviewActive ? "bg-slate-700 text-white" : "bg-slate-800 text-slate-200 hover:bg-slate-700")}>
        <Users aria-hidden="true" className="h-[13px] w-[13px] shrink-0" strokeWidth={2.4} />Visão da regional
      </button> : null}
      {mode === "people" ? <p className="mt-2 hidden flex-wrap gap-x-2.5 px-[5px] text-[10px] font-bold text-slate-400 lg:flex">
        <span><strong className="text-slate-200">P</strong> pedidos</span><span><strong className="text-slate-200">A</strong> alertas</span><span><strong className="text-slate-200">F</strong> faltas</span>
      </p> : null}
      <div className={cn("no-scrollbar mt-[10px] min-h-0 flex-1 overflow-y-auto", compactMobile && "hidden lg:block")}>
        {groups.length === 0 ? <p className="px-2 py-6 text-center text-[11px] text-[#5b6a83]">{query ? "Nenhuma pessoa encontrada." : "Nenhuma pessoa no fechamento."}</p> : groups.map((group) => (
          <section key={group.organization} className="mb-2">
            {group.organization ? <div className="sticky top-0 z-2 mb-0.5 flex items-center gap-[7px] rounded-[9px] bg-[#182337] p-2">
              <span className="min-w-0 flex-1 truncate text-[11px] font-black text-[#e2e8f0]">{group.organization}</span>
              <span className="shrink-0 text-[10px] font-bold text-[#6b7a94]">{group.people.length} {group.people.length === 1 ? "pessoa" : "pessoas"}</span>
            </div> : null}
            <div className={cn("mb-0.5", group.organization && "ml-[9px] border-l border-[#22304a] pl-[7px]")}>
              {group.people.map((person) => (
                <button key={person.key} type="button" onClick={person.onClick} aria-current={person.selected ? "page" : undefined}
                  className={cn("mb-0.5 w-full rounded-[11px] px-[10px] py-[9px] text-left outline-hidden transition-colors focus-visible:ring-2 focus-visible:ring-[#db2777]",
                    person.selected ? "bg-[#334155]" : "hover:bg-[#1a2537]")}>
                  <span className="flex items-center gap-1.5">
                    <span className={cn("min-w-0 flex-1 truncate text-[12.5px] leading-4", person.selected ? "font-extrabold text-white" : "font-semibold text-[#d8deea]")}>{person.name}</span>
                    {person.flags ? null : <span className={cn("shrink-0 text-[10px] font-extrabold", person.pending ? "text-[#f472a5]" : "text-[#90a0b8]")}>{person.meta ?? (person.pending ? `${person.pending} pend.` : "ok")}</span>}
                  </span>
                  {person.flags ? <FlagChips flags={person.flags} /> : <span className="mt-1 block truncate text-[9.5px] font-semibold leading-3 text-[#67758c]">{person.detail}</span>}
                </button>
              ))}
            </div>
          </section>
        ))}
      </div>
      {mode === "people" ? <div className={cn("mt-[10px] rounded-[12px] bg-[#1a2537] px-3 py-[11px]", compactMobile && "hidden lg:block")}>
        <div className="flex items-baseline justify-between">
          <span className="text-[11px] font-extrabold text-[#e2e8f0]">{doneCount} de {totalCount} {doneLabel}</span>
          <span className="text-[10.5px] font-extrabold text-[#7f8ea6]">{pct}%</span>
        </div>
        <div className="mt-[7px] h-[5px] overflow-hidden rounded-[3px] bg-[#2b3a52]"><div className="h-[5px] rounded-[3px] bg-[#db2777]" style={{ width: `${pct}%` }} /></div>
      </div> : null}
    </aside>
  );
}

/** Pedidos (P), alertas (A) e faltas automáticas (F) da pessoa. Sem resposta do servidor, "A" não aparece. */
function FlagChips({ flags }: { flags: ClosurePersonFlags }) {
  const chips = ([["P", flags.requests, "pedido sem decisão", "pedidos sem decisão"], ["A", flags.alerts ?? 0, "dia com alerta que trava", "dias com alerta que trava"],
    ["F", flags.automaticAbsences, "falta automática", "faltas automáticas"]] as const).filter(([, count]) => count > 0);
  const clearText = flags.alerts === null ? "sem pedido · alertas a conferir" : "sem pedido nem alerta que trave";
  if (!chips.length) return <span className="mt-1 block text-[9.5px] font-semibold leading-3 text-slate-400">{clearText}</span>;
  // A falta automática não é pendência: quem só tem F continua sem pedido nem alerta.
  const onlyAbsences = !flags.requests && !flags.alerts;
  return <span className="mt-1 flex flex-wrap items-center gap-1">{chips.map(([letter, count, one, many]) => {
    const title = `${count} ${count === 1 ? one : many}`;
    return <span key={letter} title={title} aria-label={title} className="rounded-[6px] bg-slate-700 px-1.5 py-px text-[10px] font-extrabold text-slate-100">{letter} {count}</span>;
  })}{onlyAbsences ? <span className="text-[9.5px] font-semibold text-slate-400">{clearText}</span> : null}</span>;
}
