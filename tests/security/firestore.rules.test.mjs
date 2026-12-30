import { readFile } from "node:fs/promises";
import assert from "node:assert/strict";
import test from "node:test";

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
} from "@firebase/rules-unit-testing";
import { collection, deleteDoc, doc, getDoc, getDocs, query, runTransaction, serverTimestamp, setDoc, updateDoc, where } from "firebase/firestore";

import { buildDPScheduleDocumentId } from "../../src/lib/dp-schedule-periods.ts";
import { assertFirestoreEmulatorSafety } from "../helpers/firestore-emulator-safety.mjs";

const projectId = "demo-coala-rules";
const rules = await readFile(new URL("../../firestore.rules", import.meta.url), "utf8");

test('retificações patrimoniais negam leitura e escrita diretas inclusive a administradores', async () => {
  assertFirestoreEmulatorSafety({ projectId });
  const environment = await initializeTestEnvironment({ projectId, firestore: { rules } });
  try {
    await environment.withSecurityRulesDisabled(async context => {
      await setDoc(doc(context.firestore(), 'assetHistoryCorrections/original'), {
        workspaceId: 'coala', assetId: 'asset', correction: 'Informação', actor: { userId: 'operator', namespace: 'main.users' },
      });
    });
    for (const context of [environment.unauthenticatedContext(), environment.authenticatedContext('operator'), environment.authenticatedContext('admin', { isDefaultAdmin: true })]) {
      const db = context.firestore();
      await assertFails(getDoc(doc(db, 'assetHistoryCorrections/original')));
      await assertFails(setDoc(doc(db, 'assetHistoryCorrections/forged'), { correction: 'Forjada' }));
      await assertFails(updateDoc(doc(db, 'assetHistoryCorrections/original'), { correction: 'Alterada' }));
      await assertFails(deleteDoc(doc(db, 'assetHistoryCorrections/original')));
    }
  } finally { await environment.cleanup(); }
});

test("política de reposição só muda pelo servidor; normalização, custo e código de barras continuam permitidos", async () => {
  assertFirestoreEmulatorSafety({ projectId });
  const environment = await initializeTestEnvironment({ projectId, firestore: { rules } });
  try {
    await environment.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      await setDoc(doc(db, 'profiles/replenishment-editor'), {
        permissions: { registration: { baseProducts: { add: true, edit: true, delete: true } } },
      });
      await setDoc(doc(db, 'users/replenishment-editor'), { profileId: 'replenishment-editor',
        profileCompliance: { status: 'complete', policyVersion: 1 } });
      await setDoc(doc(db, 'baseProducts/replenishment-protected'), { name: 'Limão', category: 'Massa', unit: 'kg',
        stockLevels: { local: { min: 10, supplyMode: 'cd' } }, replenishmentPreview: {}, replenishmentPolicyVersion: 1 });
    });
    for (const claims of [{}, { isDefaultAdmin: true }]) {
      const db = environment.authenticatedContext('replenishment-editor', claims).firestore();
      const target = doc(db, 'baseProducts/replenishment-protected');
      await assertSucceeds(getDoc(target));
      await assertSucceeds(updateDoc(target, { barcode: '123', barcodes: ['123'], lastEffectivePrice: { value: 7 } }));
      for (const patch of [
        { 'stockLevels.local.min': 999 }, { 'stockLevels.other.supplyMode': 'direct' },
        { replenishmentPreview: { local: { min: 999 } } }, { replenishmentPolicyVersion: 999 },
        { minStockRecalcPeriod: 'biweekly' }, { unit: 'g' }, { category: 'Volume' },
      ]) await assertFails(updateDoc(target, patch));
      await assertFails(setDoc(doc(db, 'baseProducts/replenishment-forged'), { name: 'Forjado', category: 'Massa', unit: 'kg',
        stockLevels: { other: { supplyMode: 'direct', min: 999 } } }));
      await assertFails(setDoc(doc(db, 'baseProducts/replenishment-forged'), { name: 'Forjado', category: 'Massa', unit: 'kg',
        stockLevels: {}, replenishmentPolicyVersion: 999 }));
      await assertSucceeds(setDoc(doc(db, 'baseProducts/replenishment-normalized'), {
        name: 'Normalizado', category: 'Massa', unit: 'kg', stockLevels: {},
      }));
      await assertSucceeds(deleteDoc(doc(db, 'baseProducts/replenishment-normalized')));
    }
  } finally { await environment.cleanup(); }
});

