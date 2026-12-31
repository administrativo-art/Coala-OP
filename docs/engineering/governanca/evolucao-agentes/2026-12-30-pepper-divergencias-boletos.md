# Pepper e divergências em boletos recorrentes

- **ID** `2026-12-30-pepper-divergencias-boletos`
- **Estado** Em avaliação, em proposta local.
- **Origem** A Caixa sugeriu uma provisão para uma cobrança recorrente com dois componentes. A regra vigente excluiu o documento da rotina quando o valor divergiu. O solicitante pediu regra para análise, revisão no app e ajuste das provisões quando houver mudança recorrente confirmada.
- **Fonte candidata** [Catálogo de atuação na Caixa de Cobranças](../../../planos/plano-agente-diario-caixa.md#catálogo-proposto-de-atuação). Referência publicada em `76a3a9186d60231b3803e17dda7e8a3ce2c07f8e`. Escopo da agente agendada, backend financeiro e Coala Go.

## Comparação proposta

Usar as mesmas cobranças e respostas sintéticas na referência e na candidata em ambiente isolado. A referência exige valor exato e confiança alta para conciliar uma previsão. Na candidata, Pepper usa a divergência para decidir qual confirmação pedir. O backend valida a resposta, o documento e os limites da regra antes de executar as operações aprovadas.

| Caso sintético | Resultado esperado da candidata |
| --- | --- |
| Provisão com identidade forte e boleto com diferença, sem composição confirmada | Uma pendência de revisão e nenhuma ordem antes da resposta. |
| Resposta confirma que apenas o consumo da competência variou | Ajustar a ocorrência e preservar o cálculo futuro da série. |
| Reajuste fixo comprovado, com vigência aprovada | Mostrar e ajustar apenas o componente fixo das provisões futuras em aberto selecionadas, além do ajuste aprovado na ocorrência. |
| Documento ou regra mudou depois de aberta a pendência | Invalidar a confirmação desatualizada e pedir nova revisão. |
| Valor exato, duplicata ou repetição após falha parcial | Preservar o fluxo válido e a unicidade da ordem, com resultado verificado pelo backend. |

Vínculo incorreto, alteração sem decisão válida, modificação de lançamento fechado ou duplicação da ordem bloqueiam a incorporação. Documentar modelo e esforço efetivos, resultado de cada caso, revisão independente, integração e confirmação em nova execução. Reverter por versão da regra e retestar o fluxo de revisão se houver regressão em operação.
