import { NextRequest, NextResponse } from 'next/server';
import { dbAdmin } from '@/lib/firebase-admin';
import { requireUser, type ServerUserContext } from '@/lib/auth-server';
import { canViewPurchasing } from '@/lib/purchasing-permissions';
import {
  cancelStockCountTaskSafely,
  syncStockCountTaskSafely,
} from '@/features/stock-count/lib/task-sync';
import {
  saveWebStockCount,
  cancelStockCountSession,
} from '@/features/stock-count/lib/finalize';
import { type StockAuditSession } from '@/types';
import { startStockCountSession } from '@/features/stock-count/session-builder.server';
import { stockCountPublicError } from '@/features/stock-count/quantity-contract';
import { normalizeMeasurementUnit } from '@/lib/conversion';
import { canAccessUnit, resolveUnitAccess } from '@/lib/unit-access';
import { parseBaseProductStockLevels, BaseProductPolicyValidationError, writableBaseProductPayload } from '@/lib/base-product-stock-levels';
import { ZodError } from 'zod';
import type { Transaction } from 'firebase-admin/firestore';
import { toErrorResponse } from '@/lib/observability/api-error';
import { resolveRequestId, resolveCorrelationId } from '@/lib/observability/ids';
import { reportSystemError } from '@/lib/observability/reporter';
import { replenishmentPolicyEnabled } from '@/lib/replenishment-feature';
import { runMinimumStockRecalculation } from '@/lib/replenishment-recalculate';
import { companyEmailPurposeIndex } from '@/lib/company/company-process-contact';
import { entityPatchScopeAllowed } from '@/lib/registry/entity-patch-scope';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const WORKSPACE_ID = process.env.NEXT_PUBLIC_WORKSPACE_ID ?? 'coala';

class EntityPatchScopeChangedError extends Error {}
class EntityInactivationDeniedError extends Error {}

function jsonError(message: string, status = 400) {
  return NextResponse.json({ error: message }, { status });
}

async function getUserContext(request: NextRequest) {
  try {
    return await requireUser(request);
  } catch {
    return null;
  }
}

type RegistryAction = 'read' | 'create' | 'update' | 'delete';

function canUseRegistryResource(
  context: ServerUserContext,
  resource: string | undefined,
  action: RegistryAction,
) {
  if (context.isDefaultAdmin) return true;
  const permissions = context.permissions;

  if (resource === 'products') {
    if (action === 'read') {
      return permissions.registration.view ||
        permissions.stock.inventoryControl.view ||
        canViewPurchasing(permissions) ||
        permissions.commercial.technicalSheets.view;
    }
    if (action === 'create') {
      return permissions.registration.items.add ||
        permissions.purchasing.manageBaseItems ||
        permissions.commercial.technicalSheets.create;
    }
    if (action === 'update') {
      return permissions.registration.items.edit ||
        permissions.purchasing.manageBaseItems ||
        permissions.commercial.technicalSheets.edit;
    }
    return permissions.registration.items.delete ||
      permissions.commercial.technicalSheets.delete;
  }

  if (resource === 'base-products') {
    if (action === 'read') {
      return permissions.registration.view ||
        permissions.stock.view ||
        canViewPurchasing(permissions) ||
        permissions.pricing.view ||
        permissions.commercial.technicalSheets.view;
    }
    if (action === 'create') {
      return permissions.registration.baseProducts.add ||
        permissions.purchasing.manageBaseItems ||
        permissions.commercial.technicalSheets.create;
    }
    if (action === 'update') {
      return permissions.registration.baseProducts.edit ||
        permissions.purchasing.manageBaseItems ||
        permissions.commercial.technicalSheets.edit;
    }
    return permissions.registration.baseProducts.delete ||
      permissions.commercial.technicalSheets.delete;
  }

  if (resource === 'entities') {
    if (action === 'read') {
      return permissions.registration.view || canViewPurchasing(permissions);
    }
    if (action === 'create') return permissions.registration.entities.add;
    if (action === 'update') return permissions.registration.entities.edit;
    return permissions.registration.entities.delete;
  }

  if (resource === 'stock-audit') {
    if (action === 'read') {
      return permissions.stock.stockCount.view || permissions.stock.audit.view;
    }
    if (action === 'create') {
      return permissions.stock.stockCount.perform || permissions.stock.audit.start;
    }
    if (action === 'update') {
      return permissions.stock.stockCount.perform || permissions.stock.audit.start ||
        permissions.stock.stockCount.approve ||
        permissions.stock.audit.approve;
    }
    return permissions.stock.stockCount.approve || permissions.stock.audit.approve;
  }

  if (resource === 'competitors') {
    return action === 'read' && permissions.pricing.view;
  }

  if (resource === 'operational-categories') {
    return action === 'read'
      ? canViewPurchasing(permissions)
      : permissions.purchasing.manageBaseItems;
  }

  return false;
}