test("regras principais preservam leitura autenticada e bloqueiam acesso não autenticado e escrita direta", async () => {
  assertFirestoreEmulatorSafety({ projectId });

  const environment = await initializeTestEnvironment({
    projectId,
    firestore: { rules },
  });

  try {
    await environment.withSecurityRulesDisabled(async (context) => {
      await setDoc(doc(context.firestore(), "profiles/basic"), {
        name: "Perfil básico",
        permissions: {},
      });
    });

    const unauthenticated = environment.unauthenticatedContext();
    const authenticated = environment.authenticatedContext("user-1");

    await assertFails(getDoc(doc(unauthenticated.firestore(), "profiles/basic")));
    await assertSucceeds(getDoc(doc(authenticated.firestore(), "profiles/basic")));
    await assertFails(setDoc(doc(authenticated.firestore(), "users/forged"), {
      username: "forged",
      email: "forged@example.invalid",
      profileId: "basic",
      assignedKioskIds: [],
    }));
  } finally {
    await environment.cleanup();
  }

});

test("folgas gerenciadas pelo Bizneo só podem ser alteradas pelo servidor", async () => {
  assertFirestoreEmulatorSafety({ projectId });

  const environment = await initializeTestEnvironment({
    projectId,
    firestore: { rules },
  });

  try {
    await environment.withSecurityRulesDisabled(async (context) => {
      const firestore = context.firestore();
      await Promise.all([
        setDoc(doc(firestore, "profiles/schedule-editor"), {
          name: "Editor de escalas",
          permissions: { dp: { schedules: { create: true, edit: true } } },
        }),
        setDoc(doc(firestore, "users/editor"), {
          profileId: "schedule-editor",
          unitIds: ["unit-1"],
          profileCompliance: { status: "complete", policyVersion: 1 },
        }),
        setDoc(doc(firestore, "users/schedule-admin"), {
          profileId: "schedule-editor",
          profileCompliance: { status: "complete", policyVersion: 1 },
        }),
        setDoc(doc(firestore, "dp_schedules/schedule-1"), {
          name: "Setembro de 2026",
          month: 9,
          year: 2026,
          unitId: "unit-1",
        }),
        setDoc(doc(firestore, "dp_schedules/schedule-1/shifts/managed-day-off"), {
          userId: "collaborator-1",
          unitId: "unit-1",
          date: "2026-09-07",
          startTime: "",
          endTime: "",
          type: "day_off",
          bizneoOperationId: "operation-1",
          bizneoSyncStatus: "published",
        }),
        setDoc(doc(firestore, "dp_schedules/schedule-1/shifts/work-existing"), {
          userId: "collaborator-1",
          unitId: "unit-1",
          date: "2026-09-08",
          startTime: "10:00",
          endTime: "16:15",
          type: "work",
        }),
      ]);
    });

    const editor = environment.authenticatedContext("editor").firestore();
    await assertFails(updateDoc(doc(editor, "dp_schedules/schedule-1"), {
      name: "Setembro de 2026 — revisada",
    }));
    await assertFails(updateDoc(doc(editor, "dp_schedules/schedule-1"), {
      publicationStatus: "draft", draftVersion: 1,
    }));
    await assertFails(updateDoc(doc(editor, "dp_schedules/schedule-1"), {
      coverageDemands: {
        "2026-09-08": [{ startTime: "09:00", endTime: "12:00", minimumPeople: 2 }],
      },
    }));
    await assertFails(updateDoc(doc(editor, "dp_schedules/schedule-1"), {
      unitId: "unit-2",
    }));
    await assertFails(updateDoc(doc(editor, "dp_schedules/schedule-1"), {
      locked: true,
      snapshot: { users: {} },
      journeyValidation: { status: "ok", version: 0 },
    }));
    await assertFails(updateDoc(doc(editor, "dp_schedules/schedule-1"), {
      journeyValidationVersion: 999,
    }));
    await assertFails(setDoc(doc(editor, "dp_schedules/schedule-forged-demand"), {
      name: "Outubro de 2026",
      month: 10,
      year: 2026,
      coverageDemands: {
        "2026-10-01": [{ startTime: "09:00", endTime: "12:00", minimumPeople: 2 }],
      },
    }));
    await assertFails(setDoc(doc(editor, "dp_schedules/schedule-forged-lock"), {
      name: "Outubro de 2026",
      month: 10,
      year: 2026,
      locked: true,
      journeyValidationVersion: 0,
    }));
    await assertFails(setDoc(doc(editor, "dp_schedules/schedule-forged-version"), {
      name: "Outubro de 2026",
      month: 10,
      year: 2026,
      journeyValidationVersion: 1,
    }));
    await assertFails(setDoc(doc(editor, "dp_schedules/schedule-1/shifts/work"), {
      userId: "collaborator-1",
      unitId: "unit-1",
      date: "2026-09-08",
      startTime: "10:00",
      endTime: "16:15",
      type: "work",
    }));
    await assertFails(setDoc(doc(editor, "dp_schedules/schedule-1/shifts/forged-day-off"), {
      userId: "collaborator-1",
      unitId: "unit-1",
      date: "2026-09-09",
      startTime: "",
      endTime: "",
      type: "day_off",
      bizneoOperationId: "forged-operation",
      bizneoSyncStatus: "published",
    }));
    await assertFails(updateDoc(doc(editor, "dp_schedules/schedule-1/shifts/managed-day-off"), {
      bizneoSyncStatus: "failed",
    }));
    await assertFails(updateDoc(doc(editor, "dp_schedules/schedule-1/shifts/managed-day-off"), {
      type: "work",
      startTime: "10:00",
      endTime: "16:15",
    }));
    await assertFails(deleteDoc(doc(editor, "dp_schedules/schedule-1/shifts/managed-day-off")));
    await assertFails(deleteDoc(doc(editor, "dp_schedules/schedule-1/shifts/work-existing")));
    await assertFails(deleteDoc(doc(environment.authenticatedContext("schedule-admin", { isDefaultAdmin: true }).firestore(), "dp_schedules/schedule-1")));
    await assertFails(getDoc(doc(editor, "dp_bizneo_day_off_operations/operation-1")));
  } finally {
    await environment.cleanup();
  }
});

