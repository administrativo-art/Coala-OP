import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from 'next/server';
import { assertBizneoAccess, BizneoAccessError } from '@/lib/integrations/bizneo-access';

const BASE_URL = 'https://coala.bizneohr.com/api/v1';

export type BizneoTaxon = {
  id: number;
  name: string;
  parent_id: number | null;
  taxonomy_id: number;
};

export const GET = secureRoute(employeeRoute("GET", "/api/integrations/bizneo/sync-taxons", "integrations-bizneo-sync-taxons-get", a => a.isDefaultAdmin || Boolean(a.permissions.dp.schedules.create || a.permissions.dp.schedules.edit || a.permissions.dp.settings.manageShifts)), async ({ request: req }) => {
  try {
    await assertBizneoAccess(req, 'schedules');
    const token = process.env.BIZNEO_TOKEN;
    if (!token) throw new Error('BIZNEO_TOKEN não configurado.');

    const all: BizneoTaxon[] = [];
    let page = 1;

    while (true) {
      const res = await fetch(
        `${BASE_URL}/taxons?token=${token}&page_size=100&page=${page}`,
        { headers: { Accept: 'application/json' } }
      );
      if (!res.ok) throw new Error(`Bizneo taxons: ${res.status}`);
      const data = await res.json();
      const taxons: BizneoTaxon[] = data.taxons ?? [];
      if (taxons.length === 0) break;
      all.push(...taxons);
      if (!data.pagination || page >= data.pagination.total_pages) break;
      page++;
    }

    return NextResponse.json({ success: true, taxons: all });
  } catch (e: any) {
    const message = 'Falha ao carregar locais do Bizneo.';
    const status = e instanceof BizneoAccessError ? e.status : 500;
    return NextResponse.json({ success: false, error: message }, { status });
  }
});
