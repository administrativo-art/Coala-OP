import { expect, test, type Page } from "@playwright/test";
import { mkdir } from "node:fs/promises";
import { E2E_USER } from "../support/global-setup";
import { countCapabilities, countNow, countUnit, demoCountAudit, demoCountRecord, demoCountSession } from "../../helpers/deposit-count-ui-fixture";
import type { CashCountingSessionOperator } from "../../../src/features/financial/cash-counting-sessions/types";
import type { CashDepositBatch } from "../../../src/features/financial/cash-deposits/types";
import { conferenceUiFixture } from "../../helpers/cash-conference-ui-fixture";

async function login(page: Page) {
  await page.goto("/login", { waitUntil: "domcontentloaded" });
  await page.getByLabel("E-mail").fill(E2E_USER.email); await page.getByLabel("Senha").fill(E2E_USER.password);
  await page.getByRole("button", { name: "Entrar no sistema" }).click();
  await expect(page).toHaveURL(/\/dashboard(?:$|\/)/, { timeout: 180_000 });
}
async function harness(page: Page) {
  let session = demoCountSession(E2E_USER.uid), enabled = true, created = true, failedOnce = false, rejectNext = false, existingElsewhere = false;
  const records = new Map<string, CashCountingSessionOperator>(), writes: { path: string; body: Record<string, unknown> }[] = [];
  const reads: string[] = [], audit = demoCountAudit(E2E_USER.uid);
  let batch: CashDepositBatch | null = null, issued = 0, approvals = 0;
  const operator = (id: string) => ({ operatorId: id, operatorNamespace: "pdvlegal.usuariopdv", name: `Operador Demo ${id}`, active: true, identityBasis: "filial" });
  function totals() {
    const amount = [...records.values()].reduce((sum, row) => sum + row.countedCashCents, 0);
    const key = `${countUnit.id}_2026_11`;
    session = { ...session, finalizedOperatorCount: records.size, countedCashCents: amount, depositEligibleCents: amount,
      scopes: [{ key, kioskId: countUnit.id, kioskName: countUnit.name, year: 2026, month: 11 }], scopeKeys: [key],
      finalizedOperatorCountsByScope: { [key]: records.size }, finalizedOperatorCountsByDate: { [`${countUnit.id}_2026-11-28`]: records.size },
      ...(records.size > 0 ? { lastDraftKioskId: countUnit.id, lastDraftDate: "2026-11-28", lastDraftUpdatedAt: "2026-12-14T03:30:00.000Z" } : {}) };
  }
  await page.route("**/api/financial/**", async route => {
    const request = route.request(), url = new URL(request.url()), path = url.pathname, method = request.method();
    expect(request.headers().authorization).toMatch(/^Bearer /);
    const caps = { ...countCapabilities, registrationEnabled: enabled };
    const reply = (json: unknown, status = 200) => route.fulfill({ status, json });
    if (path === "/api/financial/bootstrap") return reply({ ok: true });
    const body = method === "GET" ? {} : request.postDataJSON() as Record<string, unknown>;
    if (method === "GET") reads.push(path + url.search); else writes.push({ path, body });
    if (path === "/api/financial/cash-closures/overview") return reply({ units: [{ ...countUnit, pdvFilialId: "101" }] });
    const base = `/api/financial/cash-counting-sessions/${session.id}`;
    if (path === "/api/financial/cash-counting-sessions") {
      if (method === "POST") { expect(body).toEqual({ kioskIds: [countUnit.id] }); created = true; return reply({ session }); }
      return reply({ sessions: created ? [session] : [], capabilities: caps });
    }
    if (path === base) return reply({ session, operators: [...records.values()], nextOperatorCursor: null, capabilities: caps });
    if (path === `${base}/operators` && method === "GET") {
      const id = url.searchParams.get("operatorId"), existing = id ? records.get(id) : undefined;
      const availability = !id ? null : existing ? { state: "counted", record: existing, key: existing.countKey }
        : id === "103" ? { state: "human_draft", draft: { closureId: "demo-draft", lineId: "demo-line", fingerprint: "a".repeat(64), countedCashCents: 9900, countedBy: "other-human-demo", countedAt: countNow } }
        : id === "104" ? { state: "legacy_bound", reasonCode: "REVIEW_EXISTING_FINANCIAL_LINK" } : { state: "available" };
      return reply({ unit: countUnit, operators: url.searchParams.has("afterOperatorId") ? [operator("106")] : ["101","102","103","104","105"].map(operator),
        nextOperatorCursor: url.searchParams.has("afterOperatorId") ? null : "105", availability, capabilities: caps });
    }
    if (path === `${base}/operators` && method === "POST") {
      if (!enabled) return reply({ error: { code: "DEPOSIT_COUNT_NOT_ENABLED", message: "indisponível" } }, 409);
      if (rejectNext) { rejectNext = false; return reply({ error: { code: "TEMPORARY", message: "Falha temporária de teste" } }, 503); }
      if (body.operatorId === "105" && !failedOnce) { failedOnce = true; return reply({ error: { code: "TEMPORARY", message: "Falha temporária de teste" } }, 503); }
      const id = String(body.operatorId);
      expect(Object.keys(body).sort()).toEqual((id === "103" ? ["adoptDraft", "countedCashCents", "kioskId", "operatorId", "refDate"] : ["countedCashCents", "kioskId", "operatorId", "refDate"]).sort());
      expect(body.kioskId).toBe(countUnit.id); expect(body.refDate).toBe("2026-11-28"); expect(Number.isSafeInteger(body.countedCashCents)).toBe(true);
      const row = { ...demoCountRecord(id, Number(body.countedCashCents), E2E_USER.uid), version: 1 };
      if (id === "103") { expect(body.adoptDraft).toEqual({ closureId: "demo-draft", lineId: "demo-line", fingerprint: "a".repeat(64) }); row.countedBy = "other-human-demo"; row.adoptedDraft = body.adoptDraft as CashCountingSessionOperator["adoptedDraft"]; }
      if (existingElsewhere) { existingElsewhere = false; return reply({ outcome: "existing", record: { ...row, sessionId: "prior-session-demo" }, session: { ...session, id: "prior-session-demo", status: "completed", countedCashCents: 999900, depositEligibleCents: 999900 }, capabilities: caps }); }
      records.set(id, row); totals();
      return reply({ outcome: "registered", record: row, session, capabilities: caps });
    }
    if (path.endsWith("/correction")) {
      expect(body).toEqual({ expectedVersion: 1, countedCashCents: 8200, reason: "Conferência corrigida" });
      const row = { ...records.get("101")!, version: 2, countedCashCents: 8200, depositEligibleCents: 8200 };
      records.set("101", row); totals(); return reply({ record: row, session, capabilities: caps });
    }
    if (path === `${base}/finish`) { session = { ...session, status: "counted" }; return reply({ session }); }
    if (path === `${base}/denominations`) {
      const denominations = body.denominations as { valueCents: number; quantity: number }[];
      expect(denominations.find(row => row.valueCents === 10000)?.quantity).toBe(1);
      expect(denominations.reduce((sum,row) => sum + row.valueCents * row.quantity,0)).toBe(10000);
      session = { ...session, status: "deposit_ready", denominationTotalCents: 10000, noteTotalCents: 10000, batchIds: ["demo-bag"] };
      batch = { id: "demo-bag", workspaceId: "coala", kioskId: countUnit.id, kioskName: countUnit.name, kioskIds: [countUnit.id], kioskNames: [countUnit.name],
        sourceScope: "counting_session", countingSessionId: session.id, countingSessionBagId: "demo-bag", sequence: 1, status: "locked", maxCents: 500000,
        totalCents: 10000, grossTotalCents: 10000, coinHoldCents: 0, remainingCapacityCents: 490000, periodStartDate: "2026-11-28", periodEndDate: "2026-11-28",
        dates: ["2026-11-28"], closureIds: [], itemCount: 1, denominations: [{ valueCents: 10000, kind: "note", quantity: 1, totalCents: 10000 }], reservedCoinDenominations: [],
        interCobrancaIds: [], createdAt: countNow, updatedAt: countNow } as unknown as CashDepositBatch;
      return reply({ session });
    }
    if (path === "/api/financial/cash-deposits") return reply({ batches: batch ? [batch] : [], adjustments: [], coinBalances: [], countingSessions: session.status === "counted" ? [session] : [], cobrancas: issued > 0 ? [{ id: "demo-cob", batchId: "demo-bag", status: "issued", codigoSolicitacao: "demo-codigo", seuNumero: "S-DEMO", dataVencimento: "2026-12-22", valorNominalCents: 10000 }] : [],
      inter: { ready: true, environment: "sandbox", reason: null, issueSettings: { dueBusinessDays: 7, dueDate: "2026-12-22", minimumDueDate: "2026-12-14", maximumDueDate: "2027-01-13" } } });
    if (path === "/api/financial/cash-deposits/demo-bag") return reply({ batch, items: [{ id: "demo-item", source: "counting_session", amountCents: 10000, closureDate: "2026-11-28", operatorBreakdown: [], operatorName: null, kioskId: countUnit.id, createdAt: countNow }] });
    if (path === "/api/financial/cash-deposits/demo-bag/assemble") { batch = { ...batch!, assembledAt: countNow, assembledBy: "demo" } as CashDepositBatch; return reply({ batch }); }
    if (path === "/api/financial/cash-deposits/demo-bag/issue") { issued++; batch = { ...batch!, status: "issued", bankProvider: "inter", issuedAt: countNow }; return reply({ batch }); }
    const auditBase = `/api/financial/cash-closures/${audit.closure.id}`;
    if (path === auditBase && method === "GET") return reply({ ...audit, activeCountingSessionId: null });
    if (path === `${auditBase}/finalize`) {
      expect(body).toEqual({ operatorId: "101", depositCountReference: { key: "demo-count-101", version: 2 } }); approvals++;
      audit.operators[0] = { ...audit.operators[0], depositCountAuditState: "current", countedCashCents: 8100, approvedDepositCountReference: { ...audit.operators[0].approvedDepositCountReference!, version: 2 } };
      return reply(audit);
    }
    if (path === `${auditBase}/daily-conference`) return reply(conferenceUiFixture({ kioskId: countUnit.id, operatorId: "101", closureId: audit.closure.id, knownFund: true }));
    if (path === `${auditBase}/withdrawals`) return reply({ sources: [], classifications: [], preLinks: [], issues: [] });
    if (method !== "GET") throw new Error(`Unexpected mocked financial mutation: ${path}`);
    return reply({});
  });
  return { session: () => session, records, writes, reads, audit, setEnabled: (value: boolean) => { enabled = value; }, failNext: () => { rejectNext = true; }, existingElsewhereNext: () => { existingElsewhere = true; }, issued: () => issued, approvals: () => approvals };
}
async function openEntry(page: Page) {
  await page.getByRole("button", { name: "Contar malote", exact: true }).first().click();
  return page.getByRole("dialog", { name: `Contar malote · ${countUnit.name}` });
}
async function selectOperator(page: Page, id: string) {
  await page.getByRole("radio", { name: `Operador Demo ${id}`, exact: true }).click();
}

