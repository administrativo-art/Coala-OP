# Integração: formulário, envio e retorno da contabilidade

A8.2 · A admissão interna segue o [controle de workspace e unidade](onboarding-stage-control.md) além da permissão de cada ação. Aplicar essa regra antes de liberar o fluxo ou os documentos.

**Compatibilidade:** guia trazido do levantamento `3f64b3cc` e adaptado à main `70aaab65`. Resultados históricos citados não são homologação desta versão; ver [integração documental](../main-map-integration.md).

**Estado:** subfluxo traçado no checkout `3f64b3ccd77acf2ba304bf2d7c4fe427b36983fe` em 2026-09-25. Assinatura e ativação ficam em outros guias.

## Entrada e percurso

A [tela de recrutamento](../../../src/components/hr/recruitment/recruitment-onboarding-view.tsx) usa [`/api/hr/onboarding/[id]/accountant-workflow`](../../../src/app/api/hr/onboarding/%5Bid%5D/accountant-workflow/route.ts). `GET` exige `accountant.view` e consulta estado/eventos ou entrega formulário/ficha. `PATCH` e o upload interno por `POST` exigem `accountant.manage`.

Cada campo pode ser corrigido separadamente. O botão e a geração automática após salvar usam a mesma validação de campos e pré-requisitos da rota de geração. A tela identifica as pendências, incluindo CNPJ da contratante inválido ou ausente. A rota devolve 409 antes de montar o PDF quando falta algum campo ou pré-requisito. Para quem pode gerar o formulário, o servidor confirma o preenchimento do CPF oculto e do estado civil extraído de documento aprovado cuja leitura o perfil não tem. A geração evita criar uma nova cópia desse estado civil. Um valor já revisado é preservado entre gerações. A resposta para quem não pode ver documentos restringe a cópia legada do estado civil a um indicador de preenchimento. Essa proteção continua após trocar ou retirar o documento. Quando a troca ou retirada deixa um valor legado divergente do cadastro sem confirmação em documento aprovado, a geração exige conferência por um perfil com acesso aos documentos e explica esse bloqueio sem revelar o valor. A leitura do PDF anterior aplica a mesma proteção a esse perfil. Uma versão marcada para regeração fica indisponível até a atualização.

1. `set_monthly_salary` exige ainda `sensitiveData.view`; `set_form_data` recebe só os campos alterados e valida cada um, inclusive CNPJ e estado civil. Alterações invalidam a versão atual do formulário. `validate_form` exige remuneração, versão não obsoleta e formulário existente; grava validação no processo, no documento gerado e em evento. [Rota](../../../src/app/api/hr/onboarding/%5Bid%5D/accountant-workflow/route.ts).
2. `confirm_documents` exige formulário validado e seleção de documentos opcionais aprovados e auditáveis. `send_email` revalida seleção, ASO aprovado, documentos obrigatórios e versão do formulário; baixa os anexos do Storage, confere limite total de 35 MB e envia e-mail com formulário, ASO e documentos selecionados. Antes do e-mail, uma transação confere que o processo não mudou e reserva o envio em `accountantWorkflow.emailSending` (validade de 10 minutos), liberada no sucesso e na falha. A geração do formulário também só grava se o processo não mudou. Registra `emailCommunications`, hash de token e prazo de 30 dias para o [portal do contador](../../../src/app/contador/ficha-registro/%5Btoken%5D/page.tsx). [API pública](../../../src/app/api/hr/accountant/%5Btoken%5D/route.ts).
3. O contador envia a ficha de registro pelo portal. A API pública valida token/prazo e usa [`storeAccountantRegistryUpload`](../../../src/features/hr/accountant/registry-upload.server.ts). O RH pode anexar a ficha pelo `POST` interno, após preflight e checagem de duplicidade. `review_registry` aprova ou rejeita a ficha recebida; aprovação avança à próxima etapa calculada pela trilha, rejeição mantém a ficha para correção. [Rota](../../../src/app/api/hr/onboarding/%5Bid%5D/accountant-workflow/route.ts).

