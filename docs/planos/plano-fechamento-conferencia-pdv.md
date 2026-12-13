# Conferência diária da base de cupons e encerramento PDV

Situação: backend em implementação. Base validada `main` 7722807d. Decisões de 12/12/2026; etapa A publicada, etapa B autorizada, interface posterior com Edna. Este plano não autoriza execução de dados ou implantação pelo especialista.

## Estado e contrato

O job existente agenda 06h America/Belem e chama o backend com segredo, tendo D−1 como padrão. `syncCashClosure` coleta cupons/movimentos e usa o builder e a persistência transacional. A declaração e o esperado nativos são origens distintas dos cupons. `sourceHash` inclui outras origens e não prova quais cupons foram importados.

O primeiro confronto usa a base efetivamente persistida. Snapshot novo fica vinculado atomicamente à mesma projeção bruta usada no build, antes de qualquer merge com esperado nativo ou contagem humana. Registra versão de regra, importId/fingerprint, filial/dias coletados, contagens, hashes separados de identidades/valores de cupons e movimentos, agregados por operador/canal e cobertura por terminal/janela/código de conferência. Ausência de terminal é explícita. Não entram nomes, clientes, produtos, cartões, contagem humana nem valores nativos no fingerprint dos cupons.

O snapshot usa os documentos existentes de fechamento e linhas, sem nova coleção. Evidência por janela é uma projeção minimizada calculada na importação. Janela que não foi conhecida/coberta nessa coleta não é certificada retroativamente. Uma consulta atual produz observação candidata separada. A publicação do diagnóstico revalida importId/fingerprint e cobertura dentro de transação; coleta concorrente invalida o resultado anterior, sem vinculá-lo à base errada.

Legado não ganha IDs/hashes originais inventados. Reconstrói somente `line.pdvSales`, `grossCashCents/changeCents/supplyCents/withdrawalCents` e `closure.source`, rotulando agregados e cobertura incompleta. Exemplo: importado 80 + 40 = 120 versus oficial 132 continua divergente, mesmo que candidato atual 92 + 40 = 132 confira. Igualdade legada sem cobertura não certifica completude.

## Execução e limites

1. Implementar extração explícita de terminal no parser e projeção/deduplicação compartilhada entre snapshot e build.
2. Implementar comparação pura por filial + namespace PDV + operador + terminal + janela + código, rejeitando duplicatas conflitantes e evitando dupla atribuição em fronteiras/sobreposições.
3. Persistir snapshot junto do fechamento bruto; persistir diagnóstico informativo separadamente do hash financeiro, sem mudar contagem, aprovação, depósito ou flag de fonte após aprovação.
4. Reaproveitar autenticação/segredo do job, coletando conferências uma vez por filial/dia e compartilhando token/cache por execução. Coletar D−2 somente quando uma janela válida o exigir; não percorrer meses. Timeout, teto de unidades, cupons, movimentos, conferências, janelas e bytes documentados no guia e chamados.
5. Expor DTO autenticado do dia/operador para a ficha posterior, com origem importada/candidata/legada inequívocas e cobertura.
6. Rodar testes puros e integração demo dirigidos; revisar contratos/inventários e regenerar índices documentais. Quality CI será validação integral; Nemo conduz revisão, publicação e consultas reais.

Dinheiro bruto para o confronto: recebidos − troco + suprimentos − sangrias. Fundo não é deduzido deste confronto. Cada cupom e movimento contribui uma vez, conforme regras compartilhadas de cancelamento/estorno/canais. Limites inclusivos em janela exigem atribuição unívoca; ambiguidade produz evidência insuficiente.

## DTO e ausência

DTO apresenta recebido, troco, vendas em dinheiro, movimentos identificados, esperado/declarado brutos oficiais, fundo com classificação canônica e fingerprint, valores derivados sem fundo e contagem humana preservada. O declarado oficial tem somente total: 120 − 40 = 80 é dedução Coala explicitamente rotulada, não decomposição fornecida pelo PDV. O exemplo completo é oficial 132, declarado 120, fundo 40, derivados 92/80 e físico 81.

Estados informativos: confere, diverge, fonte ausente, evidência insuficiente. Falta de cobertura/terminal não vira zero. Resultado superado não substitui diagnóstico da base atual. Nenhum novo bloqueio financeiro ou polling de interface.

## Critérios de entrega e pendências

Testes: mesma coleta/snapshot atômico; base legada divergente versus candidato atual correto; meia-noite; múltiplos terminais/fronteiras; terminal ausente; cancelamento parcial; troco/movimento únicos; zero versus ausência; idempotência; concorrência; preservação de humanos/aprovados e hash financeiro.

Pendentes até evidência: custo final pelos limites implementados, execução de quality, revisão independente, rollout do backend e ficha de Edna. Os dois descritores de atores existentes permanecem `legacy_gap` até Nemo confirmar índice e consulta live. Nenhuma promessa de completude histórica, migração ou motivo upstream do cupom ausente.
