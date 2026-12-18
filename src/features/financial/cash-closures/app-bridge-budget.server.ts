import "server-only";
import type { Firestore, Transaction } from "firebase-admin/firestore";

export const APP_BRIDGE_LIMITS = { units: 3, linksPerUnit: 1, links: 3, reads: 5379, unitReads: 553, attemptReads: 620, attempts: 2, commitReserveMs: 2000 } as const;
export class AppBridgeDeferred extends Error {
  constructor(readonly reason: "deadline" | "read_budget" | "link_budget") { super("App bridge deferred"); }
}
const billed = (value: unknown) => Array.isArray(value) ? value.length
  : value && typeof value === "object" && "size" in value && typeof value.size === "number" ? Math.max(1, value.size) : 1;

/** Reservation bounds the entire attempt before issuing reads. No pretend Firestore cancellation. */
export class AppBridgeBudget {
  reads = 0; attempts = 0; confirmedWrites = 0; links = 0; private reserved = 0;
  constructor(readonly deadlineAt: number, private now: () => number = Date.now) {}
  check() { if (this.now() >= this.deadlineAt - APP_BRIDGE_LIMITS.commitReserveMs) throw new AppBridgeDeferred("deadline"); }
  private meter(ceiling: number) {
    this.check(); if (this.reads + this.reserved + ceiling > APP_BRIDGE_LIMITS.reads) throw new AppBridgeDeferred("read_budget");
    this.reserved += ceiling; let consumed = 0, writes = 0;
    return {
      read: async <T>(call: () => Promise<T>) => {
        this.check(); try { const result = await call(); consumed += billed(result);
          if (consumed > ceiling) throw new AppBridgeDeferred("read_budget"); return result;
        } catch (error) { if (!(error instanceof AppBridgeDeferred)) consumed = ceiling; throw error; }
      },
      write: () => { this.check(); writes++; }, writes: () => writes,
      finish: () => { this.reserved -= ceiling; this.reads += consumed; },
    };
  }
  async readUnit<T>(call: (read: <R>(operation: () => Promise<R>) => Promise<R>) => Promise<T>) {
    const meter = this.meter(APP_BRIDGE_LIMITS.unitReads); try { return await call(meter.read); } finally { meter.finish(); }
  }
  async transaction<T>(db: Firestore, call: (transaction: Transaction) => Promise<T>) {
    this.check(); if (this.links >= APP_BRIDGE_LIMITS.links) throw new AppBridgeDeferred("link_budget"); this.links++;
    let committedWrites = 0;
    const result = await db.runTransaction(async raw => {
      const meter = this.meter(APP_BRIDGE_LIMITS.attemptReads); this.attempts++;
      const wrapped = new Proxy(raw, { get: (target, key) => {
        if (key === "get" || key === "getAll") return (...args: unknown[]) => meter.read(() => Reflect.apply(Reflect.get(target, key), target, args));
        if (["set", "update", "create", "delete"].includes(String(key))) return (...args: unknown[]) => { meter.write(); Reflect.apply(Reflect.get(target, key), target, args); return wrapped; };
        const value = Reflect.get(target, key); return typeof value === "function" ? value.bind(target) : value;
      } });
      try { const value = await call(wrapped); this.check(); committedWrites = meter.writes(); return value; } finally { meter.finish(); }
    }, { maxAttempts: APP_BRIDGE_LIMITS.attempts });
    this.confirmedWrites += committedWrites; return result;
  }
  stats() { return { reads: this.reads, attempts: this.attempts, confirmedWrites: this.confirmedWrites, links: this.links }; }
}

export type AppBridgeContinuation = { version: 1; orderedSetFingerprint: string; afterByUnit: Record<string, string>; uncertainByUnit: Record<string, string> };

export type AppBridgeUnitCheckpoint = { fingerprint: string; after?: string; uncertain?: string };
