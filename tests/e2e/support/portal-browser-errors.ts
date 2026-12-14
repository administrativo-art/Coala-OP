import { expect, type Page, type TestInfo } from "@playwright/test";
import { writeFile } from "node:fs/promises";

type Diagnostics = { pageErrors: string[]; consoleErrors: string[] };
const diagnostics = new Map<string, Diagnostics>();
const redact = (value: string) => value
  .replace(/Bearer\s+\S+/gi, "Bearer [redacted]")
  .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*/g, "[redacted token]");

export function trackPortalBrowserErrors(page: Page, info: TestInfo) {
  const values = diagnostics.get(info.testId) ?? { pageErrors: [], consoleErrors: [] };
  diagnostics.set(info.testId, values);
  page.on("pageerror", (error) => values.pageErrors.push(redact(error.stack ?? error.message)));
  page.on("console", (message) => {
    if (message.type() === "error") values.consoleErrors.push(redact(message.text()));
  });
}

export async function assertPortalBrowserErrors(info: TestInfo) {
  const values = diagnostics.get(info.testId) ?? { pageErrors: [], consoleErrors: [] };
  diagnostics.delete(info.testId);
  await writeFile(info.outputPath("browser-errors.json"), JSON.stringify(values, null, 2));
  expect(values.pageErrors, "The portal must not throw an uncaught browser error").toEqual([]);
}
