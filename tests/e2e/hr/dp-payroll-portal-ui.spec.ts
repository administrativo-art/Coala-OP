import { expect, test } from "@playwright/test";
import { assertPortalBrowserErrors, trackPortalBrowserErrors } from "../support/portal-browser-errors";

test.use({ actionTimeout: 30_000 });
test.beforeEach(({ page }, info) => trackPortalBrowserErrors(page, info));
test.afterEach(async ({ page }, info) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await assertPortalBrowserErrors(info);
});

const cycleId = "a".repeat(64);
const otherCycleId = "b".repeat(64);
const author = { kind: "rh", name: "Equipe RH" };
const quoted = { id: "a".repeat(64), createdAt: "2026-02-10T11:00:00Z", author, text: "Comentário de uma página anterior." };
const first = { id: "b".repeat(64), createdAt: "2026-02-11T11:00:00Z", author, text: "Confira as horas da primeira pessoa.",
  finding: null, replyToMessageId: quoted.id, replyTo: quoted };
const second = { id: "c".repeat(64), createdAt: "2026-02-12T11:00:00Z", author, text: "Segue uma segunda orientação.",
  finding: null, replyToMessageId: null, replyTo: null };
const people = ["Ana Sintética", "Bia Sintética"].map((name, index) => ({
  employee: { uid: "person-" + index, name }, employer: { unitId: "unit", name: "Empresa Sintética", cnpj: "11222333000181" },
  closureVersion: 1, releasedAt: "2026-02-09T12:00:00Z",
}));
const launch = { schemaVersion: 4, payroll: { rubrics: [], scheduledDays: 1, workedDays: 1, unjustifiedAbsenceDates: [],
  nightMinutes: 0, monthBalanceMinutes: 0 }, mirror: { days: [] } };

