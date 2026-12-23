# Sangrias e auditoria quinzenal do caixa

> **Situação em 22/12/2026: Publicado com pendência.** Confirmar o modo por ocorrência; casos sem regra.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

## Correção de abrangência e foto tardia — 15/12/2026

A entrega anterior habilitou as quatro unidades, mas ainda exigia regra prévia por fornecedor e unidade para classificar automaticamente. A única regra inicial cobria Marvi/Matriz. Além disso, a fila já sabia reabrir o dia original, enquanto a lista e o POST bloqueavam novos envios fora dos quatorze dias recentes. Assim, uma sangria de 05/12 sem foto não podia receber a evidência em 20/12 pelo fluxo publicado naquela entrega.

A correção usa seleção histórica por unidade e dia coberto, revalidação do fechamento com o PDV e prioridade para reavaliação na janela original. O modo de classificação por ocorrência pode registrar compras de fornecedor novo quando a nota e a entrada original integral da contagem comprovam a compra. Regras aprovadas aplicáveis conservam sua prioridade. Despesas diretas por ocorrência ficam em revisão porque as leituras fiscais disponíveis não comprovam de forma independente a natureza do serviço. Casos com prova ausente ou ambígua também permanecem pendentes. A ativação desse modo depende de alteração explícita da configuração após implantação. A data inicial, a agenda e as quotas estabelecidas são preservadas. O alcance da ativação é conferido pelos vínculos dos caixas no PDV; o cadastro de um centro de distribuição não comprova um caixa. A decisão Marvi permanece no registro canônico e no histórico, sem limitar a análise dos demais fornecedores. [Contrato da auditoria](../engineering/flows/cash-audit.md) · [Captura histórica](../engineering/flows/purchasing-order-receipt.md#sangria-captura-documental)

## Encerramento da primeira publicação — 15/12/2026

As duas fases foram publicadas. A fase 1 recebe a foto da sangria, guarda o original privado no Acervo e registra o estado `awaiting_audit`. A rotina quinzenal da fase 2 foi publicada e habilitada em produção.

- A fase 2 entrou em `main` no commit `a5d9a80bfc2bfdda8dca3521c2618b3f12be7295` e foi promovida a `production` no commit `bcb8f192755aef183bb985fe66c431766ff97442`. O `quality` final passou em 15 min 21 s no HEAD `98aa3a3c6`, e o CodeQL passou. [PR de integração #1196](https://github.com/administrativo-art/Coala-OP/pull/1196) · [PR de produção #1197](https://github.com/administrativo-art/Coala-OP/pull/1197)
- O App Hosting confirmou build `READY` e rollout `SUCCEEDED` para o commit de produção. A URL de produção respondeu HTTP 200. Os nove índices da entrega ficaram `READY`, dois no banco `coala` e sete no `coala-financeiro`. Foram preservados os 129 e 118 índices anteriores e as 12 e 9 substituições de configuração de campo (`fieldOverrides`), respectivamente.
- A Function `cashAuditDaily` está `ACTIVE` em Node.js 24, com o agendamento habilitado para as 04h diárias no fuso `America/Belem`. A configuração de produção foi salva e relida com autenticação, ambas as operações com código de saída 0. A revisão 1 está habilitada para quatro unidades. O primeiro disparo está programado para 16/12/2026 às 04h de Belém e cobre 01 a 15/12/2026. As janelas seguintes mantêm a cadência de quinze dias.
- A regra automática inicial cobre somente compras comprovadas da Marvi na Matriz, conforme o registro canônico já aprovado. A revisão financeira confirmou as conversões já aprovadas de 120 unidades por caixa de Cascão (`CX`) e seis caixas por caixa-mãe de Biju (`CX_MAS`). Casos sem regra aprovada ou prova suficiente ficam pendentes.
- A auditoria vincula somente uma entrada real da contagem concluída, com movimento original único e integral. Entradas legadas sem prova e entradas divididas em vários movimentos ficam pendentes. O executor não gera movimento de estoque. Nenhuma auditoria financeira real foi disparada manualmente para teste.

A conferência de publicação e ativação está registrada. Os registros privados preservam as evidências de implantação e ativação, e o encerramento local inclui arquivar e conferir esses registros e verificar a remoção do worktree com as branches preservadas. O contrato em vigor está no [guia da auditoria de caixa](../engineering/flows/cash-audit.md).

A evolução do contrato inclui foto de sangria já liquidada quando a origem e o efeito existente podem ser conferidos. O envio volta ao dia original para revisão documental e conserva o lançamento. A ativação legada exige alguma regra aprovada. No modo por ocorrência, o destinatário informado só é confirmado por cadastro fiscal autoritativo ou aprovação exata da unidade.

## Histórico de 14/12/2026

Os checkpoints abaixo descrevem o estado observado antes da publicação e da ativação. O encerramento de 15/12/2026 prevalece sobre as pendências e próximos passos registrados aqui.

### Decisões e situação

O usuário definiu uma entrega em duas fases. A base local é `c7748a472`; não há rotina de auditoria configurada. O relato de um envio real sem classificação não foi confirmado por consulta à produção. As lacunas de OCR e enriquecimento foram identificadas no código, mas o usuário substituiu a proposta de revisão imediata pelo tratamento posterior.

### Fase 1 — publicação da captura da sangria

O operador seleciona a sangria e envia sua foto. O servidor revalida a origem e o acesso, guarda o original privado vinculado à sangria e localizável no Acervo e persiste separadamente o OCR para agilizar o tratamento. Falha ou ausência do OCR não perde a foto. UUID, hashes, autoria e vínculo documental impedem substituição silenciosa e duplicação no reenvio.

O aplicativo mostra recebimento e `awaiting_audit`; neste ramo não revisa nem confirma compra. `company_payment` permanece no fluxo atual. Esta entrega não cria despesa/compra/estoque nem altera contagem ou as regras atuais de classificação, aprovação e finalização de caixa. A pendência continua disponível ao tratamento manual do Financeiro. Não apresentar a futura auditoria como ativa.

Sequência: concluir backend e testes; Edna Moda adapta Android e sua fila; revisar; publicar pelo fluxo do projeto; validar a publicação e encerrar o worktree quando integrado. Publicação foi incluída no objetivo pelo usuário; Shuri prepara o commit e a integração local autorizados, e Nemo coordena push, CI e publicação.

### Fase 2 — configuração após a publicação da captura

O agente fará uma auditoria consolidada de todas as sangrias e fechamentos do recorte, em janelas consecutivas de quinze dias a partir de âncora configurada. Tratará campos, classificações e nomes; efetivará compras/despesas somente nos casos comprovados e encaminhará exceções para revisão. A auditoria também trabalhará a conferência necessária à realização do fechamento. A decisão posterior sobre cobertura inicial, unidades e horário está registrada abaixo; limites e ativação seguem o fluxo de configuração após entrega e revisão. A rotina não existe nesta entrega.

A entrada de insumos continua exclusivamente na contagem diária. O agente não cria entrada, lote, movimento ou retry de estoque. Ele apenas vincula entradas reais já concluídas, com prova de mesmo dia operacional da sangria, mesma unidade, identidade de produto e quantidade/unidade conciliáveis. Data isolada e delta do saldo não comprovam entrada. A primeira versão aceita somente linha de item com conversão exata e prova única 1:1; N:M e parcelas ficam pendentes. Reservas e checkpoints impedem reaproveitar a mesma entrada ou duplicar efeitos financeiros. Foto e auditoria posteriores não mudam o dia da origem.

Decisão de 14/12/2026: as guardas de fechamento permanecem; qualquer pendência impede a conclusão da janela. O executor da fase 2 é configurável e inicia desabilitado. O usuário confirmou início da cobertura em 01/12/2026; Nemo comunicou primeiro período de 01/12 a 15/12/2026, primeiro disparo em 16/12/2026 às 04h de Belém, repetição a cada quinze dias e todas as unidades habilitadas. `firstRunDate` é a data do disparo (16/12), não a data de início da cobertura. A ativação ainda depende da entrega, revisão e publicação coordenadas por Nemo; nenhuma configuração real foi gravada nesta etapa.

### Estado e evidências

Backend e Android da fase 1 implementados e validados em testes sintéticos/API, JVM, instrumentados e verificadores locais. Revisões independentes concluídas sem bloqueios materiais. APK oficial 0.3.58/code 63 preparado e assinado localmente, com atualização mínima 63; CI e publicação pendentes. WIP da fase 2 preservado privadamente, com manifesto SHA-256 verificado, e retirado do patch publicável. Nenhum dado financeiro real, serviço de IA real ou credencial foi usado nos testes. A rotina quinzenal continua inexistente e não configurada.

### Correções da revisão independente — 14/12/2026

O backend local da fase 2 passou a registrar avanço de descoberta por janela separadamente de dias financeiros pendentes. O limite de invocação preserva o índice da próxima sangria; backlog usa dia original e próxima tentativa com backoff. Reservas de visitas e modelos persistem por ciclo civil, janela e mês, com contadores que não reiniciam por PUT, revisão ou lease. Defaults: 1.000/1.500/3.000 visitas e 1.000/1.000/2.000 chamadas de modelo, respectivamente por ciclo/janela/mês; máximos: 3.000/3.000/6.000 visitas e 2.000/2.000/4.000 modelos. A janela esgotada conserva pendência e requer ajuste administrativo do teto para ser retomada. A compra já paga com rechecagem incerta dispõe de leitura e transição administrativa versionada, sem reversão financeira nem reutilização de claim histórico. A identidade fiscal usa CNPJ do emissor, modelo fiscal e protocolo comprovados, pois o contrato atual não expõe chave fiscal, série ou número verificados.

Os dois E2E da auditoria passaram em emulador demo. A descoberta do autor atual em `cashAuditConfigs.updatedBy` e dos autores históricos em `cashAuditConfigAuditLogs.actorId` passou em integração demo, com gravação pelo serviço, busca por UID e paginação do histórico no inventário. Antes do rollout falta a revisão independente dos pontos corrigidos. A data inicial e as unidades foram definidas, e a configuração e a ativação aguardam a publicação.

### Contratos para a UI — checkpoint local de 14/12/2026

Shuri acrescentou catálogo administrativo por natureza e unidade, produto por prefixo/cursor, origem exata por fechamento, PUT de regra com hash calculado no servidor e CAS, trilha imutável de revisão e DTO de decisão com origem, tratamento, BRL, referência manual e Acervo canônico sob a ACL existente. O formulário e E2E foram preparados; após a primeira execução dirigida, a associação dos selects e a filial PDV da unidade de teste foram corrigidas. Os dois E2E passaram após as correções da fixture. A revisão independente está pendente, e a configuração inicial já tem decisão operacional. Nenhum dado real foi alterado nem rotina ativada.

### Checkpoint de interface — 14/12/2026

O formulário web agora usa os catálogos reais para unidades, contas, centros, produtos paginados e sangrias comprovadas; salva regras com CAS e versão calculada no servidor. A ativação é decisão explícita do administrador na configuração persistida. O detalhe distingue original e tratamento, usa arquivo autenticado do Acervo e abre o fechamento com a sangria selecionada. Próxima etapa: Nemo executar o E2E dirigido no emulador `demo-`, corrigir falhas observadas e validar a descoberta pessoal live pendente antes de anunciar cobertura do histórico de atores. Nada foi ativado em produção.

### Interface da correção geral — candidata local de 15/12/2026

A política `documented_occurrence_v1` é oferecida como escolha explícita na configuração web. Ela permite habilitar a rotina sem regras aprovadas; quando houver regra exata, ela continua prioritária. A opção legada mantém sua exigência de regras. O detalhe mostra se a decisão veio de regra aprovada ou de documento/cadastros/contagem da ocorrência, e conserva pendência quando a prova falta. Essa opção não significa aprovação recorrente de fornecedor novo.

O Coala Go mantém a lista recente e oferece busca histórica por unidade/data apenas dentro de `history` recebido do servidor. A paginação pode ter página vazia com cursor. Seleção e envio conservam a data original da sangria, sem classificação ou entrada de insumo pelo operador. A captura tardia de 05/12 enviada em 20/12 deve reabrir o mesmo dia e vincular contagem 05/12; o efeito financeiro é único conforme as reservas/revalidações do backend. A verificação de UI, APK e E2E local é registrada no chamado; não equivale a ativação, piloto físico ou publicação.

A primeira rodada local de 15/12 preparou o APK assinado 0.3.60/code65 e verificou JVM/Compose no AVD e E2E web demo. Na revisão seguinte, a lacuna de ativação legada sem regra foi corrigida no schema e na persistência, com negativa pelo PUT e aprovação da conferência de Trinity. As etapas de publicação, opt-in por CAS e observação permanecem sob coordenação de Nemo.

### Integração com release concorrente — 15/12/2026

O release de contracheque 0.3.60/code65 chegou a `main` e `production` antes do merge desta correção. O instalador da auditoria/sangria foi recompilado com as fontes Android de ambos os trabalhos como 0.3.61/code66, preservando o certificado e mínimo63. Seu hash canônico local é `47700100e89053dddfcc7f7c4741b3a1ef8989e3ba5c565ef3140d3d380bec00`. Os testes dirigidos de payroll/histórico e a verificação de release passaram; CI do novo HEAD, promoção e ativação por CAS seguem com Nemo; serviços diretos genéricos ficam pendentes nesta entrega, sem bloquear a publicação das compras comprovadas e dos anexos tardios. Este ajuste de versão não ativa a auditoria nem prova classificação de ocorrência real.
