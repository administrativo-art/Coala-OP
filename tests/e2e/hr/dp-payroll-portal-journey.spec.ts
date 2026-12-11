import { expect, test, type Page } from "@playwright/test";
import { sendPayrollCycleSchema } from "../../../src/features/dp/payroll-cycle/model";
import { operatorPayrollEnable } from "../../../src/features/service-portal/payroll-portal-schemas";
import { assertPortalBrowserErrors, trackPortalBrowserErrors } from "../support/portal-browser-errors";

test.use({ actionTimeout: 30_000 });
test.beforeEach(({ page }, info) => trackPortalBrowserErrors(page, info));

test.afterEach(async ({ page }, info) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await assertPortalBrowserErrors(info);
});

const button = (page: Page, name: string | RegExp) => page.getByRole("button", { name, exact: typeof name === "string" });

async function sendPdf(page: Page, title: string, filename: string, bytes: Buffer) {
  await button(page, title).click();
  await page.getByLabel("Arquivo PDF").setInputFiles({ name: filename, mimeType: "application/pdf", buffer: bytes });
  const response = page.waitForResponse((result) => result.url().includes("/api/service-portal/payroll/upload?") && result.request().method() === "POST");
  await button(page, "Enviar PDF").click();
  const received = await response;
  expect(received.ok()).toBe(true);
  const version = (await received.json()).version;
  await expect(page.getByRole("status").filter({ hasText: `Versão ${version} ·` })).toBeVisible();
}