test("UI com API simulada mantém escopo, comentário livre, citação e um anexo regional no topo", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  let approved = false;
  let partial = true;
  let loggedIn = true;
  const posts: Array<{ body: Record<string, unknown>; requestId: string }> = [];
  const uploads: Array<{ kind: string | null; operation: string | null; bytes: Buffer | null; contentType: string | undefined }> = [];
  await page.route(/\/api\/service-portal\/(?:session|login|logout|payroll)(?:\/|\?|$)/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const json = (body: unknown, status = 200) => route.fulfill({ json: body, status });
    if (url.pathname.endsWith("/logout")) { loggedIn = false; return json({ ok: true }); }
    if (url.pathname.endsWith("/login")) { loggedIn = true; return json({ ok: true }); }
    if (url.pathname.endsWith("/session")) return loggedIn ? json({
      principal: { memberId: "demo-member", workspaceId: "demo-workspace", officeId: "demo-office", name: "Contador sintético" },
      grants: [{ id: "demo-grant", employerUnitId: "unit", employerName: "Empresa Sintética", employerCnpj: "11222333000181", competence: "2026-02", expiresAt: "2099-01-01T12:00:00Z" }],
    }) : json({ error: "Sessão encerrada." }, 401);
    if (url.pathname.endsWith("/upload")) {
      const kind = url.searchParams.get("kind");
      uploads.push({ kind, operation: url.searchParams.get("operationId"), bytes: request.postDataBuffer(), contentType: request.headers()["content-type"] });
      if (uploads.length === 1) return json({ error: { message: "O arquivamento falhou." } }, 503);
      return json({ protocol: "d".repeat(64), kind, version: 1, status: "awaiting_review", replayed: false });
    }
    if (request.method() === "POST") {
      const body = request.postDataJSON();
      posts.push({ body, requestId: request.headers()["x-request-id"] });
      if (posts.length === 1) return json({ error: { message: "Envio ainda sem confirmação." } }, 503);
      return json({ replayed: true, message: { id: "e".repeat(64), text: body.text, createdAt: "2026-02-13T11:00:00Z",
        author: { kind: "accountant", name: "Contador sintético" }, replyToMessageId: body.replyToMessageId, replyTo: second, finding: null } });
    }
    const id = url.searchParams.get("cycleId") ?? cycleId;
    const region = (id: string) => ({ cycleId: id, regionName: id === cycleId ? "Regional Alfa" : "Regional Beta",
      competence: "2026-02", closureVersion: 1, status: approved ? "awaiting_receipts" : "prepared", personCount: 2,
      statementVersion: approved ? 1 : 0, selectedStatementVersionId: approved ? "1".repeat(64) : null, approvedStatement: approved });
    const uid = url.searchParams.get("uid");
    switch (url.searchParams.get("view")) {
      case "cycles": return json({ cycles: [region(cycleId), region(otherCycleId)], nextCursor: null });
      case "people": return json({ cycle: region(id), people: url.searchParams.has("cursor") ? people.slice(1) : people.slice(0, 1),
        coverage: { authorizedPeople: partial ? 1 : 2, totalPeople: 2, complete: !partial },
        uploads: { receipt: approved && !partial, statement: !approved && !partial },
        nextCursor: partial || url.searchParams.has("cursor") ? null : "batch-2" });
      case "person": return json({ ...people.find((person) => person.employee.uid === uid), competence: "2026-02", launch, statement: null,
        delivery: id === cycleId && uid === "person-0"
          ? { kind: "rectification", copy: true, previousVersion: 1, previousCycleId: "9".repeat(64), launched: true }
          : { kind: "initial", copy: false, previousVersion: null, previousCycleId: null, launched: null } });
      case "messages": return json({ conversationId: id + uid, messages: id !== cycleId || uid !== "person-0" ? [] : url.searchParams.has("cursor") ? [quoted] : [second, first],
        nextCursor: id === cycleId && uid === "person-0" && !url.searchParams.has("cursor") ? "earlier" : null });
      case "files": return json({ files: [], nextCursor: null });
      default: return json({ error: "Consulta inesperada." }, 400);
    }
  });
  await page.goto("/prestadores");
  await expect(page.getByText("1 de 2 colaboradores liberados.", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: "Anexar novo extrato" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Ana Sintética.*matrícula contábil/ })).toHaveAttribute("aria-expanded", "true");
  const instruction = page.getByRole("region", { name: "Instrução de lançamento" });
  await expect(instruction).toContainText("Retificação do fechamento · fevereiro de 2026");
  await expect(instruction).toContainText("Versão anterior 1");
  await expect(instruction).toContainText("Ajuste o registro existente");
  await expect(instruction).toContainText("Processe esta remessa uma única vez");
  await expect(instruction).not.toContainText("9".repeat(64));
  await expect(instruction.getByRole("link")).toHaveCount(0);
  await expect(page.getByLabel("Cenário da prévia")).toHaveCount(0);
  const draft = page.getByLabel("Comentário para o RH");
  await draft.fill("Obrigada, vou conferir as horas.");
  const list = page.getByRole("list", { name: "Comentários de Ana Sintética" });
  await expect(list.getByRole("listitem").first()).toContainText(first.text);
  await list.getByRole("button", { name: "Ver comentário respondido de Equipe RH" }).click();
  await expect(page.getByRole("dialog", { name: "Comentário citado" })).toContainText(quoted.text);
  await page.getByRole("button", { name: "Fechar", exact: true }).click();
  await page.getByRole("button", { name: "Carregar comentários anteriores" }).click();
  await expect(list.getByRole("listitem").first()).toContainText(quoted.text);
  await list.getByRole("listitem").nth(1).getByRole("button", { name: "Responder" }).click();
  await page.getByRole("button", { name: "Cancelar citação" }).click();
  await expect(draft).toHaveValue("Obrigada, vou conferir as horas.");
  await list.getByRole("listitem").nth(2).getByRole("button", { name: "Responder" }).click();
  await expect(page.getByLabel("Comentário selecionado para resposta")).toContainText(second.text);
  await expect(page.getByLabel("Tipo de resposta")).toHaveCount(0);
  await page.getByRole("button", { name: "Enviar comentário" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Envio ainda sem confirmação." })).toBeVisible();
  await expect(draft).toHaveValue("Obrigada, vou conferir as horas.");
  await expect(list.getByText("Obrigada, vou conferir as horas.")).toHaveCount(0);
  await page.getByRole("button", { name: "Enviar comentário" }).click();
  await expect(list.getByText("Obrigada, vou conferir as horas.")).toHaveCount(1);
  expect(posts[0]).toEqual(posts[1]);
  expect(posts[1].body).toEqual({ cycleId, uid: "person-0", text: "Obrigada, vou conferir as horas.",
    operationId: posts[1].requestId, replyToMessageId: second.id });
  partial = false;
  await page.getByRole("button", { name: "Atualizar fechamento" }).click();
  await page.getByRole("button", { name: "Carregar mais colaboradores" }).click();
  await draft.fill("Rascunho da Ana");
  await page.getByRole("combobox", { name: "Colaborador", exact: true }).selectOption("person-1");
  await expect(instruction).toContainText("Primeira remessa");
  await expect(draft).toHaveValue("");
  await draft.fill("Rascunho da Bia");
  await page.getByRole("combobox", { name: "Regional", exact: true }).selectOption(otherCycleId);
  await expect(draft).toHaveValue("");
  await expect(page.getByText(first.text)).toHaveCount(0);
  await page.getByRole("combobox", { name: "Regional", exact: true }).selectOption(cycleId);
  await expect(draft).toHaveValue("");
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.screenshot({ path: test.info().outputPath("portal-mobile-conversa.png"), fullPage: true });
  const toolbar = page.getByRole("region", { name: "Revisão dos documentos" });
  await expect(page.getByRole("button", { name: "Anexar novo extrato" })).toHaveCount(1);
  await toolbar.getByRole("button", { name: "Anexar novo extrato" }).click();
  const input = page.getByLabel("Arquivo PDF");
  await expect(input).not.toHaveAttribute("multiple", "");
  const pdf = Buffer.from("%PDF-1.7 synthetic");
  await input.setInputFiles({ name: "extrato.pdf", mimeType: "application/pdf", buffer: pdf });
  await page.getByRole("button", { name: "Enviar PDF" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "O arquivamento falhou." })).toBeVisible();
  await page.getByRole("dialog").getByLabel("Fechar", { exact: true }).click();
  await page.getByRole("button", { name: "Atualizar acessos", exact: true }).click();
  await toolbar.getByRole("button", { name: "Retomar envio de PDF", exact: true }).click();
  await page.getByRole("button", { name: "Retomar envio", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Versão 1 ·" })).toContainText("Em revisão pelo RH");
  expect(uploads[1]).toEqual({ kind: "statement", operation: uploads[0].operation, bytes: pdf, contentType: "application/pdf" });
  approved = true;
  await page.getByRole("button", { name: "Atualizar fechamento" }).click();
  await expect(toolbar.getByRole("heading", { name: "Revisão dos recibos" })).toBeVisible();
  await expect(toolbar.getByRole("button", { name: "Anexar recibos" })).toBeVisible();
  await page.getByRole("button", { name: "Sair", exact: true }).click();
  await expect(page.getByRole("button", { name: "Entrar", exact: true })).toBeVisible();
  await expect(draft).toHaveCount(0);
});

const statement = (version: number, approved: boolean, name: string) => ({
  versionId: String(version).repeat(64), statementHash: String(version + 2).repeat(64),
  entryId: "e".repeat(64), analysisHash: "f".repeat(64), version, pageNumber: 1, approved,
  printed: { employerCnpj: "11222333000181", registration: "MAT-01", printedName: name, printedCompetence: "2026-02",
    lines: [{ code: "R001", description: `Rubrica da versão ${version} de ${name}`, side: "earning", reference: "1", amountCents: version * 10000, unreadable: false }],
    totals: [{ label: "Proventos", amountCents: version * 10000 }, { label: "Descontos", amountCents: 0 },
      { label: "Líquido", amountCents: version * 10000 }], bases: [] },
  findings: [], review: { status: "not_reviewed", version: 0 }, comparison: null,
  calculationCoverage: "document_math_only", quantityComparisons: [],
});
const region = (version = 1, approved = false) => ({ cycleId, regionName: "Regional Alfa", competence: "2026-02",
  closureVersion: 1, status: approved ? "awaiting_receipts" : "statement_review", personCount: 2,
  statementVersion: version, selectedStatementVersionId: String(version).repeat(64), approvedStatement: approved });
const initialDelivery = { kind: "initial", copy: false, previousVersion: null, previousCycleId: null, launched: null };
const grants = [0, 1].map((index) => ({ id: `grant-${index}`, employerUnitId: `unit-${index}`,
  employerName: `Empresa ${index}`, employerCnpj: "11222333000181", competence: "2026-02", expiresAt: "2099-01-01T12:00:00Z" }));

test("atualizar acessos retira dados e ações da concessão revogada mesmo mantendo membro, ciclo e competência", async ({ page }) => {
  let revoked = false;
  let releaseSession: (() => void) | undefined;
  const sessionGate = new Promise<void>((resolve) => { releaseSession = resolve; });
  await page.route(/\/api\/service-portal\/(?:session|payroll|closures)(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body });
    if (url.pathname.endsWith("/session")) {
      if (revoked) await sessionGate;
      return json({ principal: { memberId: "demo-member", workspaceId: "demo-workspace", officeId: "demo-office", name: "Contador sintético" }, grants: revoked ? grants.slice(1) : grants });
    }
    if (url.pathname.endsWith("/closures")) return json([{ releaseId: "legacy-release", employeeUid: "legacy-person",
      employeeName: "Pessoa legada da concessão revogada", closureVersion: 1, status: "awaiting_accountant_seal", releasedAt: "2026-02-09T12:00:00Z" }]);
    const uid = url.searchParams.get("uid");
    switch (url.searchParams.get("view")) {
      case "cycles": return json({ cycles: [region()], nextCursor: null });
      case "people": return json({ cycle: region(), people: revoked ? people.slice(1) : people,
        coverage: { authorizedPeople: revoked ? 1 : 2, totalPeople: 2, complete: !revoked },
        uploads: { statement: false, receipt: false }, nextCursor: null });
      case "person": return json({ ...people.find((person) => person.employee.uid === uid), competence: "2026-02", launch,
        delivery: initialDelivery, selectedStatementVersionId: "1".repeat(64), statement: statement(1, false, people.find((person) => person.employee.uid === uid)!.employee.name) });
      case "messages": return json({ conversationId: "conversation-" + uid, messages: uid === "person-0" ? [second] : [], nextCursor: null });
      default: return json({ files: [], nextCursor: null });
    }
  });
  await page.goto("/prestadores");
  await expect(page.getByText("Rubrica da versão 1 de Ana Sintética", { exact: true })).toBeVisible();
  await expect(page.getByText(second.text, { exact: true })).toBeVisible();
  await page.getByText("Fechamentos individuais", { exact: true }).click();
  await page.getByRole("combobox", { name: "Empresa", exact: true }).selectOption("unit-0");
  await page.getByRole("button", { name: "Consultar colaboradores", exact: true }).click();
  await expect(page.getByText("Pessoa legada da concessão revogada", { exact: true })).toBeVisible();
  revoked = true;
  await page.getByRole("button", { name: "Atualizar acessos", exact: true }).click();
  await expect(page.getByText("Consultando seu acesso…", { exact: true })).toBeVisible();
  await expect(page.getByText("Rubrica da versão 1 de Ana Sintética", { exact: true })).toHaveCount(0);
  await expect(page.getByText(second.text, { exact: true })).toHaveCount(0);
  await expect(page.getByText("Pessoa legada da concessão revogada", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Comentário para o RH")).toHaveCount(0);
  releaseSession!();
  await expect(page.getByRole("button", { name: /Bia Sintética.*matrícula contábil/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Ana Sintética.*matrícula contábil/ })).toHaveCount(0);
  await expect(page.getByText("Rubrica da versão 1 de Ana Sintética", { exact: true })).toHaveCount(0);
  await expect(page.getByText(second.text, { exact: true })).toHaveCount(0);
  await expect(page.getByText("Pessoa legada da concessão revogada", { exact: true })).toHaveCount(0);
});

test("paginar colaboradores invalida o extrato antigo e só mostra aprovação provada pelo detalhe atual", async ({ page }) => {
  let version = 1;
  let releasePerson: (() => void) | undefined;
  const personGate = new Promise<void>((resolve) => { releasePerson = resolve; });
  await page.route(/\/api\/service-portal\/(?:session|payroll)(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body });
    if (url.pathname.endsWith("/session")) return json({ principal: { memberId: "demo-member", workspaceId: "demo-workspace", officeId: "demo-office", name: "Contador sintético" }, grants });
    switch (url.searchParams.get("view")) {
      case "cycles": return json({ cycles: [region()], nextCursor: null });
      case "people": {
        const nextPage = url.searchParams.has("cursor");
        if (nextPage) version = 2;
        return json({ cycle: region(version, version === 2), people: nextPage ? people.slice(1) : people.slice(0, 1),
          coverage: { authorizedPeople: 2, totalPeople: 2, complete: true }, uploads: { statement: false, receipt: false },
          nextCursor: nextPage ? null : "next-page" });
      }
      case "person": {
        const requestedVersion = version;
        if (requestedVersion === 2) await personGate;
        return json({ ...people[0], competence: "2026-02", launch, delivery: initialDelivery,
          selectedStatementVersionId: String(requestedVersion).repeat(64), statement: statement(requestedVersion, requestedVersion === 2, people[0].employee.name) });
      }
      case "messages": return json({ conversationId: "same-conversation", messages: [], nextCursor: null });
      default: return json({ files: [], nextCursor: null });
    }
  });
  await page.goto("/prestadores");
  await expect(page.getByText("Rubrica da versão 1 de Ana Sintética", { exact: true })).toBeVisible();
  const draft = page.getByLabel("Comentário para o RH");
  await draft.fill("Vou confirmar esta pessoa com o RH.");
  await page.getByRole("button", { name: "Carregar mais colaboradores", exact: true }).click();
  await expect.poll(() => version).toBe(2);
  await expect(page.getByText("Rubrica da versão 1 de Ana Sintética", { exact: true })).toHaveCount(0);
  await expect(page.getByText("Extrato aprovado pelo RH", { exact: true })).toHaveCount(0);
  releasePerson!();
  await expect(page.getByText("Rubrica da versão 2 de Ana Sintética", { exact: true })).toBeVisible();
  await expect(page.getByText("Extrato aprovado pelo RH", { exact: true })).toBeVisible();
  await expect(draft).toHaveValue("Vou confirmar esta pessoa com o RH.");
  await expect(page.getByText("Rubrica da versão 1 de Ana Sintética", { exact: true })).toHaveCount(0);
});

