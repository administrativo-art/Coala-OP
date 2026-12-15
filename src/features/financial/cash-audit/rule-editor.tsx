"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import { AuthenticatedApiError } from "@/lib/authenticated-api-client";
import type { CashAuditRule } from "./contract";

type Option = { id: string; name: string };
type Product = Option & { quantityUnit: string; packageLabel: string; packageSize?: number; unit?: string };
type Source = { sourceId: string; day: string; amountCents: number; originLiteral: string; operatorId: string };
type CatalogRow = Option | Product | Source;
type Kind = "units" | "accounts" | "centers" | "products" | "sources";
const field = "w-full rounded-lg border border-ds-border bg-ds-input px-3 py-2 text-sm text-ds-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-ds-accent";
const money = (cents: number) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
const civil = (day: string) => /^\d{4}-\d{2}-\d{2}$/.test(day) ? `${day.slice(8)}/${day.slice(5, 7)}/${day.slice(0, 4)}` : day;

function CatalogSelect<T extends CatalogRow>({ label, kind, unitId, ruleKind, day, value, onChange, selected, searchEnabled = false }: {
  label: string; kind: Kind; unitId?: string; ruleKind?: CashAuditRule["kind"]; day?: string;
  value: string; onChange: (id: string, row: T | null) => void; selected?: T | null; searchEnabled?: boolean;
}) {
  const api = useAuthenticatedApi();
  const selectId = useId();
  const [rows, setRows] = useState<T[]>([]), [cursor, setCursor] = useState<string | null>(null);
  const [search, setSearch] = useState(""), [query, setQuery] = useState("");
  const [loading, setLoading] = useState(false), [error, setError] = useState("");
  const sequence = useRef(0);
  const load = useCallback(async (next?: string) => {
    const current = ++sequence.current;
    if (kind !== "units" && !unitId || kind === "accounts" && !ruleKind || kind === "sources" && !day) return;
    if (!next) { setRows([]); setCursor(null); }
    setLoading(true); setError("");
    try {
      const params = new URLSearchParams({ kind, limit: "30" });
      if (unitId) params.set("unitId", unitId);
      if (ruleKind) params.set("ruleKind", ruleKind);
      if (day) params.set("day", day);
      if (query.length >= 2) params.set("search", query);
      if (next) params.set("cursor", next);
      const page = await api<{ items: T[]; nextCursor: string | null }>(`/api/financial/cash-audit/catalog?${params}`);
      if (current !== sequence.current) return;
      setRows(current => next ? [...current, ...page.items] : page.items);
      setCursor(page.nextCursor);
    } catch (cause) {
      if (current !== sequence.current) return;
      setRows([]); setCursor(null);
      const message = cause instanceof Error ? cause.message : "";
      setError(cause instanceof AuthenticatedApiError && cause.status === 403 ? "Seu perfil não tem acesso a este catálogo."
        : /OVERFLOW|INCOMPLETE|LIMIT/i.test(message) ? "O catálogo excedeu o limite ou está incompleto. Peça conferência do cadastro antes de salvar."
        : message || "Catálogo indisponível. Tente novamente.");
    } finally { if (current === sequence.current) setLoading(false); }
  }, [api, kind, unitId, ruleKind, day, query]);
  useEffect(() => { queueMicrotask(() => { void load(); }); }, [load]);
  const key = (row: T) => "sourceId" in row ? row.sourceId : row.id;
  const optionLabel = (row: T) => "sourceId" in row
    ? `${civil(row.day)} · ${money(row.amountCents)} · ${row.originLiteral || "Origem sem descrição"}`
    : "packageLabel" in row ? `${row.name} · ${row.packageLabel} · contagem em ${row.quantityUnit}` : row.name;
  const options = selected && !rows.some(row => key(row) === value) ? [selected, ...rows] : rows;
  return <div className="space-y-1 text-sm">
    {searchEnabled && <form className="flex gap-2" onSubmit={event => { event.preventDefault(); setQuery(search.trim()); }}>
      <Input aria-label={`Buscar ${label.toLowerCase()}`} value={search} onChange={event => setSearch(event.target.value)} placeholder="Nome do produto (mín. 2 letras)" />
      <Button type="submit" variant="outline" disabled={search.trim().length === 1}>Buscar</Button>
    </form>}
    <label htmlFor={selectId} className="font-semibold">{label}</label><select id={selectId} className={field} value={value} onChange={event => { const row = options.find(item => key(item) === event.target.value) ?? null; onChange(event.target.value, row); }} disabled={loading && !rows.length}>
      <option value="">Selecione pelo nome e contexto</option>{options.map(row => <option key={key(row)} value={key(row)}>{optionLabel(row)}</option>)}
    </select>
    {loading && <p role="status">Carregando {label.toLowerCase()}…</p>}
    {error && <p role="alert" className="text-ds-danger">{error} Nenhuma opção foi escolhida automaticamente.</p>}
    {!loading && !error && rows.length === 0 && <p>{cursor ? "Nenhuma opção elegível nesta página. Carregue a próxima." : "Nenhuma opção nesta consulta. Confira o recorte ou busque outro nome."}</p>}
    {cursor && <Button type="button" variant="outline" size="sm" disabled={loading} onClick={() => void load(cursor)}>Carregar mais produtos</Button>}
    {cursor && <p className="text-ds-ink-2">Há mais páginas. A lista acima contém somente os produtos carregados.</p>}
  </div>;
}

