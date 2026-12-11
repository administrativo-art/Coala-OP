/** Missing publication metadata is the legacy, already published schedule. */
export function schedulePublicationStatus(value: { publicationStatus?: unknown }): 'draft' | 'published' {
  return value.publicationStatus === 'draft' ? 'draft' : 'published';
}

export function hasPublishedScheduleVersion(value: { publicationVersion?: unknown; publicationStatus?: unknown }) {
  return value.publicationStatus !== 'draft' || Number(value.publicationVersion) > 0;
}

/** Only work/assignment fields participate in conflict detection. Server timestamps do not. */
export function scheduleShiftFingerprint(value: Record<string, unknown> | null): string {
  if (!value) return 'missing';
  return JSON.stringify([
    value.scheduleId ?? null, value.unitId ?? null, value.userId ?? null,
    value.date ?? null, value.startTime ?? null, value.endTime ?? null,
    value.type ?? null, value.shiftDefinitionId ?? null, value.overnight === true,
    value.assignmentKind ?? null, value.originUnitId ?? null,
    value.exceptionReason ?? null,
    ...(value.manualOrder != null ? [value.manualOrder, value.manualSegmentCount ?? null] : []),
    ...(value.manualDay ? [value.manualDay, value.manualBreak ?? null] : []),
    ...(value.travelFromPreviousMinutes != null ? [value.travelFromPreviousMinutes] : []), value.dayOffSource ?? null,
    ...(value.dayOffSyncMode === 'local' ? ['local-day-off-v1'] : []),
  ]);
}

// Older publishers see this prefix as a conflict and leave the official revision intact.
const LOCAL_DAY_OFF_FINGERPRINT_PREFIX = 'local-day-off-draft-v1:';
const MANUAL_DRAFT_FINGERPRINT_PREFIX = 'manual-day-draft-v1:';

export function scheduleDraftBaseFingerprint(base: string, manualDay: boolean, localDayOff = false): string {
  const prefix = [MANUAL_DRAFT_FINGERPRINT_PREFIX, LOCAL_DAY_OFF_FINGERPRINT_PREFIX].find((item) => base.startsWith(item));
  const original = prefix ? base.slice(prefix.length) : base;
  return localDayOff ? LOCAL_DAY_OFF_FINGERPRINT_PREFIX + original : manualDay ? MANUAL_DRAFT_FINGERPRINT_PREFIX + original : original;
}

export type DPScheduleDraftEdit<T extends Record<string, unknown>> = {
  baseFingerprint: string;
  value: T | null;
};

export function mergeScheduleDraft<T extends Record<string, unknown>>(
  published: ReadonlyMap<string, T>,
  edits: ReadonlyMap<string, DPScheduleDraftEdit<T>>,
) {
  const merged = new Map(published);
  const conflicts: string[] = [];
  for (const [id, edit] of edits) {
    if (scheduleShiftFingerprint(published.get(id) ?? null) !== scheduleDraftBaseFingerprint(edit.baseFingerprint, false)) {
      conflicts.push(id);
      continue;
    }
    if (edit.value) merged.set(id, edit.value);
    else merged.delete(id);
  }
  return { merged, conflicts };
}
