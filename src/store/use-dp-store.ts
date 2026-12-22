import { WORKSPACE_ID } from '@/lib/workspace';
import { create } from 'zustand';
import { auth, db } from '@/lib/firebase';
import {
  collection, addDoc, updateDoc, deleteDoc, doc,
  serverTimestamp, writeBatch, increment, getDocs, deleteField, runTransaction, Timestamp
} from 'firebase/firestore';
import type {
  DPUnit, DPUnitGroup, DPUnitOrganization, DPShiftDefinition,
  DPSchedule, DPVacationRecord, DPCalendar, DPHoliday,
} from '@/types';
import { canonicalOperationalUnitId } from '@/lib/dp-units';
import { planCalendarLinks, type LinkableCalendar } from '@/lib/dp-calendar-link';
import { buildDPScheduleDocumentId } from '@/lib/dp-schedule-periods';
import {
  buildShiftDefinitionUpdatePayload,
  type DPShiftDefinitionUpdate,
} from '@/lib/dp-shift-definition-write';
import {
  authenticatedApiRequest,
  type AuthenticatedApiRequestInit,
} from '@/lib/authenticated-api-client';

async function dpApiRequest<T>(path: string, init: AuthenticatedApiRequestInit) {
  return authenticatedApiRequest<T>(path, {
    ...init,
    getIdToken: async () => auth.currentUser?.getIdToken() ?? null,
  });
}

export type DPResourceKey = 'units' | 'shiftDefs' | 'schedules' | 'vacations' | 'calendars';
export type DPResourceSource = 'idle' | 'snapshot' | 'fallback' | 'error';

export type DPResourceMeta = Record<
  DPResourceKey,
  {
    source: DPResourceSource;
    lastResolvedAt: number | null;
  }
>;

export interface DPStoreState {
  // Dados
  units: DPUnit[];
  unitGroups: DPUnitGroup[];
  unitOrganizations: DPUnitOrganization[];
  unitsLoading: boolean;
  unitsError: string | null;
  shiftDefinitions: DPShiftDefinition[];
  shiftDefsLoading: boolean;
  shiftDefsError: string | null;
  schedules: DPSchedule[];
  schedulesLoading: boolean;
  schedulesError: string | null;
  vacations: DPVacationRecord[];
  vacationsLoading: boolean;
  vacationsError: string | null;
  calendars: DPCalendar[];
  calendarsLoading: boolean;
  calendarsError: string | null;
  bootstrapError: string | null;
  resourceMeta: DPResourceMeta;

  // Actions (Setters para uso interno dos listeners)
  setUnits: (units: DPUnit[]) => void;
  setUnitGroups: (groups: DPUnitGroup[]) => void;
  setUnitOrganizations: (organizations: DPUnitOrganization[]) => void;
  setUnitsLoading: (loading: boolean) => void;
  setUnitsError: (error: string | null) => void;
  setShiftDefinitions: (defs: DPShiftDefinition[]) => void;
  setShiftDefsLoading: (loading: boolean) => void;
  setShiftDefsError: (error: string | null) => void;
  setSchedules: (schedules: DPSchedule[]) => void;
  setSchedulesLoading: (loading: boolean) => void;
  setSchedulesError: (error: string | null) => void;
  setVacations: (vacations: DPVacationRecord[]) => void;
  setVacationsLoading: (loading: boolean) => void;
  setVacationsError: (error: string | null) => void;
  setCalendars: (calendars: DPCalendar[]) => void;
  setCalendarsLoading: (loading: boolean) => void;
  setCalendarsError: (error: string | null) => void;
  setBootstrapError: (error: string | null) => void;
  setResourceError: (resource: DPResourceKey, error: string | null) => void;
  markResourceResolved: (resource: DPResourceKey, source: DPResourceSource) => void;
  resetResourceMeta: () => void;

