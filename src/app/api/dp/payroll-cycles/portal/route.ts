import { NextResponse } from 'next/server';
import { operatorPayrollEnforcer, portalPayrollContract, portalPayrollHeaders as headers } from '@/features/service-portal/payroll-portal-route-security.server';
import { operatorPayrollQuery, operatorPayrollWrite } from '@/features/service-portal/payroll-portal-schemas';
import { enablePayrollPortal, postOperatorPayrollMessage, readOperatorPayrollPortal } from '@/features/service-portal/payroll-portal.server';
import { secureRoute } from '@/lib/security/secure-route.server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const path = '/api/dp/payroll-cycles/portal';

export const GET = secureRoute({ contract: portalPayrollContract('GET', path, 'rh'),
  enforcer: operatorPayrollEnforcer(operatorPayrollQuery, (input) => input.view === 'messages' ? 'view' : 'sendToAccountant') }, async ({ security }) =>
  NextResponse.json(await readOperatorPayrollPortal(security.actor, security.input), { headers }));
export const POST = secureRoute({ contract: portalPayrollContract('POST', path, 'rh'),
  enforcer: operatorPayrollEnforcer(operatorPayrollWrite, (input) => input.action === 'message' ? 'sendCorrections' : 'sendToAccountant') }, async ({ security }) =>
  NextResponse.json(await (security.input.action === 'enable'
    ? enablePayrollPortal(security.actor, security.input) : postOperatorPayrollMessage(security.actor, security.input)), { headers }));
