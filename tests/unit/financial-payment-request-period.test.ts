import assert from "node:assert/strict";
import test from "node:test";
import { recentRequestPeriod, requestPeriodBounds } from "../../src/features/financial/payment-requests/request-period";

test("os últimos 30 dias incluem hoje no fuso de Belém, mesmo quando já virou o ano em UTC", () => {
  assert.deepEqual(recentRequestPeriod(new Date("2027-01-01T01:26:00.000Z")), {
    dateFrom: "2026-12-02",
    dateTo: "2026-12-31",
  });
});

test("uma data final abrange inclusive todo o último dia local de um mês ou ano", () => {
  assert.deepEqual(requestPeriodBounds("2028-02-01", "2028-02-29"), {
    start: "2028-02-01T03:00:00.000Z",
    end: "2028-03-01T03:00:00.000Z",
  });
  assert.deepEqual(requestPeriodBounds("2026-01-01", "2026-12-31"), {
    start: "2026-01-01T03:00:00.000Z",
    end: "2027-01-01T03:00:00.000Z",
  });
});