test("cursor invalidado retira os dados anteriores e recomeça pela cobertura ainda autorizada", async ({ page }) => {
  let invalidated = false;
  let recovering = false;
  let releaseRecovery: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { releaseRecovery = resolve; });
  await page.route(/\/api\/service-portal\/(?:session|payroll)(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown, status = 200) => route.fulfill({ json: body, status });
    if (url.pathname.endsWith("/session")) return json({ principal: { memberId: "demo-member", workspaceId: "demo-workspace", officeId: "demo-office", name: "Contador sintético" }, grants });
    switch (url.searchParams.get("view")) {
      case "cycles": return json({ cycles: [region()], nextCursor: null });
      case "people": {
        if (url.searchParams.has("cursor")) {
          invalidated = true;
          return json({ error: { code: "DP_PAYROLL_PORTAL_CURSOR", message: "Página inválida. Atualize a lista." } }, 400);
        }
        if (invalidated) { recovering = true; await gate; }
        return json({ cycle: region(), people: invalidated ? people.slice(1) : people.slice(0, 1),
          coverage: { authorizedPeople: invalidated ? 1 : 2, totalPeople: 2, complete: !invalidated },
          uploads: { statement: !invalidated, receipt: false }, nextCursor: invalidated ? null : "old-cursor" });
      }
      case "person": {
        const person = people.find((item) => item.employee.uid === url.searchParams.get("uid"))!;
        return json({ ...person, competence: "2026-02", launch, delivery: initialDelivery,
          selectedStatementVersionId: "1".repeat(64), statement: statement(1, false, person.employee.name) });
      }
      case "messages": return json({ conversationId: "cursor-conversation", messages: invalidated ? [] : [second], nextCursor: null });
      default: return json({ files: [], nextCursor: null });
    }
  });
  await page.goto("/prestadores");
  await expect(page.getByText("Rubrica da versão 1 de Ana Sintética", { exact: true })).toBeVisible();
  await expect(page.getByText(second.text, { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Carregar mais colaboradores", exact: true }).click();
  await expect.poll(() => recovering).toBe(true);
  await expect(page.getByText("Rubrica da versão 1 de Ana Sintética", { exact: true })).toHaveCount(0);
  await expect(page.getByText(second.text, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Ana Sintética.*matrícula contábil/ })).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Anexar novo extrato", exact: true })).toHaveCount(0);
  releaseRecovery!();
  await expect(page.getByText("Rubrica da versão 1 de Bia Sintética", { exact: true })).toBeVisible();
  await expect(page.getByText("Rubrica da versão 1 de Ana Sintética", { exact: true })).toHaveCount(0);
});

