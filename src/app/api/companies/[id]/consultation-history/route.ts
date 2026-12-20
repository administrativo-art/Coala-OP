import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebase-admin';
import { InternalCompanyRepository } from '@/lib/company/internal-company-repository';
import { canLookupCompany } from '../../_auth';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export const GET = secureRoute(employeeRoute<{ params: Promise<{ id: string }> }>(
  "GET", "/api/companies/[id]/consultation-history", "companies.canLookupCompany", canLookupCompany,
), async ({ routeContext: context, security }) => {
  const userContext = security.actor;
  if (!userContext) return jsonError('Não autorizado.', 401);
  if (!canLookupCompany(userContext)) return jsonError('Sem permissão para consultar histórico de CNPJ.', 403);

  const { id } = await context.params;
  const repository = new InternalCompanyRepository(dbAdmin);
  const history = await repository.getConsultationHistoryByEntityId(id);
  return NextResponse.json({ history });
});