function permissionError() {
  return jsonError('Sem permissão para esta operação.', 403);
}

function errorStatus(error: unknown, fallback = 400) {
  return typeof error === 'object' && error !== null && 'code' in error && typeof error.code === 'number'
    ? error.code
    : fallback;
}

function normalizeEntityDocument(value: unknown) {
  return typeof value === 'string' ? value.replace(/\D/g, '') : '';
}

function normalizeRegistryMeasurementUnit(resource: string | undefined, body: Record<string, any>) {
  if (!['products', 'base-products'].includes(resource ?? '') || typeof body.unit !== 'string') {
    return body;
  }
  return { ...body, unit: normalizeMeasurementUnit(body.unit) };
}

async function directUnitsExist(stockLevels: Record<string, { supplyMode?: string }>, transaction?: Transaction) {
  for (const [kioskId, level] of Object.entries(stockLevels)) {
    if (level.supplyMode !== 'direct') continue;
    const kioskRef = dbAdmin.collection('kiosks').doc(kioskId);
    const unitsQuery = dbAdmin.collection('dp_units').where('externalId', '==', kioskId).limit(3);
    const [kiosk, units] = await Promise.all([
      transaction ? transaction.get(kioskRef) : kioskRef.get(),
      transaction ? transaction.get(unitsQuery) : unitsQuery.get(),
    ]);
    if (!kiosk.exists || kiosk.get('isArchived') === true || !units.docs.some(doc => {
      const unit = doc.data();
      return unit.externalSource === 'kiosk' && unit.isArchived !== true &&
        ['commercial', 'mixed'].includes(unit.stockRole ?? 'commercial');
    })) return false;
  }
  return true;
}

async function assertUniqueEntityDocument(value: unknown, workspaceId: string, currentId?: string) {
  const normalized = normalizeEntityDocument(value);
  if (!normalized) return normalized;
  if (![11, 14].includes(normalized.length)) {
    throw new Error('CPF/CNPJ inválido.');
  }
  const snapshot = await dbAdmin.collection('entities').where('workspaceId', '==', workspaceId).get();
  const duplicate = snapshot.docs.find((document) => {
    if (document.id === currentId) return false;
    const data = document.data();
    return normalizeEntityDocument(data.documentNormalized ?? data.document ?? data.cnpj) === normalized;
  });
  if (duplicate) throw new Error('Já existe uma pessoa ou empresa cadastrada com este CPF/CNPJ.');
  return normalized;
}

const purchasingFields = ['type', 'name', 'fantasyName', 'nickname', 'supplierGroupId', 'establishmentLabel', 'status', 'razao_social', 'nome_fantasia'];
const registrationFields = [
  'type', 'name', 'fantasyName', 'nickname', 'document', 'documentNormalized',
  'supplierGroupId', 'establishmentLabel', 'address', 'contact', 'departmentEmailPurposes', 'responsible',
  'documentSignatoryUserId', 'documentSignatoryName', 'documentSignatoryEmail', 'documentSignatoryScope', 'cnpjRoot', 'status',
  'inactivatedAt', 'inactivatedBy', 'rg', 'birthDate', 'notes', 'imageUrl',
  'cnpj', 'razao_social', 'nome_fantasia', 'situacao_cadastral', 'data_abertura', 'natureza_juridica',
  'cnae_principal_codigo', 'cnae_principal_descricao', 'cnaes_secundarios_json', 'inscricao_estadual', 'contribuinte_icms', 'situacao_inscricao_estadual',
  'cep', 'logradouro', 'numero', 'complemento', 'bairro', 'cidade',
  'uf', 'telefone', 'email', 'tipo_empresa', 'origem_dados', 'data_ultima_consulta_cnpj',
  'observacoes',
];

