import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import test from "node:test";

// @ts-expect-error The test runner resolves this executable .mts module through tsx.
import { authenticateWithPassword, existingExpenseLinkInput } from "../../../scripts/financial/coala-authenticated-payment.mts";

const cli = fileURLToPath(new URL("../../../scripts/financial/coala-authenticated-payment.mts", import.meta.url));
const order = {
  id: "request_demo_123", sourceType: "expense_boleto", sourceId: "expense_demo_123",
  expenseId: "expense_demo_123", paymentRail: "barcode", amount: 50,
  barcodeSnapshot: { code: "1".repeat(47), dueDate: "2026-10-09", scheduledFor: "2026-10-10", beneficiaryDocument: "12345678000195" },
};
const inboxMessage = {
  id: "inbox_demo_123", status: "linked", linkedExpenseId: "expense_demo_123", paymentRequestId: null,
  classification: { amountCents: 3999, dueDate: "2026-10-10", barcode: "8".repeat(48) },
  existingBankPayment: null, existingSettlement: null,
};
const preparedOrder = {
  id: "inbox_inbox_demo_123", sourceType: "financial_inbox", sourceId: inboxMessage.id,
  expenseId: inboxMessage.linkedExpenseId, paymentRail: "barcode", amount: 39.99,
  barcodeSnapshot: { code: inboxMessage.classification.barcode, dueDate: inboxMessage.classification.dueDate,
    scheduledFor: "2026-10-10", beneficiaryDocument: "11222333000181" },
  status: "awaiting_financial_authorization",
};

