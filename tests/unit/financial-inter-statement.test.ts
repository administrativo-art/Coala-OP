import assert from "node:assert/strict";
import test from "node:test";
import { adjacentCreditCents, exactStatementCents } from "../../src/lib/integrations/inter/statement-money";

test("frações históricas em notação científica reservam os centavos adjacentes sem provar liquidação", () => {
  for (const raw of [1e-7, "1e-7", Number.MIN_VALUE, "5E-324"]) {
    assert.deepEqual(adjacentCreditCents(raw), [1]);
    assert.equal(exactStatementCents(raw), null);
  }
  assert.deepEqual(adjacentCreditCents("50991e-3"), [5099, 5100]);
  for (const raw of [0, -1e-7, "-1E-7", "0e-7", "1e-2", "NaN"]) assert.deepEqual(adjacentCreditCents(raw), []);
});

import {
  findExpenseMatchSuggestion,
  findUniqueExactExpenseMatch,
  refreshStatementSessionItem,
  sanitizeStatementSessionItemForFirestore,
} from "../../src/features/financial/lib/inter-statement-reconciliation";
import {
  inferStatementPaymentMethodFromText,
  isBoletoPaymentText,
  isCardStatementSettlementText,
  STATEMENT_PAYMENT_METHOD_IDS,
} from "../../src/features/financial/lib/statement-payment-method";
import {
  interStatementSessionDocumentId,
  inspectStatementBatch,
  interStatementTransactionDocumentId,
  normalizeInterStatementEntries,
  readInterStatementPages,
  statementIdentityForEntry,
} from "../../src/lib/integrations/inter/statements.server";

function undefinedPaths(value: unknown, path = "payload"): string[] {
  if (value === undefined) return [path];
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => undefinedPaths(entry, `${path}[${index}]`));
  }
  if (!value || typeof value !== "object") return [];
  return Object.entries(value).flatMap(([key, entry]) => undefinedPaths(entry, `${path}.${key}`));
}

test("normaliza débitos e créditos do extrato do Inter", () => {
  const [debit, credit] = normalizeInterStatementEntries([
    {
      idTransacao: "tx-debit",
      dataEntrada: "2026-08-15",
      tipoOperacao: "D",
      valor: "1.200,00",
      titulo: "Pix enviado",
      descricao: "Fornecedor Exemplo",
    },
    {
      idTransacao: "tx-credit",
      dataEntrada: "2026-08-15",
      tipoOperacao: "C",
      valor: "250.50",
      descricao: "Pix recebido",
    },
  ]);

  assert.equal(debit.amount, -1200);
  assert.equal(debit.description, "Pix enviado — Fornecedor Exemplo");
  assert.equal(credit.amount, 250.5);
});

test("gera chaves idempotentes e distingue ocorrências bancárias idênticas sem identificador", () => {
  const raw = {
    dataEntrada: "2026-08-15",
    tipoOperacao: "D",
    valor: "54.55",
    descricao: "Tarifa",
  };
  const firstRun = normalizeInterStatementEntries([raw, raw]);
  const secondRun = normalizeInterStatementEntries([raw, raw]);

  assert.notEqual(firstRun[0].externalId, firstRun[1].externalId);
  assert.deepEqual(firstRun.map((entry) => entry.externalId), secondRun.map((entry) => entry.externalId));
  assert.equal(
    interStatementTransactionDocumentId("conta-inter", firstRun[0].externalId),
    interStatementTransactionDocumentId("conta-inter", secondRun[0].externalId)
  );
  assert.equal(
    interStatementSessionDocumentId("conta-inter", "2026-08"),
    interStatementSessionDocumentId("conta-inter", "2026-08")
  );
});