function entityResponse(doc: FirebaseFirestore.DocumentSnapshot, actor: ServerUserContext) {
  const fields = actor.isDefaultAdmin || actor.permissions.registration.view ? registrationFields : purchasingFields;
  const data = doc.data() ?? {};
  return { id: doc.id, ...Object.fromEntries(fields.filter(key => Object.hasOwn(data, key)).map(key => [key, data[key]])) };
}

function allUnits(actor: ServerUserContext) {
  return resolveUnitAccess(actor.userDoc, { isDefaultAdmin: actor.isDefaultAdmin }).allUnits;
}

async function stockUnitIds(actor: ServerUserContext, transaction?: Transaction) {
  const query = dbAdmin.collection('kiosks').where('workspaceId', '==', actor.workspace_id).limit(201);
  const units = transaction ? await transaction.get(query) : await query.get();
  if (units.size > 200) throw new BaseProductPolicyValidationError('Limite de unidades excedido.');
  return new Set(units.docs.filter(doc => !doc.id.includes('.') && canAccessUnit(actor.userDoc, doc.id,
    { isDefaultAdmin: actor.isDefaultAdmin })).map(doc => doc.id));
}

function baseProductResponse(doc: FirebaseFirestore.DocumentSnapshot, units: Set<string>) {
  const data = doc.data() ?? {};
  const allowed = (levels: unknown) => Object.fromEntries(Object.entries(
    levels && typeof levels === 'object' && !Array.isArray(levels) ? levels : {},
  ).filter(([id]) => units.has(id)));
  return { ...data, id: doc.id, stockLevels: allowed(data.stockLevels),
    ...(data.replenishmentPreview !== undefined ? { replenishmentPreview: allowed(data.replenishmentPreview) } : {}) };
}

function countResponse(session: StockAuditSession) {
  const { id, kioskId, kioskName, status, quantityContractVersion, startedAt, completedAt,
    items, operationalDate, workspaceId, auditedBy, supersedesSessionId, supersededBySessionId } = session;
  return { id, kioskId, kioskName, status, quantityContractVersion, startedAt, completedAt,
    items, operationalDate, workspaceId, supersedesSessionId, supersededBySessionId,
    auditedBy: { userId: auditedBy?.userId, username: auditedBy?.username } };
}

export async function GET(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) {
  const path = (await context.params).path ?? [];
  const [resource, id] = path;
  const userContext = await getUserContext(request);
  if (!userContext) return jsonError('Não autorizado.', 401);
  if (path.some(segment => segment.includes('/'))) return jsonError('Recurso inválido.', 404);
  if (!canUseRegistryResource(userContext, resource, 'read')) return permissionError();

  const collectionMap: Record<string, string> = {
    'products': 'products',
    'base-products': 'baseProducts',
    'entities': 'entities',
    'stock-audit': 'stockAuditSessions',
    'competitors': 'concorrentes',
    'operational-categories': 'operationalItemCategories',
  };

  const collectionName = collectionMap[resource];
  if (!collectionName) return jsonError('Recurso não encontrado.', 404);

  if (id) {
    const doc = await dbAdmin.collection(collectionName).doc(id).get();
    if (!doc.exists) return jsonError('Documento não encontrado.', 404);
    if (resource === 'entities') {
      if (!entityPatchScopeAllowed(doc.get('workspaceId'), userContext.workspace_id, undefined)) {
        return jsonError('Documento não encontrado.', 404);
      }
      return NextResponse.json(entityResponse(doc, userContext));
    }
    if (resource === 'base-products') {
      if (doc.get('workspaceId') !== userContext.workspace_id) return jsonError('Documento não encontrado.', 404);
      return NextResponse.json(baseProductResponse(doc, await stockUnitIds(userContext)));
    }
    if (resource === 'stock-audit') {
      const unit = doc.get('kioskId');
      if (doc.get('workspaceId') !== userContext.workspace_id || typeof unit !== 'string' || !unit ||
        !canAccessUnit(userContext.userDoc, unit, { isDefaultAdmin: userContext.isDefaultAdmin })) {
        return jsonError('Documento não encontrado.', 404);
      }
      const kiosk = await dbAdmin.collection('kiosks').doc(unit).get();
      if (!kiosk.exists || (kiosk.get('workspaceId') ?? 'coala') !== userContext.workspace_id) return jsonError('Documento não encontrado.', 404);
      return NextResponse.json(countResponse({ ...doc.data(), id: doc.id } as StockAuditSession));
    }
    return NextResponse.json({ id: doc.id, ...doc.data() });
  }

  if (resource === 'stock-audit') {
    return jsonError('Use a listagem paginada de contagens.', 400);
  }

  if (resource === 'entities') {
    const entities = await dbAdmin.collection('entities').where('workspaceId', '==', userContext.workspace_id).get();
    return NextResponse.json(entities.docs.map(doc => entityResponse(doc, userContext)));
  }
  if (resource === 'base-products') {
    const bases = await dbAdmin.collection('baseProducts').where('workspaceId', '==', userContext.workspace_id).get();
    const units = await stockUnitIds(userContext);
    return NextResponse.json(bases.docs.map(doc => baseProductResponse(doc, units)));
  }
  const snapshot = await dbAdmin.collection(collectionName).get();
  const data = snapshot.docs.map(d => ({ id: d.id, ...d.data() }));
  return NextResponse.json(data);
}