test("criação direta de escala exige ID canônico, unidade ativa do workspace e rascunho sem fechamento", async () => {
  assertFirestoreEmulatorSafety({ projectId });
  const environment = await initializeTestEnvironment({ projectId, firestore: { rules } });
  try {
    const unitId = 'fixture-unit-IR45Ab12_~(1)';
    const archivedUnitId = 'fixture-archived-unit';
    const otherUnitId = 'fixture-other-unit';
    const fakeUnitId = 'fixture-missing-unit';
    const exceptionalUnitId = 'fixture-unidade-ç';
    const modernWorkspaceUnitId = 'fixture-modern-workspace-unit';
    const legacyWorkspaceUnitId = 'fixture-legacy-workspace-unit';
    const inconsistentWorkspaceUnitId = 'fixture-inconsistent-workspace-unit';
    const year = 2028;
    const uid = 'schedule-initial-creator';
    const adminUid = 'schedule-initial-admin';
    await environment.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      const profileCompliance = { status: 'complete', policyVersion: 1 };
      await Promise.all([
        setDoc(doc(db, 'profiles', uid), { permissions: { dp: { schedules: { view: true, create: true } } } }),
        setDoc(doc(db, 'users', uid), {
          profileId: uid, profileCompliance, unitAccessScope: 'selected',
          unitAccessUnitIds: [unitId, archivedUnitId, fakeUnitId, exceptionalUnitId],
        }),
        setDoc(doc(db, 'users', adminUid), { profileCompliance }),
        setDoc(doc(db, 'dp_units', unitId), { name: 'Unidade ativa' }),
        setDoc(doc(db, 'dp_units', archivedUnitId), { name: 'Unidade incorporada', isArchived: true, mergedIntoUnitId: unitId }),
        setDoc(doc(db, 'dp_units', otherUnitId), { name: 'Outra unidade' }),
        setDoc(doc(db, 'dp_units', exceptionalUnitId), { name: 'Unidade com identificador fora do padrão' }),
        setDoc(doc(db, 'dp_units', modernWorkspaceUnitId), { name: 'Unidade com workspace', workspaceId: 'workspace-atual' }),
        setDoc(doc(db, 'dp_units', legacyWorkspaceUnitId), { name: 'Unidade legada', workspace_id: 'workspace-legado' }),
        setDoc(doc(db, 'dp_units', inconsistentWorkspaceUnitId), {
          name: 'Unidade com associação divergente', workspaceId: 'workspace-atual', workspace_id: 'workspace-legado',
        }),
        setDoc(doc(db, 'dp_schedules', 'fixture-legacy-schedule'), {
          name: 'Histórico', unitId, year: 2026, month: 12, closedDates: ['2026-12-01'],
        }),
      ]);
    });
    const creator = environment.authenticatedContext(uid).firestore();
    const admin = environment.authenticatedContext(adminUid, { isDefaultAdmin: true }).firestore();
    const initialDraft = {
      name: 'Escala inicial', month: 1, year, unitId, calendarId: 'calendar',
      workspaceId: 'coala', shiftCount: 0, journeyValidationVersion: 0,
      publicationStatus: 'draft', publicationVersion: 0, createdAt: serverTimestamp(),
    };
    const draftRef = (db, data) => doc(db, 'dp_schedules', buildDPScheduleDocumentId(data.year, data.month, data.unitId));
    const canonical = draftRef(creator, initialDraft);
    const withoutWorkspace = { ...initialDraft };
    delete withoutWorkspace.workspaceId;
    assert.equal(encodeURIComponent(unitId), unitId);

    for (const db of [creator, admin]) {
      for (const forbidden of [
        { closedDates: ['2028-01-01'] }, { draftClosedDates: ['2028-01-01'] },
        { closedDates: [] }, { draftClosedDates: null }, { draftVersion: 0 }, { operationalVersion: 0 },
      ]) {
        await assertFails(setDoc(draftRef(db, initialDraft), { ...initialDraft, ...forbidden }));
      }
      await assertFails(setDoc(doc(db, 'dp_schedules', 'fixture-arbitrary-id'), initialDraft));
      await assertFails(setDoc(doc(db, 'dp_schedules', `${year}-1--${unitId}`), initialDraft));
      await assertFails(setDoc(draftRef(db, { ...initialDraft, month: 2 }), initialDraft));
      await assertFails(setDoc(draftRef(db, { ...initialDraft, unitId: otherUnitId }), initialDraft));
      for (const invalid of [
        { month: 0 }, { month: 13 }, { month: '01' }, { year: '2028' }, { year: 2019 }, { year: 10_000 },
        { unitId: archivedUnitId }, { unitId: fakeUnitId }, { unitId: exceptionalUnitId },
      ]) {
        const data = { ...initialDraft, ...invalid };
        await assertFails(setDoc(draftRef(db, data), data));
      }
      await assertFails(setDoc(draftRef(db, initialDraft), { ...initialDraft, unitId: null }));
      await assertFails(setDoc(draftRef(db, initialDraft), withoutWorkspace));
      await assertFails(setDoc(draftRef(db, initialDraft), { ...initialDraft, workspaceId: 'outro-workspace' }));
      await assertFails(setDoc(draftRef(db, initialDraft), { ...initialDraft, workspaceId: null }));
    }
    for (const [id, workspaceId] of [[modernWorkspaceUnitId, 'workspace-atual'], [legacyWorkspaceUnitId, 'workspace-legado']]) {
      const data = { ...initialDraft, unitId: id, workspaceId };
      const target = draftRef(admin, data);
      await assertFails(setDoc(target, { ...data, workspaceId: 'coala' }));
      await assertSucceeds(setDoc(target, data));
    }
    const inconsistent = { ...initialDraft, unitId: inconsistentWorkspaceUnitId, workspaceId: 'workspace-atual' };
    await assertFails(setDoc(draftRef(admin, inconsistent), inconsistent));

    await assertFails(setDoc(draftRef(creator, { ...initialDraft, unitId: otherUnitId }), { ...initialDraft, unitId: otherUnitId }));
    await assertSucceeds(runTransaction(creator, async transaction => {
      assert.equal((await transaction.get(canonical)).exists(), false);
      transaction.set(canonical, initialDraft);
    }));
    await assertSucceeds(setDoc(draftRef(admin, { ...initialDraft, month: 10 }), { ...initialDraft, month: 10 }));
    await assertSucceeds(getDoc(doc(creator, 'dp_schedules', 'fixture-legacy-schedule')));

    for (const db of [creator, admin]) {
      const active = draftRef(db, initialDraft);
      const legacy = doc(db, 'dp_schedules', 'fixture-legacy-schedule');
      for (const target of [active, legacy]) {
        await assertFails(setDoc(target, { ...initialDraft, name: 'Substituição' }));
        await assertFails(updateDoc(target, { draftClosedDates: ['2028-01-01'] }));
        await assertFails(deleteDoc(target));
      }
    }
  } finally {
    await environment.cleanup();
  }
});

