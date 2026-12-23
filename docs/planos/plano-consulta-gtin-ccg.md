# Integração CCG encerrada

> **Situação em 22/12/2026: Finalizado.** Retirada publicada.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

## Decisão — 15/12/2026

Usuário solicitou retirar a integração oficial CCG. Plano encerrado quanto à
consulta: não há pendência de ativar, investigar ou consultar CCG nesta versão.
Rotas, módulos exclusivos, comandos, WSDL e quatro configurações runtime foram
retirados. A efetivação no ambiente depende da publicação e conferência por Nemo.

Status do assinador REP-P, certificado gerido e funções de ponto permanecem.
Não remover segredo, alterar permissões ou modificar dados fiscais/de estoque.
GS1/barcode legado, cadastros e C-3PO não dependem da integração retirada.
Histórico privado permanece arquivado, sem virar instrução operacional.

O [registro da retirada](../engineering/ccg-gtin.md) delimita o resultado.
Verificações e manifesto do chamado ficam privadamente em
`.ai-work/development-technology/remove-ccg-integration-20261215/implementation-record.md`.
Revisão independente, CI e rollout são coordenados por Nemo; nenhum comando CCG
ativo ou consulta real integra esta etapa de implementação local.
