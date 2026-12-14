"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { InlineConfirm } from "@/components/patterns/inline-confirm";
import { useAuthenticatedApi } from "@/hooks/use-authenticated-api";
import type { Entity } from "@/types";
import { cnpjDigits, linkExactSupplier, lookupSupplierCnpj, supplierGroupDirectory, supplierGroupPage, supplierHistoryPage, type Establishment, type GroupPage, type GroupDirectory, type HistoryPage, type Lookup } from "./supplier-group-client";


export function SupplierGroupPanel({ open, onOpenChange, entity, canView, canAdd, canEdit, canViewHistory }: {
  open: boolean; onOpenChange: (open: boolean) => void; entity: Entity | null;
  canView: boolean; canAdd: boolean; canEdit: boolean; canViewHistory: boolean;
}) {
  const api = useAuthenticatedApi();
  const [groupId, setGroupId] = useState<string | null>(null);
  const [group, setGroup] = useState<GroupPage | null>(null);
  const [directory, setDirectory] = useState<GroupDirectory | null>(null);
  const [name, setName] = useState("");
  const [cnpj, setCnpj] = useState("");
  const [lookup, setLookup] = useState<Lookup | null>(null);
  const [label, setLabel] = useState("");
  const [history, setHistory] = useState<HistoryPage | null>(null);
  const [historyEntity, setHistoryEntity] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirmUnlink, setConfirmUnlink] = useState<string | null>(null);
  useEffect(() => {
    setGroupId(open ? entity?.supplierGroupId ?? null : null);
    setGroup(null); setDirectory(null); setHistory(null); setLookup(null); setCnpj(""); setError(null); setName(""); setLabel("");
  }, [open, entity?.id, entity?.supplierGroupId]);

  const loadGroup = useCallback(async (id: string, cursor?: string) => {
    const page = await supplierGroupPage(api, id, cursor);
    setGroup((previous) => cursor && previous ? { ...page, establishments: [...previous.establishments, ...page.establishments] } : page);
    setName(page.group.name);
  }, [api]);
  const loadDirectory = useCallback(async (cursor?: string) => {
    const page = await supplierGroupDirectory(api, cursor);
    setDirectory((previous) => cursor && previous ? { ...page, groups: [...previous.groups, ...page.groups] } : page);
  }, [api]);
  useEffect(() => {
    if (!open || !canView) return;
    void loadDirectory().catch(() => setError("Não foi possível carregar os grupos existentes."));
  }, [open, canView, loadDirectory]);
  useEffect(() => {
    if (!open || !canView || !groupId) return;
    let live = true;
    void loadGroup(groupId).catch(() => { if (live) setError("Não foi possível carregar o grupo."); });
    return () => { live = false; };
  }, [open, canView, groupId, loadGroup]);

  const run = async (action: Record<string, string>, after?: (result: { id: string }) => void) => {
    setBusy(true); setError(null);
    try {
      const result = await api<{ id: string }>("/api/registry/supplier-groups", { method: "POST", json: action });
      after?.(result);
      if (action.action !== "create" && groupId) await loadGroup(groupId);
    } catch { setError("Não foi possível alterar o grupo. Confira o cadastro e tente novamente."); }
    finally { setBusy(false); }
  };
  const link = async (targetGroupId: string, exactCnpj: string, target: Establishment, title: string) => {
    setBusy(true); setError(null);
    try { await linkExactSupplier(api, targetGroupId, exactCnpj, target, title); await loadGroup(targetGroupId); }
    catch { setError("Não foi possível vincular o estabelecimento. Confira o CNPJ e o grupo."); }
    finally { setBusy(false); }
  };
  const find = async () => {
    setLookup(null); setError(null);
    if (cnpjDigits(cnpj).length !== 14) { setError("Informe os 14 dígitos do CNPJ."); return; }
    setBusy(true);
    try { setLookup(await lookupSupplierCnpj(api, cnpj)); }
    catch { setError("Não foi possível consultar o CNPJ no cadastro."); }
    finally { setBusy(false); }
  };
  const loadHistory = async (cursor?: string) => {
    if (!groupId || !canViewHistory) return;
    setBusy(true); setError(null);
    try {
      const page = await supplierHistoryPage(api, { groupId, entityId: historyEntity }, cursor);
      setHistory((previous) => cursor && previous ? { ...page, purchases: [...previous.purchases, ...page.purchases] } : page);
    } catch { setError("Não foi possível carregar o histórico."); }
    finally { setBusy(false); }
  };
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="max-h-[90vh] max-w-2xl overflow-y-auto">
    <DialogHeader><DialogTitle>Estabelecimentos do fornecedor</DialogTitle><DialogDescription>Cada estabelecimento mantém seu próprio CNPJ, endereço e obrigações. O grupo é apenas comercial.</DialogDescription></DialogHeader>
    {!canView ? <p>Seu perfil não permite consultar o cadastro.</p> : <div className="space-y-5">
      <p className="text-sm">Cadastro selecionado: <strong>{entity?.name}</strong> · {entity?.document}</p>
      {!entity?.supplierGroupId && <div className="space-y-2"><h3 className="font-semibold">Escolher grupo existente</h3><p className="text-sm">Selecione um grupo comercial para conferir seus estabelecimentos e vincular este CNPJ explicitamente.</p>{directory?.groups.length ? directory.groups.map((item) => <Button key={item.id} variant="outline" className="mr-2" onClick={() => { setGroupId(item.id); setGroup(null); setHistory(null); }}>{item.name}</Button>) : <p className="text-sm">Nenhum grupo nesta página.</p>}{directory?.nextCursor && <Button variant="outline" disabled={busy} onClick={() => void loadDirectory(directory.nextCursor!)}>Carregar mais grupos</Button>}</div>}
      {!groupId && canAdd && canEdit && <div className="space-y-2"><label htmlFor="supplier-group-name">Criar grupo comercial</label><Input id="supplier-group-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="Ex.: Mateus"/><Button disabled={busy || name.trim().length < 2} onClick={() => void run({ action: "create", name: name.trim() }, ({ id }) => { setGroupId(id); if (entity) void link(id, entity.document, { id: entity.id, name: entity.name, document: entity.document }, entity.fantasyName || entity.name); })}>Criar grupo e vincular cadastro</Button></div>}
      {groupId && <>
        {entity && !entity.supplierGroupId && canEdit && <div className="space-y-2"><Input aria-label="Rótulo do cadastro selecionado" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Rótulo deste estabelecimento"/><Button disabled={busy || !label.trim()} onClick={() => void link(groupId, entity.document, { id: entity.id, name: entity.name, document: entity.document }, label)}>Vincular cadastro selecionado</Button></div>}
        <div className="space-y-2"><label htmlFor="supplier-group-rename">Nome do grupo</label><div className="flex gap-2"><Input id="supplier-group-rename" value={name} onChange={(event) => setName(event.target.value)} disabled={!canEdit}/>{canEdit && <Button disabled={busy || name.trim().length < 2 || name.trim() === group?.group.name} onClick={() => void run({ action: "rename", groupId, name: name.trim() })}>Renomear grupo</Button>}</div></div>
        <div className="space-y-2"><h3 className="font-semibold">Estabelecimentos</h3>{group?.establishments.length ? group.establishments.map((item) => <div key={item.id} className="rounded-xl border border-[var(--ds-border)] p-3 text-sm"><strong>{item.establishmentLabel || item.name}</strong><div>{item.name} · {item.document}</div>{canEdit && <>{confirmUnlink === item.id ? <InlineConfirm message={`Desvincular ${item.name} deste grupo?`} onCancel={() => setConfirmUnlink(null)} onConfirm={() => { void run({ action: "unlink", groupId, entityId: item.id }); setConfirmUnlink(null); }} /> : <Button variant="outline" disabled={busy} onClick={() => setConfirmUnlink(item.id)}>Desvincular estabelecimento</Button>}</>}</div>) : <p className="text-sm">Nenhum estabelecimento vinculado.</p>}{group?.nextCursor && <Button variant="outline" disabled={busy} onClick={() => void loadGroup(groupId, group.nextCursor!)}>Carregar mais estabelecimentos</Button>}</div>
        {canEdit && <div className="space-y-2"><h3 className="font-semibold">Adicionar estabelecimento</h3><p className="text-sm">Procure primeiro pelo CNPJ completo. Um cadastro existente pode ser vinculado sem alterar sua identidade fiscal.</p><div className="flex gap-2"><Input aria-label="CNPJ do estabelecimento" value={cnpj} onChange={(event) => { setCnpj(event.target.value); setLookup(null); }} placeholder="00.000.000/0000-00"/><Button disabled={busy || cnpjDigits(cnpj).length !== 14} onClick={() => void find()}>Procurar CNPJ</Button></div>{lookup?.status === "found" && lookup.entities.map((item) => <div key={item.id} className="space-y-2 rounded-xl border border-[var(--ds-border)] p-3 text-sm"><p>{item.name} · {item.document}</p>{item.supplierGroupId && item.supplierGroupId !== groupId ? <p>Este cadastro já pertence a outro grupo. Confira antes de mover.</p> : <><Input aria-label="Rótulo do estabelecimento" value={label} onChange={(event) => setLabel(event.target.value)} placeholder="Ex.: Calhau"/><Button disabled={busy || !label.trim() || item.supplierGroupId === groupId} onClick={() => void link(groupId, cnpj, item, label)}>Vincular estabelecimento</Button></>}</div>)}{lookup?.status === "denied" && <p>Não foi possível consultar o cadastro: acesso negado.</p>}{lookup?.status === "unavailable" && <p>Não foi possível consultar o cadastro agora.</p>}{lookup?.status === "absent" && <p>CNPJ não encontrado. Use “Adicionar cadastro” para criar uma entidade com endereço próprio.</p>}{(lookup?.status === "ambiguous" || lookup?.status === "inconclusive") && <p>Cadastro incerto. Confira o CNPJ antes de criar ou vincular.</p>}</div>}
        {canViewHistory && <div className="space-y-2"><h3 className="font-semibold">Histórico de compras locais</h3><p className="text-sm">Apenas compras novas com estabelecimento registrado aparecem aqui. Compras antigas não foram agrupadas retroativamente.</p><select className="rounded border p-2" aria-label="Filtrar estabelecimento" value={historyEntity ?? ""} onChange={(event) => { setHistoryEntity(event.target.value || null); setHistory(null); }}><option value="">Grupo</option>{group?.establishments.map((item) => <option key={item.id} value={item.id}>{item.establishmentLabel || item.name} · {item.document}</option>)}</select><Button variant="outline" disabled={busy} onClick={() => void loadHistory()}>Carregar histórico</Button>{history?.purchases.length === 0 && <p>Nenhuma compra neste recorte.</p>}{history?.purchases.map((purchase) => <div key={purchase.id} className="rounded-xl border border-[var(--ds-border)] p-3 text-sm"><strong>{purchase.supplierEstablishmentLabel || purchase.supplierName}</strong> · {purchase.supplierTaxId}<div>{purchase.purchaseDate.split("-").reverse().join("/")} · {new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(purchase.totalCents / 100)}</div></div>)}{history?.nextCursor && <Button variant="outline" disabled={busy} onClick={() => void loadHistory(history.nextCursor!)}>Carregar mais compras</Button>}</div>}
      </>}
      {error && <p role="alert" className="text-sm text-[var(--ds-danger)]">{error}</p>}
    </div>}
  </DialogContent></Dialog>;
}