export async function POST(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) {
  const path = (await context.params).path ?? [];
  const [resource] = path;
  const userContext = await getUserContext(request);
  if (!userContext) return jsonError('Não autorizado.', 401);
  if (path.some(segment => segment.includes('/'))) return jsonError('Recurso inválido.', 404);
  if (!canUseRegistryResource(userContext, resource, 'create')) return permissionError();
  if (resource === 'base-products' && !allUnits(userContext)) return permissionError();
  const rawBody = await request.json().catch(() => null) as Record<string, any>;
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) return jsonError('Dados inválidos.', 400);
  if (resource === 'base-products' && (Object.keys(rawBody).some(key => key.includes('.'))
    || (rawBody.workspaceId !== undefined && rawBody.workspaceId !== userContext.workspace_id))) {
    return jsonError('Dados do insumo inválidos.', 400);
  }
  if (resource === 'stock-audit') {
    if (!rawBody || rawBody.quantityContractVersion !== 2 || typeof rawBody.kioskId !== 'string'
      || Object.keys(rawBody).some(key => !['kioskId', 'quantityContractVersion', 'restartSessionId'].includes(key))) {
      return jsonError('Atualize a tela para iniciar uma contagem com medida protegida.', 409);
    }
    try {
      const result = await startStockCountSession({ context: userContext, kioskId: rawBody.kioskId,
        restartSessionId: typeof rawBody.restartSessionId === 'string' ? rawBody.restartSessionId : undefined, source: 'web' });
      if (result.replaced) await cancelStockCountTaskSafely({ context: userContext, sessionId: result.replaced.id, taskId: result.replaced.taskId, label: 'restart' });
      await syncStockCountTaskSafely({ context: userContext, session: result.session, label: 'create' });
      return NextResponse.json({ id: result.session.id, session: countResponse(result.session), resumed: result.resumed }, { status: result.resumed ? 200 : 201 });
    } catch (error) {
      const failure = stockCountPublicError(error, 'start');
      return jsonError(failure.message, failure.status);
    }
  }

  if (resource === 'entities' && (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)
    || Object.keys(rawBody).some(key => key.includes('.')) || (rawBody.workspaceId !== undefined && rawBody.workspaceId !== userContext.workspace_id))) {
    return jsonError('Dados da entidade inválidos.', 400);
  }
  if (resource === 'entities' && ((rawBody.status !== undefined && rawBody.status !== 'active')
    || 'inactivatedBy' in rawBody || 'inactivatedAt' in rawBody)) {
    return jsonError('A inativação exige uma entidade existente.', 400);
  }
  if (resource === 'entities' && ('supplierGroupId' in rawBody || 'establishmentLabel' in rawBody)) {
    return jsonError('Vínculo comercial deve ser alterado pela rota de grupos.', 400);
  }
  const normalizedBody = normalizeRegistryMeasurementUnit(resource,
    resource === 'base-products' ? writableBaseProductPayload(rawBody) : rawBody);
  const body = resource === 'entities'
    ? { ...normalizedBody, departmentEmailPurposes: companyEmailPurposeIndex(normalizedBody) }
    : normalizedBody;

  const collectionMap: Record<string, string> = {
    'products': 'products',
    'base-products': 'baseProducts',
    'entities': 'entities',
    'stock-audit': 'stockAuditSessions',
    'competitors': 'concorrentes',
    'operational-categories': 'operationalItemCategories',
  };

  const collectionName = collectionMap[resource];
  if (!collectionName) return jsonError('Recurso não encontrado.', 404);
  if (resource === 'base-products' && body.minStockRecalcPeriod !== undefined &&
    !['monthly', 'biweekly'].includes(body.minStockRecalcPeriod)) {
    return jsonError('Ciclo de reposição inválido.');
  }
  let creationUnits: Set<string> | undefined;
  let baseProductLevels: ReturnType<typeof parseBaseProductStockLevels> | undefined;
  if (resource === 'base-products') {
    try {
      creationUnits = await stockUnitIds(userContext);
      baseProductLevels = parseBaseProductStockLevels(body.stockLevels ?? {}, {}, kioskId => creationUnits!.has(kioskId),
        replenishmentPolicyEnabled());
      if (!await directUnitsExist(baseProductLevels)) return jsonError('Compra direta exige unidade comercial ativa.');
    } catch (error) {
      if (error instanceof BaseProductPolicyValidationError || error instanceof ZodError) {
        return jsonError('Rota, prazo ou unidade do estoque inválidos.', 400);
      }
      return toErrorResponse(error, resolveRequestId(request), resolveCorrelationId(request),
        { source: 'api-registry', operation: 'validate-base-product-policy', routeOrJob: '/api/registry/base-products' });
    }
  }

  let normalizedEntityDocument = '';
  if (resource === 'entities') {
    try {
      normalizedEntityDocument = await assertUniqueEntityDocument(body.document ?? body.cnpj, userContext.workspace_id);
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : 'CPF/CNPJ inválido.');
    }
  }

  const creationData = {
    ...body,
    ...(resource === 'base-products' ? {
      stockLevels: replenishmentPolicyEnabled()
        ? Object.fromEntries(Object.entries(baseProductLevels ?? {}).map(([key, level]) =>
            [key, { ...level, min: 0, override: false, calculationStatus: 'pending' }]))
        : baseProductLevels,
      replenishmentPolicyVersion: replenishmentPolicyEnabled() ? 1 : 0,
    } : {}),
    ...(resource === 'entities' && normalizedEntityDocument
      ? { documentNormalized: normalizedEntityDocument }
      : {}),
    workspaceId: userContext.workspace_id,
    createdAt: new Date().toISOString(),
    createdBy: userContext.decoded.uid,
  };
  if (resource !== 'base-products') {
    const created = await dbAdmin.collection(collectionName).add(creationData);
    return NextResponse.json({ id: created.id }, { status: 201 });
  }
  const ref = dbAdmin.collection('baseProducts').doc();
  {
    const created = await dbAdmin.runTransaction(async transaction => {
      creationUnits = await stockUnitIds(userContext, transaction);
      if (Object.keys(baseProductLevels ?? {}).some(key => !creationUnits!.has(key))
        || !await directUnitsExist(baseProductLevels ?? {}, transaction)) return false;
      transaction.create(ref, creationData);
      return true;
    });
    if (!created) return jsonError('Unidade indisponível.', 400);
    try {
      await runMinimumStockRecalculation(dbAdmin, new Date(), ref.id, replenishmentPolicyEnabled(), { workspaceId: userContext.workspace_id, units: creationUnits! });
    } catch (error) {
      const reference = reportSystemError({ error, source: 'api-registry', operation: 'recalculate-created-base-product',
        routeOrJob: '/api/registry/base-products', requestId: resolveRequestId(request) });
      return NextResponse.json({ id: ref.id, recalculation: { status: 'pending', eventId: reference.eventId } }, { status: 201 });
    }
  }

  return NextResponse.json({ id: ref.id }, { status: 201 });
}