test("sessão temporária autentica sem persistir no Chaves", async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = async (input, init) => {
    calls++;
    const target = new URL(String(input));
    assert.equal(target.hostname, "identitytoolkit.googleapis.com");
    assert.equal(target.pathname.endsWith("/accounts:signInWithPassword"), true);
    assert.equal(init?.method, "POST");
    const body = JSON.parse(String(init?.body));
    assert.deepEqual(body, {
      email: "demo@example.invalid",
      password: "SENHA_FICTICIA",
      returnSecureToken: true,
    });
    return Response.json({
      email: "demo@example.invalid",
      idToken: "ID_TOKEN_FICTICIO",
      refreshToken: "REFRESH_NAO_PERSISTIDO",
    });
  };
  try {
    assert.equal(await authenticateWithPassword("demo@example.invalid", "SENHA_FICTICIA"), "ID_TOKEN_FICTICIO");
    assert.equal(calls, 1);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("vínculo automático só usa sugestão única de despesa", () => {
  assert.deepEqual(existingExpenseLinkInput({
    existingExpenseSuggestion: { status: "suggested", expenseId: "expense_vivo_123", installmentNumber: 2 },
  }), { expenseId: "expense_vivo_123", installmentNumber: 2 });
  assert.equal(existingExpenseLinkInput({
    existingExpenseSuggestion: { status: "ambiguous", expenseId: "expense_vivo_123" },
  }), undefined);
  assert.equal(existingExpenseLinkInput({
    provisionSuggestion: { status: "suggested", expenseId: "expense_vivo_123" },
  }), undefined);
});

test("Pix de fornecedor sem substituição autoriza a primeira ordem e recusa origem substituta divergente", () => {
  const expenseId = "expense_demo_installments";
  const supplierEntityId = "supplier_demo_person";
  const document = "52998224725";
  const requestId = `expense_supplier_pix_${expenseId}_1`;
  const expense = {
    id: expenseId, workspaceId: "coala", status: "pending", provisionType: "actual",
    paymentMethod: "installments", supplierId: supplierEntityId, billingIdentity: { supplierTaxId: document },
    unitId: "unit_demo", dueDate: "2026-11-28", accountPlan: "account_demo",
    referenceResultCenterId: "center_demo", competenceMonth: "2026-11", totalValue: 530,
    installments: [
      { number: 1, value: 265, status: "pending", paymentRequestId: requestId },
      { number: 2, value: 265, status: "pending" },
    ],
  };
  const request = {
    id: requestId, status: "awaiting_financial_authorization", sourceType: "expense_supplier_pix",
    sourceId: expenseId, expenseId, installmentNumber: 1, amount: 265,
    beneficiarySnapshot: { sourceId: supplierEntityId,
      documentHash: createHash("sha256").update(document).digest("hex"), destinationHash: "fictitious-destination-hash" },
    submissionAttemptCount: 0,
  };
  for (const supersedesPaymentRequestId of [undefined, "different_prior_request"] as const) {
    const source = `
      import assert from 'node:assert/strict';
      import childProcess from 'node:child_process';
      import { syncBuiltinESMExports } from 'node:module';
      import { pathToFileURL } from 'node:url';
      const expense = ${JSON.stringify(expense)};
      const request = { ...${JSON.stringify(request)},
        ...( ${JSON.stringify(supersedesPaymentRequestId)} ? { supersedesPaymentRequestId: ${JSON.stringify(supersedesPaymentRequestId)} } : {} ) };
      let posts = 0;
      childProcess.spawnSync = (bin, args) => {
        assert.equal(bin, '/usr/bin/swift');
        assert.equal(args.at(-2), 'read');
        assert.equal(args.at(-1), 'demo@example.invalid');
        return { status: 0, stdout: 'REFRESH_FICTICIO', stderr: '' };
      };
      syncBuiltinESMExports();
      globalThis.fetch = async (url, init) => {
        const target = new URL(url);
        if (target.hostname === 'securetoken.googleapis.com') {
          return Response.json({ id_token: 'ID_TOKEN_FICTICIO', refresh_token: 'REFRESH_FICTICIO', user_id: 'demo' });
        }
        if (target.hostname === 'identitytoolkit.googleapis.com' && target.pathname.endsWith('/accounts:lookup')) {
          return Response.json({ users: [{ email: 'demo@example.invalid' }] });
        }
        assert.equal(target.hostname, 'op.coalashakes.com');
        assert.equal(init.headers.Authorization, 'Bearer ID_TOKEN_FICTICIO');
        if (target.pathname === '/api/financial/data') {
          assert.equal(target.searchParams.get('path'), 'expenses/' + expense.id);
          return Response.json({ doc: expense });
        }
        if (target.pathname === '/api/financial/payment-requests' && !init.method) {
          return Response.json({ requests: [request] });
        }
        assert.equal(init.method, 'POST');
        assert.equal(target.pathname, '/api/financial/payment-requests/' + request.id + '/authorize');
        posts++;
        return Response.json({ request: { ...request, status: 'ready_to_submit' } });
      };
      process.on('exit', () => assert.equal(posts, ${supersedesPaymentRequestId ? 0 : 1}));
      process.argv = [process.execPath, ${JSON.stringify(cli)}, 'supplier-pix-authorize', '--email', 'demo@example.invalid',
        '--expense-id', expense.id, '--installment-number', '1', '--supplier-entity-id', ${JSON.stringify(supplierEntityId)},
        '--beneficiary-document', ${JSON.stringify(document)}, '--competence-month', '2026-11', '--amount-cents', '26500',
        '--confirm-financial-actions'];
      await import(pathToFileURL(${JSON.stringify(cli)}).href);
    `;
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], {
      encoding: "utf8", timeout: 15_000,
    });
    assert.equal(result.error, undefined);
    assert.doesNotMatch(`${result.stdout}${result.stderr}`, /REFRESH_FICTICIO|ID_TOKEN_FICTICIO/);
    if (supersedesPaymentRequestId) {
      assert.equal(result.status, 1, result.stderr);
      assert.match(result.stderr, /A solicitação diverge/);
    } else {
      assert.equal(result.status, 0, result.stderr);
      assert.match(result.stdout, /"status":"ready_to_submit"/);
    }
  }
});

