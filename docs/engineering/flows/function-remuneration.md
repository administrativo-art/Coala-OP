# Histórico de remuneração de referência por função

## Entrada e alcance

Configurações → Pessoal → Cargos e funções → Funções → detalhe → **Histórico de remuneração da função** permite consultar e registrar reajustes. O editor genérico direciona mudanças salariais ao histórico. A criação inicial conserva seu valor cadastrado; o primeiro reajuste congela esse valor anterior sem inventar uma vigência para ele.

Na ficha principal em `/dashboard/dp/collaborators/[userId]`, **Remuneração → Ver histórico de remuneração** abre o painel sob demanda. O perfil RH também usa a aba **Remunerações**. Ambos mostram referência das funções atuais, não salário contratual individual ou prova de função exercida no passado. Sem vínculo canônico `main.users.jobFunctionIds`, não inferir pelo cargo ou nome.

## Contratos, autorização e dados

- [`salary-history.ts`](../../../src/features/hr/compensation/salary-history.ts) define schema e políticas; [`serviço`](../../../src/features/hr/compensation/salary-history.server.ts) implementa transação e paginação.
- [`GET/POST por função`](../../../src/app/api/hr/functions/%5BfunctionId%5D/salary-history/route.ts) exigem usuário ativo, permissão salarial `dp.rh.can_view_salary` e acesso ao catálogo. Administrador padrão tem acesso; impersonação é bloqueada. Ajuste exige também gestão do catálogo por colaboradores, usuários ou recrutamento. Perfil restrito ao próprio cadastro não acessa o catálogo global.
- [`GET do perfil`](../../../src/app/api/rh/employee-profile/%5BemployeeId%5D/salary-history/route.ts) exige ID RH exato, vínculo canônico, salário, perfil e unidade; perfil próprio não libera terceiros. A referência vem somente das funções atuais da conta comprovada.
- [`PATCH da função`](../../../src/app/api/hr/functions/%5BfunctionId%5D/route.ts) usa `secureRoute`, revalida o documento em transação e impede alteração salarial sem histórico. Metadados não regravam faixa/regra a partir de snapshot antigo.

`coala-rh.jobFunctionSalaryHistory` é append-only pelas APIs Admin SDK; SDK cliente não lê ou escreve. `jobFunctions` continua a projeção atual. Evento preserva workspace, função, snapshots de valor/regra, vigência civil, instante da alteração, instante do registro, motivo, origem, ator e operação. `actorUserId` tem namespace `main.users`: é operador, não titular do salário. Recuperação técnica usa `system:migration`, UID humano nulo e hash da evidência, sem inferir pessoa pelo serviço da CLI.

## Consistência, custo e limites

Catálogo e eventos são transacionais. Alterar uma base registra também snapshots dos dependentes diretos, inclusive inativos, incluindo valor-base e percentual da época. A base deve ter salário fixo; não pode ser a própria função nem formar cadeia. Consulta limitada a 51 dependentes, falhando acima de 50. Idempotência vincula workspace, função, UUID, conteúdo e ator; `updatedAt` impede substituir atualização concorrente. Correção usa novo evento com mesma vigência ou posterior; data anterior ao último evento é bloqueada. Não há edição/exclusão de evento ou programação futura.

Histórico usa página de 20 + sentinela, ordenada por vigência/registro/ID. Cursor inclui função e workspace. Índice em `firestore.rh.indexes.json`. Perfil aceita até cinco funções e só consulta ao abrir aba/painel, sem listener/polling: até 5 × (função + base opcional + 21 eventos) = 115 documentos por abertura, além de autenticação e vínculo. Cem aberturas/dia no teto representam 11.500 documentos/dia antes dessas leituras fixas. Ajuste lê até 51 dependentes e a última versão de cada função atingida; até 51 eventos e uma atualização de catálogo na transação. Não há consulta crescente sem limite.

Não reescreve admissão, contrato, documentos emitidos, folha, despesas ou pagamentos. Não migra salários individuais. Valores anteriores desconhecidos seguem desconhecidos.

## Verificação e publicação

- Unitário: `node --import tsx --test tests/unit/hr/salary-history.test.ts tests/unit/hr-onboarding/job-function-salary.test.ts`.
- Integração: `npm run test:integration -- --salary-history` em demo, cobrindo atomicidade/base-líder, concorrência, replay, cursor, escopo, UID diferente do ID RH e descoberta do ator.
- UI: `npm run test:e2e -- --salary-history`, incluindo digitação 100/1000, centavos, colagem/limpeza, payload numérico e capturas desktop/mobile.
- Rules e contratos: gate quality verifica negação do acesso direto, `secureRoute` e inventários.

Implantar índice RH antes da consulta publicada; promover arquivos validados em main, acompanhar CI/rollout e conferir publicação. Importação inicial da CCT usa somente os três eventos comprovados pelo backup de 01/12/2026, preservando vigência 01/11/2026 e instante original, sem inventar histórico individual.