test("preserva os detalhes completos e referências internas do pagamento retornado pelo Inter", () => {
  const [payment] = normalizeInterStatementEntries([
    {
      idTransacao: "tx-boleto",
      dataTransacao: "2026-08-15",
      tipoOperacao: "D",
      tipoTransacao: "PAGAMENTO_BOLETO",
      valor: "101,32",
      titulo: "Pagamento efetuado",
      descricao: "Fornecedor Exemplo",
      numeroDocumento: "doc-123",
      detalhes: {
        codBarraLinhaDigitavel: "12345678901234567890123456789012345678901234",
        codigoAutenticacao: "auth-456",
        nomeBeneficiario: "Fornecedor Exemplo",
      },
    },
  ]);

  assert.equal(
    (payment.raw.detalhes as Record<string, unknown>).codBarraLinhaDigitavel,
    "12345678901234567890123456789012345678901234"
  );
  assert.equal(payment.references.includes("auth-456"), true);
  assert.equal(payment.references.includes("doc-123"), true);
});

test("baixa automaticamente apenas quando existe um único candidato exato", () => {
  const candidate = {
    expenseId: "expense-1",
    expenseDescription: "Aluguel",
    dueDate: new Date("2026-08-15T12:00:00-03:00"),
    value: 1200,
  };

  assert.equal(
    findUniqueExactExpenseMatch({ date: "2026-08-15", amount: -1200 }, [candidate])?.expenseId,
    "expense-1"
  );
  assert.equal(findUniqueExactExpenseMatch({ date: "2026-08-15", amount: 1200 }, [candidate]), null);
  assert.equal(
    findUniqueExactExpenseMatch(
      { date: "2026-08-15", amount: -1200 },
      [candidate, { ...candidate, expenseId: "expense-2" }]
    ),
    null
  );
  assert.equal(
    findUniqueExactExpenseMatch(
      { date: "2026-08-15", amount: -1200 },
      [candidate],
      new Set(["expense-1:0"])
    ),
    null
  );
});

test("distingue dois pagamentos informados da mesma despesa pela chave do pagamento", () => {
  const first = {
    candidateKey: "reported:payment-1",
    expenseId: "expense-1",
    expenseDescription: "Pagamento parcial informado",
    dueDate: new Date("2026-08-15T12:00:00-03:00"),
    value: 600,
    settlementPrincipalValue: 600,
    reportedPaymentId: "payment-1",
  };
  const second = {
    ...first,
    candidateKey: "reported:payment-2",
    value: 400,
    settlementPrincipalValue: 400,
    reportedPaymentId: "payment-2",
  };

  const match = findUniqueExactExpenseMatch(
    { date: "2026-08-15", amount: -400 },
    [first, second],
    new Set(["reported:payment-1"]),
  );

  assert.equal(match?.reportedPaymentId, "payment-2");
  assert.equal(match?.settlementPrincipalValue, 400);
});

test("desempata salários de mesmo valor pelo beneficiário do Pix", () => {
  const dueDate = new Date("2026-09-05T12:00:00-03:00");
  const match = findUniqueExactExpenseMatch({
    date: "2026-09-05",
    amount: -1543.53,
    description: "Pix enviado — Aliny Rodrigues Da Silva",
  }, [{
    expenseId: "salary-aliny",
    expenseDescription: "Salário - 08/2026 | Aliny Rodrigues da Silva",
    supplier: "Aliny Rodrigues da Silva",
    beneficiaryAliases: ["Aliny Rodrigues da Silva Costa"],
    dueDate,
    value: 1543.53,
  }, {
    expenseId: "salary-sara",
    expenseDescription: "Salário - 08/2026 | Sara Ferreira Coelho",
    supplier: "Sara Ferreira Coelho",
    dueDate,
    value: 1543.53,
  }]);

  assert.equal(match?.expenseId, "salary-aliny");
});

test("desempata valores iguais por CPF ou chave Pix quando o nome não está disponível", () => {
  const dueDate = new Date("2026-09-05T12:00:00-03:00");
  const match = findUniqueExactExpenseMatch({
    date: "2026-09-05",
    amount: -100,
    beneficiaryIdentifiers: ["123.456.789-01"],
  }, [{
    expenseId: "expense-1",
    expenseDescription: "Pagamento colaborador 1",
    beneficiaryIdentifiers: ["12345678901"],
    dueDate,
    value: 100,
  }, {
    expenseId: "expense-2",
    expenseDescription: "Pagamento colaborador 2",
    beneficiaryIdentifiers: ["98765432100"],
    dueDate,
    value: 100,
  }]);

  assert.equal(match?.expenseId, "expense-1");
});