test("escala respeita o escopo de unidades e participante de meta só nasce pela API", async () => {
  assertFirestoreEmulatorSafety({ projectId });
  const environment = await initializeTestEnvironment({ projectId, firestore: { rules } });
  try {
    await environment.withSecurityRulesDisabled(async (context) => {
      const firestore = context.firestore();
      await Promise.all([
        setDoc(doc(firestore, "profiles/schedule-reader"), {
          permissions: { dp: { schedules: { view: true, create: true } }, goals: { manage: true } },
        }),
        setDoc(doc(firestore, "users/scoped-reader"), {
          profileId: "schedule-reader",
          unitIds: ["unit-1"],
          profileCompliance: { status: "complete", policyVersion: 1 },
        }),
        setDoc(doc(firestore, "dp_units/unit-1"), { name: "Unidade 1" }),
        setDoc(doc(firestore, "dp_schedules/allowed-schedule"), { name: "Permitida", month: 9, year: 2026, unitId: "unit-1" }),
        setDoc(doc(firestore, "dp_schedules/blocked-schedule"), { name: "Bloqueada", month: 9, year: 2026, unitId: "unit-2" }),
        setDoc(doc(firestore, "dp_schedules/allowed-schedule/shifts/allowed-shift"), { userId: "someone", unitId: "unit-1", date: "2026-09-01", type: "work" }),
        setDoc(doc(firestore, "dp_schedules/blocked-schedule/shifts/blocked-shift"), { userId: "someone", unitId: "unit-2", date: "2026-09-01", type: "work", originUnitId: "unit-9", exceptionReason: "Cobertura externa" }),
        setDoc(doc(firestore, "goalPeriods/active-period"), { kioskId: "unit-1", status: "active", currentValue: 0 }),
      ]);
    });

    const scoped = environment.authenticatedContext("scoped-reader").firestore();
    await assertSucceeds(getDoc(doc(scoped, "dp_schedules/allowed-schedule")));
    await assertFails(getDoc(doc(scoped, "dp_schedules/blocked-schedule")));
    await assertSucceeds(getDoc(doc(scoped, "dp_schedules/allowed-schedule/shifts/allowed-shift")));
    await assertFails(getDoc(doc(scoped, "dp_schedules/blocked-schedule/shifts/blocked-shift")));
    await assertSucceeds(getDocs(query(collection(scoped, "dp_schedules"), where("unitId", "==", "unit-1"))));
    await assertFails(getDocs(collection(scoped, "dp_schedules")));
    await assertSucceeds(runTransaction(scoped, async (transaction) => {
      const target = doc(scoped, "dp_schedules", buildDPScheduleDocumentId(2026, 10, "unit-1"));
      const existing = await transaction.get(target);
      if (!existing.exists()) {
        transaction.set(target, { name: "Nova", month: 10, year: 2026, unitId: "unit-1",
          workspaceId: "coala", publicationStatus: "draft", publicationVersion: 0 });
      }
    }));
    await assertFails(setDoc(doc(scoped, "employeeGoals/forged-external-participant"), {
      periodId: "period-1", employeeId: "someone", kioskId: "unit-1", fraction: 1, targetValue: 100, currentValue: 0,
    }));
    await assertSucceeds(updateDoc(doc(scoped, "goalPeriods/active-period"), { currentValue: 50 }));
    await assertFails(updateDoc(doc(scoped, "goalPeriods/active-period"), {
      status: "closed", closedBy: "scoped-reader", closureSnapshot: {},
    }));
  } finally {
    await environment.cleanup();
  }
});


