import { currentWorkspaceMember } from "@/lib/security/workspace-membership.server";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { AppError } from "@/lib/observability";
import type { ServerUserContext } from "@/lib/auth-server";
import { WORKSPACE_ID } from "@/lib/workspace";
import { NextRequest, NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebase-admin';
import { authenticatedActorId, requireUser } from '@/lib/auth-server';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const validStatuses = new Set(['awaiting_delivery', 'in_conference', 'awaiting_stock', 'in_stock_entry',
  'partially_stocked', 'stocked', 'stocked_with_divergence', 'cancelled']);
function validOrderLine(data: FirebaseFirestore.DocumentData) {
  return typeof data.baseItemId === 'string' && !!data.baseItemId.trim()
    && typeof data.unit === 'string' && !!data.unit.trim()
    && Number.isFinite(data.quantityOrdered) && data.quantityOrdered > 0
    && Number.isFinite(data.unitPriceOrdered) && data.unitPriceOrdered >= 0;
}

const modes = new Set(['immediate_pickup', 'future_delivery']);
const itemStatuses = new Set(['pending', 'received', 'partial', 'divergent', 'cancelled']);
function validDate(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value));
}
function validReceiptLine(data: FirebaseFirestore.DocumentData) {
  return validOrderLine(data) && itemStatuses.has(data.status)
    && [data.totalConfirmed, data.quantityReceived, data.unitPriceConfirmed].every(n => Number.isFinite(n) && n >= 0);
}

const contract = defineSecurityContract({
  schemaVersion: 1, version: 1, id: "admin.fix-receipts",
  surface: { method: "POST", path: "/api/admin/fix-receipts" },
  exposure: "authenticated", identity: { kind: "active-user" },
  authorization: { kind: "custom", strategy: "default-admin" },
  resourceScope: { kind: "workspace" }, input: { kind: "none" },
  effects: { mode: "write", audit: "none" }, errorExposure: "sanitized",
});
type Context = { params: Promise<Record<string, never>> };
const enforcer = createStandardSecurityEnforcer<NextRequest, Context, unknown, ServerUserContext, undefined, string>(contract, {
  authenticate: ({ request }) => requireUser(request).catch(cause => {
    throw new AppError({ code: "RECEIPT_AUTH_REQUIRED", kind: "AUTHENTICATION", cause });
  }),
  authorize: ({ actor }) => {
    if (!actor.isDefaultAdmin) throw new AppError({ code: "RECEIPT_ADMIN_REQUIRED", kind: "AUTHORIZATION" });
  },
  loadResource: () => WORKSPACE_ID,
  assertScope: ({ actor, resource }) => {
    if (!resource || !currentWorkspaceMember(actor) || resource !== actor.workspace_id) throw new AppError({ code: "RECEIPT_ENVIRONMENT_INVALID", kind: "AUTHORIZATION" });
  },
});

