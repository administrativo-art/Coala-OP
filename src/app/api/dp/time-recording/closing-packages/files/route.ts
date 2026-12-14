import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';

import { listClosingPackageFiles, readClosingPackageFile } from '@/features/dp/time-adjustments/closing-package.server';
import { closingPackageFilesQuerySchema } from '@/features/dp/time-adjustments/schemas';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Arquivos do pacote do fechamento para auditoria: lista as versões e entrega um arquivo, registrando o download. */
const contract = defineSecurityContract({
  schemaVersion: 1, id: 'dp.time-recording.closing-packages.files', version: 1,
  surface: { method: 'GET', path: '/api/dp/time-recording/closing-packages/files' }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'time-closure' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.time-closing-package.files', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'server-authoritative' }, errorExposure: 'sanitized',
});
type Query = z.infer<typeof closingPackageFilesQuerySchema>;
const enforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext, Query, { workspaceId: string }>({
  id: 'dp-time-closing-package-files-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:time-closure', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const parsed = closingPackageFilesQuerySchema.safeParse(uniqueQueryParams(request.nextUrl.searchParams));
    if (!parsed.success) throw new AppError({ code: 'PTRP_PACKAGE_INPUT_INVALID', kind: 'VALIDATION', safeMessage: 'Consulta inválida.' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  },
});

export const GET = secureRoute({ contract, enforcer }, async ({ security }) => {
  const { competence, employeeUid, version, attempt, file } = security.input;
  if (!file) {
    return NextResponse.json(await listClosingPackageFiles(security.actor, { competence, employeeUid }), { headers: { 'Cache-Control': 'private, no-store' } });
  }
  const found = await readClosingPackageFile(security.actor, { competence, employeeUid, version: version!, attempt: attempt!, file });
  return new NextResponse(new Uint8Array(found.bytes), { headers: {
    'Content-Type': found.contentType, 'Content-Disposition': `attachment; filename="${found.filename}"`, 'Cache-Control': 'private, no-store',
  } });
});
