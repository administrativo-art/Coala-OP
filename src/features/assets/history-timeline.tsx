'use client';

import { ClipboardCheck, FileText, History, MapPin, UserRound, Wrench } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Asset } from '@/types';
import { Button } from '@/components/ui/button';
import { formatMaintenanceDate } from './maintenance-ui';
import { historyDay, provenDurationDays } from './history-details';
import type { AssetHistoryRow } from './history-pagination';

function durationLabel(days: number) { return days === 0 ? 'Menos de 1 dia' : `${days} ${days === 1 ? 'dia' : 'dias'}`; }

export function HistoryCurrentSummary({ asset }: { asset: Asset }) {
  const now = new Date().toISOString();
  const facts = [
    { label: 'Local atual', value: asset.currentLocation?.nameSnapshot || asset.currentKioskName || 'Não informado',
      since: asset.currentLocation?.since, days: provenDurationDays(asset.currentLocation?.since, now, asset.currentLocation?.sourceEventId) },
    { label: 'Posse atual', value: asset.custody?.holderNameSnapshot || 'Não informada',
      since: asset.custody?.since, days: provenDurationDays(asset.custody?.since, now, asset.custody?.sourceEventId, asset.custody?.legacyImported) },
  ];
  return <section aria-label="Situação atual do patrimônio" className="grid grid-cols-2 gap-3">
    {facts.map(fact => <dl key={fact.label} className="min-w-0 rounded-xl border bg-ds-surface p-3">
      <dt className="text-xs font-semibold text-ds-ink-muted">{fact.label}</dt>
      <dd className="mt-1 break-words text-sm font-bold text-ds-ink">{fact.value}</dd>
      <dd className="mt-1 text-xs text-ds-ink-muted">{fact.days === null ? 'Início não informado' : `Desde ${formatMaintenanceDate(fact.since)} · ${durationLabel(fact.days)}`}</dd>
    </dl>)}
  </section>;
}

export function LifecycleHistoryCard({ item }: { item: AssetHistoryRow }) {
  const info = item.lifecycle!;
  const retroactive = info.recordedAt && info.effectiveAt && historyDay(info.recordedAt) > historyDay(info.effectiveAt);
  return <article className="space-y-3 rounded-xl border bg-card p-4">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h4 className="text-sm font-bold">{info.kind === 'location' ? 'Mudança de local' : 'Transferência de posse'}</h4>
      <span className="text-xs text-muted-foreground">{info.effectiveAt ? `Movimentação em ${formatMaintenanceDate(info.effectiveAt, true)}` : 'Data da movimentação não informada'}</span>
    </div>
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 text-sm">
      <div className="min-w-0"><p className="text-xs text-muted-foreground">De</p><p className="break-words font-medium">{info.fromLabel || 'Origem não informada'}</p></div>
      <span aria-label="para" className="text-lg text-ds-ink-muted">→</span>
      <div className="min-w-0"><p className="text-xs text-muted-foreground">Para</p><p className="break-words font-semibold">{info.toLabel || 'Destino não informado'}</p></div>
    </div>
    {info.previousDurationDays !== null ? <p className="text-xs text-muted-foreground">Permanência anterior · {durationLabel(info.previousDurationDays)}</p> : null}
    {item.description ? <p className="whitespace-pre-wrap break-words text-sm">{item.description}</p> : null}
    {retroactive ? <p className="text-xs font-semibold text-ds-ink-muted">Lançamento retroativo</p> : null}
    <details className="text-xs text-muted-foreground">
      <summary className="cursor-pointer font-medium">Ver detalhes</summary>
      <div className="mt-2 space-y-1">
        <p>{info.recordedAt ? `Registrado em ${formatMaintenanceDate(info.recordedAt, true)}` : 'Data do registro não informada'}</p>
        {info.actorLabel ? <p>Registrado por · {info.actorLabel}</p> : null}
        {info.performedByLabel ? <p>Realizado por · {info.performedByLabel}</p> : null}
        {item.description ? <p className="whitespace-pre-wrap break-words">Motivo ou observação · {item.description}</p> : null}
      </div>
    </details>
  </article>;
}

export function HistoryTimeline({ items, renderCard, canCorrect, onCorrect, onMoreCorrections, correctionsLoading }: {
  items: AssetHistoryRow[];
  renderCard: (item: AssetHistoryRow) => ReactNode;
  canCorrect: boolean;
  onCorrect: (item: AssetHistoryRow) => void;
  onMoreCorrections: (item: AssetHistoryRow) => void;
  correctionsLoading?: string | null;
}) {
  const groups = new Map<string, AssetHistoryRow[]>();
  for (const item of items) {
    const day = historyDay(item.at);
    groups.set(day, [...(groups.get(day) ?? []), item]);
  }
  return <div className="space-y-5" aria-label="Linha do tempo do patrimônio">{[...groups].map(([day, events]) => (
    <section key={day} aria-label={day === 'unknown' ? 'Data não informada' : formatMaintenanceDate(day)} className="space-y-3">
      <h3 className="text-xs font-bold text-ds-ink-muted">{day === 'unknown' ? 'Data não informada' : formatMaintenanceDate(day)}</h3>
      <ol className="ml-2 space-y-4 border-l border-ds-border pl-5">{events.map(item => {
        const Icon = item.lifecycle?.kind === 'location' ? MapPin : item.lifecycle?.kind === 'custody' ? UserRound
          : item.source === 'maintenance' ? Wrench : item.source === 'audit' ? ClipboardCheck : item.source === 'document' ? FileText : History;
        const key = `${item.source}:${item.id}`;
        return <li key={key} className="relative min-w-0">
          <span className="absolute -left-[33px] top-3 grid h-6 w-6 place-items-center rounded-full border border-ds-border bg-ds-input text-ds-ink ring-4 ring-ds-input"><Icon aria-hidden="true" className="h-3.5 w-3.5" /></span>
          {item.lifecycle ? <LifecycleHistoryCard item={item} /> : renderCard(item)}
          {item.corrections?.items.length || canCorrect && item.canCorrect ? <details className="mt-2 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground">
            <summary className="cursor-pointer font-medium">{item.corrections?.items.length ? 'Informações retificadas' : 'Retificações do registro'}</summary>
            <div className="mt-2 space-y-3">
              {item.corrections?.items.map(correction => <div key={correction.id} className="space-y-1 border-l-2 border-ds-border pl-3">
                <p className="font-semibold">Retificação · {formatMaintenanceDate(correction.createdAt, true)}</p>
                <p className="whitespace-pre-wrap break-words text-foreground">{correction.correction}</p>
                <p className="whitespace-pre-wrap break-words">Motivo · {correction.reason}</p>
                <p>Registrada por · {correction.actorLabel}</p>
              </div>)}
              {item.corrections?.nextCursor ? <Button type="button" variant="ghost" size="sm" disabled={correctionsLoading === key} onClick={() => onMoreCorrections(item)}>Carregar retificações anteriores</Button> : null}
              {canCorrect && item.canCorrect ? <Button type="button" variant="outline" size="sm" onClick={() => onCorrect(item)}>Retificar informações</Button> : null}
            </div>
          </details> : null}
        </li>;
      })}</ol>
    </section>
  ))}</div>;
}