test("emuladores: RH disponibiliza, publica achado, aprova extrato e recebe recibos pelo portal", async ({ page: rh, browser }) => {
  test.skip(process.env.PAYROLL_PORTAL_E2E !== "1", "Use o runner dedicado com Auth e Firestore.");
  test.setTimeout(420_000);
  const { seedPayrollPortalJourney, makePortalPdf, createPayrollProviderBridge } = await import("../support/payroll-portal-fixture.mjs");
  const fixture = await seedPayrollPortalJourney();
  const { regionName, competence, person, principal, cycle } = fixture;
  const bytes = await makePortalPdf(person);
  const accountantContext = await browser.newContext({ timezoneId: "UTC" });
  const bridge = createPayrollProviderBridge(fixture);
  await rh.route(/\/api\/dp\/payroll-cycles\/statement(?:\/sources)?(?:\?|$)/, bridge);
  await accountantContext.route("**/api/service-portal/payroll/upload?**", bridge);
  // Two authenticators, separate browser contexts, the same persisted payroll cycle.
  try {
    await rh.goto("/login");
    await rh.getByLabel("E-mail").fill(fixture.rhEmail);
    await rh.getByLabel("Senha").fill(fixture.password);
    await button(rh, "Entrar no sistema").click();
    await expect(rh).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
    await rh.goto("/dashboard/dp/fechamento");
    await rh.getByLabel("Competência", { exact: true }).fill(competence);
    await button(rh, new RegExp(regionName)).click();
    await button(rh, "Disponibilizar no portal do contador").click();
    await rh.getByRole("combobox", { name: "Destinatário do portal", exact: true }).selectOption(principal.memberId);
    await expect(rh.getByRole("dialog")).toContainText("1 de 1 colaboradores liberados.");
    const accountant = await accountantContext.newPage();
    trackPortalBrowserErrors(accountant, test.info());
    await accountant.goto(new URL("/prestadores", rh.url()).href);
    await accountant.getByLabel("E-mail").fill(principal.email);
    await accountant.getByLabel("Senha").fill(fixture.password);
    await button(accountant, "Entrar").click();
    await expect(button(accountant, "Sair")).toBeVisible();
    const legacyOpen = { grantId: fixture.individual.grantId, releaseId: fixture.individual.release.id, action: "open" };
    const legacyRequest = () => accountant.request.post(new URL("/api/service-portal/closures", accountant.url()).href,
      { data: legacyOpen, headers: { Origin: new URL(accountant.url()).origin } });
    const blocked = await legacyRequest();
    expect(blocked.status()).toBe(409);
    expect(await blocked.text()).not.toContain('"payroll"');
    await button(rh, "Revisar disponibilização").click();
    const enabledCycle = rh.waitForResponse((response) => new URL(response.url()).pathname === "/api/dp/payroll-cycles"
      && response.request().method() === "GET");
    await button(rh, "Confirmar disponibilização").click();
    await expect(rh.getByRole("status").filter({ hasText: "Ciclo disponibilizado no portal do contador" })).toBeVisible();
    expect((await cycle.get()).get("portalMemberId")).toBe(principal.memberId);
    expect((await (await enabledCycle).json()).cycle.portalMemberId).toBe(principal.memberId);
    // Sending a correction remains independent of permission to configure the recipient.
    await fixture.disableRhPortalConfiguration();
    const configurationReads: string[] = [];
    rh.on("request", (request) => {
      const url = new URL(request.url());
      if (url.pathname.endsWith("/payroll-cycles/portal") && ["options", "preview"].includes(url.searchParams.get("view") ?? ""))
        configurationReads.push(url.searchParams.get("view")!);
    });
    console.info("[portal-e2e] RH disponibilizou o ciclo.");

    await button(rh, "Ver extrato").click();
    await button(rh, "Conversar com o contador").click();
    const team = rh.getByRole("dialog", { name: "Conversar com o contador" });
    await team.getByLabel("Colaborador da equipe").selectOption(person.uid);
    await team.getByLabel("Comentário para o contador").fill("Os dados de lançamento estão disponíveis.");
    await button(rh, "Enviar comentário").click();
    await expect(team.getByText("Comentário enviado.", { exact: true })).toBeVisible();
    await team.getByRole("button", { name: "Fechar", exact: true }).click();

    const released = await legacyRequest();
    expect(released.ok()).toBe(true);
    expect((await released.json()).deliveryInstruction).toContain("Primeira remessa");
    await accountant.reload();
    await expect(accountant.getByRole("combobox", { name: "Regional", exact: true })).toContainText(regionName, { timeout: 120_000 });
    await expect(accountant.getByRole("button", { name: /Ana Portal E2E.*matrícula contábil/ })).toHaveAttribute("aria-expanded", "true");
    await expect(accountant.getByRole("region", { name: "Instrução de lançamento" })).toContainText("Primeira remessa");
    const initialComments = accountant.getByRole("list", { name: `Comentários de ${person.name}` });
    await expect(initialComments.getByText("Os dados de lançamento estão disponíveis.")).toBeVisible();
    await initialComments.getByRole("button", { name: "Responder", exact: true }).click();
    await accountant.getByLabel("Comentário para o RH").fill("Vou usar os dados para lançar a folha.");
    await button(accountant, "Enviar comentário").click();
    await expect(initialComments.getByText("Vou usar os dados para lançar a folha.", { exact: true })).toBeVisible();
    await sendPdf(accountant, "Anexar novo extrato", "extrato-e2e.pdf", bytes);
    console.info("[portal-e2e] Contador autenticou, respondeu e anexou o extrato.");

    const sourcesSummary = rh.getByText("Arquivos e versões", { exact: true });
    const origins = rh.getByRole("region", { name: "Origens e versões do extrato" });
    if (await sourcesSummary.locator("..").getAttribute("open") === null) await sourcesSummary.click();
    await origins.getByRole("button", { name: "Atualizar", exact: true }).click();
    const beforeReview = await cycle.get();
    if (!beforeReview.get("latestStatementVersionId")) {
      await origins.getByRole("checkbox", { name: /extrato-e2e.pdf/ }).check();
      await button(rh, "Revisar conjunto selecionado").click();
      await button(rh, "Compor extrato").click();
      if (await sourcesSummary.locator("..").getAttribute("open") === null) await sourcesSummary.click();
      await expect(origins.getByText(/Versão \d+ · atual/)).toBeVisible();
    }
    const versionId = (await cycle.get()).get("latestStatementVersionId");
    expect(versionId).toBeTruthy();
    await button(rh, "Abrir página").click();
    await button(rh, "Analisar esta página").click();
    await expect(rh.getByText("Análise da página registrada para revisão humana.")).toBeVisible();
    const row = rh.locator("[data-ui=payroll-person-row]").filter({ hasText: person.name });
    await row.getByRole("button", { name: /Ana Portal E2E.*matrícula contábil/ }).click();
    const loadTeam = button(rh, "Carregar equipe congelada");
    if (await loadTeam.isVisible()) await loadTeam.click();
    await rh.getByRole("combobox", { name: "Titular", exact: true }).selectOption(person.uid);
    await rh.getByLabel("Motivo e evidência do vínculo").fill("Matrícula e empregador fiscal conferidos no original.");
    await button(rh, "Confirmar vínculo").click();
    console.info("[portal-e2e] RH confirmou o vínculo do extrato.");
    await button(rh, "Conversa no portal do contador").click();
    const finding = rh.getByRole("combobox", { name: "Achado do extrato (opcional)", exact: true });
    await finding.selectOption({ label: "R001 · Rubrica sintética" });
    await rh.getByLabel("Comentário para o contador").fill("Confira a regra da rubrica e informe o ajuste solicitado.");
    await button(rh, "Enviar comentário").click();
    await expect(rh.getByText("Comentário enviado.", { exact: true })).toBeVisible();

    await button(accountant, "Atualizar fechamento").click();
    await button(accountant, "Atualizar conversa").click();
    const comments = accountant.getByRole("list", { name: `Comentários de ${person.name}` });
    await expect(comments.getByText("Confira a regra da rubrica e informe o ajuste solicitado.")).toBeVisible();
    await expect(accountant.getByRole("region", { name: "Valores do extrato" })).toBeVisible();
    await expect(accountant.getByRole("combobox", { name: "Achado do extrato (opcional)", exact: true })).toHaveCount(0);
    await accountant.screenshot({ path: test.info().outputPath("portal-extrato-desktop.png"), fullPage: true });
    const desktopViewport = accountant.viewportSize();
    await accountant.setViewportSize({ width: 390, height: 844 });
    await expect.poll(() => accountant.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await accountant.screenshot({ path: test.info().outputPath("portal-extrato-mobile.png"), fullPage: true });
    await accountant.setViewportSize(desktopViewport ?? { width: 1280, height: 720 });
    await comments.getByRole("listitem").filter({ hasText: "Confira a regra da rubrica e informe o ajuste solicitado." })
      .getByRole("button", { name: "Responder", exact: true }).click();
    await accountant.getByLabel("Comentário para o RH").fill("Regra conferida com o escritório.");
    await button(accountant, "Enviar comentário").click();
    await accountant.reload();
    await expect(comments.getByText("Regra conferida com o escritório.", { exact: true })).toBeVisible();
    await expect(comments.getByRole("listitem").filter({ hasText: "Regra conferida com o escritório." })
      .getByRole("button", { name: "Ver comentário respondido de RH Portal E2E" })).toBeVisible();
    await button(rh, "Atualizar conversa").click();
    await expect(rh.getByRole("list", { name: `Comentários de ${person.name}` }).getByText("Regra conferida com o escritório.", { exact: true })).toBeVisible();

    const confirmedAt = await rh.evaluate(() => {
      const local = new Date(Date.now() - 5 * 60_000);
      return new Date(local.getTime() - local.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
    });
    await row.getByRole("button", { name: "Rubrica", exact: true }).click();
    const rubric = rh.getByRole("dialog");
    await rubric.getByLabel("Explicação simples da rubrica").fill("Rubrica sintética conferida com o contador.");
    await rubric.getByRole("combobox", { name: "Canal da confirmação", exact: true }).selectOption("other");
    await rubric.getByLabel("Data e hora da confirmação").fill(confirmedAt);
    await rubric.getByLabel("Referência da confirmação").fill("Regra conferida com o escritório.");
    await button(rh, "Revisar confirmação").click();
    await button(rh, "Confirmar rubrica").click();
    await expect(rh.getByText("Rubrica confirmada; a aprovação regional ainda verifica todo o conjunto.")).toBeVisible();
    await expect(rubric).toBeHidden();
    await rh.getByLabel("Conclusão e motivo").fill("Valores da transcrição conferidos e confirmação do contador registrada.");
    await rh.getByLabel("Registrar conferência humana da falta de regra/fonte com o contador").check();
    await rh.getByLabel("Justificativa da conferência").fill("Extrato e referência sintética conferidos com o contador pelo portal.");
    await rh.getByRole("combobox", { name: "Canal", exact: true }).selectOption("other");
    await rh.getByLabel("Data e hora da confirmação").fill(confirmedAt);
    await rh.getByLabel("Referência da confirmação").fill("Regra conferida com o escritório.");
    const goalLine = rh.getByRole("checkbox", { name: "Designar linha 1 como premiação de metas", exact: true });
    await expect(goalLine).toBeVisible();
    await expect(button(rh, "Registrar revisão")).toBeDisabled();
    await goalLine.check();
    const goalReason = rh.getByRole("textbox", { name: /^Justificativa da diferença/ });
    await goalReason.fill("Contador confirmou um prêmio complementar além da meta apurada.");
    // A changed source rejects the stale attempt and requires a fresh designation and explanation.
    await fixture.setGoalBonus(80.24);
    await button(rh, "Registrar revisão").click();
    await expect(rh.getByRole("button", { name: "Premiação de metas R$ 80,24", exact: true })).toBeVisible();
    await expect(goalLine).not.toBeChecked();
    await expect(goalLine).toBeEnabled();
    await expect(button(rh, "Registrar revisão")).toBeDisabled();
    await goalLine.check();
    await goalReason.fill("Contador confirmou a diferença após conferir a nova apuração da meta.");
    await expect(goalLine).toBeChecked();
    await expect(button(rh, "Registrar revisão")).toBeEnabled();
    await button(rh, "Registrar revisão").click();
    await expect(rh.getByText("Revisão humana registrada. Confira o estado derivado pelo servidor.")).toBeVisible();
    await button(rh, "Revisar aprovação regional").click();
    await button(rh, "Aprovar extrato").click();
    await expect(rh.getByText("Extrato regional aprovado após conferência do servidor.")).toBeVisible();
    expect((await cycle.get()).get("approvedStatementVersionId")).toBe(versionId);
    console.info("[portal-e2e] RH aprovou o extrato com evidência humana.");
    await button(rh, "Ir para Recibos").click();
    await expect(rh.getByRole("heading", { name: "Recebimento de recibos pelo portal" })).toBeVisible();
    await expect(button(rh, /solicitar recibos/i)).toHaveCount(0);

    await button(accountant, "Atualizar fechamento").click();
    await expect(button(accountant, "Anexar novo extrato")).toHaveCount(0);
    await sendPdf(accountant, "Anexar recibos", "recibos-e2e.pdf", bytes);
    expect((await cycle.get()).get("status")).toBe("receipt_review");
    console.info("[portal-e2e] Recibos recebidos para revisão.");
    await accountant.reload();
    await button(accountant, "Arquivos e versões").click();
    await expect(accountant.getByRole("dialog").getByText("extrato-e2e.pdf")).toBeVisible();
    await expect(accountant.getByRole("dialog").getByText("recibos-e2e.pdf")).toBeVisible();
    await expect(accountant.getByRole("dialog").getByRole("link", { name: /baixar/i })).toHaveCount(0);
    expect(configurationReads).toEqual([]);
  } finally {
    await accountantContext.close();
  }
});

test("RH com API simulada confirma a retificação identificada e revê a seleção quando a prévia fica obsoleta", async ({ page }) => {
  test.skip(process.env.PAYROLL_PORTAL_E2E !== "1", "Use o runner dedicado com Auth demo.");
  test.setTimeout(300_000);
  const { seedPayrollPortalJourney } = await import("../support/payroll-portal-fixture.mjs");
  const { regionName, competence, cycleId, cycle, person, principal, rhEmail, password } = await seedPayrollPortalJourney('2025-02');
  const revision = (await cycle.get()).get("revision");
  const recipient = { companyName: "Escritório sintético", department: "Folha", email: "folha@example.test" };
  const firstPortal = { memberId: principal.memberId, officeId: principal.officeId, name: principal.name, email: principal.email };
  const secondPortal = { ...firstPortal, memberId: "second-portal-member", name: "Segundo contador", email: "segundo@example.test" };
  const antecedent = { cycleId: "1".repeat(64), closureVersion: 1, revision: 4, exposureId: "2".repeat(64), hash: "3".repeat(64) };
  const rectification = { uid: person.uid, employerCnpj: person.cnpj, antecedent, confirmed: false, copy: false };
  const firstHash = "4".repeat(64), secondHash = "5".repeat(64), updatedHash = "6".repeat(64), emailHash = "7".repeat(64);
  const emailPosts: unknown[] = [];
  const portalPosts: unknown[] = [];
  let enabled = false;
  let stale = false;
  const preview = (hash: string) => ({ cycleId, expectedRevision: revision, deliveryHash: hash, previewHash: hash,
    rectifications: [{ ...rectification, antecedent: { ...antecedent, hash: hash === updatedHash ? "8".repeat(64) : antecedent.hash } }] });
  await page.route("**/api/dp/payroll-contacts?**", (route) => route.fulfill({
    json: { contact: { accountantEntityId: "synthetic-office", version: 1, responseReminderHours: null, recipient } },
  }));
  await page.route("**/api/dp/payroll-cycles/statement/candidates?**", (route) => route.fulfill({
    json: { candidates: [{ id: person.uid, username: person.name, employeeId: person.employee, jobRoleName: "Atendente", cpfLastFour: "1234" }],
      nextCursor: null },
  }));
  await page.route(/\/api\/dp\/payroll-cycles\/send(?:\?|$)/, (route) => {
    if (route.request().method() === "GET") return route.fulfill({ json: preview(emailHash) });
    emailPosts.push(sendPayrollCycleSchema.parse(route.request().postDataJSON()));
    return route.fulfill({ status: 409, json: { error: { code: "DP_PAYROLL_RECTIFICATION_MATERIAL_TREATMENT" } } });
  });
  await page.route(/\/api\/dp\/payroll-cycles\/portal(?:\?|$)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (request.method() === "GET" && url.searchParams.get("view") === "options")
      return route.fulfill({ json: { options: [firstPortal, secondPortal], currentMemberId: null, nextCursor: null } });
    if (request.method() === "GET") {
      const selected = url.searchParams.get("memberId") === firstPortal.memberId ? firstPortal : secondPortal;
      return route.fulfill({ json: { ...preview(stale ? updatedHash : selected === firstPortal ? firstHash : secondHash),
        recipient: selected, people: 1, teamSize: 2, employers: [person.cnpj], canEnable: true, canUpload: false } });
    }
    portalPosts.push(operatorPayrollEnable.parse(request.postDataJSON()));
    if (!stale) {
      stale = true;
      return route.fulfill({ status: 409, json: { error: { code: "DP_PAYROLL_PORTAL_PREVIEW", message: "As liberações mudaram. Confira a prévia novamente." } } });
    }
    enabled = true;
    return route.fulfill({ json: { cycleId, memberId: secondPortal.memberId, revision: revision + 1, replayed: false } });
  });
  await page.route(/\/api\/dp\/payroll-cycles\?/, async (route) => {
    const response = await route.fetch();
    const body = await response.json();
    if (enabled && body.cycle?.id === cycleId) body.cycle = { ...body.cycle, revision: revision + 1, portalMemberId: secondPortal.memberId };
    return route.fulfill({ response, json: body });
  });

  await page.goto("/login");
  await page.getByLabel("E-mail").fill(rhEmail);
  await page.getByLabel("Senha").fill(password);
  await button(page, "Entrar no sistema").click();
  await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
  await page.goto("/dashboard/dp/fechamento");
  await page.getByLabel("Competência", { exact: true }).fill(competence);
  await button(page, new RegExp(regionName)).click();
  const dialog = page.getByRole("dialog");
  const previousLaunch = dialog.getByLabel("O contador fez o lançamento anterior?");
  const reference = dialog.getByLabel("Referência da conferência com o contador");
  const reason = dialog.getByLabel("Motivo da retificação");
  const evidence = { reference: "Ligação com a contabilidade", reason: "Reabertura da parte regional do ponto." };
  const fillReview = async () => {
    await previousLaunch.selectOption("no");
    await reference.fill(evidence.reference);
    await reason.fill(evidence.reason);
  };
  await button(page, "Revisar envio ao contador").click();
  await expect(dialog.getByRole("group", { name: person.name })).toContainText("Retificação do fechamento versão 1");
  expect(emailPosts).toEqual([]);
  await expect(dialog.getByRole("button", { name: "Enviar ao contador", exact: true })).toBeDisabled();
  await fillReview();
  await dialog.getByRole("button", { name: "Enviar ao contador", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("RH, Financeiro, contador e advogado");
  await expect(dialog.getByRole("button", { name: "Enviar ao contador", exact: true })).toHaveCount(0);
  expect(emailPosts).toEqual([{ cycleId, expectedRevision: revision, previewHash: emailHash, operationId: expect.any(String),
    confirmations: [{ uid: person.uid, antecedentHash: antecedent.hash, launched: false, ...evidence }] }]);
  await dialog.getByRole("button", { name: "Fechar", exact: true }).click();

  await button(page, "Disponibilizar no portal do contador").click();
  const target = dialog.getByRole("combobox", { name: "Destinatário do portal" });
  await target.selectOption(firstPortal.memberId);
  await expect(dialog.getByText(/Cobertura parcial/)).toBeVisible();
  await button(page, "Revisar disponibilização").click();
  await fillReview();
  await target.selectOption(secondPortal.memberId);
  await button(page, "Revisar disponibilização").click();
  await expect(reference).toHaveValue("");
  await expect(previousLaunch).toHaveValue("");
  const confirm = dialog.getByRole("button", { name: "Confirmar disponibilização", exact: true });
  await expect(confirm).toBeDisabled();
  expect(portalPosts).toEqual([]);
  await fillReview();
  await confirm.click();
  await expect(dialog.getByRole("alert")).toContainText("As liberações mudaram");
  await expect(confirm).toBeDisabled();
  await button(page, "Consultar nova prévia").click();
  await button(page, "Revisar disponibilização").click();
  await expect(reason).toHaveValue("");
  await fillReview();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath("portal-retificacao-rh-mobile.png"), fullPage: false });
  await confirm.click();
  await expect(page.getByRole("status").filter({ hasText: "Ciclo disponibilizado no portal do contador" })).toBeVisible();
  expect(portalPosts).toEqual([secondHash, updatedHash].map((hash) => ({ action: "enable", cycleId, memberId: secondPortal.memberId,
    operationId: expect.any(String), expectedRevision: revision, previewHash: hash,
    confirmations: [{ uid: person.uid, antecedentHash: hash === updatedHash ? "8".repeat(64) : antecedent.hash, launched: false, ...evidence }] })));
  expect(portalPosts[0]).not.toMatchObject({ operationId: (portalPosts[1] as { operationId: string }).operationId });
});