test("contagem progressiva repete sem fechar e segue para composição e boleto simulado", async ({ page }, info) => {
  test.setTimeout(420_000);
  const model = await harness(page), evidence = process.env.COUNT_DEPOSIT_EVIDENCE_DIR ?? info.outputDir;
  await mkdir(evidence, { recursive: true });
  await login(page); await page.goto("/dashboard/financial/cash-counting-sessions");
  await expect(page.getByRole("combobox", {name:"Unidade",exact:true})).toHaveText("Todas as unidades", {timeout:120_000});
  await expect(page.getByText("Dias aguardando contagem",{exact:true})).toHaveCount(0);
  expect(model.writes).toHaveLength(0);
  await expect(page.getByRole("group",{name:"Em contagem",exact:true}).getByRole("link",{name:new RegExp(countUnit.name)})).toBeVisible();
  await page.screenshot({path:`${evidence}/hub-desktop.png`});
  await page.setViewportSize({width:390,height:844}); await page.screenshot({path:`${evidence}/hub-mobile.png`});
  await page.setViewportSize({width:1280,height:720});
  await page.getByRole("group",{name:"Em contagem",exact:true}).getByRole("link",{name:new RegExp(countUnit.name)}).click();
  await expect(page).toHaveURL(new RegExp(model.session().id), { timeout: 120_000 });
  await page.screenshot({ path: `${evidence}/count-page-desktop.png` });
  const dialog = await openEntry(page), date = dialog.getByLabel("Data do malote");
  await expect(date).toBeFocused(); await expect(dialog.getByRole("combobox")).toHaveCount(0);
  await date.fill("28112026"); await expect(date).toHaveValue("28/11/2026"); await selectOperator(page, "101");
  const amount = dialog.getByLabel("Valor físico contado no malote", { exact: true });
  await expect(amount).toHaveValue(""); await expect(amount).toBeFocused();
  await amount.pressSequentially("100"); await expect(amount).toHaveValue("100,00"); await amount.pressSequentially("0"); await expect(amount).toHaveValue("1.000,00");
  for (const [pasted,value] of [["1.000","1.000,00"],["1.234,56","1.234,56"]]) {
    await amount.evaluate((element,text) => { const input=element as HTMLInputElement; input.select(); const data=new DataTransfer();data.setData("text",text);input.dispatchEvent(new ClipboardEvent("paste",{clipboardData:data,bubbles:true,cancelable:true})); }, pasted);
    await expect(amount).toHaveValue(value);
  }
  await amount.fill(""); await expect(amount).toHaveValue(""); await expect(dialog.getByRole("button",{name:"Registrar contagem"})).toBeDisabled();
  await amount.fill("81"); await expect(amount).toHaveValue("81,00");
  await page.screenshot({ path:`${evidence}/count-modal-desktop.png` }); await page.setViewportSize({width:390,height:844});
  expect(await page.evaluate(()=>document.documentElement.scrollWidth <= window.innerWidth+1)).toBe(true);
  await expect.poll(() => dialog.evaluate(element => { const bounds=element.getBoundingClientRect(); return bounds.left >= 0 && bounds.right <= innerWidth && element.scrollWidth <= element.clientWidth+1; })).toBe(true);
  await page.screenshot({ path:`${evidence}/count-modal-mobile.png` });
  await dialog.getByRole("button",{name:"Registrar contagem"}).click();
  await expect(date).toHaveValue(""); await expect(date).toBeFocused(); await expect(dialog).toBeVisible();
  await expect(dialog.getByRole("combobox")).toHaveCount(0); await expect(amount).toHaveCount(0);
  expect(model.session().depositEligibleCents).toBe(8100); expect(model.records.get("101")!.countedCashCents).toBe(8100);
  await date.fill("28112026"); await selectOperator(page,"102"); await amount.fill("19"); await dialog.getByRole("button",{name:"Registrar contagem"}).click();
  await expect(date).toHaveValue(""); expect(model.session().depositEligibleCents).toBe(10000);
  await dialog.getByRole("button",{name:"Fechar",exact:true}).click(); await page.screenshot({path:`${evidence}/count-page-mobile.png`});
  await page.setViewportSize({width:1280,height:900}); await expect(page.getByText(/Retomar de onde parou/)).toBeVisible();
  await page.getByRole("button",{name:/Malote de 28\/11\/2026/}).click(); await page.screenshot({path:`${evidence}/count-page-counted-desktop.png`});
  await page.getByRole("button",{name:/Ver detalhes da contagem de Operador Demo 101/}).click(); await page.screenshot({path:`${evidence}/count-detail-panel.png`}); await page.keyboard.press("Escape");
  await page.setViewportSize({width:1280,height:720}); await page.getByRole("button",{name:"Finalizar sessão de contagem",exact:true}).click(); await page.getByRole("button",{name:"Finalizar e ir para Depósitos"}).click();
  await expect(page).toHaveURL(/cash-counting-sessions\?aba=depositos&sessionId=deposit-count-session-demo/);
  await expect(page.getByRole("list",{name:"Etapas do depósito"})).toBeVisible(); await page.screenshot({path:`${evidence}/flow-1-composicao.png`});
  await page.getByLabel(/Quantidade de cédulas de R\$\s*100,00/).fill("1"); await page.getByRole("button",{name:"Confirmar composição"}).click();
  await expect(page.getByRole("heading",{name:"Montagem e emissão",level:1})).toBeVisible();
  await expect(page.getByRole("button",{name:"Emitir boleto",exact:true})).toBeDisabled(); await page.screenshot({path:`${evidence}/flow-2-montagem.png`,fullPage:true});
  await page.getByRole("button",{name:"Malote 1 montado",exact:true}).click();
  await page.getByRole("button",{name:"Emitir boleto",exact:true}).click();
  await expect.poll(model.issued).toBe(1); await page.screenshot({path:`${evidence}/flow-3-pagamento.png`,fullPage:true}); await page.goto("/dashboard/financial/cash-counting-sessions"); await expect(page.getByRole("group",{name:"Aguardando pagamento"})).toContainText(countUnit.name); await page.screenshot({path:`${evidence}/hub-kanban-pagamento.png`}); expect(model.approvals()).toBe(0);
  await page.goto("/dashboard/financial/cash-counting-sessions/new"); await expect(page.getByRole("heading",{name:"Abrir sessão de contagem",level:1})).toBeVisible({timeout:60_000}); await page.screenshot({path:`${evidence}/new-session-desktop.png`});
});

