# Contrato executável de segurança das APIs

14/12/2026 — O modo `operator_declared_person` usa os enforcers existentes de perfil Pix, criação de despesa e preparo de Pix, com schemas estritos e confirmação explícita em cada entrada. O servidor exige entidade PF ativa sem CPF, workspace, unidade e permissões atuais; a declaração não amplia cadastro documental nem a rota genérica de favorecidos. `supplierPaymentDestinationClaims` é deny-all ao SDK e a API grava claim e perfil na mesma transação. A criação da despesa confere fingerprint e hash do perfil, e autorização/envio/baixa revalidam o vínculo congelado. Chaves Pix continuam criptografadas; logs e DTOs de pedido usam somente máscara e hash. Divergência de data retornada pelo banco mantém a ordem para revisão, sem nova tentativa automática. [Fluxo](flows/payment-requests.md#pix-agendado-de-pf-eventual-sem-cpf--14122026).

`PATCH /api/financial/expenses/cli-create` usa `secureRoute`, identidade ativa, permissões de leitura financeira e leitura/edição de despesas e escopo da unidade. A confirmação exige token da prévia. A transação confere a identidade econômica, os centros ativos e o rateio anterior e grava somente campos de rateio, metadados de edição e evento. `POST` mantém a autorização de criação e exige acesso a todas as unidades ao criar uma previsão, cuja reserva transacional usa workspace, série e competência. Nenhum perfil precisa de migração.

28/11/2026 — `POST /api/financial/expenses/cli-create` exporta `secureRoute` diretamente: usuário ativo, `financial.view`, `financial.expenses.view/create`, workspace Coala, unidade acessível, schema estrito, catálogos/fornecedor conferidos no servidor e transação idempotente com `createdBy`/`createdAt` autoritativos. `dryRun:true` só lê e devolve token/candidatos; a escrita exige o token e revalida em transação. Até 100 despesas do fornecedor são comparadas; 101 bloqueia. `expenseCliBusinessClaims` é reserva transacional deny-all ao SDK, sem ID de fornecedor ou ator. Override de provável duplicata exige ID e motivo e grava o ator na despesa. `POST /api/financial/expenses/[expenseId]/supplier-pix` mantém `expenses.edit` e `paymentRequests.view/create`; `installmentNumber` só endereça parcela, não amplia permissão. Autorização/envio preservam permissões próprias. Perfis existentes não requerem migração; operadores restritos precisam das permissões já existentes e acesso à unidade.

O primeiro pedido Pix parcelado grava `supplierPixInstallmentLock` no documento da despesa. `firestore.financial.rules` impede forja no create/update e restringe update de documento travado a notas/anexos/metadados de edição, além de proibir delete. A regra protege o SDK cliente; Admin SDK do serviço revalida fingerprint da origem na autorização, envio e baixa. Rollout exige regras financeiras antes do novo código, com teste de regras no emulador; nenhuma permissão de perfil foi ampliada.
Os IDs canônicos `transactions/inter_expense_supplier_pix_*` e `transactions/inter_supplier_pix_retry_*` são reservados ao servidor para que um cliente com permissão financeira não forje a transação antes da baixa Pix; o ID real de extrato `inter_`+48 hexadecimais conserva a atualização de auditoria autorizada. A API genérica de solicitação, boleto, caixa financeira (boleto e Pix copia e cola) e importação de extrato rejeitam despesas com a trava Pix. O núcleo de validação falha fechado para qualquer outro rail; só o serviço interno de Pix de fornecedor com parcela explícita usa a exceção. Não há nova permissão nem bypass HTTP para o banco falso usado no teste de serviço.

Este controle torna obrigatórias as garantias de segurança de rotas novas ou alteradas sem presumir que um algoritmo único seja sempre o melhor. O contrato declara **o que** deve ser garantido; o enforcer implementa **como**. Um enforcer customizado pode acrescentar MFA, política contextual, vínculo criptográfico, rate limit ou outro controle superior, mas não pode omitir as garantias mínimas declaradas.

Esta primeira entrega cria a infraestrutura e congela a dívida existente. Ela não migra rotas legadas, não corrige achados da auditoria e não comprova que uma rota do baseline esteja segura.

## Componentes

- [`route-contract.ts`](../../src/lib/security/route-contract.ts) define o schema versionado, valida combinações incompatíveis e deriva as garantias mínimas.
- [`enforcer.ts`](../../src/lib/security/enforcer.ts) oferece o pipeline padrão e aceita implementações customizadas que satisfaçam o mesmo contrato.
- [`secure-route.server.ts`](../../src/lib/security/secure-route.server.ts) confere contrato, enforcer, método e caminho antes de expor o handler e preserva o envelope central de erros sanitizados.
- [`check-security-contracts.mjs`](../../scripts/check-security-contracts.mjs) aplica o ratchet a todos os arquivos `src/app/api/**/route.*`.
- [`security-contract-baseline.json`](../../config/security-contract-baseline.json) registra por hash a dívida legada intacta.
- [`security-contract-exceptions.json`](../../config/security-contract-exceptions.json) contém apenas exceções temporárias com fonte, métodos, responsável, justificativa e expiração.
- [`security-contract-inventory.md`](security-contract-inventory.md) apresenta o estado de cada arquivo de rota.

## Estrutura

Cada método tem contrato próprio e versionado. A declaração cobre superfície, exposição, identidade, autorização, escopo do recurso, validação de entrada, efeito, auditoria e exposição de erros:

```ts
import { secureRoute } from "@/lib/security/secure-route.server";

const updateRequestContract = defineSecurityContract({
  schemaVersion: 1,
  id: "stock.reposition.update",
  version: 1,
  surface: {
    method: "PATCH",
    path: "/api/stock/reposition-requests/[requestId]",
  },
  exposure: "authenticated",
  identity: { kind: "active-user" },
  authorization: { kind: "permission", action: "stock.reposition.update" },
  resourceScope: { kind: "unit" },
  input: {
    kind: "schema",
    schema: "stock.reposition.update-input",
    unknownFields: "reject",
  },
  effects: { mode: "write", audit: "server-authoritative" },
  errorExposure: "sanitized",
});

export const PATCH = secureRoute(
  { contract: updateRequestContract, enforcer: updateRequestEnforcer },
  async ({ security }) => {
    // O handler recebe ator, entrada e recurso depois das verificações.
    return Response.json({ ok: true });
  },
);
```

O pipeline padrão executa, na ordem: autenticação, parsing/validação da entrada, carregamento do recurso, autorização e escopo. Para uma estratégia diferente, use `defineSecurityEnforcer` e declare as garantias verificáveis. `secureRoute` falha na inicialização se faltar alguma garantia exigida do enforcer. Garantias adicionais nunca são herdadas automaticamente pelo executor padrão.

O wrapper fornece a sanitização central de erros. Auditoria descreve uma obrigação do efeito e não é atribuída automaticamente ao enforcer pré-handler: sua atomicidade e autoria precisam ser comprovadas no teste de persistência da rota. Declarar uma garantia também não demonstra que a implementação está correta. Toda migração precisa de testes que comparem uso legítimo e tentativa indevida, incluindo efeito persistido quando houver escrita. Controles customizados devem acrescentar garantias específicas em `additionalGuarantees` quando elas fizerem parte do compromisso da rota.

## Ratchet incremental

O verificador classifica cada arquivo:

- `CONTRACTED`: todos os métodos HTTP exportados usam diretamente `secureRoute`;
- `LEGACY_BASELINE`: o arquivo não está contratado, mas seu conteúdo normalizado por quebra de linha permanece no hash congelado;
- `EXCEPTION`: todos os métodos ainda não contratados estão cobertos por exceção válida e não expirada;
- `VIOLATION`: rota nova, rota legada alterada, método sem contrato, arquivo sem método reconhecido ou exceção inválida.

Assim, qualquer alteração em arquivo legado exige migrar todos os seus métodos ou obter uma exceção curta e revisável. Mudança apenas cosmética também rompe o hash: essa fricção é intencional para evitar que dívida ativa continue invisível.

O baseline pode diminuir à medida que rotas são migradas. Regenerá-lo para incorporar código novo ou alterado neutralizaria o controle e não é permitido no fluxo normal. A geração existe somente para implantação inicial ou revisão dedicada da própria política; o CI apenas lê os arquivos versionados.

## Exceções

Uma exceção não aceita curingas e deve informar caminho exato, métodos, responsável, motivo concreto e `expiresAt` em `YYYY-MM-DD`. Expiração, duplicidade, rota inexistente ou cobertura parcial falham no check. Exceção é dívida explícita, não certificação da rota.

## Verificação

```bash
npm run check:security-contracts
node --import tsx --test tests/unit/security/route-security-contract.test.ts tests/unit/security/security-contract-ratchet.test.ts
npm run security-contracts:inventory
```

O último comando escreve o inventário e só deve ser usado quando seu conteúdo realmente mudou. `npm run check` executa o verificador em modo somente leitura; `npm run verify` também executa o build.

## Limites

O gate reconhece a forma estrutural `export const METHOD = secureRoute(...)` somente quando `secureRoute` vem do módulo canônico, inclusive com alias de importação; uma função local homônima não satisfaz o contrato. Ele não substitui revisão de código, testes de autorização, DAST, regras do Firestore, configuração de infraestrutura nem reteste. O baseline inicial preserva entrega incremental, mas todas as rotas nele permanecem não validadas por este mecanismo até a migração individual.

## Revisão local das rotas migradas (26/11/2026)

Correções ainda sem publicação: falhas reconhecidas de token/sessão viram 401; bloqueios de acesso viram 403; falhas de infraestrutura permanecem 500 reportáveis, com causa preservada. A criação de pagamento expõe somente regras marcadas e revisadas, incluindo salário, favorecido, boleto e consultoria; erros técnicos não são classificados por texto genérico. Bootstrap rejeita parâmetros e coleções desconhecidos.

O GET público de admissão preserva a auditoria existente PUBLIC_LINK_ACCESSED (leitura de negócio, auditoria server-authoritative), e o POST registra PUBLIC_FORM_SUBMITTED. Uma falha de extração/snapshot passa por um único limite de erro com cause; não se reporta antes de relançar. A leitura falha se a auditoria de acesso não puder ser persistida.

Erros marcados do kit/proveniência têm mensagem controlada e podem ser reportáveis para reconciliação; isso não promete mensagem de provedor ou status 400 para toda falha. Entradas controladas do provedor são 400, arquivo ausente é 404 reportável, resultado externo incerto é 503 sem retry automático, e falha inesperada é 500 com texto fixo. Envio/adição de signatário exige consultar o acompanhamento antes de repetir. Dados brutos da resposta da Autentique não são usados na mensagem.

Os três métodos do workflow contábil entram no contrato ao corrigir o P1: permissões existentes accountant.view/manage, sem afirmar escopo de unidade inexistente. Auditoria de cada ação continua explicitamente parcial (contrato audit none), e validações de JSON/multipart permanecem nas ações. A migração estrutural não resolve P2/P3/P4 da revisão por si só.

Complemento da revisão independente: o protocolo, encerramento do link, submissão e auditoria autoritativa são atômicos; no CLT, o histórico de consentimento integra essa transação. A projeção para conta existente acontece depois e não substitui a evidência da submissão. As mensagens legadas de acesso usam correspondência exata, nunca prefixo com diagnóstico arbitrário. URLs são conferidas na string original antes de normalização.

Criação de assinatura tem claim transacional persistente. Resultado perdido/erro posterior vira send_unconfirmed e não libera criação após prazo, troca de status, geração ou novo posicionamento. Sem ID do provedor, a reconciliação informa pendência manual, sem recriar. Adição da empresa também fica bloqueada enquanto o provedor não comprovar o signatário; leituras posteriores que o confirmem reconciliam sem outra mutação. Reconciliação consulta até 31 IDs conhecidos adicionais (pacote e 30 componentes), sob demanda, sem varredura ou polling novo.

Na preparação concorrente, cada composição usa diretório UUID exclusivo e gravação com ifGenerationMatch=0; a transação seleciona o par exato de PDF/manifesto. O claim de envio compara a revisão updateTime lida para preparar as posições. A reconciliação também lê as solicitações canônicas, valida origem/titular congelados e repara vínculos de componentes quando o ID confirmado sobreviveu à falha de projeção, sem outra criação no provedor. A verificação transacional adicional de componentes é limitada aos IDs conhecidos (máximo30), sem consulta global recorrente.

O arquivamento compartilhado de assinatura avulsa, inclusive pelo webhook, valida remoção/descarte, fonte histórica e vínculos antes do download e novamente após ele. A atualização final da projeção precede o estado terminal da solicitação e a publicação; se for rejeitada, essas etapas não executam. As transações de projeção e Acervo ficam em bancos distintos e não constituem uma transação distribuída.

Se a publicação de avulso falhar após arquivar, o retorno existente revalida fonte, descarte e vínculos e retoma somente a publicação idempotente, sem outro download/criação nem reversão de retirada manual.

10/12/2026 — As rotas de folha do Portal do Contador usam `secureRoute`, sessão individual de prestador, escopo de workspace e prova de liberação por pessoa. O upload autentica a origem e confere a equipe inteira antes do stream. As mutações verificam a mesma origem. A rota RH usa a sessão interna real, ações de folha e unidades do ciclo. Os contratos de arquivo do Acervo reconhecem a pasta Folha regional com política administrativa. [Folha regional](flows/dp-payroll.md#portal-do-contador-integrado-ao-ciclo-regional).
