import { z } from 'zod';

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, 'Data inválida.');

export const dayOffSyncModeSchema = z.enum(['local', 'bizneo']);

export const dayOffSourceSchema = z.enum(['predicted', 'manual', 'retry']);

export const publishDayOffSchema = z.object({
  userId: z.string().trim().min(1).max(180),
  unitId: z.string().trim().min(1).max(180),
  date: isoDateSchema,
  source: dayOffSourceSchema,
});

export const removeDayOffSchema = z.object({
  shiftId: z.string().trim().min(1).max(180),
  userId: z.string().trim().min(1).max(180),
  unitId: z.string().trim().min(1).max(180),
  date: isoDateSchema,
});

// A dedicated route makes older servers fail closed (404), never silently synchronizing.
export const removeLocalDayOffSchema = removeDayOffSchema.strict();

export const draftDayOffSchema = publishDayOffSchema.omit({ source: true }).extend({
  syncMode: dayOffSyncModeSchema.optional(),
  action: z.enum(['add', 'remove']),
  expectedDraftVersion: z.number().int().nonnegative(),
}).strict();

export type DraftDayOffInput = z.infer<typeof draftDayOffSchema>;

export const dayOffRouteSchema = z.object({
  scheduleId: z.string().trim().min(1).max(180),
});

export type PublishDayOffInput = z.infer<typeof publishDayOffSchema>;
export type RemoveDayOffInput = z.infer<typeof removeDayOffSchema>;

export type PublishDayOffResult = {
  dayOff: {
    scheduleId: string;
    shiftId: string;
    userId: string;
    unitId: string;
    date: string;
    source: 'predicted' | 'manual';
    bizneoSyncStatus: 'published';
  };
  alreadyPublished: boolean;
};

export type RemoveDayOffResult = {
  removed: true;
  alreadyRemoved: boolean;
};
