import "server-only";
import { financialDbAdmin as db } from "@/lib/firebase-financial-admin";
import { cashAuditConfigSchema } from "./contract";

export async function cashAuditConfiguredUnits(workspaceId: string): Promise<string[]> {
  const doc = await db.collection("cashAuditConfigs").doc(workspaceId).get();
  const parsed = cashAuditConfigSchema.safeParse(doc.get("config"));
  return parsed.success && parsed.data.enabled ? parsed.data.unitIds : [];
}
export async function cashAuditConfiguredForUnit(workspaceId: string, unitId: string) {
  return (await cashAuditConfiguredUnits(workspaceId)).includes(unitId);
}