test("CLI registra conferência do Pix somente com confirmação e sem chamar envio", () => {
  for (const confirmed of [false, true]) {
    const source = `
      import assert from 'node:assert/strict';
      import childProcess from 'node:child_process';
      import {syncBuiltinESMExports} from 'node:module';
      import {pathToFileURL} from 'node:url';
      const confirmed = ${confirmed};
      let posts = 0;
      childProcess.spawnSync = () => {
        assert.equal(confirmed, true);
        return {status:0, stdout:'REFRESH_FICTICIO', stderr:''};
      };
      syncBuiltinESMExports();
      process.on('exit', () => assert.equal(posts, Number(confirmed)));
      globalThis.fetch = async (url, init) => {
        assert.equal(confirmed, true);
        const target = new URL(url);
        if (target.hostname === 'securetoken.googleapis.com') {
          return Response.json({id_token:'TOKEN_FICTICIO', refresh_token:'REFRESH_FICTICIO', user_id:'demo'});
        }
        if (target.hostname === 'identitytoolkit.googleapis.com' && target.pathname.endsWith('/accounts:lookup')) {
          return Response.json({users:[{email:'demo@example.invalid'}]});
        }
        assert.equal(target.href, 'https://op.coalashakes.com/api/financial/payment-requests/request_demo_123/supplier-pix-bank-check');
        assert.equal(init.method, 'POST');
        assert.equal(init.headers.Authorization, 'Bearer TOKEN_FICTICIO');
        posts += 1;
        return Response.json({check:{outcome:'not_found_in_app', checkedAt:'2026-12-24T13:00:00Z'}});
      };
      process.argv = [process.execPath, ${JSON.stringify(cli)}, 'supplier-pix-record-check', '--email', 'demo@example.invalid', '--id', 'request_demo_123', ...(confirmed ? ['--confirm-inter-not-found'] : [])];
      await import(pathToFileURL(${JSON.stringify(cli)}).href);
    `;
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], {
      encoding: "utf8", timeout: 15_000,
    });
    assert.equal(result.error, undefined);
    assert.equal(result.status, confirmed ? 0 : 1, result.stderr);
    if (confirmed) assert.equal(JSON.parse(result.stdout).check.outcome, "not_found_in_app");
    else assert.match(result.stderr, /--confirm-inter-not-found/);
  }
});