test("identifica complemento salarial separadamente pelo beneficiário", () => {
  const match = findUniqueExactExpenseMatch({
    date: "2026-09-05",
    amount: -15.95,
    description: "Pix enviado — Heucilene Oliveira Ribeiro",
  }, [{
    candidateKey: "payroll:adjustment:2026-08:employee-heucilene",
    expenseId: "salary-adjustment-heucilene",
    expenseDescription: "Complemento salarial - 08/2026 | Heucilene Oliveira Ribeiro",
    supplier: "Heucilene Oliveira Ribeiro",
    dueDate: new Date("2026-09-05T12:00:00-03:00"),
    value: 15.95,
  }]);

  assert.equal(match?.expenseId, "salary-adjustment-heucilene");
});

test("sugere principal e encargos quando o pagamento vencido é maior que a despesa", () => {
  const suggestion = findExpenseMatchSuggestion({
    date: "2026-08-20",
    amount: -110,
    description: "Pagamento TVN Telecomunicacoes",
  }, [{
    expenseId: "internet-admin",
    expenseDescription: "Internet - Administrativo | TVN",
    supplier: "TVN Telecomunicações Nordeste",
    dueDate: new Date("2026-08-15T12:00:00-03:00"),
    value: 100,
  }]);

  assert.equal(suggestion?.expenseId, "internet-admin");
  assert.equal(suggestion?.confidence, "medium");
  assert.equal(suggestion?.additionalCharges, 10);
});

test("não sugere encargos quando existem dois candidatos equivalentes", () => {
  const base = {
    expenseDescription: "Internet",
    supplier: "TVN",
    dueDate: new Date("2026-08-15T12:00:00-03:00"),
    value: 100,
  };
  const suggestion = findExpenseMatchSuggestion({
    date: "2026-08-20",
    amount: -110,
    description: "Pagamento TVN",
  }, [
    { ...base, expenseId: "internet-admin" },
    { ...base, expenseId: "internet-jp" },
  ]);
  assert.equal(suggestion, null);
});

test("atualiza uma linha pendente quando a conciliação bancária já foi resolvida", () => {
  const current = {
    id: "bank-row",
    status: "pending",
    expenseDraft: { mode: "new" },
    auditHistory: [{ action: "audit_confirmed" }],
  };
  const incoming = {
    id: "bank-row",
    status: "completed",
    expenseDraft: { mode: "existing", linkedExpenseId: "salary-expense" },
  };

  assert.deepEqual(refreshStatementSessionItem(current, incoming), {
    ...current,
    ...incoming,
    auditHistory: current.auditHistory,
  });
});

test("não introduz undefined no payload persistido da sessão do extrato", () => {
  const refreshed = refreshStatementSessionItem({
    id: "bank-row",
    status: "pending",
  }, {
    id: "bank-row",
    status: "completed",
  });

  assert.deepEqual(undefinedPaths({ items: [refreshed] }), []);
});

test("remove undefined aninhado sem alterar tipos especiais do Firestore", () => {
  const createdAt = new Date("2026-08-27T12:00:00Z");
  const sanitized = sanitizeStatementSessionItemForFirestore({
    auditHistory: [{ action: "sync", note: undefined }],
    auditSnapshot: {
      confirmed: true,
      optionalValue: undefined,
    },
    bankReferences: ["ref-1", undefined, "ref-2"],
    createdAt,
  });

  assert.deepEqual(sanitized, {
    auditHistory: [{ action: "sync" }],
    auditSnapshot: { confirmed: true },
    bankReferences: ["ref-1", "ref-2"],
    createdAt,
  });
  assert.equal(sanitized.createdAt, createdAt);
  assert.deepEqual(undefinedPaths({ items: [sanitized] }), []);
});

