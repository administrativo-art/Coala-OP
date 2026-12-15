import assert from "node:assert/strict";
import test from "node:test";
import * as zod from "zod";
import { serverModuleLoader } from "../helpers/load-server-module";
import { hashAudit, type CashAuditConfig, type CashAuditRule } from "../../src/features/financial/cash-audit/contract";
import { withdrawalSourceId } from "../../src/features/financial/cash-closures/withdrawal-classification";

/** Real list/resolver/parser. Only provider data, Firestore metadata and clock ports are replaced. */
function originHarness() {
  const units = new Map<string, Record<string, unknown>>([
    ["A", { workspaceId: "w", name: "Visible unit", pdvFilialId: "10" }],
    ["B", { workspaceId: "w", name: "Hidden unit", pdvFilialId: "11" }],
    ["C", { workspaceId: "other", name: "Other workspace", pdvFilialId: "30" }],
  ]);
  const configs = new Map<string, { config: Partial<CashAuditConfig> }>();
  const state = { withdrawals: [] as Record<string, unknown>[], sourceReads: 0, catalogReads: 0, limits: [] as number[] };
  const doc = (id: string, data: Record<string, unknown>) => ({ id, exists: true, get: (field: string) => data[field], data: () => data });
  const mainDb = { collection: (name: string) => {
    assert.equal(name, "kiosks"); let limit = Infinity;
    const query = { select: (...fields: string[]) => { assert.deepEqual(fields, ["name", "displayName", "pdvFilialId", "workspaceId"]); return query; },
      limit: (value: number) => { limit = value; state.limits.push(value); return query; },
      get: async () => { state.catalogReads++; const docs = [...units].slice(0, limit).map(([id, data]) => doc(id, data)); return { docs, size: docs.length }; } };
    return query;
  } };
  type FinancialReference = { id: string; parent: { id: string } };
  const financialDb = { getAll: async (...refs: FinancialReference[]) => refs.map(ref => ({ id: ref.id, ref, exists: false, get: () => undefined })),
    collection: (name: string) => {
      const query = {
        doc: (id: string) => ({ id, parent: { id: name }, collection: (child: string) => financialDb.collection(child), get: async () => {
          assert.equal(name, "cashAuditConfigs");
          assert.equal(id, "w");
          const configDoc = configs.get(id);
          return configDoc ? doc(id, configDoc) : { id, exists: false, get: () => undefined, data: () => undefined };
        } }),
        where: () => query, limit: () => query, get: async () => ({ docs: [], size: 0 }),
      };
      return query;
    } };
  const load = serverModuleLoader({ zod,
    "@/lib/firebase-admin": { dbAdmin: mainDb }, "@/lib/firebase-financial-admin": { financialDbAdmin: financialDb },
    "@/lib/workspace": { WORKSPACE_ID: "w" },
    "@/lib/observability/app-error": { AppError: class extends Error { constructor(input: { code: string }) { super(input.code); } } },
    "@/lib/integrations/pdv-legal-admin": { getAccessToken: async () => "synthetic", fetchPdvLegalPaymentMethods: async () => [{ codigo: 1, nome: "Dinheiro" }],
      fetchPdvLegalUsers: async () => [], fetchPdvLegalWithdrawals: async (_token: string, date: string) => { state.sourceReads++; return date === "2026-12-14" ? state.withdrawals : []; } },
    "@/features/financial/cash-closures/date": { todayInClosureTimezone: () => "2026-12-14", compareClosureTimestamps: (a: string, b: string) => a.localeCompare(b), formatClosureTime: () => "12:00" },
    "@/features/financial/cash-closures/withdrawal-classification.server": { LOCAL_PURCHASE_WITHDRAWAL_LINKS: "links" },
    "@/features/financial/lib/constants": { FINANCIAL_COLLECTIONS: { sourceSettlements: "claims" } },
  });
  const service = load("src/features/purchasing/local-purchase-withdrawals.server.ts") as typeof import("../../src/features/purchasing/local-purchase-withdrawals.server");
  const actor = { workspace_id: "w", isDefaultAdmin: false, userDoc: { unitAccessScope: "selected", unitAccessUnitIds: ["A"] }, permissions: {} } as Parameters<typeof service.listOpenLocalPurchaseWithdrawals>[0];
  const sourceId = (unitId = "A", pdvFilialId = "10", workspaceId = "w") => withdrawalSourceId({ workspaceId, unitId, pdvFilialId }, "movement-1");
  const resolve = (unitId = "A", pdvFilialId = "10", workspaceId = "w") => service.resolveLocalPurchaseWithdrawal({ workspaceId, unitId, sourceId: sourceId(unitId, pdvFilialId, workspaceId), date: "2026-12-14" });
  const movement = (filial: Record<string, unknown> = {}) => ({ codigo: "movement-1", valor: 12, data: "2026-12-14 12:00:00", codUsuario: "operator", codFormaPagamento: 1, ...filial });
  return { units, configs, state, service, actor, resolve, sourceId, movement };
}

