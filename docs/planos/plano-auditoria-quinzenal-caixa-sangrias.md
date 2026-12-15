# Sangrias e auditoria quinzenal do caixa

## Decisões e situação — 14/12/2026

O usuário definiu uma entrega em duas fases. A base local é `c7748a472`; não há rotina de auditoria configurada. O relato de um envio real sem classificação não foi confirmado por consulta à produção. As lacunas de OCR e enriquecimento foram identificadas no código, mas o usuário substituiu a proposta de revisão imediata pelo tratamento posterior.

## Fase 1 — publicar a captura da sangria

O operador seleciona a sangria e envia sua foto. O servidor revalida a origem e o acesso, guarda o original privado vinculado à sangria e localizável no Acervo e persiste separadamente o OCR para agilizar o tratamento. Falha ou ausência do OCR não perde a foto. UUID, hashes, autoria e vínculo documental impedem substituição silenciosa e duplicação no reenvio.

O aplicativo mostra recebimento e `awaiting_audit`; neste ramo não revisa nem confirma compra. `company_payment` permanece no fluxo atual. Esta entrega não cria despesa/compra/estoque nem altera contagem ou as regras atuais de classificação, aprovação e finalização de caixa. A pendência continua disponível ao tratamento manual do Financeiro. Não apresentar a futura auditoria como ativa.

Sequência: concluir backend e testes; Edna Moda adapta Android e sua fila; revisar; publicar pelo fluxo do projeto; validar a publicação e encerrar o worktree quando integrado. Publicação foi incluída no objetivo pelo usuário; Shuri prepara o commit e a integração local autorizados, e Nemo coordena push, CI e publicação.

## Fase 2 — configurar depois da publicação da sangria

O agente fará uma auditoria consolidada de todas as sangrias e fechamentos do recorte, em janelas consecutivas de quinze dias a partir de âncora configurada. Tratará campos, classificações e nomes; efetivará compras/despesas somente nos casos comprovados e encaminhará exceções para revisão. A auditoria também trabalhará a conferência necessária à realização do fechamento. A decisão posterior sobre cobertura inicial, unidades e horário está registrada abaixo; limites e ativação seguem o fluxo de configuração após entrega e revisão. A rotina não existe nesta entrega.

A entrada de insumos continua exclusivamente na contagem diária. O agente não cria entrada, lote, movimento ou retry de estoque. Ele apenas vincula entradas reais já concluídas, com prova de mesmo dia operacional da sangria, mesma unidade, identidade de produto e quantidade/unidade conciliáveis. Data isolada e delta do saldo não comprovam entrada. A primeira versão aceita somente linha de item com conversão exata e prova única 1:1; N:M e parcelas ficam pendentes. Reservas e checkpoints impedem reaproveitar a mesma entrada ou duplicar efeitos financeiros. Foto e auditoria posteriores não mudam o dia da origem.

Decisão de 14/12/2026: as guardas de fechamento permanecem; qualquer pendência impede a conclusão da janela. O executor da fase 2 é configurável e inicia desabilitado. O usuário confirmou início da cobertura em 01/12/2026; Nemo comunicou primeiro período de 01/12 a 15/12/2026, primeiro disparo em 16/12/2026 às 04h de Belém, repetição a cada quinze dias e todas as unidades habilitadas. `firstRunDate` é a data do disparo (16/12), não a data de início da cobertura. A ativação ainda depende da entrega, revisão e publicação coordenadas por Nemo; nenhuma configuração real foi gravada nesta etapa.

## Estado e evidências

Backend e Android da fase 1 implementados e validados em testes sintéticos/API, JVM, instrumentados e verificadores locais. Revisões independentes concluídas sem bloqueios materiais. APK oficial 0.3.58/code 63 preparado e assinado localmente, com atualização mínima 63; CI e publicação pendentes. WIP da fase 2 preservado privadamente, com manifesto SHA-256 verificado, e retirado do patch publicável. Nenhum dado financeiro real, serviço de IA real ou credencial foi usado nos testes. A rotina quinzenal continua inexistente e não configurada.

### Correções da revisão independente — 14/12/2026

O backend local da fase 2 passou a registrar avanço de descoberta por janela separadamente de dias financeiros pendentes. O limite de invocação preserva o índice da próxima sangria; backlog usa dia original e próxima tentativa com backoff. Reservas de visitas e modelos persistem por ciclo civil, janela e mês, com contadores que não reiniciam por PUT, revisão ou lease. Defaults: 1.000/1.500/3.000 visitas e 1.000/1.000/2.000 chamadas de modelo, respectivamente por ciclo/janela/mês; máximos: 3.000/3.000/6.000 visitas e 2.000/2.000/4.000 modelos. A janela esgotada conserva pendência e requer ajuste administrativo do teto para ser retomada. A compra já paga com rechecagem incerta dispõe de leitura e transição administrativa versionada, sem reversão financeira nem reutilização de claim histórico. A identidade fiscal usa CNPJ do emissor, modelo fiscal e protocolo comprovados, pois o contrato atual não expõe chave fiscal, série ou número verificados.

Os dois E2E da auditoria passaram em emulador demo. A descoberta do autor atual em `cashAuditConfigs.updatedBy` e dos autores históricos em `cashAuditConfigAuditLogs.actorId` passou em integração demo, com gravação pelo serviço, busca por UID e paginação do histórico no inventário. Antes do rollout falta a revisão independente dos pontos corrigidos. A data inicial e as unidades foram definidas, e a configuração e a ativação aguardam a publicação.

### Contratos para a UI — checkpoint local de 14/12/2026

Shuri acrescentou catálogo administrativo por natureza e unidade, produto por prefixo/cursor, origem exata por fechamento, PUT de regra com hash calculado no servidor e CAS, trilha imutável de revisão e DTO de decisão com origem, tratamento, BRL, referência manual e Acervo canônico sob a ACL existente. O formulário e E2E foram preparados; após a primeira execução dirigida, a associação dos selects e a filial PDV da unidade de teste foram corrigidas. Os dois E2E passaram após as correções da fixture. A revisão independente está pendente, e a configuração inicial já tem decisão operacional. Nenhum dado real foi alterado nem rotina ativada.
# Checkpoint de interface — 14/12/2026

O formulário web agora usa os catálogos reais para unidades, contas, centros, produtos paginados e sangrias comprovadas; salva regras com CAS e versão calculada no servidor. A ativação é decisão explícita do administrador na configuração persistida. O detalhe distingue original e tratamento, usa arquivo autenticado do Acervo e abre o fechamento com a sangria selecionada. Próxima etapa: Nemo executar o E2E dirigido no emulador `demo-`, corrigir falhas observadas e validar a descoberta pessoal live pendente antes de anunciar cobertura do histórico de atores. Nada foi ativado em produção.
