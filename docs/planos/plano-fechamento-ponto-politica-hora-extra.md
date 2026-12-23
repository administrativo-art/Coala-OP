# Plano — Fechamento do ponto por organização e política de hora extra completa

> **Situação em 22/12/2026: Publicado com pendência.** Noturno desligado, participação restrita, dúvidas jurídicas do banco. Caíram o bloqueio do Doc Brown na equipe multirregional e o "não publicado". Superado: conversa de 48h passou a 12h. Conflito em aberto: assinatura para fechar.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

**Estado:** decisões do programador em 25/11/2026. Base do cálculo implementada em `feat/ponto-politica-tolerancias` (sobre o PR #988), sem commit: ver seção 7. Muda cálculo de ponto, banco e folha: exige parecer de Doc Brown antes do commit das partes de cálculo (AGENTS.md). Telas aprovadas no canvas [Fechamento do ponto — telas](https://claude.ai/artifact/Q1qqEAFRYToLMmwuBiKM32). Relacionados: [Turno de cobertura](plano-turno-de-cobertura.md), [Revisão antecipada das batidas](plano-revisao-antecipada-ponto.md), [Falta automática](plano-falta-automatica.md), [Jornada e fechamento](plano-jornada-fechamento-rh.md).

## 1. Problema

A tela atual de fechamento (`src/features/dp/time-adjustments/closure-section.tsx`) tem duas trilhas que não batem (competência com 4 etapas, pessoa com outras 4), três sentidos de "pendência" (pedido sem decisão trava e aparece; dia com problema não trava; alerta grave trava, mas só aparece depois do clique em fechar), escopo que muda de etapa para etapa (organização, todas, versão) e a sequência pós-fechamento escondida no card individual e na página de Prestadores. "Declarado" e "ok" significam só "sem pedido aberto"; em novembro, cada pessoa tem ~18 faltas automáticas e mesmo assim aparece em dia.

A política de hora extra cobre só faixas, limites e banco. Tolerâncias ficam na jornada (`toleranceMinutes`), aplicadas igualmente à entrada, à saída e ao intervalo. Intervalo suprimido, interjornada e hora noturna não são calculados.

## 2. Situação atual verificada (leitura de produção, 25/11/2026)

- **Política:** uma publicada, "CCT \| 2026 - São Luís/MA" v1 (CCT Comerciários 2026/2027), desde 13/10/2026, escopo organização Regional 1 \| São Luís (Quiosque João Paulo, Quiosque Shopping do Automóvel, Quiosque Tirirical, Centro de distribuição - Matriz). Faixas: `HE1 - 50%` (dia útil, folha, **pede aprovação**), `HE2.1 - 100%` (feriado, folha), `HE2.1.2 - 100%` (domingo, folha). Sem faixa de folga nem de fora da escala. Sem limite diário ou semanal. Banco ligado, negativo sem limite, crédito vence em 180 dias com destino revisão, sem ciclo. Cobertura externa: unidade de origem. O campo `startsAfterMinutes` gravado nas faixas é legado e é apagado na normalização (`time-config/schemas.ts:185`): não há escalonamento por horas.
- **Jornadas:** "44h \| 7h20" v2, 01/10 a 30/11/2026, Regional 1 (cargo e funções do quiosque), **sem `toleranceMinutes`** (0 min). "40h \| 8h", empresa toda, desde 01/12/2026, tolerância 5 min, intervalo 60 min. "44h" v1 arquivada.
- **Tolerância no código:** `day-model.ts` (desvio, `short_break`/`long_break` com a mesma tolerância, saldo), `day-summary.ts`, `own-month.server.ts`, `time-bank/core.ts` (limitada a 10), `lib/dp-shift-reference.ts`. Na branch `feat/ponto-cobertura-revisao` (sem commit), o intervalo não tem tolerância nenhuma — decisão a ser substituída por este plano (seção 4.3).
- **Fechamento:** por competência inteira (`closure.server.ts`): uma versão, manifesto, trava `repP_competenceFences` com a publicação de escala. A apuração roda em lote depois do fechamento e registra falha individual sem impedir o fechamento (`time-bank/service.server.ts`, `payroll-readiness.ts`).

## 3. Decisões

### 3.1 Fluxo do fechamento (7 etapas)

| # | Etapa | De quem | Avança com |
| --- | --- | --- | --- |
| 1 | Saneamento | pessoa | "Marcar mês conferido" (sem pedido em análise, alerta grave sem liberação nem falta a decidir) |
| 2 | Banco e extras (revisão) | pessoa | "Confirmar banco e extras" (registra a aprovação das extras em nome do operador, com a versão da política) |
| 3 | Fechar organização | grupo | "Fechar <mês> da <organização>"; congela a versão **e calcula a apuração oficial** |
| 4 | Contador | pessoa | "Liberar ao contador" (por pessoa ou lote) |
| 5 | Retorno do contador | pessoa | "Registrar conferência" (contracheque × eventos entregues) |
| 6 | Assinatura | pessoa | "Enviar para assinatura" (espelho + contracheque, Autentique, 24h) |
| 7 | Fechamento geral | grupo | "Concluir fechamento geral" (todos assinaram) |

- **Fechamento por organização:** cada organização tem saneamento, versão, reabertura e assinaturas próprios. Ao clicar no mês abre o modal de escolha: "Continuar" (em andamento), "Iniciar outro fechamento" e "Fechadas neste mês". "Sem unidade financeira" aparece com aviso de cadastro a corrigir.
- **Sem tela intermediária:** ao abrir a organização no mês, abre a primeira pessoa com algo a tratar.
- **Barra preta** é a única lista de pessoas, agrupada pela etapa em que cada uma está, com contadores P (pedidos), A (alertas), F (faltas); "conferido" só com tudo zerado. O nome da organização no topo da barra é o botão "Trocar". Faixa superior com as 7 etapas e a contagem de pessoas em cada uma.
- **Pessoa:** abre na própria etapa; anteriores em consulta; seguintes com cadeado e o motivo.
- **Gravidade fica como hoje:** grave trava e pode ser liberado com justificativa do RH; leve não trava.
- **Apuração dentro do fechamento (ex-etapa 4):** a prévia das etapas 1–2 e a apuração oficial usam o mesmo cálculo. Se a política mudar depois da conferência de alguém, o fechamento recusa e pede revisar a etapa 2 dessa pessoa. Se o cálculo falhar para alguém, a organização não fecha e o motivo aparece na conferência da etapa 3.

### 3.2 Etapa 1 — registro do mês e modal do dia

- Tela da pessoa: cabeçalho com anterior/próxima, 6 indicadores clicáveis (sem ocorrência, alertas graves, faltas automáticas, pedido em análise, aviso, ausência aprovada), cards recolhíveis "Mês em um olhar" e "Horas do mês (prévia)", tabela dos dias com ação do DP, rodapé "Pedir a X que regularize" e "Marcar mês conferido".
- **Modal do dia** (base: `closure-focus-mode.tsx`): evidências à esquerda (resumo, linha do dia, batidas, "para onde vai"), decisão à direita, fila dos dias no topo. Ações por tipo: falta automática (descontar, não descontar com motivo, pedir justificativa — **"não descontar" é decisão nova**), grave (pedir regularização; liberar com motivo e justificativa, recolhido), pedido de ajuste (aprovar/recusar), ausência (aprovar/pedir correção/recusar, regras do tipo), aviso (conferir com motivo).
- **A faixa da hora extra de cada dia é definida no modal** (bloco "Hora extra do dia": sugestão da política, faixa ou banco, horas, dividir em partes). Inclui o trabalho em folga sem faixa.
- **Card "Intervalo do dia"** quando houver: previsto, feito, falta na saída e na volta, tolerância, suprimido e "vai para a folha: HEI".
- O DP nunca grava batida nem pedido em nome do colaborador.

### 3.3 Etapa 2 — banco e extras (revisão)

- Política aplicada recolhível (nome, versão, "vale para", faixas, tolerâncias, limites, banco).
- Divisão das horas por faixa: apurado, pagar na folha, banco, sem destino. Linhas HE1, HE2.1, HE2.1.2, **HEI**, interjornada, noturno, sem faixa, débito, falta.
- Tabela única de lançamentos com "Definida em" (etapa 1 · quem · data / pela política / pela jornada / automático / ajustada aqui) e "Ajustar" (editor inline, total fixo, motivo obrigatório, "Voltar ao da etapa 1").
- As extras entram aprovadas; o confirmar da etapa registra a aprovação.

### 3.4 Etapa 3 — fechar a organização

Conferência antes do clique (mesmas checagens do servidor, mais a apuração): todas as pessoas com etapa 2 confirmada; nenhum pedido sem decisão; nenhum dia devolvido sem resposta; graves liberados; faltas automáticas reconciliadas com a escala; nenhuma publicação de escala em andamento; apuração calculada sem erro. Aviso não bloqueante: pessoas sem e-mail (travam a etapa 6). Tabela do que será congelado por pessoa e totais. Reabrir com motivo cria nova versão.

### 3.5 Política de hora extra completa

Toda política nova nasce de um **modelo padrão legal**; o operador ajusta conforme CCT ou acordo individual. Cada campo guarda a **origem** (`law`, `cct`, `individual_agreement`, `internal`) e a referência (cláusula). O sistema **não salva** valor pior que o mínimo legal sem justificativa jurídica registrada.

| Seção | Padrão legal |
| --- | --- |
| Faixas: dia útil | 50% (CF art. 7º XVI) |
| Faixas: domingo e folga sem compensação | 100% (Lei 605/49; Súmula 146 TST) |
| Faixas: feriado sem compensação | 100% |
| Faixas: fora da escala | revisão do DP |
| Limite de extra | 2h/dia (art. 59) |
| **Tolerância de entrada e saída** | 5 min por marcação, 10 min no dia (art. 58 §1º) |
| **Tolerância do intervalo** (total: saída + volta) | 15 min → 1; 30 min → 2; 60 min → 5 (60 min: TST Tema 14; 15 e 30: regra interna proporcional) |
| **Intervalo intrajornada suprimido** | código `HEI - 50%`, hora normal + 50%, indenizatória (art. 71 §4º), folha, nunca banco; acima da tolerância paga **todo** o tempo suprimido, automático |
| **Interjornada** | 11h entre jornadas (art. 66); horas faltantes pagas como extra 50% (OJ 355 SDI-1) |
| **Hora noturna** | 22h–5h, adicional 20%, hora reduzida de 52min30s (art. 73), cumulativo com a extra |
| Banco de horas | tipo de acordo: individual escrito (até 6 meses), CCT (até 1 ano), tácito (no mês) (art. 59 §§2º, 5º, 6º); validade, destino do vencido, ciclo, limites |
| Tratamento do intervalo | 1ª ocorrência no mês: orientação; a partir da 2ª: sugerir advertência; após advertência: sugerir avaliação de suspensão (só sugestão; decisão do DP) |

Sobreaviso e prontidão ficam fora até haver uso.

### 3.6 Tolerâncias saem da jornada

- A jornada fica com horários, carga e tamanho do intervalo. As tolerâncias passam a ser lidas **da política vigente no dia**.
- Dia sem política vigente: usa o `toleranceMinutes` da jornada (compatibilidade). Versões fechadas não são recalculadas.
- O editor da jornada deixa de exibir o campo; mostra "Tolerância: definida na política · <nome>". Publicar jornada com tolerância divergente da política da organização gera aviso.

## 4. Migração (decidida em 25/11/2026)

1. **Outubro e novembro:** nova versão da política, substituindo a v1 com a mesma data inicial (13/10/2026) e validade até 30/11/2026, com **somente** a tolerância de entrada e saída de **5 min por marcação**. Muda as prévias de out/nov (nenhum mês fechado). Dias 01–12/10 não têm política: seguem a jornada 44h (0 min) — confirmar com o programador se aceita.
2. **A partir de 01/12/2026:** nova versão com tudo da seção 3.5: limite de 10 min no dia, tolerância do intervalo, HEI, interjornada, noturno, tipo de acordo do banco, origens. Faixas atuais mantidas (HE1 com aprovação, HE2.1, HE2.1.2).
3. A jornada 40h (5 min) passa a ler da política sem mudança de entrada/saída; mudam o limite diário e o intervalo (15 min deixa de aceitar 5 min de tolerância: passa a 1).
4. Substitui, na branch `feat/ponto-cobertura-revisao`, a regra "sem tolerância no intervalo" (`day-model.ts`: `counted < expectedBreak`).

## 5. Implementação (ordem)

1. **Tipos e esquema da política** (`src/types/index.ts`, `time-config/schemas.ts`, `service.server.ts`, `OVERTIME_FIELDS`): seções novas, origem por campo, modelo padrão, travas do mínimo legal. Editor da política com as seções e o modelo.
2. **Resolução de tolerância** pela política vigente com fallback na jornada; remover do editor da jornada. Pontos: `day-model.ts`, `day-summary.ts`, `own-month.server.ts`, `time-bank/core.ts`, `dp-shift-reference.ts` e `TimeRules.kt` (Coala Go). Coordenar com o contrato central do dia (plano de cobertura, etapa 2a).
3. **Cálculo novo:** HEI (nova natureza/razão de linha, folha indenizatória), limite diário de 10 min, interjornada, noturno. Prévia e apuração usam o mesmo cálculo.
4. **Migração de dados** (seção 4) por script com ensaio e cópia de segurança, rodado pelo programador.
5. **Fechamento por organização no servidor:** registro por competência + organização, versão, manifesto, reabertura, trava com a publicação de escala por organização, AEJ só quando todas as organizações do estabelecimento fecharem, apuração dentro do fechamento.
6. **Decisões do DP persistidas:** conferência do mês por pessoa, faixa da extra por dia (partes, motivo, quem, quando), "não descontar" falta, aprovação das extras no confirmar da etapa 2.
7. **Telas:** modal de organização, etapa 1 (registro + modal), etapa 2, etapa 3, barra e faixa de etapas; etapas 4–7 reaproveitando `closing-package-card`, `payslip-reconciliation-panel` e Prestadores.
8. Testes de unidade do cálculo (tolerâncias, HEI, interjornada, noturno, migração) e E2E do fluxo.

## 6. Pendências

- **Parecer de Doc Brown:** modelo padrão legal; tolerância de 1 e 2 min nos intervalos de 15 e 30 min (o mais conservador é pagar qualquer minuto); Tema 14 ser anterior à Reforma; supressão por iniciativa do colaborador; escala disciplinar.
- Faixa de folga ausente na CCT atual (hoje cai em revisão).
- "Não descontar" falta automática: confirmar efeito na folha.
- Faixa livre ou restrita ao tipo do dia no editor da extra.
- Confirmação ao fechar (digitar nome?) e cancelamento na Autentique ao reabrir.
- Dias 01–12/10 sem política.

## 7. Execução (25/11/2026)

**Feito:** campos `tolerances` e `intrajornada` na política com origem, modelo padrão e tetos (`time-config/policy-rules.ts`, `schemas.ts`); tolerâncias lidas da política no banco e no Registro de ponto, com a jornada como reserva; linha `payroll_indemnity` da intrajornada; `time-bank-v4`; rótulos na web; editor preserva os campos. As regras só valem em política que tenha os campos.

**Falta antes de ativar uma política com os campos:** parecer de Doc Brown; entrega ao contador, AEJ e conferência do contracheque com a parcela indenizatória; rótulo no Coala Go; editor com os campos novos e o modelo padrão.

**Falta do plano:** limite diário de extra de 2h no modelo, interjornada, hora noturna, tipo de acordo do banco, origem nas demais seções, retirar a tolerância do editor da jornada (passos 1–3 parciais); migração (passo 4); passos 5 a 8.

**Bloqueio da migração (verificado no código):** a publicação exige que a nova versão comece **depois** da anterior (`time-config/service.server.ts`, `DP_TIME_SUCCESSOR_VALIDITY_INVALID`). Não há como publicar uma v2 a partir de 13/10, como previsto na seção 4.1. A decidir: nova versão a partir de outra data (em outubro os dias anteriores ficam na v1) ou correção autorizada da v1 publicada.

**Regra assumida, a confirmar:** intervalo previsto diferente de 15, 30 e 60 min usa a proporção do valor de 60 min, arredondada para baixo.

**Verificação (25/11):** typecheck ok; unidade 3709/3710 (a falha é a classe `border-ds-info-border` em dois arquivos do PR #988); integração 131/138 no primeiro lote, com as mesmas 7 falhas da base (o segundo lote não roda quando o primeiro falha, na base também); fechamento do ponto 4/4. `check:security-contracts` para numa exceção vencida em 24/11, em arquivo não alterado aqui. Produção (somente leitura): nenhuma coleção de fechamento ou de apuração do banco, então `time-bank-v4` não invalida nada.

**Pendências antes do commit:**
- Parecer de Doc Brown. Incluir: dia sem nenhuma pausa (supressão total) hoje não gera a parcela; AEJ ignora `payroll_indemnity` sem avisar (o portal do contador recusa).
- `check-person-source-registration` pede classificar `dp_unitGroups` e `dp_overtimePolicies` (a política pode citar colaboradores em `applicability.collaboratorIds`): decisão de classificação em aberto.
- Rebase sobre o PR #988, que ganhou o commit `5c16c563`; avaliar se o contrato central do dia (`DAY_ALGORITHM_VERSION`) precisa de nova versão.
- Versão de outubro e novembro, quando a data for resolvida: proposta de leitura da decisão: 5 min por marcação, **5 no dia**, intervalo 0/0/0 e sem intrajornada. Confirmar o limite do dia.

**Custo de leitura:** por mês lido e por pessoa, 1 consulta a `dp_overtimePolicies` (hoje 1 documento publicado; limite 500) e, só quando houver política com tolerâncias, até 3 documentos (usuário, unidade, grupo). Vale também para a checagem de alertas do fechamento, que lê o mês de cada pessoa.

**Abstração nova:** `policy-tolerance.server.ts` concentra o alvo de aplicabilidade antes escrito dentro do serviço do banco, que passou a usá-lo; não havia resolvedor reutilizável fora dele sem import circular.

### 26/11/2026

- Decisão do programador: os valores em aberto (outubro e novembro, limite do dia, intervalos) são configurados por ele no editor, que passou a editar tolerâncias, intrajornada e origem. Política nova nasce com o modelo legal.
- Modelo: trabalho em folga nasce em **revisão**. A lei garante 100% só no descanso semanal remunerado; a outra folga do 5x2 depende da CCT (corrige a tabela da seção 3.5, para conferência do Doc Brown).
- AEJ passa a recusar período com a parcela indenizatória.
- Limite conhecido: a menor data de uma nova versão continua sendo o dia seguinte ao início da anterior (hoje, 14/10/2026).

### Revisão de ponto (26/11/2026)

Substituto do Doc Brown (o perfil não estava disponível como agente): **não conforme, commit bloqueado**. Veredito completo no registro do chamado.
**Não conforme: commit bloqueado** por (1) recusa do AEJ: o registro 07 do leiaute 002 não tem tipo para a parcela e a supressão já aparece nas marcações; tirar o bloqueio, mantê-lo só na entrega ao contador; (2) editor ligar tolerâncias e intrajornada por padrão em política nova: nascer desligado ou o servidor recusar publicar com `intrajornada` até resolver a ativação.

**Bloqueia ativação:** prévia ≠ oficial (cobertura, turno noturno, dia manual provável, cobertura com referência ≤ turno, rótulos e Coala Go); linha de intrajornada em dia mandado para revisão; intervalo exigido não segue o art. 71 por horas trabalhadas (até 4h; acima de 6h em turno de 15 min); pausas fracionadas somadas; sem limite de habitualidade; tolerância abaixo de 5/10 aplicada ao desconto (art. 58 §1º); dia sem pausa; contador e contracheque sem a parcela.

**Retroativo out/nov:** tolerância só no débito, ou decisão jurídica (art. 468). A proposta de "5 no dia" mantém desconto indevido.

**Decisão jurídica necessária:** tolerância no intervalo (15/30/60), dia sem pausa, fracionamento, retroativo, folga no 6x1, texto da CCT. Substitui a pendência (b) de 20/10. Súmulas e a redação integral do Tema 14 não conferidas.

O coordenador ainda não conferiu os achados no código, e nenhuma correção foi aplicada.

### Correções aprovadas (26/11/2026)

O programador aprovou: tirar o bloqueio do AEJ; modelo nasce com tolerâncias e intrajornada **desligadas** (substitui "vem tudo preenchido e ativo"); prévia e apuração com as mesmas funções; intervalo exigido pela duração trabalhada; não pagar em dia em conferência; mínimo 5/10 sempre aplicado ao desconto quando a política define tolerâncias; dia sem pausa e pausas divididas vão ao DP e travam o fechamento. Escolhas conservadoras do implementador, também para o DP e a confirmar: turno de até 6h estendido, intervalo de 30–59 min, turno manual e noturno. Estas correções ainda não passaram por nova revisão.

**Reconferência (26/11/2026):** o substituto do Doc Brown retirou o bloqueio do commit (só leitura). **Antes de ativar uma política com os campos:** avaliar o intervalo em folga e fora da escala; criar a ação do DP para decidir o intervalo (hoje um dia a conferir trava a pessoa na apuração e na entrega ao contador); levar a parcela ao contador e à conferência do contracheque; Coala Go; parecer jurídico (Tema 14 após a Reforma e em 15/30 min, limite de 6h+10min, fracionamento, habitualidade, outubro e novembro, folga no 6x1). Menores: `BREAK_REVIEW` transitório no dia em curso e selo de tolerância na cobertura.

### Preparação local após #991/#992 (26/11/2026)

Integração de `main` em `8d03b96ff51e24cd75c934b0cbaac8a165245d58` preparada com merge sem commit no worktree existente `Coala-OP-politica-tolerancias`. Os commits `c474df6d`, `ec432791` e `69b5dab0` e a base herdada do #988 foram preservados. A autorização desta retomada cobre somente atualização local e verificações: nenhum novo commit, push, PR, publicação ou ativação.

Tipos, contratos de segurança, inventários gerados e fechamento no emulador foram conferidos. As falhas de unidade encontradas foram tratadas com correção do token de borda inexistente e atualização da versão da apuração fictícia no teste do portal; o teste de socket passou fora do sandbox. Evidências e resultados completos estão no registro local do chamado.

Continuam pendentes as decisões de DP/jurídico e os requisitos de ativação acima, além da classificação pessoal de `dp_unitGroups` e `dp_overtimePolicies`; essa checagem ainda reprova. A referência de telas `https://claude.ai/artifact/Q1qqEAFRYToLMmwuBiKM32` não abriu pela ferramenta de leitura, portanto sua versão mais recente não foi validada. Nenhuma dessas pendências foi tratada como aprovada nesta preparação.


### Continuação e proteção do rollout (26/11/2026)

O programador autorizou continuar e aprovou a classificação pessoal das configurações. Conferência dos produtores: as referências de responsáveis estão em `dp_unitGroups` e `dp_unitOrganizations`; `dp_units` permanece como estrutura operacional, sem inventar campos pessoais. Políticas têm atores e colaboradores de abrangência separados. Busca nova exige a permissão nativa de gerenciamento e escopo global; consultas live de conferência usam somente UID sintético inexistente, sem escrita ou pessoas reais.

Nova revisão independente de Doc Brown apontou bloqueios antes de commit: rejeição global do banco v3, ausência de barreira de ativação no servidor e agendamento/push da revisão antecipada. Correções em verificação: leitor aceita resultados históricos conhecidos v3/v4 sem reabrir ou regravar; novas apurações continuam com a versão atual. `DP_TIME_POLICY_RULES_ENABLED` nasce ausente/desligado: rascunhos permitidos, publicação com campos novos recusada, prévia e novas apurações usam somente regras anteriores. `DP_TIME_REVIEW_ENABLED` nasce ausente/desligado tanto na aplicação quanto na Function: job não lê/grava/notifica e novos pedidos manuais ficam bloqueados. Nenhuma dessas chaves foi ativada ou publicada em ambiente real.

Cobertura: preservada a decisão explícita do plano de cobertura (25/11, seção3itens1/3): saldo visual do dia entre turno e limite pode ser zero; o banco compara com a carga contratual e pode ter débito. Essa distinção deve constar da reconferência do Doc Brown; não alterar o banco por interpretar como erro uma regra aprovada. Continuam pendentes os requisitos de ativação, inclusive regras jurídicas, decisão do DP sobre intervalo, contador/contracheque, Coala Go e notificações. Não é aprovação da ativação.

O fingerprint do leitor dinâmico de inventário só será atualizado após revisão explícita do novo operador de consulta e das permissões; não atualizar para apenas silenciar o gate. Evidências, limitações e vereditos ficam no registro local.

Reconferência de segurança: revisão antecipada desligada também bloqueia a confirmação de pedidos previamente abertos e suprime a lista mensal, sem alterar os registros guardados. Fontes pessoais novas exigem workspace explícito e negam viewAs antes do atalho de administrador. Registros legados sem tenant comprovado ficam fora do inventário, sem atribuição inferida ou migração.
A flag das regras de política controla somente tolerâncias/intrajornada novas. A regra de cobertura aprovada em 25/11 é independente: completar a carga até o limite de extensão admite a tolerância de saída da jornada; perto do limite, o resultado pode diferir de v3. O teste dedicado com a flag ausente fixa −120 min ao cumprir só6h da carga8h, zero até3min após extensão, +6min fora da margem e +3min para o mesmo horário sem cobertura. Não se afirma paridade numérica global comv3. Apurações históricas já congeladas continuam intactas.

A busca das nove fontes administrativas filtra `workspaceId == sessão OR workspace_id == sessão` no Firestore antes da ordenação e paginação. A linha ainda precisa passar a verificação de coerência dos campos. Um registro exclusivamente estrangeiro ou sem ambos os campos não interfere em itens, estado, motivo ou cursor. Nota estática de cobertura informa o legado não coberto sem revelar sua existência. Registros que reivindicam o próprio workspace mas têm campos contraditórios continuam negados e podem indicar inconsistência dentro do escopo consultado. Os18índices correspondentes estão declarados em `firestore.indexes.json`; implantação e confirmação READY são etapas posteriores à autorização de publicação. O canário anterior9/9 validou consultas sem este filtro e não comprova prontidão destes índices novos.

Enquanto `DP_TIME_POLICY_RULES_ENABLED` estiver desligado, os avisos visuais de intervalo sem margem não introduzem novos bloqueios no fechamento/folha. O fechamento preserva o critério anterior de pausa abaixo do previsto menos a tolerância da jornada, incluindo o mínimo de pausa adicional já existente; ausências de intervalo e demais ocorrências continuam bloqueadas como antes. Exemplo: pausa de59min sob previsão60min/tolerância5min segue visível como aviso, mas não cria `breakReviewDates`; pausa de50min já crítica mantém justificativa e revisão da folha. Não regravar batidas nem remover pendências históricas. Ativar o contrato novo continua condicionado à decisão auditável do DP e às validações jurídicas/contábeis.

A proteção do contrato legado para turnos comuns não elimina a conferência aprovada da cobertura estendida: quando a política congelada de cobertura se aplica e o trabalho supera6h, `short_break` continua grave no fechamento mesmo com a flag de tolerâncias/intrajornada desligada. Exemplo: turno6h/intervalo15min, carga8h e trabalho efetivo7h com pausa15min exige conferência do intervalo de60min; justificativa não apaga `breakReviewDates` nem libera automaticamente a folha.

## 8. Implantação das telas aprovadas (26/11/2026)

Autorizada pelo programador em 26/11/2026 (“vamos implantar as telas”), sem commit nem publicação. As sete telas aprovadas foram conferidas no mesmo dia (versão publicada igual à cópia local); a observação da seção 7 de que o link não abriu vale só para aquela preparação.

### 8.1 Fases

| Fase | Telas | Entrega | Depende de |
|---|---|---|---|
| 1 | F2 | Registro do mês da pessoa, lateral com organização e pendências, abertura direta no mês aberto | dados existentes |
| 2 | G, G2 | Modal do dia com escolha da hora extra e intervalo curto | gravar a decisão por dia; revisão de ponto |
| 3 | J | Etapa 2: revisão de banco e extras | decisões da fase 2 |
| 4 | H, K | Escolha e fechamento por organização | fechamento deixa de ser de todas as organizações |
| 5 | I2 | Etapas por pessoa depois do fechamento | fase 4 |

Falta desenhar a decisão do DP para os casos de intervalo que o sistema não resolve (seção 6).

### 8.2 Fase 1: elementos da tela F2

| Elemento | Origem verificada | Situação |
|---|---|---|
| Organização na lateral, com troca | `useOrganizationOf` (`closure-year-overview.tsx`) | existe; é filtro, o fechamento continua de todas |
| Pedidos (P) | `pendingOfPerson`, resposta de `GET closures` | existe |
| Faltas automáticas (F) | `ClosureAbsence.automatic` | existe; **não há decisão do DP** sobre a falta |
| Alertas que travam (A) | `GET closures?alerts=1` (`previewClosureAlerts`) | existe só com o mês terminado; antes disso a tela mostra “a conferir”, sem afirmar que trava |
| Cartões, calendário, tabela | `POST employees/[uid]` (contrato central do dia) | derivado |
| Horas do mês | dias do contrato e extrato do banco já lido pela trilha | derivado; prévia |
| Pedir que regularize | `DayCorrectionBatch` | existe |
| Abrir dia | `ClosureFocusMode` | existe; o desenho novo é a fase 2 |
| Marcar mês conferido / aviso conferido | nenhum registro existente | **adiado**: exige gravação nova |
| Decidir falta | nenhuma ação existente | **adiado**: regra e gravação novas |
| “Etapa 1 de 7” e fechar uma organização | trilha atual tem 4 etapas; fechamento é global | **adiado** para as fases 3 a 5 |

Decisões de implementação: a abertura direta na pessoa vale só para competência aberta; competência fechada mantém a visão da organização (assinaturas, reabertura, financeiro), que no mês aberto fica no botão “Visão da organização”. A primeira pessoa é a primeira em ordem alfabética com pedido ou alerta que trava (a falta automática fica marcada, mas não é pendência, decisão após a revisão de ponto de 26/11/2026); sem nenhuma, a primeira da lista. A página de ponto do próprio colaborador não muda.

### 8.3 Revisão de ponto da fase 1 (26/11/2026)

Substituto do Doc Brown: não publicar com textos que afirmem mais que o servidor. Corrigido: “sem pedido nem alerta que trave” com aviso das demais conferências do fechamento; turno da noite nunca “sem ocorrência”; revisão pedida, filtros, legenda e totais da semana restaurados; fila do modal igual à do botão; falta automática fora das pendências e sem saldo; alertas antigos não são repetidos durante a releitura. Mantido: a abertura automática gera a trilha de acesso, sem indicar que foi automática (exigiria mudança no servidor).

**Pendência separada, anterior a estas telas:** `buildDayView` não gera falta nem batida ímpar em turno que atravessa a meia-noite, e o fechamento usa o mesmo cálculo. Corrigir muda o que trava o fechamento e pede testes e revisão próprios. A cobertura desses turnos pela falta automática não foi verificada.

#### Turno da noite: correção adiada (27/11/2026)

Conferido no código: cada batida recebe a data civil em que foi feita; a leitura do mês agrupa por essa data. `overnightWorkDate` (`time-bank/core.ts`), usada só no banco de horas e no AEJ, atribui ao dia anterior apenas a batida até o fim previsto do turno. Ligar falta e batida ímpar sem resolver a atribuição acusaria turnos completos. Não é correção pura; depende de decisão do programador:

1. Até quanto tempo depois do fim previsto a batida ainda pertence ao turno que começou na véspera (hoje: zero; saída 06:05 de um turno até 06:00 fica no dia seguinte).
2. Como tratar a virada do mês (a conferência do fechamento só lê batidas do próprio mês).

A correção também mudaria a impressão dos alertas do dia seguinte (liberações já feitas deixariam de valer) e acrescentaria leituras na virada do mês. Mitigação atual: turno da noite sem nenhuma batida é coberto, no código, pela falta automática (o prazo considera o fim no dia seguinte; execução da rotina em produção não conferida); batidas incompletas aparecem na tela como “Turno da noite · conferir”. Risco registrado, sem alteração: se a única batida for depois da meia-noite, `hasMarking` não a encontra na data do turno e pode lançar falta de quem trabalhou.

### 8.4 Fase 2, parte visual: modal do dia (27/11/2026)

Entregue sem gravação nova: fila dos dias no topo, evidências à esquerda (resumo, linha do dia, intervalo quando há ocorrência, batidas e destino pela política) e decisão à direita com as ações que já existiam (devolver o dia, decidir ajuste e ausência). “Trava o fechamento” só aparece com pedido aberto ou alerta devolvido pelo servidor, e some depois de uma decisão até a releitura.

Ficam para a parte que grava, ainda não programada: escolha da hora extra por dia (depende da decisão da seção 6, faixa livre ou restrita ao tipo do dia), liberação do dia dentro do modal, aviso conferido e “não descontar” falta (seção 6). A linha do dia não é desenhada em turno que atravessa a meia-noite nem em jornada em trechos. Após a revisão de ponto: o quadro do intervalo só aparece quando o alerta vem da conta “previsto × feito” (fora de intrajornada, cobertura, pausa mínima, trechos e turno da noite), e o rótulo da fila segue a situação calculada com a resposta do servidor. Preexistente, sem alteração: ausência em “ajustes pedidos” não entra no dia (`day-model.ts`), então não vira pedido na tela.

### 8.5 Fase 2, parte que grava: hora extra por dia (28/11/2026)

Decisão de 27/11: **opção B** (resolve a pendência “faixa livre ou restrita” da seção 6). Pedido do programador em 28/11: implantar e ligar (substitui “nasce desligada” só nesta parte). Regras, contrato e chave em `docs/engineering/flows/dp-time-recording.md`, seção “Escolha da hora extra por dia”. Pendente: valor no banco da hora de domingo/feriado sem faixa de banco; etapa 2 (confirmação por pessoa), “aviso conferido”, liberação dentro do modal e “não descontar”.

### 8.6 Fase 3: etapa 2 (28/11/2026)

Autorizada em 28/11 (“pode finalizar as outras fases”). Revisão entregue no ar; “Confirmar banco e extras” foi preparado desligado e, no mesmo dia, ligado a pedido do programador (“pode ligar”), sem bloqueio de fechamento. Detalhes em `docs/engineering/flows/dp-time-recording.md`, seção “Etapa 2”. Ordem seguinte: fase 5 sobre o fechamento atual; fase 4 depende das decisões do programador sobre trava por organização, AEJ, quem muda de organização, pessoas sem unidade financeira, publicação de escala, confirmação ao fechar e reabertura por organização.

### 8.7 Fase 5, parte de tela (28/11/2026)

Entregue o agrupamento por etapa sobre o fechamento atual. O restante da tela I2 depende de mudança no servidor (liberação ao contador no fechamento) e da fase 4. O programador indicou que o fechamento por organização deve valer já para o fechamento de novembro (a confirmar o prazo).

### 8.8 Entrega ao contador, interjornada, banco e hora noturna (29 e 30/11/2026)

Decisões do programador. Onde divergirem das seções anteriores, valem estas.

**29/11 — entrega ao contador (publicada):** uma linha por item, com a natureza de rubrica do eSocial, sem código interno por empresa; hora extra e intervalos com o adicional **já incluído** na quantidade (1h a 50% = 1h30), com a explicação em campo separado; intrajornada e interjornada (ambas 1006) sempre em linhas separadas.

**29 e 30/11 — interjornada:** o tempo que faltar para 11h é pago com 50% na folha, nunca no banco. Chave própria com data de início. Substitui, só para este item, a ideia de configurá-lo na política (seção 3.5). Contrato em `docs/engineering/flows/dp-time-recording.md`.

**30/11 — banco de horas (implementado):** como regra geral, a compensação é de 1 por 1 (CLT art. 59, § 2º, que pressupõe acordo ou convenção); proporção diferente ou restrição só quando o instrumento coletivo aplicável previr. O adicional vale quando a hora vira pagamento: hora do banco paga na folha leva o percentual da faixa de origem, sem aplicar o fator do crédito de novo; sem faixa de origem, vai para conferência. Saldo negativo é descontado 1 por 1. O texto do campo de fator passa a indicar 1 como regra geral. O percentual de cada faixa e sua vigência são configurados pelo programador na política. Domingo e feriado continuam sem ir ao banco se a política não declarar.

**30/11 — hora noturna reduzida (a implementar depois do banco, desligada, com data de início):** conversão exata de 60 ÷ 52,5 sobre os minutos entre 22h e 5h, uma vez por dia, antes de comparar com a jornada; vale para banco e folha. Espelho, AEJ, batidas e o descanso de 11h continuam em tempo real. Na hora extra noturna, a linha 1003 leva o tempo convertido × (1 + percentual) e a linha 1205 leva, sobre esses minutos de extra, a mesma quantidade (para o adicional noturno incidir uma única vez, inclusive sobre o adicional da extra); nas horas noturnas sem extra, a 1205 leva só o tempo convertido. A 1205 informa que os 20% não estão incluídos. Ligar a regra e publicar o APK do Coala Go exigem nova autorização.

**30/11 — interjornada ligada:** o programador mandou ligar para o fechamento de novembro; início em 01/11/2026. Foi informado de que o Coala Go mostra a parcela como “A conferir pelo DP” até um novo APK e de que dia duvidoso não tem ação no sistema.

**Pontos abertos do interjornada** (revisão de ponto de 30/11, sem conclusão; o de vínculos precisa ser decidido antes de incluir toda a equipe na participação): natureza e incidências da parcela; percentual coletivo maior que 50%; vínculos que não devem receber (a regra não filtra vínculo); como tratar os dias duvidosos, hoje sem ação no sistema (no mínimo, registro da apuração manual); descanso semanal de 35h, fora do escopo; Coala Go mostrando a linha corretamente.

**30/11 — decisão do DP sobre intervalo e descanso:** o programador pediu para resolver as pendências nas próximas entregas e autorizou ligar tudo e concluir as etapas. O DP decide, com o mês fechado, pagar (informando o tempo) ou não pagar, sempre com motivo; vale para intrajornada e interjornada. Substitui, para estes dois itens, o “sem ação no sistema” dos pontos abertos acima. Ordem aprovada: esta ação, banco de horas, hora noturna com Coala Go (publicação do APK autorizada), pacote 5 e pacote 6.

**Pontos abertos da decisão do DP** (revisão de ponto de 30/11, sem conclusão): em que casos zerar ou reduzir parcela calculada ou apontada e que prova guardar (hoje, só o motivo em texto; o contador não vê o que foi zerado); percentual coletivo maior quando não há linha calculada; pacote de assinatura já enviado; escopo de unidade mais amplo que o da hora extra por dia. Dívida anterior vista na revisão: o lançamento manual no banco não impede quem fecha de lançar no próprio banco.

**30/11 — motivo da decisão:** informação interna do DP; não vai ao colaborador, ao espelho nem ao contador. Ressalvas da segunda conferência, em aberto: acesso do titular ao texto por pedido de dados ou disputa não está definido (o texto não é inacessível em toda hipótese); dia apontado sem dia na apuração aceita decisão, mas a liberação continua exigindo a apuração com todos os dias; linha calculada de intervalo acima de 2h (não encontrada) não poderia ser restaurada por nova decisão.

**Pontos abertos do banco** (revisão de ponto de 30/11, sem conclusão): se crédito posterior pode abater saldo negativo e em que prazo; ordem de consumo e proporção previstas no instrumento coletivo; base de pagamento na rescisão (art. 59, § 3º); percentual coletivo maior que o gravado no crédito.

**30/11 — hora noturna reduzida (implementada, início 01/11/2026):** o programador autorizou ligar tudo; foi avisado da data e do efeito em novembro (mais extra ou menos débito em dias após as 22h; escolhas de extra desses dias a refazer). Pontos abertos, sem conclusão: aplicação da hora ficta aos limites de 4h/6h do intervalo e ao limite de 2h de extra; quais minutos contam como extra quando a sobra vem da chegada antecipada (hoje, os últimos); prorrogação depois das 5h; adicional noturno sobre hora de banco paga depois.

## 9. Fechamento por organização: modelo no servidor (01/12/2026)

O programador mandou concluir o pacote 6 (“pode finalizar”). Regras de negócio já aceitas em 29/11 (seção 3.1 e conversa): fechamento e fechamento geral por organização; quem muda de organização aparece em cada uma só com os dias dela, com um espelho e um contracheque; organização pelo vínculo na data (cobertura não muda); bloqueio retroativo só para as pessoas daquela organização; “sem unidade financeira” é grupo próprio com aviso; publicação de escala bloqueada só para a organização que está fechando; AEJ depois de todas as organizações do estabelecimento; reabrir cancela só envios não assinados daquela organização; confirmação por botão.

Decisões técnicas (revisor técnico, 01/12; passam pela revisão de ponto e de segurança em cada fatia):

1. **O que foi fechado manda sobre o cadastro.** A ligação unidade→organização não tem data. No fechamento, o registro da organização grava, por pessoa, a máscara dos dias congelados. A trava de um dia é avaliada nesta ordem: fechamento geral antigo (`status: closed` no topo) → dia coberto por uma máscara gravada → organização atual da pessoa naquela data fechando ou fechada → aberto. Se não for possível resolver a organização, o dia é tratado como travado quando houver alguma organização fechando ou fechada. Sem nenhuma organização no registro, nada além do documento da competência é lido.
2. **Um registro só.** As organizações ficam no mesmo documento `ptrp_competenceClosures/{workspace}_{AAAA-MM}`, que as transações já leem. Um fechamento por organização grava só a entrada dela e nunca o `status` do topo. Os dois modos não se misturam na competência: com entrada de organização, o fechamento geral antigo é recusado, e com fechamento geral antigo fechado, o por organização é recusado. As versões usam um contador próprio, comum a todas as organizações, e cada versão registra a organização.
3. **Resultado da pessoa no mês** (banco, espelho, pacote de assinatura, liberação ao contador, retorno e financeiro) só existe quando todas as organizações em que ela teve dias estão fechadas. Fica na versão que a completou, com o mês inteiro reunido das partes. Reabrir uma parte desfaz a conclusão da pessoa e cancela o envio dela ainda não assinado (leitura adotada de “cancela só os envios daquela organização”).
4. **Batidas:** o banco do REP-P não lê o do RH na mesma transação. A trava dele repete, por organização fechada, as máscaras de dias por pessoa. A batida é recusada, e preservada para o DP, se o dia estiver numa máscara ou se a organização atual da pessoa naquela data estiver fechando ou fechada. (A proposta inicial guardava só o conjunto de pessoas e bloqueava a mais quem mudou de organização; as máscaras evitam isso.)
5. **Liberação:** o fechamento por organização fica sem rota e sem tela até todos os consumidores da versão fechada estarem prontos. Fechar uma organização exige, no servidor, acesso a todas as unidades dela.

Ordem: 6b (registro e travas), 6c (consumidores da versão fechada), 6d (telas e liberação).

### 9.1 Pendências antes de liberar o fechamento por organização (revisão de ponto e segurança, 01/12/2026)

- Turno que cruza a meia-noite (chave desligada): a trava da batida usa a data civil; com o dia D fechado e D+1 aberto em outra organização, a saída de madrugada alteraria D.
- Turno de escala gravado com o identificador alternativo do colaborador (`hrEmployeeId`) não acha cadastro e é barrado sempre que houver organização travada. Não medido nos dados.
- Batida offline recusada em dia travado não avança a sequência: as seguintes da mesma autorização ficam retidas (já vale para o fechamento geral).
- Justificativa e prévia de alertas, versão do topo e `reopenings` do documento criado por organização; justificativa de alerta inalterado sobrevive à reabertura. Competência que usou o modo por organização não aceita mais o fechamento geral, mesmo reaberta.
- Medir com a equipe completa o tempo da transação e o tamanho do documento (máscaras, mudanças, reaberturas e conclusões; limite de 1 MiB).
- Cobertura de consulta por titular e ator nos mapas do documento e da trava (`document-person-traceability.md`).

**Registro de 01/12/2026 (parte 3 programada):** o fechamento geral continua recusado em competência que já usou o modo por organização, mesmo reaberta (os dois modos não se misturam). Reabrir não cancela envios na Autentique em nenhum dos modos; a decisão de 29/11 “reabrir cancela só os envios não assinados daquela organização” segue **pendente** de cancelamento ativo. As duas falhas vistas na conferência da parte 2 (selo após trava solta; versão depois de reabrir) foram corrigidas com teste.

### 9.2 Segunda revisão (01/12/2026): bloqueios para liberar nas telas

Veredito: conforme com ressalvas para publicar sem rota; **não conforme para liberar**. A corrida da trava do REP-P (RH lido fora da transação e trava solta por tentativa repetida) foi corrigida em seguida, com teste. Abertos:

- **Liberação ao contador por organização não funciona:** `ready()` do portal pede a prontidão sem organização e toda liberação é recusada; a prontidão precisa ser por pessoa (quem mudou tem a versão que completou o mês). A lista de candidatos devolve a maior versão como se fosse única.
- **Mês reunido:** `manifestHash` e `itemDigests` cobrem só as partes da versão, não o registro reunido que banco, espelho e entrega consomem; gravar na versão o hash dos registros escritos e a origem das partes.
- **Permissões antes de expor:** resumo, fechamento geral, progresso e prontidão não conferem acesso às unidades da organização (atuais e congeladas); validar a chave, filtrar pessoas por unidade, projetar o documento em `readCompetenceClosure`, atualizar contratos; normalizar a comparação de organização das unidades; reconferir as unidades dentro da transação de reabertura. Avaliação normativa de ponto sobre o mês reunido não foi concluída.
- **Ainda leem o topo:** `readCompetenceClosure` (equipe usada por conferências e hora extra), alertas, rotas `closures`, `closing-packages`, `closing-progress` e `closure-section.tsx`.
- **AEJ:** a auditoria deve gravar a versão que completou cada pessoa; falta saída para quem tem batida e não está em nenhuma equipe.
- **Menores:** consulta do retorno depois de desfeita a conclusão responde `NOT_FOUND`; reabrir organização não limpa `bankCalculationErrors`; faltam testes de liberação, retorno, envio, financeiro, AEJ e fechamento geral concluído por organização; o teste fixo das visões só confere a importação.

**Passo 1 da liberação (01/12/2026), servidor, chave desligada:** tratados da seção 9.2 a liberação ao contador por pessoa, o carimbo do mês reunido, as permissões por organização, a versão na auditoria do AEJ e a limpeza de erros de apuração na reabertura; implementado o cancelamento ativo dos envios não assinados (decisão de 29/11) e a leitura por organização para a tela. Continuam abertos: confirmar no provedor o efeito da exclusão no link, a resposta a uma exclusão repetida e os webhooks emitidos; leitura do retorno depois de desfeita a conclusão (`NOT_FOUND`); saída no AEJ para quem não está em nenhuma equipe; testes de entrega ao contador, financeiro e AEJ por organização; itens da seção 9.1 (turno da meia-noite, `hrEmployeeId`, batida offline, limite do documento); avaliação normativa de ponto sobre o mês reunido. Depois: telas com E2E e revisão final antes de ligar a chave.

### 9.3 Revisão do passo 1 (01/12/2026): antes de ligar a chave

Veredito: conforme com ressalvas para publicar desligado; **não conforme para ligar**. Corrigido antes da publicação: nunca excluir documento com assinatura ou recusa (confirmação no provedor), sem consulta não excluir, falha de um não derruba a rodada, leitura por organização atrás da chave, acesso conferido antes de devolver fechamento geral gravado. Abertos:

- **Decisão jurídica / revisão normativa:** mês reunido de quem muda de organização; excluir espelho já enviado ao trabalhador e qual evidência guardar.
- **Envios:** política para assinatura que chega depois do cancelamento (hoje o retorno ainda arquiva); cancelar também as tentativas anteriores (`attempts[].providerDocumentId`) e o envio que termina depois da reabertura; conferir finalidade, workspace, pessoa, competência e versão da solicitação antes de excluir; aviso quando o cancelamento fica preso; telas conhecerem a situação `cancelled`.
- **Vazamento:** o GET comum (`readCompetenceClosure`) devolve equipe sem recorte por unidade e o documento cru com `organizations` e `completions`; projetar antes de ligar. Normalizar espaços na comparação de organização das unidades.
- **Telas:** a atual não fecha por organização e lê `closure.reopenings` do topo, que não existe no documento criado por organização. A entrega ao contador mostra a maior versão como única.
- **Volta atrás:** com a chave desligada depois de usada, a competência por organização não fecha nem reabre; definir o procedimento.
- **AEJ:** saída para quem não está em nenhuma equipe; `closureVersions` da auditoria passou a ter uid como chave (inventário e consulta por titular).

**Passo 2 (01/12/2026):** telas por organização e E2E programados. Da seção 9.3 foram tratados: telas, vazamento pelo GET comum, espaços no identificador de organização (viram cadastro inconsistente), cancelamento de tentativas anteriores e de envio terminado depois da reabertura, conferência da solicitação antes de excluir, aviso de cancelamento parado, rótulo, volta atrás, versão na entrega ao contador e auditoria do AEJ sem uid. Assinatura posterior ao cancelamento: mantida como prova. Permanecem: decisão jurídica sobre o mês reunido e a exclusão de espelho enviado (o programador autorizou concluir até a liberação em 01/12, com o risco informado), efeito real da exclusão no link da Autentique, saída no AEJ para quem não está em equipe, retorno após conclusão desfeita, testes de entrega/financeiro/AEJ por organização, itens da 9.1.

### 9.4 Revisão final e ativação (01/12/2026)

Veredito (substituto do Doc Brown): publicar sem bloqueante; ligar **pode**, no contexto de uma participante, com condições antes de fechar: confirmar quem é a participante (os registros do piloto indicam uma colaboradora real, com efeito sobre espelho, e-mail de assinatura e entrega ao contador); ela não ser a própria operadora (ninguém justifica o próprio alerta); saber que fechar a organização trava o mês também para quem não participa e é dela, e para quem está com vínculo inconsistente; abrir a competência e conferir organização e dias antes de fechar. O fechamento de novembro só é aceito a partir de 02/12/2026, 02h (Brasília).

Pendentes que não impediram ligar: cancelamento que pode ficar preso quando uma tentativa anterior não é mais achada no provedor; corrida entre a consulta e a exclusão; efeito real da exclusão na Autentique; decisão jurídica (mês reunido; excluir espelho enviado); a tela por organização não mostra “Reaberta” nem o histórico de motivos; erro após gravação exige recarregar a página; `people` da consulta comum sem recorte por unidade (já era assim); AEJ bloqueado por batida de quem não participa; itens 9.1 antes de ampliar a participação.

### 8.9 Hora extra exige destino (02/12/2026)

Decisões do programador: extra que pede aprovação exige a escolha entre folha e banco; sem ela o mês não fecha; “Confirmar banco e extras” deixa de aprovar pela sugestão. Substitui, para este item, o “não cria bloqueio” de 8.5 e 8.6. Domingo e feriado continuam automáticos. Implementação local em `feat/he-exige-decisao`, revisada por Doc Brown em duas rodadas (parecer orientativo, sem bloqueio na segunda). Confirmado pelo programador em 02/12: toda extra que pede aprovação precisa de destino; faixa sem destino trava o mês e o cadastro passa a recusá-la; só o dia com batida de ensaio não trava. Limite diário ou semanal, dia fora da escala e sem faixa seguem sem travar o fechamento.

Decisões da mesma data sobre os documentos, ainda não implementadas: o do contador leva só a lista do que entra no contracheque (sem banco de horas); o documento interno, assinado, discrimina tudo; assinatura sem campos de data e hora.

## 10. Como retomar (pausa pedida pelo programador em 02/12/2026)

### 10.1 No ar

Hora extra exige destino (8.9): publicada em 02/12/2026 (PR #1088 na `main`, #1089 em `production`). O texto de 8.9 que fala em “implementação local” está superado.

### 10.2 PDFs do fechamento: implementados em 03/12/2026, não publicados

Em 03/12/2026 ("PDF's pode finalizar") os itens 1, 2, 3 e 5 abaixo foram implementados; revisão de ponto apontou lista em dobro entre organizações e máscara de CPF diferente da do portal, ambas corrigidas. Falta conferir o carimbo da Autentique em envio real, o programador aprovar os exemplos e publicar. O texto abaixo é o estado de 02/12, para histórico.

Decisões já tomadas, não perguntar de novo:

- Estilo Coala: logotipo, papel timbrado, visual dinâmico, mês inteiro.
- Dois documentos diferentes. **Contador:** só a lista, por colaborador, do que entra no contracheque (extra paga por escolha, extra obrigatória, intervalo com adicional e demais rubricas da folha); sem banco de horas e sem detalhamento. **Individual, assinado:** tudo discriminado.
- Assinatura sem campos de data e hora (a assinatura eletrônica registra); sem campo de assinatura da empresa na folha. A assinatura automática `.p7s` da empresa continua.

Estado na worktree `Coala-OP-intrajornada-modal`, branch `feat/pdf-fechamento-coala`, **sem commit** e sem revisão de ponto:

- Escrito: base visual (`closing-pdf-kit.ts`); “para onde foi cada hora” (`closing-hours.ts`, `closing-hours-pdf.ts`); espelho no visual novo com o mesmo conteúdo legal (`mirror-pdf.ts`); página do termo com campo de assinatura na posição da Autentique (`closing-package.ts`); envio do pacote com o resumo das horas; `checkedPayrollRubrics`, usada também pelo portal; `readClosedMonthHours`.
- Verificado: só `typecheck` e `tests/unit/dp-time-mirror.test.ts` (8/8). Nenhum PDF conferido visualmente.

Falta, na ordem:

1. PDF do contador: servidor, rota e botão no Fechamento. Mesmos lançamentos do portal (`readBankStatementForProvider` + `checkedPayrollRubrics`); só pessoas “prontas” em `readPayrollReadiness`, as demais listadas como “conferir”; separado por CNPJ do empregador (mais de um no mês: “conferir”); CPF mascarado; acesso igual ao de baixar arquivos do pacote; cada download em `actionLogs` com o hash; gerado na hora, sem armazenar.
2. Incluir logotipo e timbrado em `outputFileTracingIncludes` do `next.config` para as rotas de pacote, espelho, prévia do modelo e PDF do contador. **Sem isso o envio falha em produção.**
3. `MIRROR_RENDERER_VERSION` não pode mudar: o portal do contador exige o valor atual.
4. Testes (pacote, portal, fechamento), classificação de coleções, `docs/engineering/document-trails.md`.
5. Gerar os dois exemplos com dados fictícios e mostrar ao programador.
6. Revisão Doc Brown, commit e publicação (já autorizada em 02/12).

Documentos enviados para assinatura antes da publicação saem no visual antigo.

### 10.3 Telas do plano que ainda faltam

Conferir no código antes de programar; a lista vem deste plano e da trilha atual da pessoa.

| Tela | Situação |
|---|---|
| Etapa 1: “Marcar mês conferido” (7 etapas, 3.1) | não implementada |
| Etapa 2: “Voltar ao da etapa 1”, interjornada e noturno na divisão das horas (8.6) | não implementados |
| Etapa 3: conferência antes de fechar a organização, com tabela por pessoa e totais (3.4) | implementada em 08/12/2026 (local, sem publicar); ver 10.3.1 |
| Trilha da pessoa: “Resumo do colaborador” e “Fechamento da folha” | só os passos na trilha; sem tela própria de resumo |
| Fase 5 (tela I2): etapas por pessoa depois do fechamento — contador, retorno, assinatura, fechamento geral | só o agrupamento por etapa (8.7) |
| Modal do dia: liberação do dia dentro do modal (8.4) | pendente; conferir |

#### 10.3.1 Decisões e estado de 08/12/2026

- Descartados pelo programador: “Marcar mês conferido” (etapa 1), “Voltar ao da etapa 1” e o noturno como linha na divisão das horas (etapa 2). Não propor de novo.
- Conferência da organização: o botão de fechar saiu da tela da pessoa e fica só na conferência (`closure-organization-check.tsx`). Três leituras por pessoa (extrato, hora extra, devoluções), só ao abrir a tela, quatro pessoas por vez, sem atualização periódica.
- Só no clique de fechar o servidor confere: escala das faltas automáticas, pedidos de classificação de batida, publicação de escala em andamento e alertas (liberados no passo seguinte).
- A revisão de ponto por Doc Brown foi concluída em 09/12/2026 para a implementação local; a publicação segue o fluxo abaixo.

#### 10.3.2 Contador: fluxo decidido pelo programador em 08/12/2026 (implementação local)

Estado local em 09/12/2026: etapas 0–8 implementadas e ensaiadas, incluindo UI web, recibos, preparação financeira, consulta pessoal, conversas e Coala Go. A aprovação integral do extrato exige humano; valores sem regra ou fonte automática exigem conferência com o contador e evidência. Não há motor tributário automático. O estado verificado, os limites e os requisitos de publicação estão na seção de retomada abaixo e no [fluxo técnico](../engineering/flows/dp-payroll.md).

1. E-mail ao contador com o fechamento geral da equipe; ele responde no mesmo e-mail com o extrato.
2. O agente separa o extrato por colaborador e compara. Tudo certo: responde no mesmo e-mail liberando os recibos. Divergência: avisa o RH, com resposta sugerida; o ciclo repete até liberar.
3. Recibos voltam, são separados por pessoa e conferidos com o extrato aprovado; o que diverge segue o mesmo ciclo. Extrato é aprovado por inteiro; cada recibo certo segue sozinho para assinatura.
4. Erro no ponto: reabrir, corrigir, fechar e reenviar na mesma conversa.

Definido na retomada: aprovação final humana, prazo de aviso configurável por regional sem prazo inicial e envio regional com prova fiscal por CNPJ. Exemplos reais de extrato, cobertura de cálculo e aviso de privacidade para leitura por IA permanecem itens de homologação; os ensaios locais usam dados sintéticos e provedores simulados.

**Decisões complementares de 08/12/2026 (registro do protótipo; estado atual na seção de retomada):**

- Trilha do fechamento geral: Enviar ao contador → Extrato → Recibos → Financeiro → Assinaturas. Recibos reconfirma se o que foi aprovado no extrato veio no recibo; o envio ao financeiro acontece antes das assinaturas (telas de Recibos e Financeiro ainda por desenhar).
- Extrato por colaborador em linha expansível, com Entra/Sai por rubrica, resumo de bases e o que vai para o financeiro.
- Valor acima da meta apurada: o DP escolhe a rubrica e registra o motivo.
- Rubricas: trabalhar com os códigos da contabilidade. Um agente (automático via API ou acionado por CLI) cataloga as rubricas que aparecem nos extratos e recibos e, quando o contador lançar valor não previsto no sistema, sugere a rubrica.
- Rubrica nova é confirmada por DP com permissão específica e registro da confirmação do contador. Pedir ao contador o cadastro com a natureza do eSocial e homologar leitura de horas/minutos, base do intervalo com gratificação e origem da contribuição assistencial; falta de regra ou fonte segue o aceite humano documentado definido na retomada.

**Etapas macro e micro do fechamento mensal (programador, 08/12/2026) — para trabalhar mais adiante, sem código:**

| Macro | O que é | Etapas micro (proposta, a confirmar) |
|---|---|---|
| 1. Fechamento do ponto | Fechamento dos registros de ponto do mês | Etapas atuais do Fechamento do ponto |
| 2. Fechamento da folha | Conferência da folha com o contador; ao final, ordem de pagamento ao financeiro | Enviar ao contador → Extrato → Recibos → Financeiro |
| 3. Pagamento | Só acompanhamento pelo RH: o financeiro processa | Ordem enviada → Agendado → Pago |
| 4. Documentos e assinatura | Entrega individual e assinatura | Reunir → Disponibilizar → Assinatura → Questionamentos |

Regras (programador, 08/12/2026): a assinatura **não segura o pagamento**; a macro 3 **não bloqueia** a macro 4. Um questionamento do colaborador pode exigir ajuste no contracheque. Efeito proposto na prévia, a confirmar: reabrir a macro 2 só para a pessoa; cancelar e refazer o PDF, preservando o anterior no histórico; diferença de valor já pago vira complemento ou desconto a combinar; ponto só reabre se o erro vier de marcação.

Macro 4, como pedido:

- Um documento por colaborador, reunindo o **registro de ponto detalhado individual** e o **recibo de pagamento** (contracheque) enviado pelo contador.
- Fica disponível na pasta do colaborador, um caminho visível a ele dentro da pasta da empresa, para assinar e baixar. Registrar a distribuição de cada um.
- Acompanhar a assinatura.
- Permitir que o colaborador questione algo, com etapa própria de tratamento.

**Documento do colaborador (decidido em 08/12/2026):**

- **PDF único**, assinado inteiro, com uma só assinatura: folha de ponto individual + recibo de salário da mesma pessoa e competência.
- A folha de ponto individual é a que já é gerada ao fim da macro 1 (`closing-package.ts`, `mirror-pdf.ts`). O PDF geral continua sendo o do contador.
- O individual **aguarda a macro 2**: só é reunido ao recibo conferido e então segue para assinatura.
- Muda o comportamento atual: hoje o pacote do ponto pode ser enviado para assinatura na própria macro 1 (`sendClosingPackage`, cartão do pacote). Esse envio precisa passar para a macro 3.
- Na implementação: separar do arquivo do contador o recibo de cada pessoa, com vínculo comprovado ao titular (não só pelo nome), e tratar recibo substituído depois do envio.

**Fluxo da macro 4 (programador, 08/12/2026), em prévia:**

1. Lista por colaborador, como na macro 2 (foto, situação, expansível).
2. PDF gerado automaticamente; o RH apenas audita. Não se prevê alteração aqui, mas existe um caminho discreto de correção.
3. Antes da assinatura, **prévia para o colaborador**, com uma conversa por contracheque: ele registra dúvidas e o RH responde.
4. “Distribuir e enviar para assinatura”: Autentique, no e-mail do cadastro.
5. Assinado, o documento volta à pasta do colaborador, para consultar e baixar quando quiser.

**Revisão do mesmo dia, substitui os passos 3 e 4 acima:** o colaborador vê contracheque e ponto numa **tela do sistema, sem arquivo**, com prazo para analisar (48 horas é exemplo). Em “Assinar contracheque”, o PDF é gerado, enviado à Autentique e o link de assinatura abre na hora. Em “Tirar uma dúvida”, escolhe o assunto e conversa com o RH. O RH apenas disponibiliza. O PDF só é gravado (e entra no Acervo) quando há o clique em assinar; é preciso congelar os dados exibidos para o PDF sair idêntico. A definir: o que acontece ao vencer o prazo; verificar se a Autentique permite abrir o link na hora.

**Módulo de contracheque no Coala Go (programador, 08/12/2026), em prévia (`previa-app-contracheque.html`, fora do repositório):**

- **Barra de avisos** no início, condensada, que expande: ajuste de ponto, contracheque disponível, resposta do RH. O aviso do contracheque permanece até o processo terminar. Notificar quando for disponibilizado.
- Módulo **Contracheques**: escolhe o ano; um bloco por mês, “Disponível” até assinar e depois “Assinado” em verde.
- No mês: todos os lançamentos (proventos, descontos, ponto), “Assinar contracheque”, “Conversar com o RH” (conversa guardada naquele mês) e, depois de assinado, baixar o PDF assinado a qualquer momento.
- Assinatura dentro do app. Pesquisa de 08/12: a Autentique tem `createLinkToSignature` (devolve `short_link` por signatário); abrir esse link embutido (WebView) **não está documentado** e precisa de teste. Alternativa: abrir no navegador do aparelho e voltar ao app; o retorno do assinado usa o webhook existente.
- Na implementação: seguir `docs/design/app.md`; autorização no servidor para o titular ver só os próprios documentos e conversas; rastreabilidade pessoal das conversas; versão do APK.

**Pagamento (programador, 08/12/2026):** cada contracheque gera uma ordem de pagamento vinculada à despesa já provisionada no financeiro. Pago, o comprovante fica disponível ao colaborador no app, para baixar.

Verificado no código em 08/12: o pagamento de salário já existe (`payment-requests/salary-payment.ts`) e exige despesa **efetiva** (`provisionType: actual`, `payrollEarningType: salary`), pendente e com valor igual ao da ordem; o pós-pagamento já gera e guarda o comprovante (`finishPaidPaymentRequest`). Falta: converter a provisão em despesa efetiva com o líquido do recibo (ao fim da macro 2), vincular pelo ID do titular e expor o comprovante ao próprio titular. Gerar a ordem não autoriza o pagamento: a autorização continua no financeiro/banco.

**Conversa e recusa de assinatura (programador, 08/12/2026):** aberta a conversa, **o colaborador** precisa finalizá-la, informando o resultado (resolvida ou não resolvida) e explicando. Depois escolhe assinar ou não assinar. Não assinar é definitivo para aquele documento: fica bloqueado. O pagamento e o comprovante **independem** da assinatura. Substitui o encerramento pela resposta do RH.

**Decidido em seguida (08/12/2026):** conversa sem novas mensagens por **48 horas** é encerrada automaticamente, com o resultado “por inatividade”; não bloqueia nada, e o colaborador pode abrir outra. Os únicos estados finais são assinado ou não assinado por escolha. A recusa é definitiva e **não há fluxo de correção depois dela**: qualquer mudança posterior é intervenção técnica no back-end.

**Confirmado pelo programador na retomada de 08/12/2026:** as 48 horas ficam **pausadas enquanto o colaborador aguarda resposta do RH**. O prazo de inatividade passa a contar após a resposta do RH. A conversa e o resultado/motivo de encerramento devem ser preservados sem edição; consulta ao advogado sobre a recusa continua pendente.

**Linguagem do contracheque no app (programador, 08/12/2026):** cada rubrica com a referência como no contracheque (30 dias, 14h01, %), ícone “i” com explicação simples; no app, “O que entra” e “O que sai” no lugar de proventos e descontos; guia para bruto, líquido e bases. As explicações precisam ser cadastradas por rubrica e revisadas pelo DP/contador; rubrica sem explicação mostra só o nome e o caminho para a conversa.

**Atendimento das conversas (08/12/2026):** só o **DP**, e apenas uma ou algumas pessoas específicas, pessoas escolhidas **por nome**, numa configuração de responsáveis por regional, validada no servidor; gestor de unidade não vê. Proposta (não confirmada, melhor encaixe encontrado): nova atividade “Contracheques” em Configurações → Pessoal → **Coberturas** (`responsibility-coverage`, hoje Escalas, Férias e Ausências), que já define responsáveis por unidade ou grupo de unidades, por pessoas, e aponta lacunas. Definir a permissão elegível própria e restringir a escolha a pessoas (não cargo/função). O escopo atual é unidade ou grupo, não a organização/regional. As permissões de perfil sozinhas não bastam para escolher indivíduos. Sem responsável definido, não disponibilizar contracheques da regional. O colaborador **vê o nome** de quem respondeu. Propostas ainda não confirmadas: sem módulo novo (macro 4 e um item em Solicitações do DP, também restrito à permissão); quem responde assume a conversa; lembrete em 24 horas. A definir: nomes das pessoas.

**Local da configuração (programador, 08/12/2026):** as Coberturas, com a atividade “Contracheques”, ficam junto de **Perfis de acesso**, numa configuração logo abaixo dos perfis. Entendimento a confirmar: move a tela de Coberturas inteira, mantendo a permissão atual de gerenciá-la (`dp.responsibilities.manage`). Verificado: nas ausências, o responsável é configurado **por tipo** (`approvalAssignments` por etapa; só a etapa do gestor cai no gestor direto) e a tela de Coberturas não alimenta essa aprovação em `approval.server.ts`.

Observação de implementação: pelo `AGENTS.md`, o PDF precisa ser localizável no Acervo desde a geração, em local restrito; na pasta visível ao colaborador aparece o assinado. A confirmar: se o envio espera o “de acordo” do colaborador ou um prazo; onde ele vê a prévia e conversa (Coala Go, portal ou ambos). Também são propostas da prévia, não decisões: liberar a prévia com um clique do RH (alternativa: automática ao gerar o PDF); bloquear o envio com dúvida aberta; uma resposta do RH encerrar a dúvida.

A detalhar: efeito de um questionamento sobre assinatura, folha e financeiro, e quem responde; prazo e lembretes. Na implementação valem o registro em `SYSTEM_DOCUMENT_TEMPLATES`, o destino no Acervo e a rastreabilidade por titular previstos no `AGENTS.md`, além da revisão de ponto.

**Decisões de 08/12/2026 sobre o ciclo (programador), ainda só em prévia, sem código:**

- Envio, extrato, ajustes e recibos seguem por **regional** (a mesma organização do fechamento), sem separar por CNPJ. Substitui, para o fluxo do contador, a separação por CNPJ prevista no PDF do contador. Pendência a tratar na implementação: regional com mais de um CNPJ recebe mais de um extrato na mesma conversa.
- Nenhum extrato é aprovado nem libera recibos sem o **ok do operador**; novo pedido de ajuste também só sai com ação dele. Cada versão do extrato é conferida inteira e comparada com a anterior (resolvido, continua, novo).
- A rubrica vem sempre do contador; o operador apenas informa o que é o valor acima da meta, com sugestão do agente. Substitui “o DP escolhe a rubrica”.

### 10.4 Outras pendências

- Aprovar ajuste que deixa o dia com número ímpar de batidas não gera aviso (visto em 02/12: ajuste somou batidas já registradas). Proposta, ainda sem decisão: avisar na aprovação.
- Limite diário ou semanal, dia fora da escala e sem faixa ficam em conferência e não travam o fechamento; não há ação para resolvê-los.
- Jurídico, sem resposta: base do banco de horas (CLT art. 59, §§ 2º e 5º; Súmula 85, V), escolha unilateral entre folha e banco, valor no banco de domingo e feriado.
- Riscos da revisão de ponto da hora extra: correção de política não alcança o primeiro dia de vigência; aprovação depois de fechar usa a política atual e aprova a linha inteira acima do limite; estorno não impede a própria pessoa.
- Menores: posição do botão voltar; editores de Jornadas, Turnos e Ausências em modal por etapas; confirmar código da intrajornada (`HEI`) na folha; paridade de tolerância no Coala Go.

## Ordem de implementação do fechamento da folha (passagem para outra CLI, 08/12/2026)

Base: decisões de 08/12/2026 neste plano e em `plano-responsaveis-dp-coberturas.md`. Itens marcados como proposta ou “a definir” não são decisão. Prévias locais, fora do repositório e **com dados pessoais reais (não versionar)**, em `/Users/imated/Downloads/exemplos-fechamento/`: `previa-contador.html`, `previa-app-contracheque.html`, `emails-por-etapa.html`.

| Etapa | Entrega |
|---|---|
| 0. Preparação | Separar as mudanças não commitadas deste worktree (tela de conferência antes de fechar) das novas; levantar o que existe; fechar pendências |
| 1. Coberturas do DP | Atividades Ponto e Contracheques; autorizações do ponto resolvidas pela cobertura; tela junto de Perfis de acesso |
| 2. Envio ao contador | Etapas macro e micro na tela; envio por regional; PDF geral; e-mail e recebimento do extrato |
| 3. Conferência do extrato | Leitura por colaborador; agente confere o extrato inteiro; versões comparadas; ajustes, pontos do operador, explicação do valor acima da meta; ok humano |
| 4. Recibos e financeiro | Separar recibo por titular; conferir com o aprovado; converter provisão em despesa efetiva; ordem de pagamento vinculada |
| 5. Pagamento | Acompanhamento somente leitura e comprovante ao titular |
| 6. Documentos e assinatura | PDF único (ponto + recibo) gerado no clique; Autentique; Acervo; recusa definitiva; mover o envio atual do pacote do ponto para cá |
| 7. Conversas | Por contracheque, encerradas pelo colaborador ou após 48 h sem mensagem; responsáveis pela cobertura |
| 8. App Coala Go | Barra de avisos; módulo Contracheques; linguagem simples; assinatura (testar Autentique embutida); comprovante e conversa |

Cada etapa: permissões validadas no servidor, rastreabilidade pessoal, catálogo de documentos quando gerar PDF, testes dirigidos, guias de fluxo e revisão Doc Brown quando tocar ponto. Commit, publicação, migração em banco real e operação financeira exigem autorização própria.

### Retomada autorizada (08/12/2026)

**Navegação integrada, 09/12/2026.** O calendário anual permanece a entrada para quem pode consultar Ponto; ao abrir mês e regional, um único trilho oferece Ponto → Contador → Extrato → Recibos e financeiro → Pagamento → Documentos e assinatura → Conversas. Cada escolha mostra somente sua área, conserva competência/regional e indica a dependência da etapa seguinte. No celular, o seletor de pessoa volta à visão da regional sem sair da competência; a abertura automática da primeira pessoa não se repete após essa escolha. Operadores somente de folha usam o contexto paginado já autorizado, sem montar Ponto. O estado do Ponto depende da resposta da competência e da organização; conclusão das demais etapas só aparece quando o estado canônico do ciclo a prova; pagamento e assinatura seguem “a consultar” sem agregação completa. Navegar não escreve. Os componentes de folha, recibos/ordens, liberação pessoal e atendimento mantêm suas autorizações e confirmações. A consulta existente de organizações também abrange competências fechadas para resolver a chave da regional. A leitura paginada existente da fila de conversas recebe filtro opcional por `cycleId`, aplicado após validação da cobertura e da prévia, sem query nova, índice, polling ou escrita; uma página filtrada vazia mantém o cursor. A consulta paginada existente de Pagamento projeta o nome de cada titular da própria página por ID exato e vínculo ao ciclo; acrescenta até 25 leituras pontuais, sem diretório global. Ensaios com dados sintéticos cobrem perfis parciais, telas desktop/mobile e respostas tardias; validações e limites específicos ficam no registro privado. Revisão regulatória de Ponto e revisão do escopo financeiro são gates do fluxo de publicação.
**Quatro etapas macro e abertura em uma pessoa (programador, 09/12/2026).** Substitui, no parágrafo acima, o trilho de sete etapas e a volta restrita ao celular. Confirmadas as quatro macros de 08/12: **Fechamento do ponto → Fechamento da folha → Pagamento → Documentos e assinatura**, com nomes completos e situação em segundo plano. Fechamento da folha agrupa Enviar ao contador, Extrato e Recibos e financeiro; Documentos e assinatura agrupa entrega/assinatura e **Conversas**. Pagamento e documentos seguem independentes; a assinatura não segura o pagamento. As demais microetapas da tabela de 08/12 (Ordem enviada → Agendado → Pago; Reunir → Disponibilizar → Assinatura → Questionamentos) continuam proposta, sem transição nova. Ao abrir mês e regional no Ponto, **inclusive fechados**, a tela abre direto numa pessoa; “Visão da regional” volta ao resumo (lateral no desktop, seletor no celular). O cartão Apuração para a folha foi condensado em conclusão, contagem e pendências. Implementado localmente; validação visual, revisões e publicação no registro do chamado `2026-12-09-ponto-abertura-apuracao`.

**Aplicar as duas prévias, web e app (programador, 09/12/2026).** Decisão: “vamos aplicar essas prévias”. Substitui o agrupamento “Recibos e financeiro” do parágrafo acima: Fechamento da folha passa a ter **Enviar ao contador → Extrato → Recibos → Financeiro**. Web e Coala Go seguem o desenho aprovado com os contratos existentes; detalhes em [Folha regional](../engineering/flows/dp-payroll.md) e no [guia do app](../design/app.md). Abrir regional fechada deixou de poder apurar o banco de horas sozinho. **Ainda não atendido, por falta de dado ou contrato (tratar um a um):** divisão meta/excedente; e-mail para liberar recibos; linha do tempo de e-mails com datas; lembrete e anexo manual ao contador; rascunho por agente e comparação veio/correto/diferença; situação de assinatura para o RH; no app, resumo de horas do mês, motivo/quantidade de mensagens na lista de conversas e assinatura embutida. Implementado localmente e não publicado: faltam E2E, compilação e testes do Android, inspeção visual e as revisões antes do commit.

**Pedido inicial de recibos (10/12/2026).** Atende o item “e-mail para liberar recibos” da lista acima: depois da aprovação, o DP solicita os recibos por ação própria, com revisão do destinatário e da mensagem, na mesma conversa do contador; aprovar não envia. Implementado localmente, não publicado; contrato, estados e custo em [Folha regional](../engineering/flows/dp-payroll.md#pedido-inicial-de-recibos-local-não-publicado). **Pendências:** índices compostos de `dp_payrollReceiptRequestOutbox` para o inventário pessoal em produção (decisão antes de publicar); reconciliação de pedido expirado ou com origem alterada não tem ação no sistema; falta E2E do clique na tela.

**Portal do contador para o fechamento da folha (10/12/2026).** O portal autenticado foi integrado ao fechamento: o contador consulta os dados liberados, entende as divergências e os motivos publicados pelo RH, conversa por colaborador e envia extrato e recibos versionados. O acesso usa as identidades e concessões existentes, sem ampliá-las automaticamente. A prévia fictícia permanece separada, somente em desenvolvimento. O e-mail continua disponível. A [decisão de interface](../design/decisoes/portal-contador-fechamento-previa.md) distingue o protótipo da integração real descrita ao final deste plano.

**Interface do portal definida em 10/12/2026:** reutilizar a interface por colaborador da etapa **Extrato**, com o mesmo cartão expansível, avatar, resumo de proventos/descontos/líquido, achados e rubricas separadas entre proventos e descontos, totais e bases. A prévia compartilha os componentes visuais da etapa interna, mantém os motivos do RH e os comentários por pessoa e deixa a apuração do Coala acessível para lançamento. Ações internas de vínculo e aprovação continuam pertencendo ao RH. A integração autenticada aplica os contratos de acesso e versionamento descritos abaixo. Complementos definidos: compartilhar o painel completo da conferência, mantendo sua estrutura e acrescentando a resolução; uma conversa por colaborador, com comentário livre e resposta citada por mensagem, sem tipo de resposta; anexo de novo extrato apenas no topo e histórico recolhido; revisão dos recibos após a aprovação do extrato pelo RH. Após a revisão visual, o programador autorizou em 10/12/2026 concluir o portal funcional e publicar todo o trabalho, exclusivamente pelo Codex, sem Claude. A publicação depende da integração real, testes e revisões, além do fluxo main → production e conferência do rollout; a prévia não equivale a entrega funcional.

- O programador autorizou implementar **todas as etapas** e, em seguida, **publicar tudo deste trabalho** pelo fluxo do projeto. Migração em banco real e operações financeiras continuam exigindo autorização própria. As prévias com dados reais permanecem fora do repositório; o worktree de rótulos e o destino compartilhado de `node_modules` são preservados.
- A implementação anterior foi publicada: PR 1123 integrado em `main` no SHA `723c8d93`, PR 1124 promovido à produção no SHA `3d7ffc62`, App Hosting build/rollout `2026-12-09-001` concluído nesse SHA, APK 0.3.54/code59 com hash registrado abaixo e os dois jobs Scheduler ativos conferidos. Evidência privada canônica: `.ai-work-archive/development-technology/2026-12-08-conferencia-organizacao/record.md`. A correção de navegação acima é posterior e ainda local.
- Etapa 0: mudanças anteriores da conferência e planos identificadas e preservadas. Levantados os componentes existentes de Coberturas, PDFs, Autentique, conferência de quantidades e pagamento salarial; eles não equivalem ao novo fluxo integral de folha.
- As decisões de Coberturas foram fechadas com o programador e registradas no [plano de responsáveis](plano-responsaveis-dp-coberturas.md#decisões-complementares-confirmadas-08122026).
- Etapa 1: backend, UI web, catálogo mínimo paginado de candidatos e migração dry-run/ensaio no emulador implementados e verificados localmente; cutover e migração real não executados.
- Etapas 2–3: backend e UI web implementados e ensaiados em Auth/Firestore demo, com E2E HTTP real e E2E UI com APIs de negócio simuladas. Até seis PDFs por e-mail, composição humana explícita, manifesto e versões preservadas; vínculo contábil fiscal e análise por página. A aprovação final é humana. Aceite sem regra/fonte exige evidência e justificativa de conferência com o contador; rubrica nova exige permissão específica e confirmação do contador. Identidade, aritmética e continuação ambíguas continuam bloqueadas. Prazo de aviso sem resposta configurável por regional, sem valor inicial.
- Etapas 4–5: recibo visual individual, revisão e correção humana, handoff de provisão para despesa efetiva e ordem aguardando autorização, UI web e consulta pessoal do comprovante implementados. Antes de autorizar ou submeter, o financeiro revalida todas as partes do fechamento e a origem aprovada. Fonte alterada exige tratamento financeiro. Comprovante pessoal exige caminho, SHA-256 e geração concordantes entre pedido, despesa e arquivo; o replay confere os fatos pagos sem recriar pagamento. Não houve operação bancária real nem concessão automática de permissões.
- Etapas 6–7: liberação individual, UI de atendimento RH, PDF único pessoal, assinatura ou recusa definitiva e conversa implementados. O arquivo assinado exige prova autenticada do documento e signatário na Autentique, original igual ao pacote congelado e comparação visual integral, com tolerância somente para tinta no campo reservado. PDF branco, página ou valor alterado e prova divergente ficam em reconciliação. Atestação visual do recibo inclui lançamentos, referências, valores, bases e totais. O prazo de 48 horas pausa enquanto aguarda RH. Envio legado de pacote foi desativado; histórico preservado, sem assinatura ou recusa como condição do fechamento ou pagamento.
- Etapa 8: Coala Go com avisos combinados, contracheque, conversa, assinatura/recusa e comprovante. Avisos de assinatura abrangem todos os anos e permanecem até estado final; resposta RH é independente. APK oficial local 0.3.54/code59, SHA-256 `fb06c1d24a187e2722aa5aecf50ac999072806bb04dbc58d097430a7a2df1537`, substitui o APK58 que não foi publicado. Contratos Kotlin/API, JVM, lint, build release, certificado pinado e FileProvider instrumentado foram verificados; o runner Gradle conectado dependeu de pacote indisponível offline, e o teste instrumentado foi executado diretamente no AVD.
- Revisões locais concluídas: Doc Brown para ponto e integridade documental; Velma para qualidade; Trinity para segurança, origem de e-mail, thread e retomada financeira. Integrações dirigidas, E2E web, TSC 4 GB e verificadores de fontes, segurança e documentação passaram. PDFs e telas foram inspecionados com dados sintéticos. Os ensaios não homologam o leiaute real do contador, certificado, Resend, Autentique ou banco. O CI obrigatório e as verificações de publicação continuam integrantes da entrega.

### Requisitos de publicação e verificação

- Configuração versionada: `PAYROLL_INBOUND_ADDRESS=folha@entrada.coalashakes.com`, disponível somente no runtime. Antes da promoção, confirmar por metadados do Resend o recebimento do domínio, aliases com token e evento `email.received` no webhook existente. O MX sozinho não comprova essa configuração. Não exportar segredos nem enviar mensagem real para esse pré-voo.
- O código acrescenta 10 índices compostos em `coala`, 64 em `coala-rh` e 3 em `coala-financeiro`, sem remoções ou mudanças em `fieldOverrides`. Comparar com os índices existentes, criar somente os ausentes e aguardar `READY` antes de promover as rotas.
- Infraestrutura compartilhada em commit próprio; produto, testes e documentação nos commits seguintes. PR para `main` com `quality` verde no SHA final; promoção seletiva dos caminhos desta tarefa com conteúdo idêntico ao `main` validado. Mudanças alheias de CLI, documentação e outros worktrees não entram na promoção.
- Confirmar App Hosting `studio/us-central1` com build do SHA promovido, rollout `SUCCEEDED` e URL respondendo. Depois, implantar somente `dpPayrollResponseReminderJob` e `dpPayrollConversationInactivityJob`, conferir Scheduler nos minutos 35 e 45 em `America/Belem`, usando o segredo existente. Dependências e compilado das Functions ficam isolados; preservar o `node_modules` compartilhado com rótulos.
- Conferir metadados públicos e hash do APK. Perfis e responsáveis são configurados explicitamente; não há migração ou concessão de acesso automática. Em falha após ativação dos jobs, pausar somente seus agendamentos e corrigir pelo mesmo fluxo de PR, preservando documentos, estados pagos e dados novos.
- Ao concluir a publicação, arquivar registros privados com integridade, verificar processos e dependências e remover apenas o worktree exclusivo desta tarefa. Preservar branches, checkout principal e worktree de rótulos.


### Integração funcional do portal autorizada em 10/12/2026

- A contabilidade consulta os dados já liberados para lançar no próprio sistema. Não edita a apuração do Coala. O conjunto externo inicial reutiliza a liberação canônica; campos adicionais sem origem/liberação comprovada não são inventados.
- O RH disponibiliza o ciclo no portal por ação explícita, usando conta e concessões existentes. Não há criação ou ampliação automática de concessões. A regional organiza a tela; o servidor comprova cada pessoa, empregador fiscal e competência. Cobertura parcial permite apenas consultas e conversas individuais autorizadas; upload regional exige cobertura integral.
- Mensagens são imutáveis, livres e por colaborador no ciclo, com resposta citada validada na mesma conversa. O destinatário externo inicial é o membro individual comprovado; substitutos não recebem o histórico automaticamente. Autores internos e externos ficam separados do titular. Comentários não aprovam a folha.
- O portal usa a recepção canônica e a seleção/revisão de versões existentes. O extrato entra primeiro; recibos ficam disponíveis após a aprovação humana do extrato. O contador não substitui extrato já aprovado: solicita a alteração na conversa.
- Reutilizar os limites canônicos de recepção: PDF de até 15 MiB por arquivo e até 1.000 páginas; composição de extrato limitada a seis PDFs e 25 MiB. A prévia de 20 MB não define o limite real. O envio fica no topo; histórico e protocolos ficam em Arquivos e versões. Originais sem escopo comprovado continuam restritos ao RH, sem download externo genérico.
- Preservar o canal de e-mail e sua prova RFC, sem simular remetente ou Message-ID no portal. A origem autenticada do portal é registrada com membro, escritório e operação. Não enviar avisos/e-mails automaticamente nesta integração.
- Registrar o original no Acervo, restrito desde pending_storage; registrar namespaces, participantes potenciais, autores e consultas live no inventário e índices. Reservas Storage/Firestore usam operações idempotentes e finalização revalidada; não promover arquivo incompleto.
- Verificação exige emuladores, dados sintéticos, isolamento entre pessoas, membros, escritórios e workspaces, revogação, reabertura, concorrência/replay, falha de armazenamento, citação cruzada, upload real e revisão humana do extrato/recibo. Revisões independentes e Doc Brown continuam obrigatórios antes do commit.

**Backend local da integração (10/12/2026).** Rotas, armazenamento, conversa, contratos por papel, origem de portal e pasta contextual implementados no worktree. O contrato de dados e os limites estão no [guia Folha regional](../engineering/flows/dp-payroll.md#portal-do-contador-integrado-ao-ciclo-regional). A confirmação do ensaio dirigido completo, a integração visual por Nemo, a revisão aplicável, os índices em ambiente de publicação e a validação do gateway seguem pendentes.

**Fonte da premiação e data pessoal (10/12/2026).** A consulta ao código confirmou o valor individual congelado no encerramento de Metas como referência da conferência. O mês civil de início em Belém organiza a consulta, e o RH designa as linhas de proventos e justifica divergências. A prova legada depende do evento de encerramento e da unidade canônica. Quando faltar prova, a revisão usa a evidência contábil existente. A aprovação congela a comparação e o DTO pessoal preserva a data civil do pagamento quando a origem vem sem offset. Implementação local, com lacunas de origem registradas nos guias de [Metas](../engineering/flows/goals.md#origem-de-premiação-na-folha-regional) e [Folha regional](../engineering/flows/dp-payroll.md#premiação-de-metas-na-revisão-do-extrato).


### Equipe de lançamento multirregional (10/12/2026)

Doc Brown bloqueou o diff porque a equipe de Ponto incluía partes que um ciclo de folha não consegue cobrir com sua própria versão e manifesto. Confirmado no produtor RH que o mês reunido pertence à versão que o completou. A decisão existente de lançamento mensal único continua aplicada na lista, no ciclo, no e-mail e no portal.

1. Derivar a equipe dos registros congelados e da conclusão vigente, com prova dos manifestos das partes. Manter a contagem de partes no Ponto e bloquear lotes sem titulares.
2. Invalidar novas operações do ciclo antigo quando a equipe ou uma parte mudar, inclusive as operações financeiras dependentes. Preservar os documentos e as consultas históricas já previstas.
3. Verificar A/B com fechamento e reabertura reais no Firestore demo, dois lotes contábeis, prova individual, novo versionamento e recusa do uso financeiro antigo. Executar a regressão de uma regional e a revisão específica de Doc Brown antes das revisões independentes.
4. Os 21 índices foram confirmados em estado `READY` em 10/12/2026. A publicação exige as revisões e a promoção coordenada, com conferência do build, rollout e URL. Ciclos legados divergentes ficam desatualizados. Se já houver remessa ou ordem no ciclo antigo, a reconciliação operacional usa os estados existentes e fica a cargo do coordenador antes de qualquer nova ação.

[Contrato e limites da correção](../engineering/flows/dp-payroll.md#equipe-de-lançamento-em-fechamento-multirregional).

### Evidências da entrega de interface e aplicativo (10/12/2026)

O portal por colaborador passou no E2E com Auth/Firestore demo: comentário livre, resposta citada, PDF do extrato, vínculo e aprovação humana e recebimento dos recibos. A mudança de referência de Metas rejeita a tentativa antiga, mantém a pessoa aberta e exige nova designação e justificativa. O cenário A/B executou fechamentos e reabertura reais no emulador; o teste financeiro pareado confirmou a recusa da origem desatualizada sem chamar o banco. Capturas, logs e limites de cada ensaio ficam no registro privado do chamado. O instalador oficial Coala Go 0.3.55/código60 acompanha os metadados e SHA-256 em `src/lib/mobile-app-release.ts`; não altera a versão mínima49. O APK e os dados das prévias reais são artefatos distintos: as prévias reais permanecem fora do repositório.
