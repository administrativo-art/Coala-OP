import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { canViewPurchasing } from "@/lib/purchasing-permissions";
import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebase-admin';
import { BarcodeValidator } from '@/lib/barcode/barcode-validator';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export const GET = secureRoute(employeeRoute<{ params: Promise<{ codigo: string }> }>(
  "GET", "/api/products/barcode/[codigo]/sources", "products.barcode.get",
  a => a.isDefaultAdmin || a.permissions.registration.view || a.permissions.registration.items.add || canViewPurchasing(a.permissions),
), async ({ security, routeContext: context }) => {
  const userContext = security.actor;
  if (!userContext) return jsonError('Não autorizado.', 401);

  const { codigo } = await context.params;
  const validation = BarcodeValidator.validate(codigo);
  if (!validation.ok) return jsonError(validation.error, 400);

  const cacheSnap = await dbAdmin.collection('barcodeLookupCache').doc(validation.code).get();
  const sourcesSnap = await dbAdmin
    .collection('fontes_produto')
    .where('codigo_barras', '==', validation.code)
    .orderBy('data_consulta', 'desc')
    .limit(20)
    .get()
    .catch(() => null);

  return NextResponse.json({
    codigo_barras: validation.code,
    cache: localWorkspaceRecord(cacheSnap.data()) ? cacheSnap.data() : null,
    sources: sourcesSnap?.docs.filter(doc => localWorkspaceRecord(doc.data())).map((doc) => ({ ...doc.data(), id: doc.id })) ?? [],
  });
});