test("preserva a auditoria humana ao refrescar apenas os metadados bancários", () => {
  const current = {
    id: "bank-row",
    status: "audited",
    expenseDraft: { description: "Descrição confirmada" },
    bankReferences: ["old"],
  };
  const incoming = {
    id: "bank-row",
    status: "pending",
    expenseDraft: { description: "Sugestão nova" },
    bankReferences: ["new"],
    bankOperationType: "PIX",
  };

  assert.deepEqual(refreshStatementSessionItem(current, incoming), {
    ...current,
    bankReferences: ["new"],
    bankOperationType: "PIX",
  });
});

test("classifica as formas de saída do extrato sem confundir pagamento de fatura com despesa", () => {
  const methods = [
    { id: "pix", type: "pix", label: "PIX Inter" },
    { id: STATEMENT_PAYMENT_METHOD_IDS.bankDebit, type: "transfer", label: "Débito em conta" },
    { id: STATEMENT_PAYMENT_METHOD_IDS.automaticDebit, type: "transfer", label: "Débito automático" },
    { id: STATEMENT_PAYMENT_METHOD_IDS.boleto, type: "transfer", label: "Boleto / código de barras" },
    { id: STATEMENT_PAYMENT_METHOD_IDS.bankTransfer, type: "transfer", label: "Transferência bancária" },
    { id: STATEMENT_PAYMENT_METHOD_IDS.cardStatementSettlement, type: "transfer", label: "Liquidação de fatura" },
    { id: "card", type: "credit_card", label: "Cartão Crédito Inter - 1127" },
  ];

  assert.equal(inferStatementPaymentMethodFromText("Pix enviado — Fornecedor", methods)?.id, "pix");
  assert.equal(
    inferStatementPaymentMethodFromText("Pagamento efetuado — T V N", methods)?.id,
    STATEMENT_PAYMENT_METHOD_IDS.bankDebit
  );
  assert.equal(
    inferStatementPaymentMethodFromText("Débito automático — Energia", methods)?.id,
    STATEMENT_PAYMENT_METHOD_IDS.automaticDebit
  );
  assert.equal(
    inferStatementPaymentMethodFromText("Pagamento de título por código de barras", methods)?.id,
    STATEMENT_PAYMENT_METHOD_IDS.boleto
  );
  assert.equal(
    inferStatementPaymentMethodFromText('{"detalhes":{"codBarraLinhaDigitavel":"123"}}', methods)?.id,
    STATEMENT_PAYMENT_METHOD_IDS.boleto
  );
  assert.equal(
    inferStatementPaymentMethodFromText("Transferência TED enviada", methods)?.id,
    STATEMENT_PAYMENT_METHOD_IDS.bankTransfer
  );
  assert.equal(
    inferStatementPaymentMethodFromText("Pagamento efetuado — Pagamento Fatura - TITULAR", methods)?.id,
    STATEMENT_PAYMENT_METHOD_IDS.cardStatementSettlement
  );
  assert.equal(
    inferStatementPaymentMethodFromText("Pix para pagamento de fatura", methods)?.id,
    STATEMENT_PAYMENT_METHOD_IDS.cardStatementSettlement
  );
  assert.equal(isCardStatementSettlementText("Liquidação de fatura do cartão"), true);
  assert.equal(isBoletoPaymentText("codBarraLinhaDigitavel"), true);
});

test("a descrição e o enriquecimento dos Pix de entrada e saída mantêm a chave do evento", () => {
  for (const tipoOperacao of ["DEBITO", "CREDITO"]) {
    const original = {
      idTransacao: `transacao-${tipoOperacao}`, numeroDocumento: "documento-compartilhado",
      dataEntrada: "2026-12-07", valor: "65.70", tipoOperacao, tipoTransacao: "PIX",
      descricao: "Pix inicial",
    };
    const [bare, enriched, distinct, onlyDocument] = normalizeInterStatementEntries([
      original,
      { ...original, descricao: "Nome informado no comprovante", detalhes: { endToEndId: "E00000000000000000000000000000001" } },
      { ...original, idTransacao: "outro-movimento" },
      { ...original, idTransacao: undefined, detalhes: { codigoSolicitacao: "so-a-solicitacao" } },
    ]);
    assert.equal(bare.externalId, enriched.externalId);
    assert.notEqual(bare.legacyExternalId, enriched.legacyExternalId);
    assert.notEqual(bare.externalId, distinct.externalId);
    assert.notEqual(bare.externalId, onlyDocument.externalId);
    assert.deepEqual(statementIdentityForEntry(onlyDocument).references, { codigoSolicitacao: "so-a-solicitacao" });
    assert.notEqual(interStatementTransactionDocumentId("conta-a", bare.externalId),
      interStatementTransactionDocumentId("conta-b", bare.externalId));
  }
});

