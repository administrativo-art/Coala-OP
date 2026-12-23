# Pix agendado e identidade de PF eventual sem CPF

> **Situação em 22/12/2026: Finalizado.** Publicado.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

## Situação verificada em 14/12/2026

O transporte Inter já aceita `scheduledFor` e envia `dataPagamento`, mas o preparo `expense_supplier_pix` e a CLI não o recebiam. Cadastro, resolver, despesa e atualização bancária exigiam CPF/CNPJ. Assim, aceitar apenas nome e chave Pix em um campo existente deixaria a baixa sem identidade coerente. O extrato histórico associa somente por CPF/CNPJ completo e permanece fechado para o novo modo.

## Decisões de 14/12/2026

- O operador declara expressamente nome e chave Pix de uma entidade PF ativa em `main.entities/{id}`, com workspace explícito e documento realmente ausente. Não se cria empregado/candidato nem equivalência por nome, e-mail ou telefone. A declaração não verifica titularidade bancária.
- O perfil protegido usa `identityKind=operator_declared_person`, `purpose=occasional_work`, ator, data e fingerprint da declaração. Aceita somente chave explícita `phone`, `email` ASCII ou `random`; a chave permanece criptografada. O modo documental conserva CPF/CNPJ e as demais origens.
- Claim `supplierPaymentDestinationClaims/{sha256(workspace:tipo:chaveCanonica)}` impede gravação concorrente do mesmo destino por outra entidade. Todos os writers ativos de telefone, e-mail e chave aleatória participam. Claim antigo permanece como reserva conservadora após alteração/remoção do perfil. A busca legada é limitada por máscaras de sufixo (telefone/aleatória) ou por até quatro prefixos de máscara de e-mail; bucket saturado bloqueia revisão.
- A despesa declarada precisa ser criada pelo CLI manual como efetiva, única e classificada, com referência `main.entities`, declaração e destino congelados. O pedido Pix usa o mesmo modo explícito e somente essa despesa, sem forecast, compra fiscal, RH, boleto, Inbox, parcela ou recebedor diferente.
- A proveniência é comprovada pela reserva server-only `expenseCliBusinessClaims`, que vincula ID, criação e fingerprint canônico da origem/classificação. O rateio canônico atualiza a reserva na mesma transação; regras do banco negam criação, conversão e edição do novo modo pelo SDK. Campos documentais brutos preenchidos, inclusive aliases inválidos, não equivalem a ausência. A listagem financeira confere workspace explícito do usuário e do novo perfil antes de expor seus metadados.
- `scheduledFor` é opcional para fluxos documentais legados imediatos. Para o modo declarado é obrigatório e civil válido, presente ou futuro no preparo e imediatamente antes do banco. Repetição exige a mesma data; substituição de pedido datado exige data nova explícita. A data vai ao `dataPagamento` do transporte.
- A baixa do declarado confere pedido, valor, IDs bancários exatos, vínculo e snapshots congelados. CPF do banco não preenche a entidade nem vira verificação de titularidade. Recuperação histórica por extrato continua inelegível sem `documentHash`.

## Ordem e evidência

1. Cadastro e perfil protegido, claims, inventário pessoal e regras server.
2. Despesa manual, preparo/agendamento, autorização, envio e baixa.
3. Testes dirigidos de contrato, E2E API com emulador demo e transporte simulado; regressão documental PF/PJ/parcelas.
4. Revisões independentes de qualidade e segurança, checks obrigatórios de CI e publicação autorizada pelo coordenador.

O registro privado em `.ai-work/development-technology/20261214-pix-agendamento-identidade/record.md` conserva comandos, resultados e limitações. Nenhuma operação financeira real pertence aos testes locais.

## Pendências antes da publicação

Concluir E2E, revisão independente, checks de CI e conferência de rollout. Uma máscara legada fora dos formatos documentados ou um bucket de 21 candidatos bloqueia a gravação para revisão específica, sem varredura histórica.
