import { uniqueQueryParams } from '@/lib/security/unique-query-params';
import { NextResponse, type NextRequest } from 'next/server';
import type { z } from 'zod';
import { payrollContactQuerySchema, savePayrollContactSchema } from '@/features/dp/payroll-cycle/model';
import { readPayrollContact, savePayrollContact } from '@/features/dp/payroll-cycle/contact.server';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { AppError } from '@/lib/observability/app-error';
import { defineSecurityContract } from '@/lib/security/route-contract';
import { defineSecurityEnforcer } from '@/lib/security/enforcer';
import { secureRoute } from '@/lib/security/secure-route.server';
import { rethrowServerAuthenticationFailure } from '@/lib/server-authentication-failure';

export const runtime = 'nodejs'; export const dynamic = 'force-dynamic';
const path = '/api/dp/payroll-contacts' as const;
type Resource = { workspaceId: string };
const readContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-contacts.read', version: 1,
  surface: { method: 'GET', path }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-contact' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-contact.query', unknownFields: 'reject' },
  effects: { mode: 'read', audit: 'none' }, errorExposure: 'sanitized' });
const writeContract = defineSecurityContract({ schemaVersion: 1, id: 'dp.payroll-contacts.save', version: 1,
  surface: { method: 'PUT', path }, exposure: 'authenticated', identity: { kind: 'active-user' },
  authorization: { kind: 'custom', strategy: 'payroll-contact' }, resourceScope: { kind: 'workspace' },
  input: { kind: 'schema', schema: 'dp.payroll-contact.save', unknownFields: 'reject' },
  effects: { mode: 'write', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const readEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof payrollContactQuerySchema>, Resource>({ id: 'dp-payroll-contact-read-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-contact', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    const parsed = payrollContactQuerySchema.safeParse(uniqueQueryParams(request.nextUrl.searchParams));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_CONTACT_INPUT_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
const writeEnforcer = defineSecurityEnforcer<NextRequest, unknown, unknown, ServerUserContext,
  z.infer<typeof savePayrollContactSchema>, Resource>({ id: 'dp-payroll-contact-write-v1',
  guarantees: ['authenticated-user', 'active-user', 'authorization:payroll-contact', 'workspace-scoped', 'input-validated', 'fields-allowlisted'],
  async enforce({ request }) {
    const actor = await requireUser(request).catch((cause) => rethrowServerAuthenticationFailure(cause));
    if ([...request.nextUrl.searchParams.keys()].length) throw new AppError({ code: 'DP_PAYROLL_CONTACT_QUERY_INVALID', kind: 'VALIDATION' });
    const parsed = savePayrollContactSchema.safeParse(await request.json().catch(() => null));
    if (!parsed.success) throw new AppError({ code: 'DP_PAYROLL_CONTACT_INPUT_INVALID', kind: 'VALIDATION' });
    return { actor, input: parsed.data, resource: { workspaceId: actor.workspace_id } };
  } });
export const GET = secureRoute({ contract: readContract, enforcer: readEnforcer }, async ({ security }) =>
  NextResponse.json({ contact: await readPayrollContact(security.actor, security.input) }, { headers: { 'Cache-Control': 'private, no-store' } }));
export const PUT = secureRoute({ contract: writeContract, enforcer: writeEnforcer }, async ({ security }) =>
  NextResponse.json({ contact: await savePayrollContact(security.actor, security.input) }, { headers: { 'Cache-Control': 'private, no-store' } }));