test("uma movimentação inválida não impede a normalização das demais linhas", () => {
  const base = { idTransacao: "transacao", dataEntrada: "2026-12-07", valor: 100, tipoOperacao: "CREDITO" };
  const entries = normalizeInterStatementEntries([
    { ...base, dataEntrada: "2026-02-30" },
    { ...base, valor: "nao-e-valor" },
    { ...base, valor: -100 },
    { ...base, tipoOperacao: "indeterminada" },
    { ...base, detalhes: { idTransacao: "contraditorio" } },
    base,
  ]);
  assert.deepEqual(entries.map((entry) => Boolean(entry.invalid)), [true, true, true, true, false, false]);
  assert.equal(statementIdentityForEntry(entries[4]).conflict, true);
});

test("paginação continua quando o banco devolve páginas curtas e comprova o fim", async () => {
  const base = { dataEntrada: "2026-12-07", valor: 100, tipoOperacao: "CREDITO" };
  const requests: number[] = [];
  const entries = await readInterStatementPages(async (page) => {
    requests.push(page);
    return {
      transacoes: [{ ...base, idTransacao: `page-${page}` }],
      pagina: page, totalPaginas: 3, totalElementos: 3, ultimaPagina: page === 2, hasMore: page !== 2,
    };
  });
  assert.deepEqual(requests, [0, 1, 2]);
  assert.equal(entries.length, 3);
});

test("paginação sem prova, truncada, repetida ou contraditória falha sem devolver linhas", async () => {
  const inconclusivePages = [
    () => ({ transacoes: [{ id: "row" }] }),
    () => ({ transacoes: [{ id: "row" }], totalElementos: 2, ultimaPagina: true }),
    () => ({ transacoes: [{ id: "row" }], totalPaginas: 2, ultimaPagina: true }),
    () => ({ transacoes: [{ id: "row" }], totalPaginas: 2 }),
    (page: number) => ({ transacoes: [{ id: page }], pagina: page + 1, totalPaginas: 2 }),
    (page: number) => ({ transacoes: [{ id: page }], totalPaginas: 101 }),
    (page: number) => ({ transacoes: page ? [] : [{ id: page }], totalPaginas: 2 }),
  ];
  for (const read of inconclusivePages) {
    await assert.rejects(readInterStatementPages(async (page) => read(page)), { code: "INTER_STATEMENT_PAGINATION_INCOMPLETE" });
  }
  assert.deepEqual(await readInterStatementPages(async () => ({ transacoes: [], totalPaginas: 0, totalElementos: 0 })), []);
});

test("o lote inteiro fica em revisão quando uma referência compartilhada tem dados contraditórios", () => {
  const base = {
    idTransacao: "original", dataEntrada: "2026-12-02", valor: 50.99,
    tipoOperacao: "DEBITO", tipoTransacao: "PIX", endToEndId: "pix-a",
  };
  const entries = normalizeInterStatementEntries([
    base,
    { ...base, idTransacao: undefined, valor: 53, endToEndId: "pix-a" },
    { ...base, endToEndId: "pix-b" },
    { ...base, idTransacao: undefined, endToEndId: "pix-b" },
    { ...base, idTransacao: "independente", endToEndId: "pix-c" },
  ]);
  const result = inspectStatementBatch(entries);
  assert.deepEqual([...result.conflicting].sort(), [0, 1, 2, 3]);
  assert.deepEqual([...result.groupable], [4]);
});
