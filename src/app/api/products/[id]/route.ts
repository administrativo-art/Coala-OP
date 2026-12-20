import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebase-admin';
import { InternalProductRepository } from '@/lib/barcode/internal-product-repository';
import type { Product } from '@/types';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

export const PUT = secureRoute(employeeRoute<{ params: Promise<{ id: string }> }>(
  "PUT", "/api/products/[id]", "products.item.put",
  a => a.isDefaultAdmin || a.permissions.registration.items.edit || a.permissions.purchasing.manageBaseItems,
), async ({ security, request, routeContext: context }) => {
  const userContext = security.actor;
  if (!userContext) return jsonError('Não autorizado.', 401);
  const permissions = userContext.permissions;
  if (!userContext.isDefaultAdmin && !permissions.registration.items.edit && !permissions.purchasing.manageBaseItems) {
    return jsonError('Sem permissão para atualizar produtos.', 403);
  }

  const { id } = await context.params;
  const body = (await request.json().catch(() => ({}))) as Partial<Product>;
  const repository = new InternalProductRepository(dbAdmin);
  const result = await repository.updateProduct(id, body, userContext.decoded.uid);
  return NextResponse.json(result);
});
