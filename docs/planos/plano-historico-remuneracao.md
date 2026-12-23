# Histórico de referência da remuneração por função

> **Situação em 22/12/2026: Finalizado.** Publicado; três eventos da CCT importados e CCT arquivada.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

## Situação e decisão — 01/12/2026

O catálogo RH guarda apenas a faixa atual ou a regra base + percentual. A aba Remunerações do perfil é um placeholder. O usuário autorizou a implantação após aprovar e aplicar o piso da CCT 2026/2027 (BRL 1.894,54 desde 01/11/2026) nas funções Atendente de balcão e Folguista; a Líder conserva adicional de 37%. O backup privado comprova os três valores anteriores e o instante da operação.

TARS revisou o escopo: registrar referência salarial da função, sem inferir salário contratual individual nem histórico de atribuição de função. `users.jobFunctionIds` prova somente o vínculo atual. Nemo coordena implementação e publicação autorizadas. Não há autorização para pagamentos, recálculo de folha ou edição de admissão histórica.

## Execução e critérios

1. Histórico imutável, paginado e restrito no RH; data de vigência distinta de data de registro, motivo, origem, responsável, valores e regra congelados. Não inventar vigência do valor anterior.
2. Reajuste por API transacional, idempotente e autorizado; catálogo e eventos da base e dependentes diretos são atômicos. Bloquear edição salarial pelo PATCH genérico. Não aceitar programação futura ou alteração anterior ao último evento nesta entrega.
3. Catálogo permite consultar e registrar reajuste. A aba Remunerações mostra as referências das funções atuais, identificadas como tal; exige permissão salarial e acesso ao perfil/unidade. Sem vínculo comprovado, não inferir pelo cargo ou nome.
4. Registrar ator em namespace `main.users` no inventário de pessoas e aplicar política restritiva. Ledger server-only no SDK cliente; entradas não admitem update/delete.
5. Testar autorização, titular/ator, transação, concorrência/idempotência, propagação da base, datas, paginação, entrada monetária, vazio e erros. Atualizar mapas e rodar checks pertinentes; revisão independente antes da publicação.
6. Publicar por PR main, promoção seletiva production e conferência de rollout. Importar somente os três eventos CCT comprovados, com IDs determinísticos, pré-voo e releitura. O instante original é preservado como `occurredAt`; a inserção posterior usa `recordedAt` real e origem de recuperação.

## Limites

Pedido adicional em 01/12/2026: depois da implantação, arquivar a CCT no Acervo Empresa → Trabalhista e RH. O catálogo de tipos passa a oferecer Convenção coletiva de trabalho com referência obrigatória; usar o intake canônico com hash, deduplicação, ACL e nome padronizado. É arquivo recebido do usuário, não modelo de documento gerado.

Não é histórico contratual individual, holerite, cálculo de diferenças retroativas ou autorização de pagamento. Histórico anterior desconhecido permanece desconhecido. Não associar a pessoas sem chave canônica nem inferir vigência de função passada. Referências de função são comuns ao catálogo; acesso global ao catálogo não é concedido por poder ler o próprio perfil.

## Estado

Implementação e validação local concluídas no worktree isolado `Coala-OP-cct-remuneracao-20261201`, branch `ops/cct-remuneracao-20261201`, com revisão independente aprovada. A entrega segue pela [PR #1061](https://github.com/administrativo-art/Coala-OP/pull/1061), seu CI e a promoção seletiva para produção. Os resultados de publicação, recuperação dos três eventos e arquivamento do PDF ficam nas evidências privadas do chamado homônimo; o encerramento exige as conferências do item 6 e do acervo.