test("dispatcher usa sessão temporária sem consultar o Chaves", () => {
  const source = `
    import assert from 'node:assert/strict';
    import childProcess from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    import {pathToFileURL} from 'node:url';
    // Só o stty (ocultar a digitação da senha) pode ser executado; o Chaves nunca.
    const sttyCalls = [];
    childProcess.spawnSync = (bin, args) => {
      if (bin === 'stty') { sttyCalls.push(args.join(' ')); return {status: 0}; }
      throw new Error('CHAVES_NAO_DEVE_SER_ACESSADO');
    };
    syncBuiltinESMExports();
    process.on('exit', () => assert.deepEqual(sttyCalls, ['-echo', 'echo']));
    Object.defineProperty(process.stdin, 'isTTY', {configurable: true, value: true});
    Object.defineProperty(process.stdin, 'setRawMode', {configurable: true, value: () => process.stdin});
    Object.defineProperty(process.stdin, 'resume', {configurable: true, value: () => process.stdin});
    Object.defineProperty(process.stdin, 'pause', {configurable: true, value: () => process.stdin});
    globalThis.fetch = async (url, init) => {
      const target = new URL(url);
      assert.equal(init.method, target.hostname === 'identitytoolkit.googleapis.com' ? 'POST' : undefined);
      if (target.hostname === 'identitytoolkit.googleapis.com') {
        assert.equal(target.pathname.endsWith('/accounts:signInWithPassword'), true);
        const body = JSON.parse(String(init.body));
        assert.deepEqual(body, {email: 'demo@example.invalid', password: 'SENHA_FICTICIA', returnSecureToken: true});
        return Response.json({email: 'demo@example.invalid', idToken: 'ID_TOKEN_FICTICIO', refreshToken: 'REFRESH_NAO_PERSISTIDO'});
      }
      assert.equal(target.hostname, 'op.coalashakes.com');
      assert.equal(target.pathname, '/api/financial/inbox/inbox_temp_123');
      assert.equal(init.headers.Authorization, 'Bearer ID_TOKEN_FICTICIO');
      return Response.json({message: {id: 'inbox_temp_123', status: 'linked', linkedExpenseId: 'expense_temp_123', paymentRequestId: null}});
    };
    setTimeout(() => process.stdin.emit('data', Buffer.from('SENHA_FICTICIA\\n')), 0);
    process.argv = [process.execPath, ${JSON.stringify(cli)}, 'inspect', '--email', 'demo@example.invalid', '--id', 'inbox_temp_123', '--temporary-session'];
    await import(pathToFileURL(${JSON.stringify(cli)}).href);
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], {
    encoding: "utf8", timeout: 15_000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /CHAVES_NAO_DEVE_SER_ACESSADO|REFRESH_NAO_PERSISTIDO/);
  const payloadStart = result.stdout.lastIndexOf('{"message"');
  assert.ok(payloadStart >= 0, result.stdout);
  const payload = JSON.parse(result.stdout.slice(payloadStart));
  assert.equal(payload.message.id, "inbox_temp_123");
});

// Run the real command dispatcher in a child with all network and Keychain calls replaced.
// No Swift process, credentials, emulator, browser or real API can be reached.
function runFixture(input: { action: "authorize" | "send" | "retry-send" | "adjust-overdue" | "send-adjusted"; state: string; outcome?: string; amount?: string; started?: boolean; errorCode?: string; attemptCount?: number; posts: number }) {
  const args = [input.action, "--email", "demo@example.invalid", "--id", order.id,
    "--amount-cents", input.amount ?? "5000", "--scheduled-for", order.barcodeSnapshot.scheduledFor,
    "--beneficiary-document", order.barcodeSnapshot.beneficiaryDocument,
    "--expense-id", order.expenseId, "--barcode", order.barcodeSnapshot.code];
  if (input.action === "adjust-overdue" || input.action === "send-adjusted") args.push(
    "--settlement-amount-cents", "5200", "--late-charge-cents", "200",
    "--source-attachment-id", "attachment_demo_1",
    "--source-attachment-sha256", "a".repeat(64),
  );
  const source = `
    import assert from 'node:assert/strict';
    import childProcess from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    import {pathToFileURL} from 'node:url';
    const scenario = ${JSON.stringify(input)};
    const order = ${JSON.stringify(order)};
    let posts = 0, reads = 0;
    childProcess.spawnSync = (bin, args) => {
      assert.equal(bin, '/usr/bin/swift');
      assert.equal(args.at(-2), 'read');
      assert.equal(args.at(-1), 'demo@example.invalid');
      reads++;
      return {status:0, stdout:'REFRESH_FICTICIO', stderr:''};
    };
    syncBuiltinESMExports();
    globalThis.fetch = async (url, init) => {
      assert.equal(init.redirect, 'error');
      assert.ok(init.signal instanceof AbortSignal);
      const target = new URL(url);
      if (target.hostname === 'securetoken.googleapis.com') {
        return Response.json({id_token:'ID_TOKEN_FICTICIO', refresh_token:'REFRESH_FICTICIO', user_id:'demo'});
      }
      if (target.hostname === 'identitytoolkit.googleapis.com' && target.pathname.endsWith('/accounts:lookup')) {
        return Response.json({users:[{email:'demo@example.invalid'}]});
      }
      assert.equal(target.hostname, 'op.coalashakes.com');
      assert.equal(init.headers.Authorization, 'Bearer ID_TOKEN_FICTICIO');
      if (target.pathname === '/api/financial/payment-requests' && !init.method) {
        return Response.json({requests:[{...order, status:scenario.state,
          ...((scenario.action === 'adjust-overdue' || scenario.action === 'send-adjusted') ? {sourceType:'financial_inbox',sourceId:'inbox_demo_123'} : {}),
          ...(scenario.started ? {submissionStartedAt:'2026-09-27T00:00:00Z'} : {}),
          ...(scenario.errorCode ? {lastError:{code:scenario.errorCode}} : {}),
          ...(scenario.attemptCount == null ? {} : {submissionAttemptCount:scenario.attemptCount}),
          ...(scenario.action === 'send-adjusted' ? {requestedSettlementAmount:52, requestedLateChargeAmount:2,
            settlementRevision:{source:'confirmed_document',evidenceSource:'manual_document_review',
              sourceAttachmentId:'attachment_demo_1',sourceAttachmentSha256:'${"a".repeat(64)}',
              barcode:order.barcodeSnapshot.code,beneficiaryDocument:order.barcodeSnapshot.beneficiaryDocument}} : {})}]});
      }
      assert.equal(init.method, 'POST');
      assert.equal(target.pathname, '/api/financial/payment-requests/' + order.id + '/' + ((scenario.action === 'authorize' || scenario.action === 'adjust-overdue') ? 'authorize' : 'submit'));
      posts++;
      if (scenario.outcome === 'timeout') throw new Error('SEGREDO_FICTICIO: falha após envio');
      if (scenario.outcome === 'http500') return new Response('SEGREDO_FICTICIO', {status:500});
      if (scenario.outcome === 'invalid-json') return new Response('SEGREDO_FICTICIO');
      return Response.json({request:{...order,
        ...(scenario.action === 'adjust-overdue' ? {sourceType:'financial_inbox',sourceId:'inbox_demo_123'} : {}),
        id:scenario.outcome === 'wrong-id' ? 'wrong_order' : order.id,
        status:(scenario.action === 'authorize' || scenario.action === 'adjust-overdue') ? 'ready_to_submit' : 'awaiting_bank_approval',
        ...(scenario.action === 'adjust-overdue' ? {submissionStartedAt:'2026-09-27T00:00:00Z',submissionAttemptCount:2,
          requestedSettlementAmount:52,requestedLateChargeAmount:2,
          settlementRevision:{source:'confirmed_document',evidenceSource:'manual_document_review',
            sourceAttachmentId:'attachment_demo_1',sourceAttachmentSha256:'${"a".repeat(64)}',
            barcode:order.barcodeSnapshot.code,beneficiaryDocument:order.barcodeSnapshot.beneficiaryDocument}} : {}),
        ...((scenario.action !== 'authorize' && scenario.action !== 'adjust-overdue') ? {interRequestId:'inter_demo', bankStatus:'AGUARDANDO_APROVACAO'} : {})}});
    };
    process.on('exit', () => {
      assert.equal(posts, scenario.posts, 'quantidade exata de escritas');
      assert.equal(reads, 1, 'somente helper simulado');
    });
    process.argv = [process.execPath, ${JSON.stringify(cli)}, ...${JSON.stringify(args)}];
    await import(pathToFileURL(${JSON.stringify(cli)}).href);
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], {
    encoding: "utf8", timeout: 15_000,
  });
  assert.equal(result.error, undefined);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /REFRESH_FICTICIO|ID_TOKEN_FICTICIO|SEGREDO_FICTICIO/);
  return result;
}

