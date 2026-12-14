# Sangrias e auditoria quinzenal do caixa

## Decisões e situação — 14/12/2026

O usuário definiu uma entrega em duas fases. A base local é `c7748a472`; não há rotina de auditoria configurada. O relato de um envio real sem classificação não foi confirmado por consulta à produção. As lacunas de OCR e enriquecimento foram identificadas no código, mas o usuário substituiu a proposta de revisão imediata pelo tratamento posterior.

## Fase 1 — publicar a captura da sangria

O operador seleciona a sangria e envia sua foto. O servidor revalida a origem e o acesso, guarda o original privado vinculado à sangria e localizável no Acervo e persiste separadamente o OCR para agilizar o tratamento. Falha ou ausência do OCR não perde a foto. UUID, hashes, autoria e vínculo documental impedem substituição silenciosa e duplicação no reenvio.

O aplicativo mostra recebimento e `awaiting_audit`; neste ramo não revisa nem confirma compra. `company_payment` permanece no fluxo atual. Esta entrega não cria despesa/compra/estoque nem altera contagem ou as regras atuais de classificação, aprovação e finalização de caixa. A pendência continua disponível ao tratamento manual do Financeiro. Não apresentar a futura auditoria como ativa.

Sequência: concluir backend e testes; Edna Moda adapta Android e sua fila; revisar; publicar pelo fluxo do projeto; validar a publicação e encerrar o worktree quando integrado. Publicação foi incluída no objetivo pelo usuário; Shuri prepara o commit e a integração local autorizados, e Nemo coordena push, CI e publicação.

## Fase 2 — configurar depois da publicação da sangria

O agente fará uma auditoria consolidada de todas as sangrias e fechamentos do recorte, em janelas consecutivas de quinze dias a partir de âncora configurada. Tratará campos, classificações e nomes; efetivará compras/despesas somente nos casos comprovados e encaminhará exceções para revisão. A auditoria também trabalhará a conferência necessária à realização do fechamento. Escopo, unidades, âncora, limites de chamadas e configuração serão definidos depois da publicação da fase 1; a rotina não existe nesta entrega.

A entrada de insumos continua exclusivamente na contagem diária. O agente não cria entrada, lote, movimento ou retry de estoque. Ele apenas vincula entradas reais já concluídas, com prova de mesmo dia operacional da sangria, mesma unidade, identidade de produto e quantidade/unidade conciliáveis. Data isolada e delta do saldo não comprovam entrada. N:M ou parcelas somente quando demonstráveis; ambiguidades e divergências permanecem pendentes. Reservas e checkpoints deverão evitar reaproveitar a mesma entrada ou duplicar efeitos financeiros. Foto e auditoria posteriores não mudam o dia da origem.

Uma política futura de tratamento diferido precisa ser explícita; não pode relaxar globalmente a finalização nem reabrir ou reescrever aprovação, contagem e snapshot PDV. Não configurar ou ativar essa política na fase 1.

## Estado e evidências

Backend e Android da fase 1 implementados e validados em testes sintéticos/API, JVM, instrumentados e verificadores locais. Revisões independentes concluídas sem bloqueios materiais. APK oficial 0.3.58/code 63 preparado e assinado localmente, com atualização mínima 63; CI e publicação pendentes. WIP da fase 2 preservado privadamente, com manifesto SHA-256 verificado, e retirado do patch publicável. Nenhum dado financeiro real, serviço de IA real ou credencial foi usado nos testes. A rotina quinzenal continua inexistente e não configurada.
