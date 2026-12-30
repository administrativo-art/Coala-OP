import { NextResponse, type NextRequest } from 'next/server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { secureRoute } from '@/lib/security/secure-route.server';
import {
  getDiarist, listDiarists, lookupActiveDiaristByCpf, mutateDiarist, previewDiaristInactivation, requireDiaristManagement,
} from '@/features/dp/diarists/directory.server';
import { diaristDirectoryPostSchema, diaristDirectoryQuerySchema } from '@/features/dp/diarists/schemas';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const headers = { 'Cache-Control': 'private, no-store' };

const getContract = defineSecurityContract({
  schemaVersion: 1, id: 'dp.diarists.get', version: 1, surface: { method: 'GET', path: '/api/dp/diarists' },
  exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'permission', action: 'dp.diarists.manage' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.diarist.directory-query', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized',
});
const postContract = defineSecurityContract({
  schemaVersion: 1, id: 'dp.diarists.post', version: 1, surface: { method: 'POST', path: '/api/dp/diarists' },
  exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'permission', action: 'dp.diarists.manage' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.diarist.directory-post', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized',
});
type Query = ReturnType<typeof diaristDirectoryQuerySchema.parse>;
type PostInput = ReturnType<typeof diaristDirectoryPostSchema.parse>;
type Scope = { workspaceId: string };

const getEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, Query, Scope>({
  id: 'dp-diarists-read-v1',
  guarantees: ['authenticated-user', 'active-user', 'permission-checked', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch(rethrowServerAuthenticationFailure);
    requireDiaristManagement(actor);
    const parsed = diaristDirectoryQuerySchema.safeParse(Object.fromEntries(request.nextUrl.searchParams));
    if (!parsed.success) throw new AppError({ code: 'DP_DIARIST_QUERY_INVALID', kind: 'VALIDATION', safeMessage: 'Revise os filtros do cadastro de diaristas.' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});

const postEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, PostInput, Scope>({
  id: 'dp-diarists-write-v1',
  guarantees: ['authenticated-user', 'active-user', 'permission-checked', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch(rethrowServerAuthenticationFailure);
    requireDiaristManagement(actor);
    const parsed = diaristDirectoryPostSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_DIARIST_INPUT_INVALID', kind: 'VALIDATION', safeMessage: 'Revise os dados do cadastro e confirme a operação.' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});

export const GET = secureRoute({ contract: getContract, enforcer: getEnforcer }, async ({ security: { actor, input } }) => {
  if ('diaristId' in input) {
    const data = input.preview ? await previewDiaristInactivation(actor, input.diaristId) : await getDiarist(actor, input.diaristId);
    return NextResponse.json(data, { headers });
  }
  return NextResponse.json(await listDiarists(actor, input.status, input.cursor), { headers });
});

export const POST = secureRoute({ contract: postContract, enforcer: postEnforcer }, async ({ security: { actor, input } }) => {
  const result = input.action === 'lookup_cpf' ? await lookupActiveDiaristByCpf(actor, input.cpf) : await mutateDiarist(actor, input);
  return NextResponse.json(result, { headers });
});