export const POST = secureRoute({ contract, enforcer }, async ({ security: { resource: workspaceId, actor } }) => {
  const ordersSnap = await dbAdmin.collection('purchase_orders')
    .where('workspaceId', '==', workspaceId)
    .where('status', '==', 'confirmed')
    .get();

  const results = [];
  const pending: string[] = [];
  const now = new Date().toISOString();

  for (const orderDoc of ordersSnap.docs) {
    const orderId = orderDoc.id;
    const recovered = await dbAdmin.runTransaction(async transaction => {
      const current = await transaction.get(orderDoc.ref);
      const orderData = current.data();
      if (!orderData || orderData.workspaceId !== workspaceId || orderData.status !== 'confirmed') return null;
      if (typeof orderData.supplierId !== 'string' || !orderData.supplierId.trim()) return 'pending';
      const links = dbAdmin.collection('purchase_receipts').where('purchaseOrderId', '==', orderId);
      const local: FirebaseFirestore.QueryDocumentSnapshot[] = [];
      let cursor: FirebaseFirestore.QueryDocumentSnapshot | undefined;
      const deadline = Date.now() + 10000;
      for (;;) {
        if (Date.now() >= deadline) return 'pending';
        const page: FirebaseFirestore.QuerySnapshot = await transaction.get((cursor ? links.startAfter(cursor) : links).limit(100));
        if (Date.now() >= deadline) return 'pending';
        // Vínculo sem ambiente exige triagem para evitar duplicar recebimentos antigos.
        if (page.docs.some(doc => !doc.get('workspaceId'))) return 'pending';
        local.push(...page.docs.filter(doc => doc.get('workspaceId') === workspaceId));
        if (local.length > 1) return 'pending';
        if (page.size < 100) break;
        cursor = page.docs.at(-1);
      }
      const itemsSnap = await transaction.get(orderDoc.ref.collection('items').limit(499));
      if (Date.now() >= deadline) return 'pending';
      if (itemsSnap.empty || itemsSnap.size > 498 || itemsSnap.docs.some(doc =>
        !validOrderLine(doc.data()) || (doc.get('workspaceId') !== undefined && doc.get('workspaceId') !== workspaceId))) {
        return 'pending';
      }
      if (local.length) {
        const receipt = local[0];
        const lines = await transaction.get(receipt.ref.collection('items').limit(499));
        if (Date.now() >= deadline) return 'pending';
        const ids = new Set(lines.docs.map(doc => doc.get('purchaseOrderItemId')));
        const complete = receipt.get('supplierId') === orderData.supplierId && validStatuses.has(receipt.get('status'))
          && modes.has(receipt.get('receiptMode')) && validDate(receipt.get('expectedDate'))
          && validDate(receipt.get('createdAt')) && validDate(receipt.get('updatedAt'))
          && lines.size === itemsSnap.size && itemsSnap.docs.every(item => ids.has(item.id))
          && lines.docs.every(line => validReceiptLine(line.data()) && line.get('purchaseReceiptId') === receipt.id
            && (line.get('workspaceId') === undefined || line.get('workspaceId') === workspaceId));
        return complete ? null : 'pending';
      }
      const expectedDate = orderData.estimatedReceiptDate || orderData.paymentDueDate || now;
      if (!validDate(expectedDate) || (orderData.receiptMode && !modes.has(orderData.receiptMode))) return 'pending';
      if (Date.now() >= deadline) return 'pending';
      let totalEstimated = orderData.totalEstimated || 0;
      if (totalEstimated === 0) {
        itemsSnap.forEach(doc => { totalEstimated += doc.get('totalOrdered') || 0; });
        totalEstimated += orderData.deliveryFee || 0;
        transaction.update(orderDoc.ref, { totalEstimated });
      }
      const receiptRef = dbAdmin.collection('purchase_receipts').doc();
      const receiptMode = orderData.receiptMode || (orderData.paymentCondition === 'immediate' ? 'immediate_pickup' : 'future_delivery');

      transaction.create(receiptRef, {
        workspaceId,
        repairedBy: authenticatedActorId(actor), repairedAt: now, repairReason: "missing_receipt",
        purchaseOrderId: orderId,
        supplierId: orderData.supplierId,
        supplierName: orderData.supplierName || '',
        status: receiptMode === 'immediate_pickup' ? 'in_stock_entry' : 'awaiting_delivery',
        receiptMode,
        expectedDate,
        totalEstimated: totalEstimated || 0,
        totalConfirmed: 0,
        createdAt: now,
        updatedAt: now,
      });

      for (const itemDoc of itemsSnap.docs) {
        const item = itemDoc.data();
        const itemRef = receiptRef.collection('items').doc();
        transaction.create(itemRef, {
          workspaceId,
          purchaseReceiptId: receiptRef.id,
          purchaseOrderItemId: itemDoc.id,
          baseItemId: item.baseItemId,
          productId: item.productId ?? null,
          unit: item.unit,
          purchaseUnitType: item.purchaseUnitType || 'content',
          purchaseUnitLabel: item.purchaseUnitLabel || item.unit,
          quantityOrdered: item.quantityOrdered,
          unitPriceOrdered: item.unitPriceOrdered,
          quantityReceived: 0,
          unitPriceConfirmed: 0,
          totalConfirmed: 0,
          status: 'pending',
        });
      }

      return { orderId, receiptId: receiptRef.id, supplier: orderData.supplierName, total: totalEstimated };
    }).catch(() => 'pending' as const);
    if (typeof recovered === 'string') pending.push(orderId);
    else if (recovered) results.push(recovered);
  }

  return NextResponse.json({ ok: pending.length === 0, recovered: results, pending });
});
