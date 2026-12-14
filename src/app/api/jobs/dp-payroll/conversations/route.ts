import { timingSafeEqual } from 'node:crypto';
import { NextResponse, type NextRequest } from 'next/server';

import { closeInactivePayrollConversations } from '@/features/dp/payroll-cycle/payroll-conversations.server';
import { AppError } from '@/lib/observability/app-error';
import { createStandardSecurityEnforcer } from '@/lib/security/enforcer';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { secureRoute } from '@/lib/security/secure-route.server';
import { WORKSPACE_ID } from '@/lib/workspace';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
type StaticRouteContext = { params: Promise<Record<string, never>> };
const contract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll.conversations.inactivity', version: 1,
  surface: { method: 'POST', path: '/api/jobs/dp-payroll/conversations' }, exposure: 'internal-service',
  identity: { kind: 'service-job', service: 'firebase-scheduler' }, authorization: { kind: 'none' },
  resourceScope: { kind: 'workspace' }, input: { kind: 'none' },
  effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const enforcer = createStandardSecurityEnforcer<NextRequest, StaticRouteContext, unknown,
  { service: string }, undefined, { workspaceId: string }>(contract, {
  async authenticate({ request }) {
    const secret = process.env.SYSTEM_NOTICES_JOB_SECRET?.trim();
    const token = request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
    const left = Buffer.from(token), right = Buffer.from(secret ?? '');
    if (!secret || left.length !== right.length || !timingSafeEqual(left, right))
      throw new AppError({ code: 'JOB_AUTHENTICATION_REQUIRED', kind: 'AUTHENTICATION', safeMessage: 'Não autorizado.', reportable: false });
    if ([...request.nextUrl.searchParams.keys()].length || request.headers.get('content-type')?.split(';')[0] !== 'application/json'
      || (await request.text()).trim() !== '{}')
      throw new AppError({ code: 'DP_PAYSLIP_JOB_INPUT_INVALID', kind: 'VALIDATION' });
    return { service: 'firebase-scheduler' };
  },
  loadResource: () => ({ workspaceId: WORKSPACE_ID }),
  assertScope: ({ resource }) => {
    if (resource.workspaceId !== WORKSPACE_ID) throw new AppError({ code: 'JOB_WORKSPACE_FORBIDDEN', kind: 'AUTHORIZATION' });
  },
});
export const POST = secureRoute({ contract, enforcer, observability: { source: 'job-api', operation: 'dp-payroll-conversation-inactivity' } },
  async ({ security }) => NextResponse.json(await closeInactivePayrollConversations(security.resource.workspaceId),
    { headers: { 'Cache-Control': 'private, no-store' } }));