  // CRUD Actions (Acessíveis pelos componentes)
  addUnit: (data: Omit<DPUnit, 'id' | 'createdAt'>) => Promise<DPUnit | null>;
  updateUnit: (unit: DPUnit) => Promise<void>;
  setUnitTimeZone: (unitId: string, timeZone: string | null) => Promise<void>;
  deleteUnit: (unitId: string) => Promise<void>;
  addUnitOrganization: (data: Omit<DPUnitOrganization, 'id' | 'createdAt'>) => Promise<void>;
  updateUnitOrganization: (organization: DPUnitOrganization) => Promise<void>;
  deleteUnitOrganization: (organizationId: string) => Promise<void>;
  addUnitGroup: (data: Omit<DPUnitGroup, 'id' | 'createdAt'>) => Promise<void>;
  updateUnitGroup: (group: DPUnitGroup) => Promise<void>;
  deleteUnitGroup: (groupId: string) => Promise<void>;
  addShiftDefinition: (data: Omit<DPShiftDefinition, 'id' | 'createdAt' | 'updatedAt'>) => Promise<void>;
  updateShiftDefinition: (id: string, data: DPShiftDefinitionUpdate) => Promise<void>;
  deleteShiftDefinition: (defId: string) => Promise<void>;
  addSchedule: (data: Omit<DPSchedule, 'id' | 'createdAt' | 'shiftCount'>) => Promise<string>;
  deleteSchedule: (scheduleId: string) => Promise<void>;
  addVacation: (data: Omit<DPVacationRecord, 'id' | 'createdAt'>) => Promise<void>;
  updateVacation: (vacation: DPVacationRecord) => Promise<void>;
  deleteVacation: (vacationId: string) => Promise<void>;
  addCalendar: (data: Omit<DPCalendar, 'id' | 'createdAt' | 'holidayCount'>) => Promise<string>;
  updateCalendar: (calendar: DPCalendar) => Promise<void>;
  deleteCalendar: (calendarId: string) => Promise<void>;
  setCalendarOrganizations: (calendarId: string | null, next: (current: string[]) => string[],
    fields?: Pick<DPCalendar, 'name' | 'year' | 'state' | 'city'>) => Promise<string>;
  addHoliday: (calendarId: string, data: Omit<DPHoliday, 'id' | 'createdAt'>) => Promise<void>;
  deleteHoliday: (calendarId: string, holidayId: string) => Promise<void>;

  resetStore: () => void;
}

const initialResourceMeta: DPResourceMeta = {
  units: { source: 'idle', lastResolvedAt: null },
  shiftDefs: { source: 'idle', lastResolvedAt: null },
  schedules: { source: 'idle', lastResolvedAt: null },
  vacations: { source: 'idle', lastResolvedAt: null },
  calendars: { source: 'idle', lastResolvedAt: null },
};

const initialState = {
  units: [],
  unitGroups: [],
  unitOrganizations: [],
  unitsLoading: true,
  unitsError: null,
  shiftDefinitions: [],
  shiftDefsLoading: true,
  shiftDefsError: null,
  schedules: [],
  schedulesLoading: true,
  schedulesError: null,
  vacations: [],
  vacationsLoading: true,
  vacationsError: null,
  calendars: [],
  calendarsLoading: true,
  calendarsError: null,
  bootstrapError: null,
  resourceMeta: initialResourceMeta,
};

function selectBootstrapError(state: Pick<
  DPStoreState,
  'unitsError' | 'shiftDefsError' | 'schedulesError' | 'vacationsError' | 'calendarsError'
>) {
  return (
    state.unitsError ??
    state.shiftDefsError ??
    state.schedulesError ??
    state.vacationsError ??
    state.calendarsError ??
    null
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype;
}

function stripUndefinedForCreate(value: unknown): unknown {
  if (value === undefined) return undefined;

  if (Array.isArray(value)) {
    return value
      .map(item => stripUndefinedForCreate(item))
      .filter(item => item !== undefined);
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).flatMap(([key, entry]) => {
        const sanitized = stripUndefinedForCreate(entry);
        return sanitized === undefined ? [] : [[key, sanitized]];
      })
    );
  }

  return value;
}

function sanitizeFirestoreUpdate(value: unknown): unknown {
  if (value === undefined) {
    return deleteField();
  }

  if (Array.isArray(value)) {
    return value
      .map(item => stripUndefinedForCreate(item))
      .filter(item => item !== undefined);
  }

  if (isPlainObject(value)) {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => [key, sanitizeFirestoreUpdate(entry)])
    );
  }

  return value;
}

