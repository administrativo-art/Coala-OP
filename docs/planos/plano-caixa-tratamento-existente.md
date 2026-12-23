# Reconhecimento de cobranças tratadas na Caixa Financeira

> **Situação em 22/12/2026: Publicado com pendência.** Conferir em produção os casos conhecidos.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

## Situação verificada em 03/12/2026

A ingestão disponibiliza anexos e links autorizados, tenta extração e cruza despesas e previsões. O vínculo da Caixa que confirma um documento exige que a despesa ainda não tenha pedido. A projeção histórica não alcança mensagens pendentes sem referência, e o pedido aberto diretamente a partir da despesa não possui uma mensagem de origem.

No censo operacional, quatro mensagens foram relacionadas a três boletos diretos já agendados. A igualdade do hash foi conferida nos PDFs arquivados. Pedidos, despesas e comprovantes permanecem nos fluxos de origem.

## Decisões de 03/12/2026

- A análise com identidade documental ativa reconhece um pedido direto pelo SHA-256 do PDF canônico confirmado. A transação verifica despesa, parcela, pedido vigente e dados do documento. Baixa e confere os bytes das gerações correntes do PDF recebido e do canônico. PDFs com bytes diferentes seguem para análise e revisão documental, mesmo quando a extração identifica a mesma linha. Divergência, operação documental concorrente ou ambiguidade mantém a mensagem em revisão.
- Pedido com agendamento confirmado encerra a pendência documental e arquiva a mensagem. Aprovação pendente permanece visível. Liquidação exige reciprocidade entre pedido pago, baixa da despesa ou parcela, débito esperado e extrato. Falha e divergência reabrem a pendência. Substituição exige cadeia recíproca até o pedido vigente. Pedidos da própria Caixa atualizam também lembretes já associados ao alvo exato.
- Identificar lembrete manual ou automático registra apenas a Caixa. A resolução manual preserva alvo e parcela previamente confirmados.
- Para mensagens anteriores à preparação, o operador pode conferir e confirmar cada ID pela mesma rota de vínculo, usando SHA-256 e os IDs exatos da despesa e do pedido. Nenhuma varredura histórica periódica é necessária.

## Ordem de execução e pendências

1. Verificar reconhecimento com PDF sintético, duplicatas, concorrência, escopo e estados bancários em emulador.
2. Fazer revisão independente do diff e dos limites de consulta. Aplicar índices antes de ativar o código após autorização de publicação.
3. Após publicação verificada, conferir em prévia os IDs conhecidos. Confirmar apenas o resultado correspondente e reler a mensagem arquivada. A operação em produção depende da versão publicada e do escopo autorizado pelo programador.

A exceção histórica para a própria Caixa exige baixa integral por extrato de ID recíproco, alvo já confirmado, ausência de identificador do Inter e ausência de débito esperado. Qualquer débito esperado presente continua sujeito à validação.

A extração, o tratamento de links e a fronteira bancária estão no [guia da Caixa Financeira](../engineering/flows/financial-inbox.md). Registros do extrato só comprovam uma baixa pelos vínculos recíprocos existentes. Este trabalho não procura transações legadas por atributos nem cria vínculos de extrato.
