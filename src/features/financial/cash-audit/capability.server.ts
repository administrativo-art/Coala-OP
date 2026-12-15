import "server-only";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { addDays, cashAuditConfigSchema } from "./contract";

export async function cashAuditCaptureCoverage(workspaceId: string) {
  const doc = await db.collection("cashAuditConfigs").doc(workspaceId).get();
  const parsed = cashAuditConfigSchema.safeParse(doc.get("config"));
  return parsed.success ? { enabled: parsed.data.enabled, unitIds: parsed.data.unitIds,
    from: addDays(parsed.data.firstRunDate, -15) } : null;
}
export async function cashAuditConfiguredUnits(workspaceId: string): Promise<string[]> {
  const coverage = await cashAuditCaptureCoverage(workspaceId);
  return coverage?.enabled ? coverage.unitIds : [];
}
export async function cashAuditConfiguredForUnit(workspaceId: string, unitId: string) {
  return (await cashAuditConfiguredUnits(workspaceId)).includes(unitId);
}