test("erros preservam campos, zero é explícito, duplicidade e adoção não inventam autoria", async ({page})=>{
  test.setTimeout(300_000); const model=await harness(page); await login(page);
  await page.goto(`/dashboard/financial/cash-counting-sessions/${model.session().id}`); const dialog=await openEntry(page), date=dialog.getByLabel("Data do malote");
  await date.fill("28112026"); await selectOperator(page,"105"); const amount=dialog.getByLabel("Valor físico contado no malote",{exact:true});
  await amount.fill("0"); await dialog.getByRole("button",{name:"Registrar contagem"}).click();
  await expect(dialog.getByRole("alert")).toContainText("Falha temporária"); await expect(date).toHaveValue("28/11/2026"); await expect(amount).toHaveValue("0,00");
  await dialog.getByRole("button",{name:"Registrar contagem"}).click(); await expect(date).toHaveValue(""); expect(model.records.get("105")!.countedCashCents).toBe(0);
  await date.fill("28112026"); await selectOperator(page,"105"); await expect(dialog.getByText(/Contagem já registrada/).first()).toBeVisible();
  await expect(dialog.getByLabel("Valor físico contado no malote",{exact:true})).toHaveCount(0);
  const before=model.writes.length; await dialog.getByRole("button",{name:"Nova contagem"}).click(); expect(model.writes.length).toBe(before);
  await date.fill("28112026"); await selectOperator(page,"103"); await dialog.getByRole("button",{name:"Usar contagem anterior"}).click(); await expect(date).toHaveValue("");
  expect(model.records.get("103")!.countedBy).toBe("other-human-demo");
  const ownTotal = model.session().countedCashCents;
  await date.fill("28112026"); await selectOperator(page,"102"); await amount.fill("19"); model.existingElsewhereNext();
  await dialog.getByRole("button",{name:"Registrar contagem"}).click(); await expect(date).toHaveValue("");
  await expect(dialog.getByRole("link",{name:"Ver sessão original",exact:true})).toHaveAttribute("href","/dashboard/financial/cash-counting-sessions/prior-session-demo");
  expect(model.session().countedCashCents).toBe(ownTotal); expect(model.session().status).toBe("open"); expect(model.records.has("102")).toBe(false);
  await date.fill("28112026"); await selectOperator(page,"101"); await amount.fill("81"); model.setEnabled(false);
  await dialog.getByRole("button",{name:"Registrar contagem"}).click(); await expect(amount).toHaveValue("81,00"); await expect(date).toHaveValue("28/11/2026");
  await expect(dialog.getByRole("button",{name:"Registrar contagem"})).toBeDisabled(); expect(model.records.has("101")).toBe(false);
  model.setEnabled(true); await dialog.getByRole("button",{name:"Atualizar disponibilidade"}).click();
  await expect(dialog.getByRole("button",{name:"Registrar contagem"})).toBeEnabled(); await dialog.getByRole("button",{name:"Registrar contagem"}).click(); await expect(date).toHaveValue("");
  await dialog.getByRole("button",{name:"Fechar",exact:true}).click(); await page.getByRole("button",{name:/Malote de 28\/11\/2026/}).click();
  const row=page.getByText("Operador Demo 101",{exact:true}).locator("../.."); await row.getByRole("button",{name:"Corrigir",exact:true}).click();
  const correction=page.getByRole("dialog",{name:"Corrigir contagem",exact:true}); await correction.getByLabel("Valor físico correto",{exact:true}).fill("82");
  await correction.getByLabel("Motivo da correção").fill("Conferência corrigida"); await correction.getByRole("button",{name:"Confirmar correção"}).click();
  await expect(correction).toHaveCount(0); expect(model.records.get("101")!.version).toBe(2);
});