test("reserva de v2 conserva o extrato v1 selecionado e o rascunho da conversa", async ({ page }) => {
  let sequence = 1;
  await page.route(/\/api\/service-portal\/(?:session|payroll)(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown) => route.fulfill({ json: body });
    if (url.pathname.endsWith("/session")) return json({ principal: { memberId: "demo-member", workspaceId: "demo-workspace", officeId: "demo-office", name: "Contador sintético" }, grants });
    switch (url.searchParams.get("view")) {
      case "cycles": return json({ cycles: [region()], nextCursor: null });
      case "people": {
        const next = url.searchParams.has("cursor");
        if (next) sequence = 2;
        return json({ cycle: { ...region(), statementVersion: sequence }, people: next ? people.slice(1) : people.slice(0, 1),
          coverage: { authorizedPeople: 2, totalPeople: 2, complete: true }, uploads: { statement: false, receipt: false },
          nextCursor: next ? null : "pending-reservation" });
      }
      case "person": return json({ ...people[0], competence: "2026-02", launch, delivery: initialDelivery,
        selectedStatementVersionId: "1".repeat(64), statement: statement(1, false, people[0].employee.name) });
      case "messages": return json({ conversationId: "selected-statement-conversation", messages: [], nextCursor: null });
      default: return json({ files: [], nextCursor: null });
    }
  });
  await page.goto("/prestadores");
  await expect(page.getByText("Rubrica da versão 1 de Ana Sintética", { exact: true })).toBeVisible();
  const draft = page.getByLabel("Comentário para o RH");
  await draft.fill("Rascunho sobre a versão selecionada.");
  await page.getByRole("button", { name: "Carregar mais colaboradores", exact: true }).click();
  await expect.poll(() => sequence).toBe(2);
  await expect(page.getByText("Rubrica da versão 1 de Ana Sintética", { exact: true })).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "Há um novo extrato" })).toBeVisible();
  await expect(draft).toHaveValue("Rascunho sobre a versão selecionada.");
  await page.getByRole("button", { name: "Atualizar fechamento", exact: true }).click();
  await expect(page.getByText("Rubrica da versão 1 de Ana Sintética", { exact: true })).toBeVisible();
  await expect(draft).toHaveValue("Rascunho sobre a versão selecionada.");
  await expect(page.getByText("A conferência não corresponde ao colaborador selecionado.", { exact: true })).toHaveCount(0);
});

