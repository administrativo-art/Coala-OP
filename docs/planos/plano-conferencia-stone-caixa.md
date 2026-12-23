# Conferência Stone dos canais do caixa

> **Situação em 22/12/2026: Publicado com pendência.** Comprovar aplicação por unidade e período.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

Situação verificada em 12/12/2026: a revisão PDV × Stone conserva fatos e casos individuais, mas o fato PDV não conserva o operador. Linhas nativas de caixa distinguem PDV/Caixa/Financeiro; o físico não pode ser preenchido a partir do PDV. A entrega visual anterior permanece isolada e validada.

Decisão autorizada por usuário/TARS/Leia: crédito, débito e Pix podem receber conferência automática pela captura BRL bruta, antes de taxas, somente quando todo o canal do operador tem pares individuais únicos HIGH e soma igual ao valorpdv oficial. Dinheiro permanece humano. Humanos, pais/operadores aprovados, depósitos e aprovação não são alterados. A operação real autorizada a Nemo é Tirirical, novembro/2026, operadores abertos; a regra reutilizável usa autorização/unidade e não fixa essa ocorrência no código.

## Execução e contrato

1. Coleta fresca por dia reaproveita parser/matcher existentes. Mapa efêmero factId → `pdvlegal.usuariopdv` sai do mesmo raw de cupons que gerou os fatos; aliases conflitantes ou ausência impedem atribuição, nunca nome/valor.
2. Preview é somente leitura, inclusive da revisão. Reutilização exige fingerprint completo da coleta normalizada igual à revisão salva e CAS de revisão. Se mudou, devolver pendência de coleta da revisão pelo fluxo existente, sem misturar versões.
3. Fonte nativa é coletada uma vez por filial/dia. Preview mostra candidatos sem gravar. Apply recolhe e valida o mesmo preview e, em transação, revalida fonte/revisão/vínculo, humano e aprovação antes de gravar apenas operadores abertos elegíveis. Reutiliza núcleo nativo puro, sem resync genérico/auto-link de despesas.
4. Prova tipada embutida na linha: revisão/fingerprints, canal, namespace+operador, IDs de fatos/Stone, bruto, tempo e ator automático. Reenvio idêntico não escreve; origem alterada torna prova stale e retira somente contado automático, preservando evidência. PATCH humano não fabrica prova.
5. Testes puros, persistência e HTTP/emulador cobrem duplicidade, incompletude, atribuição, adversos, Pix completo/sem devolução, humanos/aprovados, CAS/idempotência e regressões do import nativo. Docs/inventários/segurança/custo entram na mesma entrega.

## Limites e pendências

Até500fatos por fonte,350linhas/50operadores por dia, um dia por chamada e sem polling/cron histórico. Pix segue leitor validado com teto501+cabeçalho. Rota tem timeout explícito de coleta; estimativa detalhada de API/Firestore/latência acompanha o registro. Nenhuma consulta real/commit/publicação por Shuri. B permanece pausado em outro worktree. Preview informa pendências; não declara captura como crédito bancário nem finaliza caixa. Revisão independente, CI final e execução operacional pertencem a Nemo.

## Interface e entrada monetária — 12/12/2026

Edna implementa identificação de origem Stone/humana/pendente e assunção manual explícita nas duas superfícies, com intent allowlisted reconhecido após confirmação do servidor. No E2E real local, a máscara preexistente tratou81como81centavos e201como201centavos; isso viola a instrução permanente de entrada natural do workspace. Nemo confirmou a correção imediata e delimitada do CentsInput usado no caixa/modal/depósitos, sem alterar servidor, cálculo financeiro ou CurrencyInput global. Editor mantém centavos inteiros no contrato, formata reais durante digitação, preserva cursor/seleção e aceita colagem/decimal/limpeza. Os testes Stone continuam exigindo8100/20100 com entrada natural, sem contornar por colagem. Um E2E monetário adicional cobre digitação sequencial, entrada semkeydown, edição de valor grande, colagem por evento DOM local e limpeza. Verificação dirigida concluída:5 testes UI e4 de edição monetária verdes; dois E2Es Stone e um E2E monetário verdes. Fonte congelada para revisão independente e CI; nenhuma execução real/commit/publicação por Edna.
