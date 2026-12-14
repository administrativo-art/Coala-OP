/** Preserve the existing instant-based 48h rule for date-only and UTC timestamp values. */
export function expirySummaryWindow(now: number) {
  const from = new Date(now).toISOString();
  return {
    // At exact midnight a civil date equals the lower instant, rather than being
    // lexically smaller just because it has no time suffix.
    from: from.endsWith("T00:00:00.000Z") ? from.slice(0, 10) : from,
    until: new Date(now + 48 * 60 * 60 * 1000).toISOString(),
  };
}
import { operationalCivilDate } from "@/lib/operational-unit-periods";


/** Refresh limited summaries when either UTC validity dates or operational units change day. */
export function nextExpirySummaryRefresh(now: number) {
  const utc = new Date(now); utc.setUTCHours(24, 0, 0, 0);
  const today = operationalCivilDate(new Date(now));
  let low = Math.trunc(now); let high = low + 36 * 60 * 60 * 1000;
  // Use the same business-day resolver as access control; no guessed timezone offset.
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2);
    if (operationalCivilDate(new Date(middle)) === today) low = middle;
    else high = middle;
  }
  return Math.min(utc.getTime(), high);
}
