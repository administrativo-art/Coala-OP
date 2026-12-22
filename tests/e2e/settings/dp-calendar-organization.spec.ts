import { expect, test } from "@playwright/test";
import { getApps, initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { assertFirestoreEmulatorSafety } from "../../helpers/firestore-emulator-safety.mjs";
import { E2E_USER } from "../support/global-setup";

test("calendário e organização refletem o mesmo vínculo", async ({ page }, testInfo) => {
  test.setTimeout(300_000);
  assertFirestoreEmulatorSafety({ projectId: "demo-coala-e2e" });
  const app = getApps().find((entry) => entry.name === "calendar-e2e") ?? initializeApp({ projectId: "demo-coala-e2e" }, "calendar-e2e");
  const db = getFirestore(app, "coala");
  const year = new Date().getFullYear() + 1;
  await db.doc("dp_unitOrganizations/org-calendar-e2e").set({ name: "Regional Calendário E2E" });
  await db.doc("dp_calendars/calendar-e2e-a").set({ name: "Calendário A E2E", year, state: "MA", city: "São Luís", holidayCount: 0, createdAt: new Date() });
  await db.doc("dp_calendars/calendar-e2e-b").set({ name: "Calendário B E2E", year, holidayCount: 0, createdAt: new Date() });
  const links = async (id: string) => (await db.doc(`dp_calendars/${id}`).get()).get("organizationIds") ?? [];

  await page.goto("/login?next=%2Fdashboard%2Fsettings%3Fdepartment%3Dpessoal%26tab%3Dcalendars");
  await page.getByLabel("E-mail").fill(E2E_USER.email);
  await page.getByLabel("Senha").fill(E2E_USER.password);
  await page.getByRole("button", { name: "Entrar no sistema" }).click();
  await expect(page.getByRole("button", { name: "+ Novo calendário" })).toBeVisible({ timeout: 180_000 });

  await page.getByText("Calendário A E2E").click();
  await page.getByRole("button", { name: "Editar calendário" }).click();
  await page.getByRole("checkbox", { name: "Regional Calendário E2E" }).click();
  await page.getByRole("button", { name: "Salvar calendário" }).click();
  await expect.poll(() => links("calendar-e2e-a")).toEqual(["org-calendar-e2e"]);
  await page.screenshot({ path: testInfo.outputPath("calendario.png") });

  await page.goto("/dashboard/settings/units");
  await page.getByRole("tab", { name: /^Organizações/ }).click();
  await page.getByRole("button", { name: /Regional Calendário E2E/ }).first().click();
  const select = page.getByLabel(String(year), { exact: true });
  await expect(select).toContainText("Calendário A E2E");
  await page.screenshot({ path: testInfo.outputPath("organizacao.png") });
  await select.click();
  await page.getByRole("option", { name: /Calendário B E2E/ }).click();
  await page.getByRole("button", { name: "Trocar calendário", exact: true }).click();
  await expect.poll(() => links("calendar-e2e-b")).toEqual(["org-calendar-e2e"]);
  await expect.poll(() => links("calendar-e2e-a")).toEqual([]);
  await expect(select).toContainText("Calendário B E2E");
});
