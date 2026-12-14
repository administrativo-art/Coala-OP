"use client";

import { useEffect, useMemo, useState } from "react";
import { collection, limit, onSnapshot, orderBy, query, where } from "firebase/firestore";
import { useAuth } from "@/hooks/use-auth";
import { db } from "@/lib/firebase";
import { resolveUnitAccess } from "@/lib/unit-access";
import { type LotEntry } from "@/types";
import { expirySummaryWindow, nextExpirySummaryRefresh } from "@/lib/expiry-summary-window";

const SUMMARY_LIMIT = 50;

/** Header summary only; it never activates the full inventory provider. */
export function useExpiringLotsSummary() {
  const { user, isDefaultAdmin } = useAuth();
  const [count, setCount] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [lots, setLots] = useState<LotEntry[]>([]);
  const [unavailable, setUnavailable] = useState(false);
  const [day, setDay] = useState(() => Date.now());
  const access = useMemo(() => user ? resolveUnitAccess(user, { isDefaultAdmin }) : null, [user, isDefaultAdmin, day]);

  useEffect(() => {
    const timer = window.setTimeout(() => setDay(Date.now()), nextExpirySummaryRefresh(Date.now()) - Date.now() + 100);
    return () => window.clearTimeout(timer);
  }, [day]);

  useEffect(() => {
    let stops: (() => void)[] = [];
    const stop = () => { stops.forEach((unsubscribe) => unsubscribe()); stops = []; };
    const refresh = () => {
      stop();
      setCount(0); setHasMore(false); setLots([]); setUnavailable(false);
      if (!access || document.visibilityState !== "visible") return;
      const groups: (string[] | null)[] = access.allUnits ? [null] : [];
      for (let offset = 0; !access.allUnits && offset < access.unitIds.length; offset += 30) {
        groups.push(access.unitIds.slice(offset, offset + 30));
      }
      const bounds = expirySummaryWindow(Date.now());
      const sizes = groups.map(() => 0);
      const rows: LotEntry[][] = groups.map(() => []);
      const update = () => {
        const total = sizes.reduce((sum, size) => sum + size, 0);
        setCount(Math.min(SUMMARY_LIMIT, total)); setHasMore(total > SUMMARY_LIMIT);
        setLots(rows.flat().sort((a, b) => String(a.expiryDate).localeCompare(String(b.expiryDate))).slice(0, SUMMARY_LIMIT));
      };
      groups.forEach((unitIds, index) => {
        const source = query(collection(db, "lots"),
          ...(unitIds ? [where("kioskId", "in", unitIds)] : []),
          where("expiryDate", ">=", bounds.from),
          where("expiryDate", "<=", bounds.until),
          where("quantity", ">", 0),
          orderBy("expiryDate"), orderBy("quantity"), limit(SUMMARY_LIMIT + 1));
        stops.push(onSnapshot(source, (snapshot) => {
          sizes[index] = snapshot.size;
          rows[index] = snapshot.docs.map((doc) => ({ ...doc.data(), id: doc.id }) as LotEntry);
          update();
        }, () => { setUnavailable(true); }));
      });
    };
    refresh();
    document.addEventListener("visibilitychange", refresh);
    return () => { stop(); document.removeEventListener("visibilitychange", refresh); };
  }, [access, day]);

  return { count, hasMore, lots, unavailable };
}