function runPreparationFixture(input: { mismatch?: "amount" | "existing"; outcome?: "timeout" | "wrong-document"; posts: number }) {
  const args = ["prepare", "--email", "demo@example.invalid", "--id", inboxMessage.id,
    "--amount-cents", "3999", "--scheduled-for", preparedOrder.barcodeSnapshot.scheduledFor,
    "--beneficiary-document", preparedOrder.barcodeSnapshot.beneficiaryDocument,
    "--expense-id", preparedOrder.expenseId, "--barcode", preparedOrder.barcodeSnapshot.code];
  const source = `
    import assert from 'node:assert/strict';
    import childProcess from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    import {pathToFileURL} from 'node:url';
    const scenario = ${JSON.stringify(input)};
    const message = ${JSON.stringify(inboxMessage)};
    const prepared = ${JSON.stringify(preparedOrder)};
    let posts = 0, reads = 0;
    childProcess.spawnSync = (bin, args) => {
      assert.equal(bin, '/usr/bin/swift');
      assert.equal(args.at(-2), 'read');
      reads++;
      return {status:0, stdout:'REFRESH_FICTICIO', stderr:''};
    };
    syncBuiltinESMExports();
    globalThis.fetch = async (url, init) => {
      assert.equal(init.redirect, 'error');
      assert.ok(init.signal instanceof AbortSignal);
      const target = new URL(url);
      if (target.hostname === 'securetoken.googleapis.com') return Response.json({id_token:'ID_TOKEN_FICTICIO', refresh_token:'REFRESH_FICTICIO', user_id:'demo'});
      if (target.hostname === 'identitytoolkit.googleapis.com') return Response.json({users:[{email:'demo@example.invalid'}]});
      assert.equal(target.hostname, 'op.coalashakes.com');
      if (target.pathname === '/api/financial/inbox/' + message.id && !init.method) {
        return Response.json({message:{...message,
          ...(scenario.mismatch === 'existing' ? {paymentRequestId:'request_existing'} : {}),
          classification:{...message.classification, ...(scenario.mismatch === 'amount' ? {amountCents:4000} : {})}}});
      }
      assert.equal(target.pathname, '/api/financial/inbox/' + message.id + '/payment');
      assert.equal(init.method, 'POST');
      posts++;
      if (scenario.outcome === 'timeout') throw new Error('SEGREDO_FICTICIO');
      return Response.json({request:{...prepared,
        barcodeSnapshot:{...prepared.barcodeSnapshot,
          ...(scenario.outcome === 'wrong-document' ? {beneficiaryDocument:'64433090000197'} : {})}}});
    };
    process.on('exit', () => {
      assert.equal(posts, scenario.posts, 'quantidade exata de preparações');
      assert.equal(reads, 1, 'somente helper simulado');
    });
    process.argv = [process.execPath, ${JSON.stringify(cli)}, ...${JSON.stringify(args)}];
    await import(pathToFileURL(${JSON.stringify(cli)}).href);
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], {
    encoding: "utf8", timeout: 15_000,
  });
  assert.equal(result.error, undefined);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /REFRESH_FICTICIO|ID_TOKEN_FICTICIO|SEGREDO_FICTICIO/);
  return result;
}

test("dispatcher prepara a cobrança somente após o preflight completo", () => {
  const result = runPreparationFixture({ posts: 1 });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).status, "awaiting_financial_authorization");
  for (const mismatch of ["amount", "existing"] as const) {
    const blocked = runPreparationFixture({ mismatch, posts: 0 });
    assert.equal(blocked.status, 1);
    assert.match(blocked.stderr, /Nenhuma ação foi feita/);
  }
});

test("dispatcher não repete preparação incerta ou com snapshot divergente", () => {
  for (const outcome of ["timeout", "wrong-document"] as const) {
    const result = runPreparationFixture({ outcome, posts: 1 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /[Cc]onsulte/);
  }
});

test("dispatcher autoriza e envia em etapas separadas sem Chaves ou rede reais", () => {
  const authorization = runFixture({ action: "authorize", state: "awaiting_financial_authorization", posts: 1 });
  assert.equal(authorization.status, 0, authorization.stderr);
  assert.equal(JSON.parse(authorization.stdout).status, "ready_to_submit");
  const submission = runFixture({ action: "send", state: "ready_to_submit", posts: 1 });
  assert.equal(submission.status, 0, submission.stderr);
  assert.equal(JSON.parse(submission.stdout).status, "awaiting_bank_approval");
});

test("dispatcher de refresh passa pela autorização da rota e pelo proxy simulado sem reenviar", () => {
  const source = `
    import assert from 'node:assert/strict';
    import childProcess from 'node:child_process';
    import {syncBuiltinESMExports} from 'node:module';
    import {pathToFileURL} from 'node:url';
    const order = ${JSON.stringify(order)};
    let posts = 0, forwarded = 0;
    const { registerHooks } = await import('node:module');
    const { NextRequest } = await import('next/server');
    globalThis.fixtureOrder = order;
    const modules = new Map([
      ['server-only', 'export {};'],
      ['@/lib/auth-server', "export const requireUser = async () => ({decoded:{uid:'demo'}, workspace_id:'coala', isDefaultAdmin:false, userDoc:{unitAccessScope:'selected',unitAccessUnitIds:['unit-a']}, permissions:{financial:{view:true,paymentRequests:{view:true,refresh:true}}}})"],
      ['@/lib/firebase-financial-admin', "export const financialDbAdmin = {collection:()=>({doc:id=>({get:async()=>({data:()=>id===globalThis.fixtureOrder.expenseId ? {workspaceId:'coala',unitId:'unit-a',paymentRequestId:globalThis.fixtureOrder.id} : undefined})})})}"],
      ['@/lib/firebase-rh-admin', 'export const hrDbAdmin = {}'],
      ['@/lib/integrations/inter/config.server', "export const getInterBankingStatusProxyUrl = () => 'https://proxy.invalid'"],
      ['@/features/financial/payment-requests/service.server', "export const refreshPaymentRequest = () => { throw Error('unexpected'); }"],
      ['./reporter', 'export function reportSystemError() { return {eventId:"demo"}; }'],
    ]);
    const hooks = registerHooks({resolve(name, ctx, next) {
      const body = name === './repository.server' && ctx.parentURL?.endsWith('/payment-requests/workspace-scope.server.ts')
        ? 'export const getPaymentRequest = async id => id === globalThis.fixtureOrder.id ? globalThis.fixtureOrder : null'
        : modules.get(name);
      return body ? {url:'data:text/javascript,' + encodeURIComponent(body),shortCircuit:true} : next(name,ctx);
    }});
    const {POST} = await import('./src/app/api/financial/payment-requests/[id]/refresh/route.ts');
    hooks.deregister();
    childProcess.spawnSync = () => ({status:0, stdout:'REFRESH_FICTICIO', stderr:''});
    syncBuiltinESMExports();
    globalThis.fetch = async (url, init) => {
      const target = new URL(url);
      if (target.hostname === 'securetoken.googleapis.com') return Response.json({id_token:'ID_TOKEN_FICTICIO', refresh_token:'REFRESH_FICTICIO', user_id:'demo'});
      if (target.hostname === 'identitytoolkit.googleapis.com') return Response.json({users:[{email:'demo@example.invalid'}]});
      if (target.hostname === 'proxy.invalid') {
        assert.equal(target.pathname, '/api/financial/payment-requests/' + order.id + '/refresh');
        assert.equal(init.method, 'POST');
        assert.equal(init.headers.Authorization, 'Bearer ID_TOKEN_FICTICIO');
        assert.equal(init.body, undefined);
        forwarded++;
        return Response.json({request:{...order,status:'failed',submissionAttemptCount:2,
          bankPreflight:{checkedAt:'2026-10-21T12:00:00.000Z',outcome:'clear',bankTransactionCode:null}}});
      }
      assert.equal(target.hostname, 'op.coalashakes.com');
      assert.equal(init.headers.Authorization, 'Bearer ID_TOKEN_FICTICIO');
      if (target.pathname === '/api/financial/payment-requests') {
        assert.equal(init.method, undefined);
        return Response.json({requests:[{...order,status:'failed',submissionAttemptCount:2}]});
      }
      assert.equal(target.pathname, '/api/financial/payment-requests/' + order.id + '/refresh');
      assert.equal(init.method, 'POST');
      assert.equal(init.body, undefined);
      posts++;
      return POST(new NextRequest(target, init), {params: Promise.resolve({id:order.id})});
    };
    process.on('exit', () => assert.deepEqual([posts, forwarded], [1, 1]));
    process.argv = [process.execPath, ${JSON.stringify(cli)}, 'refresh', '--email', 'demo@example.invalid', '--id', order.id];
    await import(pathToFileURL(${JSON.stringify(cli)}).href);
  `;
  const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], {
    encoding: "utf8", timeout: 15_000,
  });
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.doesNotMatch(`${result.stdout}${result.stderr}`, /REFRESH_FICTICIO|ID_TOKEN_FICTICIO/);
  assert.deepEqual(JSON.parse(result.stdout).bankPreflight, {
    checkedAt: "2026-10-21T12:00:00.000Z",
    outcome: "clear",
    bankTransactionCode: null,
  });
});

test("dispatcher impede escrita para ordem divergente ou tentativa anterior", () => {
  for (const scenario of [
    { state: "ready_to_submit", amount: "5001" },
    { state: "ready_to_submit", started: true },
    { state: "failed" },
  ]) {
    const result = runFixture({ action: "send", ...scenario, posts: 0 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /Nenhuma ação foi feita/);
  }
});

test("dispatcher retoma somente a primeira rejeição HTTP 400 confirmada", () => {
  const retry = runFixture({
    action: "retry-send", state: "failed", started: true, errorCode: "INTER_HTTP_400", posts: 1,
  });
  assert.equal(retry.status, 0, retry.stderr);
  assert.equal(JSON.parse(retry.stdout).status, "awaiting_bank_approval");

  const blocked = runFixture({
    action: "retry-send", state: "failed", started: true, errorCode: "INTER_HTTP_400", attemptCount: 2, posts: 0,
  });
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /Nenhuma ação foi feita/);
});

test("dispatcher revisa valor vencido e envia em comandos separados", () => {
  const adjustment = runFixture({
    action: "adjust-overdue", state: "failed", started: true, errorCode: "INTER_HTTP_400", attemptCount: 2, posts: 1,
  });
  assert.equal(adjustment.status, 0, adjustment.stderr);
  assert.equal(JSON.parse(adjustment.stdout).requestedSettlementAmount, 52);
  const submission = runFixture({
    action: "send-adjusted", state: "ready_to_submit", started: true, attemptCount: 2, posts: 1,
  });
  assert.equal(submission.status, 0, submission.stderr);
  assert.equal(JSON.parse(submission.stdout).status, "awaiting_bank_approval");
});

test("dispatcher nunca repete envio incerto nem expõe a resposta bruta", () => {
  for (const outcome of ["timeout", "http500", "invalid-json", "wrong-id"]) {
    const result = runFixture({ action: "send", state: "ready_to_submit", outcome, posts: 1 });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /[Cc]onsulte o status/);
  }
});
