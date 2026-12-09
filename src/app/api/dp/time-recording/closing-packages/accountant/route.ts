import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';

import { readAccountantList } from '@/features/dp/time-adjustments/closing-accountant.server';
import { closingAccountantQuerySchema } from '@/features/dp/time-adjustments/schemas';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Lista do fechamento para o contador: PDF gerado na hora, com o download registrado. */
const contract = defineSecurityContract({
  schemaVersion: 1, id: 'dp.time-recording.closing-packages.accountant', version: 1,
  surface: { method: 'GET', path: '/api/dp/time-recording/closing-packages/accountant' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'time-closure' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.time-closing-package.accountant', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized',
});
type Query = z.infer<typeof closingAccountantQuerySchema>;
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, Query, { workspaceId: string }>({
  id: 'dp-time-closing-package-accountant-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:time-closure', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const parsed = closingAccountantQuerySchema.safeParse(uniqueQueryParams(request.nextUrl.searchParams));
    if (!parsed.success) throw new AppError({ code: 'PTRP_ACCOUNTANT_INPUT_INVALID', kind: 'VALIDATION', safeMessage: 'Consulta inválida.' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});

export const GET = secureRoute({ contract, enforcer }, async ({ security }) => {
  const found = await readAccountantList(security.actor, security.input);
  return new NextResponse(new Uint8Array(found.bytes), { headers: {
    'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${found.filename}"`, 'Cache-Control': 'private, no-store',
  } });
});