test("tentativas de PDF não passam para outro membro, escritório ou workspace após atualizar acessos", async ({ page }) => {
  const principal: Record<string, string> = { memberId: "demo-member", officeId: "demo-office", workspaceId: "demo-workspace", name: "Contador sintético" };
  await page.route(/\/api\/service-portal\/(?:session|payroll)(?:\/|\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown, status = 200) => route.fulfill({ json: body, status });
    if (url.pathname.endsWith("/session")) return json({ principal, grants });
    if (url.pathname.endsWith("/upload")) return json({ error: { message: "Resposta do envio não confirmada." } }, 503);
    switch (url.searchParams.get("view")) {
      case "cycles": return json({ cycles: [region()], nextCursor: null });
      case "people": return json({ cycle: region(), people: people.slice(0, 1),
        coverage: { authorizedPeople: 2, totalPeople: 2, complete: true }, uploads: { statement: true, receipt: false }, nextCursor: null });
      case "person": return json({ ...people[0], competence: "2026-02", launch, delivery: initialDelivery,
        selectedStatementVersionId: "1".repeat(64), statement: statement(1, false, people[0].employee.name) });
      case "messages": return json({ conversationId: "upload-owner-conversation", messages: [], nextCursor: null });
      default: return json({ files: [], nextCursor: null });
    }
  });
  for (const field of ["memberId", "officeId", "workspaceId"]) {
    await page.goto("/prestadores");
    await page.getByRole("button", { name: "Anexar novo extrato", exact: true }).click();
    await page.getByLabel("Arquivo PDF").setInputFiles({ name: "extrato.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 synthetic") });
    await page.getByRole("button", { name: "Enviar PDF", exact: true }).click();
    await expect(page.getByRole("alert").filter({ hasText: "Resposta do envio não confirmada." })).toBeVisible();
    await page.getByRole("dialog").getByLabel("Fechar", { exact: true }).click();
    await expect(page.getByRole("button", { name: "Retomar envio de PDF", exact: true })).toBeVisible();
    principal[field] += "-changed";
    await page.getByRole("button", { name: "Atualizar acessos", exact: true }).click();
    await expect(page.getByRole("button", { name: "Anexar novo extrato", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Retomar envio de PDF", exact: true })).toHaveCount(0);
  }
});

test("atualizar fechamento mantém a pessoa da segunda página e descarta o rascunho se o acesso for negado", async ({ page }) => {
  let holdPerson = false;
  let awaitingPerson = false;
  let denied = false;
  let releasePerson: (() => void) | undefined;
  const gate = new Promise<void>((resolve) => { releasePerson = resolve; });
  await page.route(/\/api\/service-portal\/(?:session|payroll)(?:\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown, status = 200) => route.fulfill({ json: body, status });
    if (url.pathname.endsWith("/session")) return json({ principal: { memberId: "demo-member", workspaceId: "demo-workspace", officeId: "demo-office", name: "Contador sintético" }, grants });
    switch (url.searchParams.get("view")) {
      case "cycles": return json({ cycles: [region()], nextCursor: null });
      case "people": return json({ cycle: region(), people: url.searchParams.has("cursor") && !denied ? people.slice(1) : people.slice(0, 1),
        coverage: { authorizedPeople: denied ? 1 : 2, totalPeople: 2, complete: !denied }, uploads: { statement: false, receipt: false },
        nextCursor: url.searchParams.has("cursor") || denied ? null : "second-page" });
      case "person": {
        const uid = url.searchParams.get("uid");
        if (uid === "person-1") {
          if (denied) return json({ error: { message: "Pessoa fora do acesso atual." } }, 403);
          if (holdPerson) { awaitingPerson = true; await gate; }
        }
        const person = people.find((item) => item.employee.uid === uid)!;
        return json({ ...person, competence: "2026-02", launch, delivery: initialDelivery,
          selectedStatementVersionId: "1".repeat(64), statement: statement(1, false, person.employee.name) });
      }
      case "messages": return json({ conversationId: "draft-" + url.searchParams.get("uid"), messages: [], nextCursor: null });
      default: return json({ files: [], nextCursor: null });
    }
  });
  await page.goto("/prestadores");
  await page.getByRole("button", { name: "Carregar mais colaboradores", exact: true }).click();
  await page.getByRole("navigation", { name: "Escolher colaborador" }).getByText("Bia Sintética", { exact: true }).click();
  await expect(page.getByText("Rubrica da versão 1 de Bia Sintética", { exact: true })).toBeVisible();
  const draft = page.getByLabel("Comentário para o RH");
  await draft.fill("Conferir esta pessoa da segunda página.");
  holdPerson = true;
  await page.getByRole("button", { name: "Atualizar fechamento", exact: true }).click();
  await expect.poll(() => awaitingPerson).toBe(true);
  await expect(draft).toBeHidden();
  releasePerson!();
  await expect(page.getByText("Rubrica da versão 1 de Bia Sintética", { exact: true })).toBeVisible();
  await expect(draft).toHaveValue("Conferir esta pessoa da segunda página.");
  denied = true;
  await page.getByRole("button", { name: "Atualizar fechamento", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Pessoa fora do acesso atual." })).toBeVisible();
  await expect(draft).toHaveCount(0);
  await page.getByRole("navigation", { name: "Escolher colaborador" }).getByText("Ana Sintética", { exact: true }).click();
  await expect(draft).toHaveValue("");
});

test("reserva de PDF substituída só pode ser descartada após revalidar cobertura e etapa", async ({ page }) => {
  const uploads: string[] = [];
  let validations = 0;
  await page.route(/\/api\/service-portal\/(?:session|payroll)(?:\/|\?|$)/, async (route) => {
    const url = new URL(route.request().url());
    const json = (body: unknown, status = 200) => route.fulfill({ json: body, status });
    if (url.pathname.endsWith("/session")) return json({ principal: { memberId: "demo-member", workspaceId: "demo-workspace", officeId: "demo-office", name: "Contador sintético" }, grants });
    if (url.pathname.endsWith("/upload")) {
      uploads.push(url.searchParams.get("operationId")!);
      if (uploads.length === 1) return json({ error: { message: "Resposta do envio não confirmada." } }, 503);
      if (uploads.length < 4) return json({ error: { code: "DP_PAYROLL_PORTAL_UPLOAD_RESERVATION_CHANGED", message: "A liberação mudou." } }, 409);
      return json({ protocol: "d".repeat(64), kind: "statement", version: 2, status: "awaiting_review", replayed: false });
    }
    switch (url.searchParams.get("view")) {
      case "cycles": return json({ cycles: [region()], nextCursor: null });
      case "people": {
        const validating = url.searchParams.get("limit") === "1";
        if (validating) validations += 1;
        const complete = !validating || validations > 1;
        return json({ cycle: region(), people: people.slice(0, 1), coverage: { authorizedPeople: complete ? 2 : 1, totalPeople: 2, complete },
          uploads: { statement: complete, receipt: false }, nextCursor: null });
      }
      case "person": return json({ ...people[0], competence: "2026-02", launch, delivery: initialDelivery,
        selectedStatementVersionId: "1".repeat(64), statement: statement(1, false, people[0].employee.name) });
      case "messages": return json({ conversationId: "stale-reservation", messages: [], nextCursor: null });
      default: return json({ files: [], nextCursor: null });
    }
  });
  await page.goto("/prestadores");
  await page.getByRole("button", { name: "Anexar novo extrato", exact: true }).click();
  const pdf = { name: "extrato.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.7 synthetic") };
  await page.getByLabel("Arquivo PDF").setInputFiles(pdf);
  await page.getByRole("button", { name: "Enviar PDF", exact: true }).click();
  await expect(page.getByRole("alert").filter({ hasText: "Resposta do envio não confirmada." })).toBeVisible();
  await page.getByRole("dialog").getByLabel("Fechar", { exact: true }).click();
  await page.getByRole("button", { name: "Atualizar acessos", exact: true }).click();
  await page.getByRole("button", { name: "Retomar envio de PDF", exact: true }).click();
  await page.getByRole("button", { name: "Retomar envio", exact: true }).click();
  await expect.poll(() => validations).toBe(1);
  await expect(page.getByRole("button", { name: "Retomar envio", exact: true })).toBeEnabled();
  await expect(page.getByRole("button", { name: "Descartar tentativa", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Retomar envio", exact: true }).click();
  await expect(page.getByRole("button", { name: "Descartar tentativa", exact: true })).toBeVisible();
  expect(validations).toBe(2);
  expect(uploads).toEqual([uploads[0], uploads[0], uploads[0]]);
  await page.getByRole("button", { name: "Descartar tentativa", exact: true }).click();
  await page.getByLabel("Arquivo PDF").setInputFiles(pdf);
  await page.getByRole("button", { name: "Enviar PDF", exact: true }).click();
  await expect(page.getByRole("status").filter({ hasText: "Versão 2 ·" })).toBeVisible();
  expect(uploads).toHaveLength(4);
  expect(uploads[3]).not.toBe(uploads[0]);
});
