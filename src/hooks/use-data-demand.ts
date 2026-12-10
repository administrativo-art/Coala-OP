"use client";

import { useEffect, useMemo, useSyncExternalStore } from "react";
import { createDataDemand, type DataDemand } from "@/lib/data-demand";

export function useDataDemand() {
  const demand = useMemo(() => createDataDemand(), []);
  const active = useSyncExternalStore(demand.subscribe, demand.getSnapshot, () => false);
  return { demand, active };
}

export function useDataConsumer(demand: DataDemand | undefined, enabled = true) {
  useEffect(() => enabled ? demand?.acquire() : undefined, [demand, enabled]);
}