4. **Devolver documento na etapa do contador (30/12/2026).** `PATCH /api/hr/onboarding/[id]` com `return_accountant_document` exige `documents.review` **e** `onboarding.manage`. Só vale na etapa `accountant` e antes de qualquer envio (registro de envio ou `accountantTokenHash`); o motivo vem da lista padrão e ASO/formulário não se devolvem por aqui. Na mesma transação reprova o documento, volta o processo para `document_review`, invalida a versão do formulário e a seleção (mantendo os dados revisados), apaga o token do contador e abre o link da pessoa; depois envia o e-mail de devolução. A devolução também recusa enquanto houver envio reservado, marca o documento com `accountantReturnedAt` (segura o processo até a aprovação, mesmo opcional), libera em `formData` as cópias de nome, CPF, estado civil e escolaridade iguais às respostas e grava o motivo na auditoria do processo; o Histórico lista a devolução a partir da marca do documento. Aprovado o documento, o processo retorna sozinho ao contador. Regra em [`document-return.ts`](../../../src/features/hr/accountant/document-return.ts).
5. **PDF montado (30/12/2026).** `GET ...?asset=package&ids=` exige `accountant.view`, `aso.view` e `documents.view`; junta formulário atual, ASO aprovado e documentos selecionados na mesma ordem do e-mail, só em memória, para conferência. Arquivo que não entra interrompe a montagem com o nome do documento. O envio ao contador continua com arquivos separados.
6. **Correção de dado da pessoa (31/12/2026, decisão do usuário).** Em `set_form_data`, nome, CPF e estado civil são dados da pessoa: a correção grava em `publicFormAnswers` (e `candidateName`), e o formulário deixa de guardar cópia deles. Esses campos exigem `accountant.manage` e `onboarding.manage`; o CPF exige também `sensitiveData.view`. Só o valor que muda é validado (CPF válido, estado civil da lista, nome até 120 caracteres). Recusa em integração encerrada, fora da etapa `accountant`, com ficha aprovada, com envio ao contador em andamento, com conta já criada, com correção de nome/CPF liberada à pessoa ou correção do mesmo dado pendente. Uma transação grava respostas, `publicFormRevision`, formulário, evento e auditoria (`PERSON_DATA_CORRECTED`, só com os nomes dos campos). Guia de ASO ainda não enviada é marcada para refazer, salvo ASO já aprovado. Os demais campos, inclusive escolaridade, seguem só no formulário. Correções feitas antes desta regra não são levadas ao cadastro sozinhas. Regra em [`person-data.ts`](../../../src/features/hr/accountant/person-data.ts).

A [tela da etapa](../../../src/features/hr/accountant/accountant-stage.tsx) tem as abas Conferir, Enviar e receber e Histórico.

## Dados, acesso e dependências

| Item | Operação | Controle observado |
| --- | --- | --- |
| `onboardingProcesses`, `generatedDocuments`, `accountantEvents` no banco RH | Formulário, seleção, validação, retorno e etapa | Permissões `accountant.view`/`manage`; remuneração exige `sensitiveData.view`. |
| Storage, e-mail e `emailCommunications` | Anexos, envio e ficha retornada | Versão/hash, tamanho e token; efeitos externos separados das projeções. |
| `accountantTokenHash` | Acesso temporário ao portal público | Hash e expiração em 30 dias. |

**Inferência de impacto:** alterar salário, campos, versão do formulário ou seleção sem invalidar/conferir a versão pode enviar um pacote desatualizado. E-mail, Storage e banco RH não compartilham transação; conferir aceite, token e estado do processo ao tratar falhas. A [revisão documental](onboarding-public-documents.md) e a aprovação do ASO antecedem o envio.

## Verificação e limites

Os [testes de onboarding](../../../tests/unit/hr-onboarding) são ponto de partida. Para mudanças, conferir permissão sensível, versão gerada, seleção, ASO, limite de anexos, token vencido, duplicidade da ficha, aprovação e transição de etapa. Este guia não demonstra entrega real do e-mail nem upload real no portal.

## Evidências da etapa 2

A [verificação por grupo](../flow-verification.md) aponta testes disponíveis e lacunas na main. Execuções do worktree de correções não certificam esta base; funções ou regras isoladas não certificam o percurso completo.