test("snapshots internos, trocas de turno e auditoria ficam inacessíveis diretamente ao cliente", async () => {
  assertFirestoreEmulatorSafety({ projectId });
  const environment = await initializeTestEnvironment({ projectId, firestore: { rules } });
  try {
    for (const context of [environment.unauthenticatedContext(), environment.authenticatedContext("cmv-user"),
      environment.authenticatedContext("cmv-admin", { admin: true })]) {
      for (const path of ["dreCmvClosures/test", "dreCmvClosures/test/revisions/1", "dreCmvClosures/test/audit/1", "dp_shiftSwapRequests/test"]) {
        await assertFails(getDoc(doc(context.firestore(), path)));
        await assertFails(setDoc(doc(context.firestore(), path), { totalCmv: 0, status: "closed" }));
        await assertFails(deleteDoc(doc(context.firestore(), path)));
      }
    }
  } finally { await environment.cleanup(); }
});

test('vínculo calendário e organização: transação aceita calendário com ano antigo em texto e nega sem permissão', async () => {
  assertFirestoreEmulatorSafety({ projectId });
  const { planCalendarLinks } = await import('../../src/lib/dp-calendar-link.ts');
  const environment = await initializeTestEnvironment({ projectId, firestore: { rules } });
  try {
    await environment.withSecurityRulesDisabled(async context => {
      const db = context.firestore();
      for (const [uid, allowed] of [['calendar-editor', true], ['calendar-reader', false]]) {
        await setDoc(doc(db, `profiles/${uid}`), { permissions: { dp: { view: true, settings: { manageCalendars: allowed } } } });
        await setDoc(doc(db, `users/${uid}`), { profileId: uid, profileCompliance: { status: 'complete', policyVersion: 1 } });
      }
      // Ano em texto, como os calendários de 2025 e 2026 gravados antes das regras.
      await setDoc(doc(db, 'dp_calendars/old'), { name: 'Antigo', year: '2026', organizationIds: ['org'] });
      await setDoc(doc(db, 'dp_calendars/next'), { name: 'Novo', year: '2026' });
    });
    const link = (uid, calendarId, organizationIds) => {
      const db = environment.authenticatedContext(uid).firestore();
      return runTransaction(db, async transaction => {
        const read = await Promise.all(['old', 'next'].map(id => transaction.get(doc(db, 'dp_calendars', id))));
        const calendars = read.map(item => ({ ...item.data(), id: item.id }));
        const target = calendars.find(item => item.id === calendarId);
        for (const { id, ...change } of planCalendarLinks(calendars, calendarId, organizationIds, target.year)) {
          transaction.update(doc(db, 'dp_calendars', id), change);
        }
      });
    };
    await assertFails(link('calendar-reader', 'next', ['org']));
    await assertSucceeds(link('calendar-editor', 'next', ['org']));
    const editor = environment.authenticatedContext('calendar-editor').firestore();
    assert.deepEqual((await getDoc(doc(editor, 'dp_calendars/old'))).data().organizationIds, []);
    assert.deepEqual((await getDoc(doc(editor, 'dp_calendars/next'))).data().organizationIds, ['org']);
    await assertSucceeds(link('calendar-editor', 'next', []));
    await assertSucceeds(link('calendar-editor', 'old', ['org']));
  } finally { await environment.cleanup(); }
});
