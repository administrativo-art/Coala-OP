import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebase-admin';
import { InternalProductRepository } from '@/lib/barcode/internal-product-repository';
import type { ProductSavePayload } from '@/lib/barcode/product-lookup-types';
import { AppError } from '@/lib/observability';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const POST = secureRoute({ ...employeeRoute("POST", "/api/products", "products",
  a => a.isDefaultAdmin || a.permissions.registration.items.add || a.permissions.purchasing.manageBaseItems,
), observability: { source: "api", operation: "save-product" } }, async ({ security, request }) => {
  const userContext = security.actor;
  const permissions = userContext.permissions;
  if (!userContext.isDefaultAdmin && !permissions.registration.items.add && !permissions.purchasing.manageBaseItems) {
    throw new AppError({
      code: "PRODUCT_CREATE_FORBIDDEN",
      kind: "AUTHORIZATION",
      safeMessage: "Sem permissão para salvar produtos.",
    });
  }

  const body = (await request.json().catch(() => ({}))) as ProductSavePayload;
  if (body.product?.id && !userContext.isDefaultAdmin && !permissions.registration.items.edit && !permissions.purchasing.manageBaseItems) {
    throw new AppError({ code: 'PRODUCT_EDIT_FORBIDDEN', kind: 'AUTHORIZATION' });
  }
  const repository = new InternalProductRepository(dbAdmin);
  const result = await repository.saveProduct(body, userContext.decoded.uid);
  return NextResponse.json(result, { status: 201 });
});