async function requestFormUnitProjectSync() {
  try {
    if (typeof window === 'undefined') return;

    const user = auth.currentUser;
    if (!user) return;

    const token = await user.getIdToken();
    await fetch('/api/forms/projects/ensure-units', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
      },
      cache: 'no-store',
    });
  } catch (error) {
    console.warn('[DP] Falha ao sincronizar projetos de formulários por unidade.', error);
  }
}

async function authorizedDpJson<T = Record<string, unknown>>(path: string, method: string, body?: unknown): Promise<T> {
  return dpApiRequest<T>(path, {
    method,
    ...(body === undefined ? {} : { json: body }),
    fallbackError: 'Não foi possível salvar os dados do Departamento Pessoal.',
  });
}

export const useDPStore = create<DPStoreState>((set, get) => ({
  ...initialState,

  // Setters
  setUnits: (units) => set({ units }),
  setUnitGroups: (unitGroups) => set({ unitGroups }),
  setUnitOrganizations: (unitOrganizations) => set({ unitOrganizations }),
  setUnitsLoading: (unitsLoading) => set({ unitsLoading }),
  setUnitsError: (unitsError) => set((state) => ({ unitsError, bootstrapError: selectBootstrapError({ ...state, unitsError }) })),
  setShiftDefinitions: (shiftDefinitions) => set({ shiftDefinitions }),
  setShiftDefsLoading: (shiftDefsLoading) => set({ shiftDefsLoading }),
  setShiftDefsError: (shiftDefsError) => set((state) => ({ shiftDefsError, bootstrapError: selectBootstrapError({ ...state, shiftDefsError }) })),
  setSchedules: (schedules) => set({ schedules }),
  setSchedulesLoading: (schedulesLoading) => set({ schedulesLoading }),
  setSchedulesError: (schedulesError) => set((state) => ({ schedulesError, bootstrapError: selectBootstrapError({ ...state, schedulesError }) })),
  setVacations: (vacations) => set({ vacations }),
  setVacationsLoading: (vacationsLoading) => set({ vacationsLoading }),
  setVacationsError: (vacationsError) => set((state) => ({ vacationsError, bootstrapError: selectBootstrapError({ ...state, vacationsError }) })),
  setCalendars: (calendars) => set({ calendars }),
  setCalendarsLoading: (calendarsLoading) => set({ calendarsLoading }),
  setCalendarsError: (calendarsError) => set((state) => ({ calendarsError, bootstrapError: selectBootstrapError({ ...state, calendarsError }) })),
  setBootstrapError: (bootstrapError) => set({ bootstrapError }),
  setResourceError: (resource, error) => set((state) => {
    const nextState = {
      unitsError: resource === 'units' ? error : state.unitsError,
      shiftDefsError: resource === 'shiftDefs' ? error : state.shiftDefsError,
      schedulesError: resource === 'schedules' ? error : state.schedulesError,
      vacationsError: resource === 'vacations' ? error : state.vacationsError,
      calendarsError: resource === 'calendars' ? error : state.calendarsError,
    };

    return {
      ...nextState,
      bootstrapError: selectBootstrapError(nextState),
      resourceMeta: {
        ...state.resourceMeta,
        [resource]: {
          source: error ? 'error' : state.resourceMeta[resource].source,
          lastResolvedAt: error ? Date.now() : state.resourceMeta[resource].lastResolvedAt,
        },
      },
    };
  }),
  markResourceResolved: (resource, source) => set((state) => ({
    resourceMeta: {
      ...state.resourceMeta,
      [resource]: {
        source,
        lastResolvedAt: Date.now(),
      },
    },
  })),
  resetResourceMeta: () => set({ resourceMeta: initialResourceMeta }),

  resetStore: () => set({
    ...initialState,
    resourceMeta: initialResourceMeta,
  }),

  // CRUD Implementation
  addUnit: async (data) => {
    const payload = await authorizedDpJson<{ unit?: DPUnit }>('/api/dp/units', 'POST', data);
    if (payload.unit) {
      set((state) => ({ units: [...state.units, payload.unit!] }));
    }
    void requestFormUnitProjectSync();
    return payload.unit ?? null;
  },
  setUnitTimeZone: async (unitId, timeZone) => {
    // Rota própria e auditada: o fuso muda a hora gravada nas próximas batidas da unidade.
    await authorizedDpJson(`/api/dp/units/${encodeURIComponent(unitId)}/time-zone`, 'PATCH', { timeZone });
    set((state) => ({
      units: state.units.map((unit) => (unit.id === unitId ? { ...unit, timeZone: timeZone ?? undefined } : unit)),
    }));
  },
  updateUnit: async ({ id, createdAt: _createdAt, ...data }) => {
    await authorizedDpJson(`/api/dp/units/${encodeURIComponent(id)}`, 'PATCH', data);
    set((state) => ({
      units: state.units.map((unit) => (unit.id === id ? { ...unit, ...data, id } : unit)),
    }));
    void requestFormUnitProjectSync();
  },
  deleteUnit: async (unitId) => {
    await authorizedDpJson(`/api/dp/units/${encodeURIComponent(unitId)}`, 'DELETE');
    set((state) => ({ units: state.units.filter((unit) => unit.id !== unitId) }));
  },
  addUnitOrganization: async (data) => {
    const payload = await authorizedDpJson<{ organization?: DPUnitOrganization }>('/api/dp/unit-organizations', 'POST', data);
    if (payload.organization) {
      set((state) => ({ unitOrganizations: [...state.unitOrganizations, payload.organization!] }));
    }
  },
  updateUnitOrganization: async ({ id, createdAt: _createdAt, ...data }) => {
    await authorizedDpJson(`/api/dp/unit-organizations/${encodeURIComponent(id)}`, 'PATCH', data);
    set((state) => ({
      unitOrganizations: state.unitOrganizations.map((organization) =>
        organization.id === id ? { ...organization, ...data, id } : organization
      ),
    }));
  },
  deleteUnitOrganization: async (organizationId) => {
    await authorizedDpJson(`/api/dp/unit-organizations/${encodeURIComponent(organizationId)}`, 'DELETE');
    set((state) => ({
      unitOrganizations: state.unitOrganizations.filter((organization) => organization.id !== organizationId),
    }));
  },
  addUnitGroup: async (data) => {
    const payload = await authorizedDpJson<{ group?: DPUnitGroup }>('/api/dp/unit-groups', 'POST', data);
    if (payload.group) {
      set((state) => ({ unitGroups: [...state.unitGroups, payload.group!] }));
    }
    void requestFormUnitProjectSync();
  },
  updateUnitGroup: async ({ id, createdAt: _createdAt, ...data }) => {
    await authorizedDpJson(`/api/dp/unit-groups/${encodeURIComponent(id)}`, 'PATCH', data);
    set((state) => ({
      unitGroups: state.unitGroups.map((group) => (group.id === id ? { ...group, ...data, id } : group)),
    }));
    void requestFormUnitProjectSync();
  },
  deleteUnitGroup: async (groupId) => {
    await authorizedDpJson(`/api/dp/unit-groups/${encodeURIComponent(groupId)}`, 'DELETE');
    set((state) => ({ unitGroups: state.unitGroups.filter((group) => group.id !== groupId) }));
    void requestFormUnitProjectSync();
  },
  addShiftDefinition: async (data) => {
    const payload = await authorizedDpJson<{ shift?: DPShiftDefinition }>('/api/dp/time/shifts', 'POST', data);
    if (payload.shift) set((state) => ({ shiftDefinitions: [...state.shiftDefinitions, payload.shift!] }));
  },
  updateShiftDefinition: async (id, data) => {
    const requestData = buildShiftDefinitionUpdatePayload(data as Record<string, unknown>);
    const payload = await authorizedDpJson<{ shift?: DPShiftDefinition }>(`/api/dp/time/shifts/${encodeURIComponent(id)}`, 'PATCH', requestData);
    if (payload.shift) set((state) => ({ shiftDefinitions: state.shiftDefinitions.map((definition) => definition.id === id ? payload.shift! : definition) }));
  },
  deleteShiftDefinition: async (defId) => {
    await authorizedDpJson(`/api/dp/time/shifts/${encodeURIComponent(defId)}`, 'DELETE');
    set((state) => ({ shiftDefinitions: state.shiftDefinitions.filter((definition) => definition.id !== defId) }));
  },
  addSchedule: async (data) => {
    const state = get();
    const unit = data.unitId ? state.units.find((candidate) => candidate.id === data.unitId) : undefined;
    if (!unit || unit.isArchived === true) {
      throw new Error('Selecione uma unidade ativa para criar a escala.');
    }
    const canonicalUnitId = canonicalOperationalUnitId(unit.id, state.units);
    const duplicate = state.schedules.some((schedule) =>
      Number(schedule.year) === Number(data.year) &&
      Number(schedule.month) === Number(data.month) &&
      (!schedule.unitId || canonicalOperationalUnitId(schedule.unitId, state.units) === canonicalUnitId)
    );
    if (duplicate) {
      throw new Error('Já existe uma escala para esta unidade ou para uma unidade incorporada neste período.');
    }
    const scheduleRef = doc(
      db,
      'dp_schedules',
      buildDPScheduleDocumentId(data.year, data.month, canonicalUnitId ?? unit.id),
    );
    await runTransaction(db, async (transaction) => {
      const existing = await transaction.get(scheduleRef);
      if (existing.exists()) {
        throw new Error('Já existe uma escala para esta unidade neste período.');
      }
      transaction.set(
        scheduleRef,
        stripUndefinedForCreate({ ...data, workspaceId: WORKSPACE_ID, shiftCount: 0, journeyValidationVersion: 0, publicationStatus: 'draft', publicationVersion: 0, createdAt: serverTimestamp() }) as Record<string, unknown>,
      );
    });
    set((current) => ({
      schedules: [
        ...current.schedules.filter((schedule) => schedule.id !== scheduleRef.id),
        { id: scheduleRef.id, ...data, unitId: canonicalUnitId ?? unit.id, shiftCount: 0, journeyValidationVersion: 0, publicationStatus: 'draft', publicationVersion: 0, createdAt: Timestamp.now() },
      ],
    }));
    return scheduleRef.id;
  },
  deleteSchedule: async (scheduleId) => {
    const existing = get().schedules.find((schedule) => schedule.id === scheduleId);
    const existingUnit = existing?.unitId ? get().units.find((unit) => unit.id === existing.unitId) : undefined;
    if (existingUnit?.isArchived === true) {
      throw new Error('Escalas históricas de unidades incorporadas não podem ser excluídas.');
    }
    await authorizedDpJson(`/api/dp/schedules/${encodeURIComponent(scheduleId)}`, 'DELETE');
    set((state) => ({ schedules: state.schedules.filter((schedule) => schedule.id !== scheduleId) }));
  },
  addVacation: async (data) => {
    const response = await dpApiRequest<{ vacation: DPVacationRecord }>('/api/dp/vacations', {
      method: 'POST',
      json: {
        userId: data.userId,
        status: data.status,
        vacation: {
          cycleId: data.cycleId,
          recordType: data.recordType,
          startDate: data.startDate,
          endDate: data.endDate,
          days: data.days,
          returnDate: data.returnDate,
          unjustifiedAbsences: data.unjustifiedAbsences,
          calendarId: data.calendarId,
          weeklyRestDay: data.weeklyRestDay,
          employeeAgreedToSplit: data.employeeAgreedToSplit,
          allowanceRequestedAt: data.allowanceRequestedAt,
          thirteenthAdvanceRequested: data.thirteenthAdvanceRequested,
        },
      },
      fallbackError: 'Falha ao registrar férias.',
    });
    if (response.vacation?.id) {
      set((state) => ({
        vacations: [response.vacation, ...state.vacations.filter((vacation) => vacation.id !== response.vacation.id)],
      }));
    }
  },
  updateVacation: async ({ id, ...data }) => {
    const current = get().vacations.find((vacation) => vacation.id === id);
    const action = data.status === 'APPROVED' && current?.status !== 'APPROVED'
      ? 'approve'
      : 'update_record';
    const response = await dpApiRequest<{ vacation: Partial<DPVacationRecord> & { id: string } }>(`/api/dp/vacations/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      json: action === 'update_record'
        ? {
            action,
            vacation: {
              cycleId: data.cycleId,
              recordType: data.recordType,
              startDate: data.startDate,
              endDate: data.endDate,
              days: data.days,
              returnDate: data.returnDate,
              unjustifiedAbsences: data.unjustifiedAbsences,
              calendarId: data.calendarId,
              weeklyRestDay: data.weeklyRestDay,
              employeeAgreedToSplit: data.employeeAgreedToSplit,
              allowanceRequestedAt: data.allowanceRequestedAt,
              thirteenthAdvanceRequested: data.thirteenthAdvanceRequested,
            },
          }
        : { action },
      fallbackError: 'Falha ao atualizar férias.',
    });
    set((state) => ({
      vacations: state.vacations.map((vacation) => (
        vacation.id === id ? { ...vacation, ...response.vacation, id } : vacation
      )),
    }));
  },
  deleteVacation: async (vacationId) => {
    await dpApiRequest(`/api/dp/vacations/${encodeURIComponent(vacationId)}`, {
      method: 'DELETE',
      fallbackError: 'Falha ao excluir férias.',
    });
    set((state) => ({ vacations: state.vacations.filter((vacation) => vacation.id !== vacationId) }));
  },
  addCalendar: async (data) => {
    const ref = await addDoc(collection(db, 'dp_calendars'), stripUndefinedForCreate({ ...data, holidayCount: 0, createdAt: serverTimestamp() }) as Record<string, unknown>);
    return ref.id;
  },
  updateCalendar: async ({ id, ...data }) => {
    await updateDoc(doc(db, 'dp_calendars', id), sanitizeFirestoreUpdate(data) as Record<string, unknown>);
  },
  deleteCalendar: async (calendarId) => {
    const holidaysSnap = await getDocs(collection(db, 'dp_calendars', calendarId, 'holidays'));
    const batch = writeBatch(db);
    holidaysSnap.docs.forEach(d => batch.delete(d.ref));
    batch.delete(doc(db, 'dp_calendars', calendarId));
    await batch.commit();
  },
  setCalendarOrganizations: async (calendarId, organizationIds, fields) => {
    // Cadastro e vínculo entram na mesma transação: falha não deixa calendário duplicado nem dois no ano.
    const ref = calendarId ? doc(db, 'dp_calendars', calendarId) : doc(collection(db, 'dp_calendars'));
    const ids = get().calendars.map((calendar) => calendar.id).filter((id) => id !== ref.id);
    await runTransaction(db, async (transaction) => {
      const [own, ...rest] = await Promise.all([ref, ...ids.map((id) => doc(db, 'dp_calendars', id))].map((item) => transaction.get(item)));
      if (calendarId && !own.exists()) throw new Error('Calendário não encontrado.');
      const target = { ...own.data(), ...fields, id: ref.id } as LinkableCalendar;
      const others = rest.filter((item) => item.exists()).map((item) => ({ ...item.data(), id: item.id }) as LinkableCalendar);
      const [{ id: _id, ...link }, ...changes] = planCalendarLinks(
        [target, ...others], ref.id, organizationIds(target.organizationIds ?? []), target.year);
      if (calendarId) transaction.update(ref, sanitizeFirestoreUpdate({ ...fields, ...link }) as Record<string, unknown>);
      else transaction.set(ref, stripUndefinedForCreate({ ...fields, ...link, holidayCount: 0, createdAt: serverTimestamp() }) as Record<string, unknown>);
      for (const { id, ...change } of changes) transaction.update(doc(db, 'dp_calendars', id), change);
    });
    return ref.id;
  },
  addHoliday: async (calendarId, data) => {
    const batch = writeBatch(db);
    const holidayRef = doc(collection(db, 'dp_calendars', calendarId, 'holidays'));
    batch.set(holidayRef, stripUndefinedForCreate({ ...data, createdAt: serverTimestamp() }) as Record<string, unknown>);
    batch.update(doc(db, 'dp_calendars', calendarId), { holidayCount: increment(1) });
    await batch.commit();
  },
  deleteHoliday: async (calendarId, holidayId) => {
    const batch = writeBatch(db);
    batch.delete(doc(db, 'dp_calendars', calendarId, 'holidays', holidayId));
    batch.update(doc(db, 'dp_calendars', calendarId), { holidayCount: increment(-1) });
    await batch.commit();
  },
}));