test("usuário só A não transforma movimento sem filial em origem de A, mesmo com candidato único no seu acesso", async () => {
  const f = originHarness(); f.state.withdrawals = [f.movement()];
  assert.deepEqual((await f.service.listOpenLocalPurchaseWithdrawals(f.actor)).withdrawals, []);
  await assert.rejects(f.resolve(), /WITHDRAWAL_NOT_FOUND/);
  f.units.delete("B"); f.units.delete("C");
  await assert.rejects(f.resolve(), /WITHDRAWAL_NOT_FOUND/, "nem catálogo global com uma unidade substitui prova explícita do PDV");
});

test("filial explícita aceita aliases canônicos, prova unit A e recusa filial/workspace divergentes", async () => {
  const f = originHarness();
  for (const filial of [{ codFilial: 10 }, { codfilial: "10" }, { codloja: "10" }, { filialId: "10" }, { filial_id: "10" }, { filial: { codigo: 10 } }, { filial: { id: "10" } }]) {
    f.state.withdrawals = [f.movement(filial)];
    const source = await f.resolve();
    assert.equal(source.unitAttribution.version, 1); assert.equal(source.unitAttribution.unitId, "A");
    assert.equal(source.unitAttribution.pdvFilialId, "10"); assert.equal(source.unitAttribution.workspaceId, "w");
    await assert.rejects(f.resolve("B", "11"), /WITHDRAWAL_NOT_FOUND/);
  }
  const listed = await f.service.listOpenLocalPurchaseWithdrawals(f.actor);
  assert.equal(listed.withdrawals.length, 1); assert.equal(listed.withdrawals[0]?.unitId, "A");
  assert.equal(JSON.stringify(listed).includes("Hidden unit"), false); assert.equal(JSON.stringify(listed).includes("Other workspace"), false);
  const before = f.state.sourceReads;
  await assert.rejects(f.resolve("C", "30"), /WITHDRAWAL_UNIT_FORBIDDEN/);
  assert.equal(f.state.sourceReads, before, "workspace inválido é recusado antes do PDV");
  f.state.withdrawals = [f.movement({ codFilial: "10", filial: { id: "11" } })];
  await assert.rejects(f.resolve(), /WITHDRAWAL_NOT_FOUND/, "aliases conflitantes não comprovam filial");
});

test("capacidade de auditoria usa a configuração do workspace sem expor unidades fora do acesso", async () => {
  const f = originHarness();
  f.state.withdrawals = [f.movement({ codFilial: 10 })];
  const legacy = await f.service.listOpenLocalPurchaseWithdrawals(f.actor);
  assert.equal(legacy.cashWithdrawalCapture.automaticAuditConfigured, false);
  assert.deepEqual("auditConfiguredUnitIds" in legacy.cashWithdrawalCapture && legacy.cashWithdrawalCapture.auditConfiguredUnitIds, []);

  const rule: CashAuditRule = { id: "rule-A", unitId: "A", kind: "direct_expense", supplierTaxId: "12345678000195",
    sourceId: f.sourceId(), accountPlanId: "account-A", resultCenterId: "center-A", description: "Despesa de teste",
    items: [], approvalReference: "Aprovação sintética" };
  f.configs.set("w", { config: { enabled: true, unitIds: ["A", "B"], firstRunDate: "2026-12-16", intervalDays: 15,
    timeZone: "America/Belem", pageDays: 1, maxModelCalls: 2, approvedRules: [rule], rulesVersion: hashAudit([rule]) } });
  const configured = await f.service.listOpenLocalPurchaseWithdrawals(f.actor);
  assert.equal(configured.cashWithdrawalCapture.automaticAuditConfigured, true);
  assert.deepEqual("auditConfiguredUnitIds" in configured.cashWithdrawalCapture && configured.cashWithdrawalCapture.auditConfiguredUnitIds, ["A"]);
  assert.deepEqual(configured.withdrawals, legacy.withdrawals);
});

