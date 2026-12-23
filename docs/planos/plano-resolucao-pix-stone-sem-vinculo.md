# Resolver Pix aprovado na Stone sem vínculo com venda PDV

> **Situação em 22/12/2026: Publicado com pendência.** Publicado. Confirmar a aplicação no caso autorizado.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

## Decisão de 17/11/2026

O administrador pode resolver o caso com justificativa quando a Stone confirmou um Pix e não há cupom PDV comprovado. A resolução preserva o valor da captura de origem e registra a ausência de vínculo. O status próprio não entra nas conferências automáticas e a ação não lança receita, pagamento ou cupom.

O caso inicial foi investigado no Tirirical. O cupom mais próximo por horário e valor registra pagamento em dinheiro e não contém identificador compartilhado. A verificação de devoluções pelo E2E exato cobriu do pagamento ao corte publicado.

## Etapas e critérios

1. Aceitar somente o Pix individual aprovado, sem par e sem identificador compartilhado no recorte. Revalidar revisão, escopo, arquivo diário e cobertura de devoluções.
2. Registrar a decisão e seu responsável na mesma transação que atualiza revisão, snapshot e agenda de reavaliação. Repetição idêntica da ação não cria revisão.
3. Oferecer justificativa e confirmação no painel do caso. Mostrar resumo e filtro próprios no dia. A resolução fecha o dia quando não restam outras pendências ou apontamentos.
4. Reavaliar no robô já existente. Um vínculo novo, perda de cobertura ou devolução retira a decisão atual e preserva a auditoria. Um corte mais recente, com a mesma evidência material, mantém a decisão sem nova escrita de revisão.
5. Validar em emulador, publicar e conferir o rollout. Aplicar a resolução apenas no caso autorizado em produção, com prévia, guarda de revisão e cópia privada.
