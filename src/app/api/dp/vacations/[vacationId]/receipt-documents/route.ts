import { NextRequest, NextResponse } from 'next/server';

import { uploadDpVacationReceipt } from '@/features/hr/vacations/server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { toRouteAccessError } from '@/lib/security/route-access.server';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { currentWorkspaceMember } from '@/lib/security/workspace-membership.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type RouteContext = { params: Promise<{ vacationId: string }> };
const maxRequestBytes = 15 * 1024 * 1024 + 16 * 1024;
const path = '/api/dp/vacations/[vacationId]/receipt-documents';

function invalid(sizeExceeded = false) {
  return new AppError({
    code: sizeExceeded ? 'DP_VACATION_RECEIPT_UPLOAD_TOO_LARGE' : 'DP_VACATION_RECEIPT_UPLOAD_INVALID',
    kind: 'VALIDATION',
    httpStatus: sizeExceeded ? 413 : 400,
    safeMessage: 'Selecione um arquivo PDF, JPG ou PNG de até 15 MB.',
  });
}

async function receiptFile(request: NextRequest) {
  const contentType = request.headers.get('content-type') ?? '';
  if (!request.body || !/^multipart\/form-data\s*;/i.test(contentType)) throw invalid();
  if (Number(request.headers.get('content-length') ?? 0) > maxRequestBytes) throw invalid(true);
  let bytes = 0;
  const bounded = request.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      bytes += chunk.byteLength;
      if (bytes > maxRequestBytes) throw invalid(true);
      controller.enqueue(chunk);
    },
  }));
  const form = await new Response(bounded, { headers: { 'Content-Type': contentType } })
    .formData().catch(() => { throw invalid(bytes > maxRequestBytes); });
  const entries = [...form.entries()];
  const first = entries[0];
  if (entries.length !== 1 || first?.[0] !== 'file' || !(first[1] instanceof File)) throw invalid();
  return first[1];
}

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: 'dp.vacations.receipt-documents.upload',
  version: 1,
  surface: { method: 'POST', path },
  exposure: 'authenticated',
  identity: { kind: 'active-user' },
  authorization: { kind: 'permission', action: 'dp.vacation.approve' },
  resourceScope: { kind: 'custom', strategy: 'vacation-target-access' },
  input: { kind: 'schema', schema: 'dp.vacation.receipt-document.multipart', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'server-authoritative' },
  errorExposure: 'sanitized',
});

const enforcer = defineSecurityEnforcer<NextRequest, RouteContext, unknown, ServerUserContext, File, { id: string }>({
  id: 'dp-vacation-receipt-upload-v1',
  guarantees: ['authenticated-user', 'active-user', 'permission-checked', 'scope:vacation-target-access', 'input-validated', 'fields-allowlisted'],
  async enforce({ request, routeContext }) {
    const actor = await requireUser(request).catch((cause) => { throw toRouteAccessError(cause, 'DP_VACATION_RECEIPT'); });
    if (!currentWorkspaceMember(actor) || (!actor.isDefaultAdmin && actor.permissions.dp?.vacation?.approve !== true)) {
      throw new AppError({ code: 'DP_VACATION_FORBIDDEN', kind: 'AUTHORIZATION', safeMessage: 'Sem permissão para anexar o recibo.' });
    }
    const id = (await routeContext.params).vacationId;
    if (!/^[a-zA-Z0-9_-]{1,180}$/.test(id) || [...request.nextUrl.searchParams.keys()].length) throw invalid();
    return { actor, input: await receiptFile(request), resource: { id } };
  },
});

export const POST = secureRoute({ contract, enforcer }, async ({ security }) => {
  const result = await uploadDpVacationReceipt(security.actor, security.resource.id, security.input);
  return NextResponse.json(result, { status: 201, headers: { 'Cache-Control': 'private, no-store' } });
});