const emptyRule = (unitId: string): CashAuditRule => ({ id: crypto.randomUUID(), unitId, kind: "direct_expense", supplierTaxId: "", sourceId: undefined,
  accountPlanId: "", resultCenterId: "", description: "", items: [], approvalReference: "" });

export function RuleEditor({ units, rules, firstRunDate, onChange }: { units: Option[]; rules: CashAuditRule[]; firstRunDate: string; onChange: (rules: CashAuditRule[]) => void }) {
  const [editId, setEditId] = useState<string | null>(null);
  const [rule, setRule] = useState<CashAuditRule | null>(null);
  const [sourceDay, setSourceDay] = useState("");
  const [selectedSource, setSelectedSource] = useState<Source | null>(null);
  const [selectedAccount, setSelectedAccount] = useState<Option | null>(null);
  const [selectedCenter, setSelectedCenter] = useState<Option | null>(null);
  const [selectedProducts, setSelectedProducts] = useState<Record<number, Product>>({});
  const [error, setError] = useState("");
  const [removeId, setRemoveId] = useState<string | null>(null);
  const patch = (value: Partial<CashAuditRule>) => setRule(current => current ? { ...current, ...value } : null);
  const start = (value?: CashAuditRule) => {
    setRule(value ? structuredClone(value) : emptyRule(units[0]?.id ?? "")); setEditId(value?.id ?? null);
    setSourceDay(""); setSelectedSource(null); setSelectedAccount(null); setSelectedCenter(null); setSelectedProducts({}); setError("");
  };
  const save = () => {
    if (!rule) return;
    if (!rule.unitId || !/^\d{14}$/.test(rule.supplierTaxId) || rule.kind === "stock_purchase" && !/^\d{14}$/.test(rule.recipientTaxId ?? "")
      || !rule.accountPlanId || !rule.resultCenterId || rule.description.trim().length < 3 || rule.approvalReference.trim().length < 3
      || rule.kind === "direct_expense" && !rule.sourceId
      || rule.kind === "stock_purchase" && (!rule.items.length || rule.items.some(item => !item.productId || !item.receiptDescription.trim() || !item.receiptUnit.trim() || !item.quantityUnit || !(item.multiplier > 0)))) {
      setError("Complete CNPJ, origem ou itens exatos, conta, centro e referência da aprovação antes de guardar a regra."); return;
    }
    onChange(editId ? rules.map(item => item.id === editId ? rule : item) : [...rules, rule]);
    setRule(null); setEditId(null); setError("");
  };
  return <div className="space-y-3 text-sm">
    <h3 className="font-semibold">Regras aprovadas · {rules.length}</h3>
    {rules.length === 0 ? <p>Nenhuma regra. A rotina permanece suspensa até uma decisão explícita.</p> : <ul className="space-y-2">{rules.map(item => <li key={item.id} className="rounded-lg border border-ds-border p-3">
      <strong>{item.description}</strong> · {item.kind === "direct_expense" ? "Despesa direta" : "Compra de estoque"} · {units.find(unit => unit.id === item.unitId)?.name ?? "Unidade indisponível"}
      <p>Referência da aprovação: {item.approvalReference}</p><div className="mt-2 flex gap-2"><Button type="button" size="sm" variant="outline" onClick={() => start(item)}>Editar regra</Button><Button type="button" size="sm" variant="outline" onClick={() => setRemoveId(item.id)}>Remover regra</Button></div>
      {removeId === item.id && <InlineConfirm message="Remover esta regra do rascunho? A mudança só será aplicada ao salvar a configuração." confirmLabel="Remover regra" onConfirm={() => { onChange(rules.filter(row => row.id !== item.id)); setRemoveId(null); }} onCancel={() => setRemoveId(null)} />}
    </li>)}</ul>}
    {!rule ? <Button type="button" variant="outline" onClick={() => start()} disabled={!units.length}>Adicionar regra</Button> : <section className="space-y-3 rounded-xl border border-ds-border bg-ds-surface p-3" aria-label={editId ? "Editar regra" : "Adicionar regra"}>
      <h4 className="font-semibold">{editId ? "Editar" : "Adicionar"} regra aprovada</h4>
      <div className="grid gap-1"><label htmlFor="cash-audit-rule-unit" className="font-semibold">Unidade</label><select id="cash-audit-rule-unit" className={field} value={rule.unitId} onChange={event => { patch({ unitId: event.target.value, accountPlanId: "", resultCenterId: "", sourceId: undefined }); setSelectedAccount(null); setSelectedCenter(null); setSelectedSource(null); }}><option value="">Selecione</option>{units.map(unit => <option key={unit.id} value={unit.id}>{unit.name}</option>)}</select></div>
      <div className="grid gap-1"><label htmlFor="cash-audit-rule-kind" className="font-semibold">Tipo de regra</label><select id="cash-audit-rule-kind" className={field} value={rule.kind} onChange={event => { const kind = event.target.value as CashAuditRule["kind"]; patch({ kind, accountPlanId: "", sourceId: undefined, items: [], recipientTaxId: kind === "stock_purchase" ? "" : undefined }); setSelectedAccount(null); }}><option value="direct_expense">Despesa direta</option><option value="stock_purchase">Compra para estoque</option></select></div>
      <label className="grid gap-1 font-semibold">Descrição da decisão<Input value={rule.description} onChange={event => patch({ description: event.target.value })} /></label>
      <label className="grid gap-1 font-semibold">CNPJ do emissor<Input inputMode="numeric" maxLength={14} value={rule.supplierTaxId} onChange={event => patch({ supplierTaxId: event.target.value.replace(/\D/g, "") })} /></label>
      {rule.kind === "stock_purchase" && <label className="grid gap-1 font-semibold">CNPJ do destinatário<Input inputMode="numeric" maxLength={14} value={rule.recipientTaxId ?? ""} onChange={event => patch({ recipientTaxId: event.target.value.replace(/\D/g, "") })} /></label>}
      {rule.kind === "direct_expense" && <><label className="grid gap-1 font-semibold">Dia da sangria comprovada<Input type="date" value={sourceDay} onChange={event => { setSourceDay(event.target.value); patch({ sourceId: undefined }); setSelectedSource(null); }} /></label>
        <p className="text-ds-ink-2">Escolha uma sangria do fechamento desse dia. A primeira auditoria cobre os quinze dias anteriores a {firstRunDate || "data escolhida"}.</p>
        {sourceDay && <CatalogSelect<Source> label="Sangria comprovada" kind="sources" unitId={rule.unitId} day={sourceDay} value={rule.sourceId ?? ""} selected={selectedSource} onChange={(id, row) => { patch({ sourceId: id || undefined }); setSelectedSource(row); }} />}</>}
      <CatalogSelect<Option> label="Conta contábil" kind="accounts" unitId={rule.unitId} ruleKind={rule.kind} value={rule.accountPlanId} selected={selectedAccount} onChange={(id, row) => { patch({ accountPlanId: id }); setSelectedAccount(row); }} />
      <CatalogSelect<Option> label="Centro de resultado exclusivo da unidade" kind="centers" unitId={rule.unitId} value={rule.resultCenterId} selected={selectedCenter} onChange={(id, row) => { patch({ resultCenterId: id }); setSelectedCenter(row); }} />
      {rule.kind === "stock_purchase" && <div className="space-y-3"><h5 className="font-semibold">Itens exatos da nota</h5><p>Copie a descrição e a unidade como aparecem na nota. Informe a conversão aprovada para a unidade de contagem do produto.</p>
        {rule.items.map((item, index) => <div key={index} className="space-y-2 rounded-lg border border-ds-border p-3">
          <label className="grid gap-1 font-semibold">Texto exato do item na nota<Input value={item.receiptDescription} onChange={event => patch({ items: rule.items.map((row, i) => i === index ? { ...row, receiptDescription: event.target.value } : row) })} /></label>
          <label className="grid gap-1 font-semibold">Unidade escrita na nota<Input value={item.receiptUnit} onChange={event => patch({ items: rule.items.map((row, i) => i === index ? { ...row, receiptUnit: event.target.value } : row) })} /></label>
          <CatalogSelect<Product> label="Produto existente" kind="products" unitId={rule.unitId} value={item.productId} selected={selectedProducts[index]} searchEnabled onChange={(id, row) => { patch({ items: rule.items.map((old, i) => i === index ? { ...old, productId: id, quantityUnit: row?.quantityUnit ?? "" } : old) }); if (row) setSelectedProducts(current => ({ ...current, [index]: row })); }} />
          <p>Unidade de contagem: <strong>{item.quantityUnit || "selecione o produto"}</strong></p>
          <label className="grid gap-1 font-semibold">Multiplicador da unidade da nota para a contagem<Input type="number" min="0.000001" step="any" value={item.multiplier} onChange={event => patch({ items: rule.items.map((old, i) => i === index ? { ...old, multiplier: Number(event.target.value) } : old) })} /></label>
          <Button type="button" variant="outline" size="sm" onClick={() => patch({ items: rule.items.filter((_, i) => i !== index) })}>Remover item</Button>
        </div>)}<Button type="button" variant="outline" onClick={() => patch({ items: [...rule.items, { receiptDescription: "", receiptUnit: "", productId: "", quantityUnit: "", multiplier: 1 }] })}>Adicionar item da nota</Button></div>}
      <label className="grid gap-1 font-semibold">Referência da aprovação<Input value={rule.approvalReference} onChange={event => patch({ approvalReference: event.target.value })} /></label>
      {error && <p role="alert" className="text-ds-danger">{error}</p>}
      <div className="flex flex-wrap gap-2"><Button type="button" onClick={save}>Guardar regra no rascunho</Button><Button type="button" variant="outline" onClick={() => setRule(null)}>Cancelar edição</Button></div>
      <p className="text-ds-ink-2">A regra só entra em vigor após salvar a configuração com revisão atual.</p>
    </section>}
  </div>;
}
