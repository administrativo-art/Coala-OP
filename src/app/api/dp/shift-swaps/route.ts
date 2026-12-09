import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import { listDpShiftSwaps } from '@/features/dp/shift-swaps/contract.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { z } from 'zod';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
type Context = { params: Promise<Record<string, never>> };
type Resource = { workspaceId: string };
const listSchema = z.object({ limit: z.coerce.number().int().min(1).max(50).default(25),
  cursor: z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();

const contract = defineSecurityContract({
  schemaVersion: 1, id: 'dp.shift-swaps.awaiting-dp.list', version: 1,
  surface: { method: 'GET', path: '/api/dp/shift-swaps' }, exposure: 'authenticated',
  identity: { kind: 'active-user' }, authorization: { kind: 'permission', action: 'dp.requests.review' },
  resourceScope: { kind: 'workspace' }, input: { kind: 'schema', schema: 'dp.shift-swaps.awaiting-dp.list', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized',
});
const enforcer = defineSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, z.infer<typeof listSchema>, Resource>({
  id: 'dp-shift-swaps-awaiting-dp-v1',
  guarantees: ['authenticated-user', 'active-user', 'permission-checked', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request);
    if (!actor.permissions.dp.view || !actor.permissions.dp.requests.review) {
      throw new AppError({ code: 'SHIFT_SWAP_DP_FORBIDDEN', kind: 'AUTHORIZATION' });
    }
    const parsed = listSchema.safeParse(uniqueQueryParams(request.nextUrl.searchParams));
    if (!parsed.success) throw new AppError({ code: 'SHIFT_SWAP_DP_QUERY_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});

export const GET = secureRoute({ contract, enforcer }, async ({ security }) =>
  NextResponse.json(await listDpShiftSwaps(security.actor, security.input), { headers: { 'Cache-Control': 'private, no-store' } }));
