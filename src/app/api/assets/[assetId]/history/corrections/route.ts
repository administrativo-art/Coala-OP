import { NextRequest, NextResponse } from 'next/server';
import { correctionTargetSchema, historyCorrectionInputSchema } from '@/features/assets/history-details';
import { assertHistoryTarget, historyTargetReference, listHistoryCorrections, recordHistoryCorrection } from '@/features/assets/history-corrections.server';
import { boundedLimit } from '@/features/assets/read-model.server';
import type { ServerUserContext } from '@/lib/auth-server';
import { requireRouteUser } from '@/lib/security/route-access.server';
import { dbAdmin } from '@/lib/firebase-admin';
import { AppError } from '@/lib/observability/app-error';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import type { z } from 'zod';

export const runtime = 'nodejs';
type C = { params: Promise<{ assetId: string }> };
type R = { assetId: string; workspaceId: string };
async function loadResource(context: C): Promise<R> {
  const { assetId } = await context.params;
  const snapshot = await dbAdmin.collection('assets').doc(assetId).get();
  if (!snapshot.exists) throw new AppError({ code: 'ASSET_NOT_FOUND', kind: 'NOT_FOUND' });
  return { assetId, workspaceId: String(snapshot.get('workspaceId') ?? '') };
}
function authorize(actor: ServerUserContext, edit = false) {
  if (!actor.permissions.assets?.view || !actor.permissions.assets?.viewHistory || edit && !actor.permissions.assets?.edit) {
    throw new AppError({ code: 'ASSET_CORRECTION_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para esta operação no histórico.' });
  }
}
function assertScope(actor: ServerUserContext, resource: R) {
  if (actor.workspace_id !== resource.workspaceId) throw new AppError({ code: 'ASSET_CORRECTION_SCOPE', kind: 'AUTHORIZATION' });
}
const getContract = defineSecurityContract({ schemaVersion: 1, id: 'assets.history.corrections.list', version: 1, surface: { method: 'GET', path: '/api/assets/[assetId]/history/corrections' }, exposure: 'authenticated', identity: { kind: 'active-user' }, authorization: { kind: 'permission', action: 'assets.view-history' }, resourceScope: { kind: 'workspace' }, input: { kind: 'none' }, effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized' });
const postContract = defineSecurityContract({ schemaVersion: 1, id: 'assets.history.corrections.create', version: 1, surface: { method: 'POST', path: '/api/assets/[assetId]/history/corrections' }, exposure: 'authenticated', identity: { kind: 'active-user' }, authorization: { kind: 'permission', action: 'assets.edit' }, resourceScope: { kind: 'workspace' }, input: { kind: 'schema', schema: 'assets.history.correction', unknownFields: 'reject' }, effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const getEnforcer = createStandardSecurityEnforcer<NextRequest, C, unknown, ServerUserContext, undefined, R>(getContract, {
  authenticate: ({ request }) => requireRouteUser(request, 'ASSET_CORRECTION'), loadResource: ({ routeContext }) => loadResource(routeContext),
  authorize: ({ actor }) => authorize(actor), assertScope: ({ actor, resource }) => assertScope(actor, resource),
});
const postEnforcer = createStandardSecurityEnforcer<NextRequest, C, unknown, ServerUserContext, z.infer<typeof historyCorrectionInputSchema>, R>(postContract, {
  authenticate: ({ request }) => requireRouteUser(request, 'ASSET_CORRECTION'), loadResource: ({ routeContext }) => loadResource(routeContext),
  parseInput: async ({ request }) => {
    const parsed = historyCorrectionInputSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'ASSET_CORRECTION_INPUT_INVALID', kind: 'VALIDATION', safeMessage: parsed.error.issues[0]?.message ?? 'Retificação inválida.' });
    return parsed.data;
  },
  authorize: ({ actor }) => authorize(actor, true), assertScope: ({ actor, resource }) => assertScope(actor, resource),
});
export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ request, security }) => {
  const p = request.nextUrl.searchParams;
  const parsed = correctionTargetSchema.safeParse({ source: p.get('source'), id: p.get('id') });
  if (!parsed.success) throw new AppError({ code: 'ASSET_HISTORY_TARGET_INVALID', kind: 'VALIDATION' });
  const original = await historyTargetReference(parsed.data).get();
  assertHistoryTarget(security.resource, parsed.data, original.data());
  return NextResponse.json(await listHistoryCorrections(security.resource, parsed.data, Math.min(boundedLimit(p.get('limit'), 10), 20), p.get('cursor')), { headers: { 'Cache-Control': 'private, no-store' } });
});
export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security }) => {
  const result = await recordHistoryCorrection(security.resource, security.input, { userId: security.actor.userDoc.id, nameSnapshot: security.actor.userDoc.username });
  return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
});