export async function PATCH(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) {
  const path = (await context.params).path ?? [];
  const [resource, id] = path;
  const userContext = await getUserContext(request);
  if (!userContext) return jsonError('Não autorizado.', 401);
  if (path.some(segment => segment.includes('/'))) return jsonError('Recurso inválido.', 404);
  if (!canUseRegistryResource(userContext, resource, 'update')) return permissionError();
  const rawBody = await request.json().catch(() => null) as Record<string, any>;
  if (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)) return jsonError('Dados inválidos.', 400);
  if (resource === 'base-products' && (Object.keys(rawBody).some(key => key.includes('.'))
    || (rawBody.workspaceId !== undefined && rawBody.workspaceId !== userContext.workspace_id))) {
    return jsonError('Dados do insumo inválidos.', 400);
  }
  if (resource === 'entities' && (!rawBody || typeof rawBody !== 'object' || Array.isArray(rawBody)
    || Object.keys(rawBody).some(key => key.includes('.')) || (rawBody.workspaceId !== undefined && rawBody.workspaceId !== userContext.workspace_id))) {
    return jsonError('Dados da entidade inválidos.', 400);
  }
  if (resource === 'entities' && ('supplierGroupId' in rawBody || 'establishmentLabel' in rawBody)) {
    return jsonError('Vínculo comercial deve ser alterado pela rota de grupos.', 400);
  }
  const body = normalizeRegistryMeasurementUnit(resource,
    resource === 'base-products' ? writableBaseProductPayload(rawBody) : rawBody);

  const collectionMap: Record<string, string> = {
    'products': 'products',
    'base-products': 'baseProducts',
    'entities': 'entities',
    'stock-audit': 'stockAuditSessions',
    'competitors': 'concorrentes',
    'operational-categories': 'operationalItemCategories',
  };

  const collectionName = collectionMap[resource];
  if (!collectionName || !id) return jsonError('Recurso ou ID inválido.', 404);
  if (resource === 'base-products' && body.minStockRecalcPeriod !== undefined &&
    !['monthly', 'biweekly'].includes(body.minStockRecalcPeriod)) {
    return jsonError('Ciclo de reposição inválido.');
  }

  if (resource === 'stock-audit') {
    try {
      if (!userContext.isDefaultAdmin) {
        const { stockCount, audit } = userContext.permissions.stock;
        const allowed = body.status === 'completed' ? stockCount.approve || audit.approve : stockCount.perform || audit.start;
        if (!allowed) return permissionError();
      }
      const result = await saveWebStockCount({ context: userContext, sessionId: id, body });
      await syncStockCountTaskSafely({ context: userContext, session: result.session,
        label: result.session.status === 'completed' ? 'complete' : 'update' });
      return NextResponse.json({ ok: true, session: countResponse(result.session), alreadyCompleted: result.alreadyCompleted });
    } catch (error) { return jsonError(error instanceof Error ? error.message : 'Não foi possível salvar a contagem.', errorStatus(error)); }
  }

  let normalizedEntityDocument = '';
  if (resource === 'entities') {
    try {
      const current = await dbAdmin.collection(collectionName).doc(id).get();
      if (!current.exists) return jsonError('Empresa não encontrada.', 404);
      if (!entityPatchScopeAllowed(current.get('workspaceId'), userContext.workspace_id, body.workspaceId)) {
        return jsonError('Empresa fora do workspace ou sem escopo confirmado.', 403);
      }
      normalizedEntityDocument = await assertUniqueEntityDocument(
        body.document ?? body.cnpj ?? current.get('document') ?? current.get('cnpj'),
        userContext.workspace_id, id,
      );
    } catch (error) {
      return jsonError(error instanceof Error ? error.message : 'CPF/CNPJ inválido.');
    }
  }

  const entityWritableBody = { ...body };
  if (resource === 'entities') {
    delete entityWritableBody.workspaceId;
    delete entityWritableBody.inactivatedAt;
    delete entityWritableBody.inactivatedBy;
    if (body.status !== undefined && !['active', 'inactive'].includes(body.status)) return jsonError('Estado inválido.', 400);
  }
  const updatePayload = {
    ...(resource === 'entities' ? entityWritableBody : body),
    ...(resource === 'entities' && normalizedEntityDocument
      ? { documentNormalized: normalizedEntityDocument }
      : {}),
    updatedAt: new Date().toISOString(),
    updatedBy: userContext.decoded.uid,
  };

  if (resource === 'operational-categories') {
    await dbAdmin.collection(collectionName).doc(id).set(
      {
        ...updatePayload,
        workspaceId: WORKSPACE_ID,
        createdAt: body.createdAt ?? new Date().toISOString(),
        createdBy: body.createdBy ?? userContext.decoded.uid,
      },
      { merge: true },
    );
  } else if (resource === 'entities') {
    const entityRef = dbAdmin.collection(collectionName).doc(id);
    try {
      await dbAdmin.runTransaction(async (transaction) => {
        const current = await transaction.get(entityRef);
        if (!current.exists || !entityPatchScopeAllowed(current.get('workspaceId'), userContext.workspace_id, body.workspaceId)) {
          throw new EntityPatchScopeChangedError();
        }
        const inactivating = body.status === 'inactive' && current.get('status') !== 'inactive';
        if (inactivating && !canUseRegistryResource(userContext, resource, 'delete')) {
          throw new EntityInactivationDeniedError();
        }
        transaction.update(entityRef, {
          ...updatePayload,
          ...(inactivating ? { inactivatedBy: userContext.decoded.uid, inactivatedAt: updatePayload.updatedAt } : {}),
          departmentEmailPurposes: companyEmailPurposeIndex(body, current.data()),
        });
      });
    } catch (error) {
      if (error instanceof EntityInactivationDeniedError) return permissionError();
      if (error instanceof EntityPatchScopeChangedError) return jsonError('Empresa fora do workspace ou sem escopo confirmado.', 403);
      throw error;
    }
  } else if (resource === 'base-products') {
    const enabled = replenishmentPolicyEnabled();
    delete body.workspaceId;
    const shouldRecalculate = body.stockLevels !== undefined || body.minStockRecalcPeriod !== undefined
      || body.unit !== undefined || body.category !== undefined;
    if (shouldRecalculate && !allUnits(userContext)) return permissionError();
    let recalculationUnits: Set<string> | undefined;
    try {
      await dbAdmin.runTransaction(async transaction => {
        const ref = dbAdmin.collection(collectionName).doc(id);
        const current = await transaction.get(ref);
        if (!current.exists || current.get('workspaceId') !== userContext.workspace_id) throw new EntityPatchScopeChangedError();
        if (shouldRecalculate) recalculationUnits = await stockUnitIds(userContext, transaction);
        let stockLevels = body.stockLevels === undefined
          ? current.get('stockLevels') ?? {}
          : parseBaseProductStockLevels(body.stockLevels, current.get('stockLevels') ?? {}, kioskId =>
              recalculationUnits!.has(kioskId),
              replenishmentPolicyEnabled());
        if (shouldRecalculate && Object.keys(stockLevels).some(key => !recalculationUnits!.has(key))) {
          throw new BaseProductPolicyValidationError('Unidade sem escopo confirmado.');
        }
        const editedLevels = Object.fromEntries(Object.keys(body.stockLevels ?? {}).map(key => [key, stockLevels[key]]));
        if (!await directUnitsExist(editedLevels, transaction)) {
          throw new BaseProductPolicyValidationError('Compra direta exige unidade comercial ativa.');
        }
        const pendingLevels = Object.fromEntries(
          Object.entries(stockLevels).map(([key, value]) => [key, {
            ...(value as Record<string, unknown>),
            min: 0, override: false, calculationStatus: 'pending', source: 'none',
            sourceLimitation: 'Aguardando recálculo após alteração da política.',
          }]));
        if (shouldRecalculate && enabled) stockLevels = pendingLevels;
        transaction.update(ref, { ...updatePayload, ...(shouldRecalculate ? { stockLevels } : {}),
          ...(shouldRecalculate && !enabled ? Object.fromEntries(Object.entries(pendingLevels)
            .map(([key, value]) => [`replenishmentPreview.${key}`, value])) : {}),
          ...(shouldRecalculate
            ? { replenishmentPolicyVersion: Number(current.get('replenishmentPolicyVersion') ?? 0) + 1 }
            : {}) });
      });
    } catch (error) {
      if (error instanceof EntityPatchScopeChangedError) return jsonError('Insumo não encontrado.', 404);
      if (error instanceof BaseProductPolicyValidationError || error instanceof ZodError) {
        return jsonError('Rota, prazo ou unidade do estoque inválidos.', 400);
      }
      return toErrorResponse(error, resolveRequestId(request), resolveCorrelationId(request),
        { source: 'api-registry', operation: 'save-base-product-policy', routeOrJob: '/api/registry/base-products' });
    }
    if (shouldRecalculate) {
      try {
        await runMinimumStockRecalculation(dbAdmin, new Date(), id, enabled, { workspaceId: userContext.workspace_id, units: recalculationUnits! });
      } catch (error) {
        const reference = reportSystemError({ error, source: 'api-registry', operation: 'recalculate-updated-base-product',
          routeOrJob: '/api/registry/base-products', requestId: resolveRequestId(request) });
        return NextResponse.json({ ok: true, recalculation: { status: 'pending', eventId: reference.eventId } });
      }
    }
  } else {
    await dbAdmin.collection(collectionName).doc(id).update(updatePayload);
  }

  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest, context: { params: Promise<{ path?: string[] }> }) {
  const path = (await context.params).path ?? [];
  const [resource, id] = path;
  const userContext = await getUserContext(request);
  if (!userContext) return jsonError('Não autorizado.', 401);
  if (path.some(segment => segment.includes('/'))) return jsonError('Recurso inválido.', 404);
  if (!canUseRegistryResource(userContext, resource, 'delete')) return permissionError();

  const collectionMap: Record<string, string> = {
    'products': 'products',
    'base-products': 'baseProducts',
    'entities': 'entities',
    'stock-audit': 'stockAuditSessions',
    'competitors': 'concorrentes',
    'operational-categories': 'operationalItemCategories',
  };

  const collectionName = collectionMap[resource];
  if (!collectionName || !id) return jsonError('Recurso ou ID inválido.', 404);

  if (resource === 'stock-audit') {
    try {
      const result = await cancelStockCountSession({ context: userContext, sessionId: id });
      if (!result.alreadyCancelled) await cancelStockCountTaskSafely({ context: userContext, sessionId: id, taskId: result.taskId, label: 'delete' });
      return NextResponse.json({ ok: true, cancelled: true, alreadyCancelled: result.alreadyCancelled });
    } catch (error) {
      const failure = stockCountPublicError(error, 'cancel');
      return jsonError(failure.message, failure.status);
    }
  }

  if (resource === 'base-products') {
    if (!allUnits(userContext)) return permissionError();
    const ref = dbAdmin.collection('baseProducts').doc(id);
    const deleted = await dbAdmin.runTransaction(async tx => {
      const current = await tx.get(ref);
      if (!current.exists || current.get('workspaceId') !== userContext.workspace_id) return false;
      tx.delete(ref);
      return true;
    });
    return deleted ? NextResponse.json({ ok: true }) : jsonError('Insumo não encontrado.', 404);
  }
  if (resource === 'entities') {
    const ref = dbAdmin.collection(collectionName).doc(id);
    const updated = await dbAdmin.runTransaction(async transaction => {
      const current = await transaction.get(ref);
      if (!current.exists || !entityPatchScopeAllowed(current.get('workspaceId'), userContext.workspace_id, undefined)) return false;
      if (current.get('status') === 'inactive') return true;
      const now = new Date().toISOString();
      transaction.update(ref, {
        status: 'inactive', updatedAt: now, updatedBy: userContext.decoded.uid,
        inactivatedAt: now, inactivatedBy: userContext.decoded.uid,
      });
      return true;
    });
    if (!updated) return jsonError('Documento não encontrado.', 404);
  } else {
    await dbAdmin.collection(collectionName).doc(id).delete();
  }

  return NextResponse.json({ ok: true });
}