test("mapping duplicado global e legado sem workspace não são ignorados pelo recorte de acesso", async () => {
  const f = originHarness(); f.state.withdrawals = [f.movement({ codFilial: 10 })];
  f.units.set("B", { name: "Legacy hidden unit", pdvFilialId: "10" });
  assert.deepEqual((await f.service.listOpenLocalPurchaseWithdrawals(f.actor)).withdrawals, []);
  await assert.rejects(f.resolve(), /WITHDRAWAL_UNIT_AMBIGUOUS/);
  f.units.set("B", { workspaceId: "other", name: "Cross workspace mapping", pdvFilialId: "10" });
  await assert.rejects(f.resolve(), /WITHDRAWAL_UNIT_AMBIGUOUS/);
});

test("workspace presente inválido não some do catálogo nem faz filial compartilhada parecer exclusiva", async () => {
  const invalidWorkspaces: unknown[] = [null, 0, 42, true, false, {}, [], "", " ", " w", "w ", ".", "..", "w/other", "w\\other", "w\nother", "w\u0000other", "x".repeat(201)];
  for (const workspaceId of invalidWorkspaces) {
    const f = originHarness(); f.state.withdrawals = [f.movement({ codFilial: 10 })];
    f.units.set("B", { workspaceId, name: "Hidden invalid unit", pdvFilialId: "10" });
    await assert.rejects(f.service.listOpenLocalPurchaseWithdrawals(f.actor), /UNIT_CATALOG_INDETERMINATE/, `listagem deve falhar para metadado inválido ${JSON.stringify(workspaceId)}`);
    await assert.rejects(f.resolve(), /UNIT_CATALOG_INDETERMINATE/, "POST não pode provar exclusividade ignorando B");
    assert.equal(f.state.sourceReads, 0, "escopo indeterminado é recusado sem consultar dados do PDV");
    assert.ok(f.state.limits.every(limit => limit === 201));
  }
});

test("ausência legada real continua no workspace configurado e aceita filial explicitamente comprovada", async () => {
  const f = originHarness(); f.state.withdrawals = [f.movement({ codFilial: 10 })];
  f.units.set("A", { name: "Legacy unit", pdvFilialId: "10" });
  assert.equal((await f.service.listOpenLocalPurchaseWithdrawals(f.actor)).withdrawals[0]?.unitId, "A");
  const source = await f.resolve();
  assert.equal(source.unitAttribution.workspaceId, "w"); assert.equal(source.unitAttribution.unitId, "A");
});

test("catálogo truncado falha sem alegar unicidade ou ampliar leituras", async () => {
  const f = originHarness(); f.state.withdrawals = [f.movement({ codFilial: 10 })];
  for (let index = 0; index < 199; index++) f.units.set(`extra-${index}`, { workspaceId: "w", pdvFilialId: String(100 + index) });
  await assert.rejects(f.service.listOpenLocalPurchaseWithdrawals(f.actor), /UNIT_CATALOG_INCOMPLETE/);
  await assert.rejects(f.resolve(), /UNIT_CATALOG_INCOMPLETE/);
  assert.ok(f.state.limits.every(limit => limit === 201)); assert.equal(f.state.sourceReads, 0);
});

test("POST revalida mudança da filial e do mapping depois da listagem, sem aproveitar cache antiga", async () => {
  const f = originHarness(); f.state.withdrawals = [f.movement({ codFilial: 10 })];
  assert.equal((await f.service.listOpenLocalPurchaseWithdrawals(f.actor)).withdrawals.length, 1);
  const catalogReads = f.state.catalogReads;
  f.state.withdrawals = [f.movement({ codFilial: 11 })];
  await assert.rejects(f.resolve(), /WITHDRAWAL_NOT_FOUND/);
  f.state.withdrawals = [f.movement({ codFilial: 10 })];
  f.units.set("B", { workspaceId: "w", pdvFilialId: "10" });
  await assert.rejects(f.resolve(), /WITHDRAWAL_UNIT_AMBIGUOUS/);
  assert.equal(f.state.catalogReads, catalogReads + 2);
});
