import assert from "node:assert/strict";
import test from "node:test";
import { expirySummaryWindow, nextExpirySummaryRefresh } from "../../src/lib/expiry-summary-window";

test("query bounds preserve the existing 48h predicate for civil dates and UTC timestamps, including midnight", () => {
  const dates = ["2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13",
    "2026-12-10T13:00:00.000Z", "2026-12-12T13:00:00.000Z", "2026-12-12T13:00:00.001Z"];
  for (const instant of ["2026-12-10T00:00:00.000Z", "2026-12-10T00:00:00.001Z", "2026-12-10T13:00:00.000Z", "2026-12-10T23:59:59.999Z"]) {
    const now = Date.parse(instant); const bounds = expirySummaryWindow(now);
    for (const value of dates) {
      const expected = Date.parse(value) >= now && Date.parse(value) <= now + 48 * 60 * 60 * 1000;
      assert.equal(value >= bounds.from && value <= bounds.until, expected, `${instant} / ${value}`);
    }
  }
});

test("limited summaries refresh at UTC midnight and at the operational-day boundary", () => {
  for (const [now, expected] of [
    ["2026-12-10T23:59:59.000Z", "2026-12-11T00:00:00.000Z"],
    ["2026-12-11T00:00:00.100Z", "2026-12-11T03:00:00.000Z"],
    ["2026-12-11T03:00:00.100Z", "2026-12-12T00:00:00.000Z"],
  ]) assert.equal(new Date(nextExpirySummaryRefresh(Date.parse(now))).toISOString(), expected);
});
