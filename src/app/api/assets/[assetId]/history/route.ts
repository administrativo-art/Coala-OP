import { NextRequest, NextResponse } from 'next/server';
import { boundedLimit, consolidatedAssetHistory, historyCsv, historyPdf } from '@/features/assets/read-model.server';
import { historyFiltersSchema } from '@/features/assets/history-details';
import type { ServerUserContext } from '@/lib/auth-server';
import { requireRouteUser } from '@/lib/security/route-access.server';
import { dbAdmin } from '@/lib/firebase-admin';
import { AppError } from '@/lib/observability/app-error';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { WORKSPACE_ID } from '@/lib/workspace';

type C = { params: Promise<{ assetId: string }> };
type R = { id: string; workspaceId: string; code: string };
const contract = defineSecurityContract({ schemaVersion: 1, id: 'assets.history.export', version: 1, surface: { method: 'GET', path: '/api/assets/[assetId]/history' }, exposure: 'authenticated', identity: { kind: 'active-user' }, authorization: { kind: 'permission', action: 'assets.view-history' }, resourceScope: { kind: 'workspace' }, input: { kind: 'none' }, effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const enforcer = createStandardSecurityEnforcer<NextRequest, C, unknown, ServerUserContext, undefined, R>(contract, {
  authenticate: ({ request }) => requireRouteUser(request, 'ASSET_HISTORY'),
  async loadResource({ routeContext }) {
    const id = (await routeContext.params).assetId;
    const snapshot = await dbAdmin.collection('assets').doc(id).get();
    if (!snapshot.exists) throw new AppError({ code: 'ASSET_NOT_FOUND', kind: 'NOT_FOUND' });
    return { id, workspaceId: String(snapshot.get('workspaceId') ?? WORKSPACE_ID), code: String(snapshot.get('code') ?? id) };
  },
  authorize: ({ actor }) => { if (!actor.permissions.assets?.viewHistory) throw new AppError({ code: 'ASSET_HISTORY_FORBIDDEN', kind: 'AUTHORIZATION' }); },
  assertScope: ({ actor, resource }) => { if (actor.workspace_id !== resource.workspaceId) throw new AppError({ code: 'ASSET_HISTORY_SCOPE', kind: 'AUTHORIZATION' }); },
});
export const GET = secureRoute({ contract, enforcer }, async ({ request, security }) => {
  const p = request.nextUrl.searchParams, format = p.get('format') ?? 'json', kind = p.get('kind');
  if (kind && !['all', 'movement', 'custody', 'lifecycle', 'audit', 'maintenance', 'document'].includes(kind)) throw new AppError({ code: 'ASSET_HISTORY_KIND_INVALID', kind: 'VALIDATION' });
  if (!['json', 'csv', 'pdf'].includes(format)) throw new AppError({ code: 'ASSET_HISTORY_FORMAT_INVALID', kind: 'VALIDATION' });
  const filters = historyFiltersSchema.safeParse({ q: p.get('q') ?? '', from: p.get('from') || undefined, to: p.get('to') || undefined });
  if (!filters.success) throw new AppError({ code: 'ASSET_HISTORY_FILTER_INVALID', kind: 'VALIDATION', safeMessage: filters.error.issues[0]?.message ?? 'Filtros inválidos.' });
  const result = await consolidatedAssetHistory({ assetId: security.resource.id, workspaceId: security.resource.workspaceId }, {
    limit: boundedLimit(p.get('limit')), cursor: p.get('cursor'), kind, filters: filters.data, exportAll: format !== 'json',
  });
  if (format !== 'json' && result.truncated) throw new AppError({ code: 'ASSET_HISTORY_EXPORT_LIMIT', kind: 'VALIDATION', safeMessage: 'Há mais registros neste recorte. Restrinja o período antes de exportar o histórico completo.' });
  const headers = { 'Cache-Control': 'private, no-store' };
  if (format === 'csv') return new Response('\uFEFF' + historyCsv(result.items), { headers: { ...headers, 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="historico-${security.resource.code}.csv"` } });
  if (format === 'pdf') return new Response(new Uint8Array(await historyPdf(result.items)), { headers: { ...headers, 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="historico-${security.resource.code}.pdf"` } });
  return NextResponse.json(result, { headers });
});