test("auditoria posterior mostra fonte congelada, snapshot anterior e reconfere CAS sem novo depósito",async({page})=>{
  test.setTimeout(300_000); const model=await harness(page); await login(page);
  await page.goto(`/dashboard/financial/cash-closures/${countUnit.id}/2026/11/28`);
  const source=page.getByLabel("Fonte da contagem para depósito"); await expect(source).toContainText("R$ 81,00",{timeout:60_000});
  await expect(source).toContainText("R$ 70,00"); await expect(source).toContainText("precisa ser refeita");
  const human=page.getByLabel(/Valor conferido pelo Financeiro em Dinheiro/); await expect(human).toHaveValue("81,00"); await expect(human).toBeDisabled();
  await expect(page.getByText("R$ 92,00",{exact:true}).first()).toBeVisible(); await expect(page.getByLabel(/Valor informado pelo Caixa em Dinheiro/)).toHaveValue("80,00");
  expect(model.writes.filter(row=>row.path.includes("cash-deposits")||row.path.endsWith("/operators"))).toHaveLength(0);
  await page.getByRole("button",{name:"Reconferir auditoria",exact:true}).click(); await expect(source).toContainText("Esta revisão está conferida");
  expect(model.approvals()).toBe(1); expect(model.issued()).toBe(0);
  expect(model.writes.filter(row=>row.path.includes("cash-deposits")||row.path.endsWith("/operators"))).toHaveLength(0);
});
