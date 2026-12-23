# Plano — Fechamento mensal da folha: pagamento, documento, conversa e retificação

> **Situação em 22/12/2026: Publicado com pendência.** Assinaturas presas, recusa pela Autentique sem documento tarjado, lembrete, disponibilização após Pix; recibo corrigido aguarda contador e advogado.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

> Versão sanitizada (sem nomes nem valores reais) do plano de trabalho. Os protótipos clicáveis têm dados reais e ficam fora do Git. A seção 0 é a fonte de verdade; a seção 10 traz os pacotes de implementação na ordem. Situação em 12/12/2026: P0 pronto para PR; P1 em caracterização; demais pacotes não iniciados.


Atualizado em 12/12/2026. Reúne o que foi decidido nos protótipos, o que já está no código local e o que falta.
**Como ler:** a seção **0** é a fonte de verdade para implementar e vale sobre qualquer texto mais antigo abaixo. A seção **10** traz os pacotes de trabalho, na ordem, com arquivos, dados, testes e critérios de aceite.
Nada aqui foi commitado, publicado ou enviado a banco. Os protótipos ficam em `pasta local de protótipos (fora do Git)/` e **não entram no Git** (têm dados reais).

## 0. Decisões finais (fonte de verdade para implementar)

Valem sobre qualquer trecho mais antigo deste arquivo.

**Pagamento e documento**
1. Pagamento no **5º dia útil** do mês seguinte (sábado conta; feriados da regional). Atraso aceito, data vira hoje. A aprovação bancária final é sempre do usuário no app do Inter; o sistema nunca aprova.
2. Pagou, o **documento único** (contracheque + espelho de ponto + comprovante + espaço da assinatura, com ID único e selo SHA-256) fica **disponível** à colaboradora, sem ir para assinatura.
3. **Assinar**: o clique cria o documento no Autentique e leva direto à página de assinatura dele (único caminho). **Recusar**: motivo de no mínimo 10 letras, definitivo; o documento é gerado com a tarja "A colaboradora se recusou a assinar" (data, hora, motivo) e ID válido. Assinado ou recusado, o documento é distribuído na pasta e no app. A decisão fica **travada enquanto houver conversa aberta ou retificação em andamento**.

**Conversa (chat do recibo)**
4. Chat flutuante (bolha redonda com a foto, igual à do contador) só no recibo, no sistema e no app. Fluxo: **recibo, rubrica(s), conversa**. A colaboradora pode acrescentar **qualquer rubrica a qualquer momento** ("+ rubrica").
5. A conversa só **existe a partir da primeira mensagem** da colaboradora.
6. O **RH trata cada rubrica** num painel ao lado da conversa: regra sugere (veredito Procede, Não procede ou Verificar, texto e esclarecer ou retificar), o RH edita e marca **Esclarecida** ou **Retificar**, e envia um **resumo**. A colaboradora **confirma** ("Está esclarecido") ou **pede revisão** ("Ainda tenho dúvida"). Rubrica nova depois do resumo enviado substitui o resumo pendente.
7. **Quem encerra é a colaboradora** (botão "Encerrar conversa" no cabeçalho, ou ao confirmar o resumo). Duas exceções do sistema: **12 horas sem resposta dela** encerra por inatividade (substitui as 48 horas; o prazo só conta depois da resposta do RH) e **o resumo confirmado com rubricas a retificar encerra e inicia a retificação**.
8. A resposta do RH nunca altera pagamento nem assinatura (o pedido ao contador também não: a assinatura só fica travada enquanto há retificação em andamento). Toda resposta pede "Revisar resposta" e confirmação.
9. Visual padrão do chat: painel lateral claro (cabeçalho branco com foto, faixa SOBRE com as rubricas, balões, separador por dia, campo em pílula com botão redondo de enviar, rodapé sem links). No app, tela cheia. Este padrão vale para o sistema todo (também para a conversa com o contador).

**Retificação**
10. **Fluxo único (decisão de 12/12):** o RH decide as rubricas no painel "Rubricas a tratar" e, **no mesmo envio**, o sistema manda o resumo à colaboradora **e o pedido de correção ao contador**, só das rubricas marcadas "Retificar" (o contador só é acionado quando há demanda da colaboradora). Não existe botão "Retificar recibo" separado. O sistema monta o rascunho **por regra** (cinco regras: horas extras, vale/adiantamento, faltas/atrasos/banco de horas, adicional noturno e líquido), o RH marca e edita, envia ao portal do contador (e-mail de aviso **sem dados pessoais**), compara antes e depois e aprova. O documento antigo fica intocado; o novo ganha **ID `-v2`** e fica disponível para ela decidir de novo.
11. **Para mais:** nunca editar a despesa já paga e baixada. Cria-se **despesa complementar vinculada** ("retifica" e "retificada por"), **ordem nova no Inter só da diferença**, baixa própria e provisão da competência elevada. A data do pagamento do complemento não importa. O documento `-v2` fica disponível depois do complemento pago e traz os dois comprovantes.
12. **Para menos não existe:** a diferença é **descontada do salário seguinte**, por um **registro de desconto pendente** por colaboradora (competência de origem, valor, motivo, vínculo com o documento retificado) que a próxima folha lê, aplica e baixa com o ID do recibo, avisando a colaboradora.

**Telas**
13. **Macro 3 "Pagamento e assinatura"**: lista lateral de pessoas com pílula da fase, detalhe com faixa do ID/selo/baixar e linha do tempo (data e hora ao lado do título), conversa embutida; a lista se recolhe ao abrir uma conversa ("← Pessoas"); a Retificação é etapa extra que só aparece ao apertar o botão.
14. **Tela da colaboradora "Recibo de salário"** (cartão nos acessos rápidos do painel do colaborador): lista de meses em **acordeão** (sem painel lateral). Mês ampliado em **duas colunas**: à esquerda o **recibo em papel com cabeçalho rosa suave**, com rubricas clicáveis (explicação em português simples + "Perguntar ao RH sobre esta rubrica" + etiqueta "Em conversa"); à direita **cartões brancos ligados por setas** (Pagamento realizado, Documento disponível com Baixar PDF, Dúvidas ou Conversa, Recibo corrigido quando houver, e por fim Falta assinar, Assinado ou Recusado). **Só a etapa atual é rosa**, com "Próximo passo" e os botões "Revisar e assinar" e "Não vou assinar".
15. Registro do caso estruturado (sem texto livre) ao fechar cada conversa ou retificação, e agente de RH no 7º dia útil que propõe ajustes no Git (só com autorização para ler produção).

**Fonte dos protótipos (fora do Git, têm dados reais):** `previa-colaborador-recibo.html` (tela da colaboradora e chat), `previa-chat-recibo.html` (sistema, app e RH lado a lado, com a simulação completa), `previa-fechamento-completo.html` (macros 1 a 3 e retificação), `previa-recibos.html` e `previa-extrato.html` (portal do contador), `previa-recibo-duas-colunas-variacoes.html` (opção 7 com a lateral da 11).

## 1. Estrutura das telas

**Macro 1 · Fechamento do ponto** (já no sistema).

**Macro 2 · Fechamento da folha** (3 etapas): Enviar ao contador, Extrato, Recibos.
- A etapa Financeiro foi removida.
- Em Recibos há um botão único **Liberar para pagamento**, ativo só quando todos os recibos estão conferidos. Mostra resumo (pessoas, total, data) e pede segundo clique para confirmar.

**Macro 3 · Pagamento e assinatura** (uma tela só, lista lateral):
- Lista lateral com uma pílula da fase atual por colaboradora (na aba Acompanhamento; na tela de conversas a lista mostra só quem tem conversa aberta).
- Detalhe com faixa do ID/selo/baixar no topo e linha do tempo com data e hora ao lado do título de cada etapa.
- Conversa dentro do detalhe, com respostas indo para o app e as dela chegando aqui.
- **Retificação** como etapa extra, que aparece quando o RH envia o resumo com alguma rubrica marcada **Retificar** (mesmo envio que manda o resumo à colaboradora).

Fases (pílulas): Aguardando liberação, Pagamento solicitado, Agendamento aceito, Documento disponível, Conversa aberta, Assinatura em andamento, Assinado e distribuído, Recusado e distribuído, Retificação a enviar, Retificação com o contador, Novo recibo a conferir, Novo documento disponível.

## 2. Pagamento

- Data de pagamento = **5º dia útil do mês seguinte à competência**, com sábado contando como dia útil (IN MTE 1/1989, CLT art. 459 §1º), considerando feriados nacionais, estaduais e municipais **da regional**. Dez/2026: sábado 05/12.
- Fechamento em atraso: aceita, a data passa a ser hoje e o atraso fica explícito.
- O botão em Recibos **cria a ordem, autoriza e envia ao Inter**. A aprovação final é sempre sua, no app do Inter. O sistema nunca aprova pagamento.
- Cada ordem tem linha do tempo: agendamento solicitado, aceito, pago, com horário.
- Ao confirmar o Pix, o sistema já emite o comprovante e o documento da colaboradora fica disponível.

## 3. Documento, assinatura e distribuição

- Pagou, o **documento único** fica disponível no app da colaboradora, **sem ir para assinatura**. Tem ID único e selo de integridade (SHA-256). Conteúdo: contracheque, espelho de ponto, comprovante de pagamento e espaço da assinatura.
- Ela vê o documento, tira dúvidas e aponta pontos antes de decidir. Mais comum: só assinar.
- Ao clicar em **Assinar documento**, o sistema cria o documento no provedor (Autentique) e **leva a colaboradora direto para a página de assinatura dele**, onde ela assina. Decidido: é o único caminho, porque a assinatura exige a autenticação dela no provedor e não há assinatura embutida na documentação pública.
- Se **recusar**, o documento é gerado do mesmo jeito, com a tarja "A colaboradora se recusou a assinar", data/hora e motivo, e o ID vale. A recusa fica registrada (alimenta o resumo do mês).
- Assinado ou recusado: documento **distribuído** na pasta da colaboradora e no app.
- Decisão bloqueada enquanto houver conversa aberta.

## 4. Conversa

- **Regras reais do código (mantidas):** só a colaboradora encerra a conversa; o RH responde mas não encerra. Prazo de inatividade: pausado enquanto o RH deve responder e conta depois da resposta do RH; **passa de 48 para 12 horas** (decisão de 12/12, ver seção 0). Fechamento automático por inatividade. A resposta do RH não altera pagamento nem assinatura. A resposta pede revisão e confirmação antes de enviar.
- Para o RH aparece como "Atendimento de contracheque": balões (RH à direita em rosa suave, colaboradora à esquerda em branco), estado "Aguardando RH" ou "Aguardando colaboradora" e os pontos apontados no topo.

- Continua no sistema e no app: o que o RH responde aqui vai para o app, e o que ela escreve lá chega aqui.
- O código já faz isso (resposta do RH grava a mensagem e avisa a colaboradora).

## 5. Retificação

Disponível a qualquer momento depois que o documento fica disponível, inclusive antes de decidir e depois de recusar.
1. A colaboradora aponta pontos no recibo e abre conversa com o RH.
2. RH esclarece. Se ela assina depois, acabou. Se há erro, o RH marca a rubrica como **Retificar** no próprio painel "Rubricas a tratar" (fluxo único, sem outro botão ou tela).
3. O sistema monta o **rascunho por regra** (ver seção 6) com as rubricas marcadas; o texto da conclusão de cada uma é o que vai ao contador e à colaboradora.
4. Ao apertar **Enviar resumo e pedir correção** (um só botão): o resumo vai à colaboradora e o pedido vai ao Portal do Contador e o contador recebe um **e-mail de aviso sem dados pessoais** ("há solicitação de correção no portal").
5. O contador vê o cartão "Correção solicitada pelo RH" na pessoa (pontos, conferência, mensagem, anexos) e devolve o recibo corrigido.
6. O RH compara antes e depois e aprova. O documento antigo fica guardado sem alteração; o novo ganha outro ID (`-v2`) e fica disponível para ela. Segue o mesmo fluxo de assinar ou recusar.

Mesmo aviso por e-mail vale para correções do extrato e divergências nos recibos.

### 5.1 Retificação para mais depois do pagamento (financeiro)

Decisão: **a despesa já paga e baixada não é editada.** Nasce um registro novo, ligado ao original.
- **Despesa complementar de retificação**, com a competência original, o valor da diferença e a referência à despesa original. A despesa original mostra "retificada por" e o complemento mostra "retifica".
- **Ordem nova ao Inter** só da diferença, para a mesma pessoa. Mesmo rito: cria, autoriza, envia; a aprovação é sua no app do Inter.
- **Baixa própria** do complemento quando o Inter confirmar. O original continua como estava.
- **Provisão da competência** sobe pela diferença: custo final = original + complemento, com os dois visíveis nos relatórios.
- **Documento v2** (`-v2`) só fica disponível depois que o complemento for pago, e traz o comprovante do original e o do complemento.
- **Data do complemento: decidido, não importa.** Pode ser pago depois; não tem regra de prazo.
- **Retificação para menos: decidido, não se retifica o pagamento.** O valor a menos é **descontado no salário seguinte**. Precisa existir um **registro de desconto pendente** por colaboradora (competência de origem, valor, motivo, link para o documento retificado), que a próxima folha lê e aplica como desconto, com aviso à colaboradora. Quando aplicado, o registro fica baixado com o ID do recibo em que entrou.
- **Achado no código:** hoje uma retificação depois de pagamento ou assinatura é **bloqueada de propósito**. O recibo corrigido recebe o status `needs_financial_treatment` (`previousPaymentRequestId`, `previousExpenseId`) e o erro `DP_PAYROLL_RECTIFICATION_MATERIAL_TREATMENT` diz que RH, Financeiro, contador e advogado devem documentar a solução (`receipts.server.ts`, `rectification-effects.server.ts`). A rota de liberação também recusa recibo com pagamento anterior (`finance.server.ts`). Implementar esse tratamento é o trabalho central desta parte, e a regra jurídica pede revisão de contador e advogado.

## 6. Conferência por regra

Cinco regras iniciais, cada uma dá Procede, Não procede ou Verificar (sem base de comparação = Verificar):
1. Horas extras: espelho de ponto × recibo.
2. Vale e adiantamento: Financeiro × desconto.
3. Faltas, atrasos e banco de horas: ponto fechado × recibo.
4. Adicional noturno: horas noturnas apuradas × recibo.
5. Líquido: proventos − descontos × valor da ordem.
O RH decide sempre. Nenhuma IA decide na hora.

## 6.1 Tela da colaboradora no sistema (web)

- Cartão novo **Recibo de salário** nos acessos rápidos do painel do colaborador (`/dashboard/collaborator`), ao lado de Meu perfil, Meus documentos e Minhas solicitações. Hoje esses cartões estão em `components/collaborator-dashboard-panel.tsx`; **Meus documentos** só mostra o que o DP publicou.
- Tela parecida com a do app: escolhe o mês, vê o documento (ID, selo, contracheque, espelho, comprovante, assinatura), baixa o PDF, aponta pontos e conversa com o RH, assina ou recusa.
- Assinar: o clique cria o documento no Autentique e leva direto à página de assinatura dele. Recusar: motivo de pelo menos 10 letras, definitivo, documento com tarja.
- Decisão bloqueada enquanto houver conversa aberta.
- Usa as mesmas rotas e regras do app (`/api/collaborator/payroll/*`), sem regra duplicada. Só vê o próprio documento e só depois da publicação pelo RH.
- Segue `docs/design/*`. Protótipo: `previa-colaborador-recibo.html`.

## 6.2 Chat do recibo (sistema e aplicativo)

**Decisão:** a conversa da folha acontece por um **chat flutuante** no canto da tela, só na página Recibo de salário (web) e como ícone de chat no canto do aplicativo (mesmo fluxo, tela cheia no celular). Não há conversa sobre outro assunto.

**Fluxo da colaboradora (igual na web e no app):**
1. Abre o chat. Escolhe **o recibo** (mês).
2. Escolhe **a rubrica**, ou várias (salário base, horas extras, adicional noturno, desconto de vale, INSS e as demais do recibo).
3. Conversa livremente com o RH. Pode escolher falar sobre **outra rubrica** do mesmo recibo durante a conversa; cada escolha vira um marcador "Falando sobre: ..." no fio.
4. Encerra pelo botão "Encerrar conversa" do cabeçalho ou confirmando o resumo do RH. Depois pode iniciar uma nova conversa.

**No recibo:** as rubricas em discussão mostram a etiqueta **Em conversa** e a assinatura fica **travada** até a demanda ser finalizada. A conversa abre o aviso na lista de rubricas, tanto no sistema quanto no app.

**Para o RH:** a pílula da pessoa vira "Conversa · aguardando RH", e o detalhe mostra as rubricas em conversa, o fio com os marcadores de assunto e a resposta com confirmação (se a colaboradora não responder em 12 horas, a conversa é encerrada).

**Reaproveitar o bate-papo que já existe (decisão em 12/12):** o chat do recibo usa a **mesma bolha redonda com a foto** que abre a conversa com o contador (`.bolha`, 68px, canto inferior direito, contador de mensagens novas) e o mesmo padrão do painel "Conversa" (cabeçalho com a foto, "Falando sobre", compositor). Referência para copiar: `previa-recibos.html` (funções `painel`, `escrever`, `escolher`, `falarSobre`, CSS `.bolha`). Não criar ícone novo. No aplicativo, a bolha fica no mesmo canto e abre em tela cheia.

### Padrão visual do chat (aprovado em 12/12) — vale para o sistema todo

O chat de conversa (colaboradora com o RH, e depois o do contador) segue o **painel claro**:
- **Painel lateral** de 400 a 430px no canto direito, com cantos arredondados à esquerda (28px) e sombra lateral. No aplicativo, tela cheia.
- **Cabeçalho claro** (fundo branco): foto redonda de 44px, título "Conversa com o RH" (16px, negrito), subtítulo "Recibo de novembro de 2026" e botão × discreto. Não usar cabeçalho escuro.
- **Faixa "SOBRE"**: as rubricas em conversa como fichas rosa, mais uma ficha tracejada "+ rubrica" que abre uma lista para acrescentar outra.
- **Mensagens em balões**: a da colaboradora à direita em rosa claro, a do RH à esquerda em branco com borda; hora e autor dentro do balão ("Você · 10:21"); as quebras de linha digitadas são preservadas; marcadores de assunto centralizados em cinza ("Falando sobre: ...").
- **Campo de escrever**: campo arredondado em forma de pílula que cresce até 120px, com botão redondo rosa de enviar (cinza enquanto está vazio). Abaixo, dois links discretos: "+ Falar sobre outra rubrica" e "Dúvida esclarecida: encerrar".
- **Botão de abrir o chat**: a bolha redonda com a foto, no canto inferior direito, com o contador de mensagens novas. Some enquanto o chat está aberto e volta ao fechar.
- **Fluxo de entrada**: escolher o recibo, depois a rubrica (uma ou várias), depois conversar. A colaboradora pode acrescentar outras rubricas depois, pela ficha tracejada "+ rubrica".
- Já aplicado: `previa-colaborador-recibo.html`, `previa-chat-recibo.html` (sistema e aplicativo) e o cabeçalho do painel do contador (`previa-recibos.html`, `previa-extrato.html`, `previa-fechamento-completo.html`). Código de referência no protótipo: função `chatA` e classes `ca-*`.
- No código real, esse padrão vira o componente de conversa compartilhado entre o chat da colaboradora e o painel do contador, usando os tokens `--ds-*`.

### Lista de recibos da colaboradora (decisão em 12/12)

Cada mês **se amplia na própria lista** (acordeão), sem painel lateral. Dentro do mês ampliado: situação, data do pagamento, ID e selo do documento, o que o documento contém (4 páginas), avisos, resumo da conversa, Baixar PDF, Tirar dúvida (abre o chat), Revisar e assinar e "Não vou assinar". O design interno do bloco ampliado foi escolhido (recibo de caixa interativo, logo abaixo).

### Tratamento por rubrica e resumo para confirmar (decisão em 12/12; substitui "uma rubrica por vez")

**Regra:** a colaboradora pode acrescentar **qualquer rubrica a qualquer momento** da conversa. Quem organiza é o RH, rubrica por rubrica, num **painel ao lado da conversa**.

**Painel "Rubricas em conversa" (lado do RH):**
- Um cartão por rubrica levantada, com nome, valor e a etiqueta **Em análise**, **Esclarecida** ou **Retificar**.
- O sistema **sugere por regra**: veredito (Procede, Não procede ou Verificar), a conclusão em texto e a sugestão de esclarecer ou retificar. As cinco regras iniciais são as mesmas da seção 6 (horas extras, vale/adiantamento, faltas/atrasos/banco de horas, adicional noturno e líquido).
- O RH **edita a conclusão** e marca **Esclarecida** ou **Retificar**. Nada é decidido sozinho pelo sistema.
- Rodapé do painel: **"Enviar resumo à colaboradora"**, habilitado só quando todas as rubricas têm decisão. Pede uma confirmação inline e envia.
- Se a colaboradora acrescentar uma rubrica depois do resumo enviado, o resumo pendente fica **substituído** e o RH precisa tratar a nova rubrica e enviar outro.

**Resumo no chat da colaboradora:** cartão "Resumo do RH" com a conclusão de cada rubrica ("Esclarecida" ou "Será corrigido") e dois botões: **Está esclarecido** (confirma) ou **Ainda tenho dúvida** (pede revisão, e a conversa continua).

**Encerramento:** quem encerra é **a colaboradora, ao confirmar o resumo** (compatível com a regra do código de que só ela encerra).
- Se não houver rubrica a retificar, a conversa fecha e a assinatura destrava.
- Se houver rubricas a retificar, a conversa fecha e a **retificação começa sozinha** para essas rubricas (recibo e rubricas ficam "Em retificação" e a assinatura continua travada até o novo documento).
- Ela também pode encerrar por conta própria ("Dúvida esclarecida: encerrar"), como já existe no código.

**Viabilidade (conferida):**
- A conversa atual **não guarda rubricas** nem decisão por rubrica. É preciso acrescentar à conversa: lista de rubricas levantadas (com carimbo de quando), uma revisão por rubrica (`status`, conclusão, quem decidiu e quando) e um tipo de mensagem "resumo" com estado (pendente, confirmado, revisão pedida, substituído). Mudança de modelo e de rota. ◐
- Sugestão por regra: lógica nova e simples no servidor, usando o espelho de ponto e o recibo já lidos. ◐
- Confirmar o resumo como encerramento reaproveita a ação de encerrar da colaboradora. ✔
- O início automático da retificação ao confirmar liga com o estado de etapa por pessoa (seção 6.2). ◐
- Para o agente do 7º dia útil (seção 7), cada rubrica tratada vira um registro de caso estruturado (rubrica, veredito da regra, decisão do RH, confirmou ou pediu revisão, retificou ou não), sem texto livre.
- Prazo de 48 horas: continua pausado enquanto o RH deve responder e passa a contar quando o resumo é enviado.

**Lado do RH sem a lista de pessoas:** ao abrir uma conversa, a lista de pessoas se recolhe para dar espaço ao painel de rubricas, com o botão "← Pessoas" para voltar.

Protótipo: `previa-chat-recibo.html` (botão "Simular uma conversa completa" percorre tudo, até a retificação).

**Encerramento por inatividade: 12 horas (decisão em 12/12; antes era 48 horas).** Se a colaboradora não responder em **12 horas** depois da última resposta do RH (ou do resumo enviado), o sistema **encerra a conversa**. O prazo só conta depois que o RH responde; enquanto o RH deve responder, fica pausado. O resumo pendente fica "substituído", e as rubricas ainda sem confirmação voltam para o RH decidir (sem retificação automática). A conversa encerrada pode ser reaberta pela colaboradora como nova conversa. No código, hoje o prazo é de 48 horas (`closeInactivePayrollConversations`): é preciso trocar a constante e o texto "O prazo de 48 horas começa após a resposta". Ponto aberto: confirmar se as 12 horas contam horas corridas (sugestão: sim, para ser simples). **Visual mais enxuto do chat:** sem a linha de links no rodapé; "encerrar" virou um link discreto ao lado do subtítulo no cabeçalho.

**Ajustes finais do chat (12/12):**
- **Encerramento voluntário visível:** botão **"Encerrar conversa"** (com borda, cor de destaque) no cabeçalho do chat, ao lado do ×. Aparece depois da primeira mensagem e some quando a conversa já está encerrada. O link escondido anterior foi removido. A colaboradora também encerra ao **confirmar o resumo** do RH.
- **Rodapé minimalista:** só o campo em pílula e o botão redondo de enviar, sem linha de links.
- **Separador por dia:** em toda conversa (chat da colaboradora no sistema e no aplicativo, e a conversa vista pelo RH) aparece uma linha fina com a data quando o dia muda ("Hoje · 11/12/2026", depois "12/12/2026"). A hora fica dentro de cada balão.
- **A conversa só existe para o RH depois da primeira mensagem** da colaboradora. Escolher recibo e rubrica ainda não cria conversa nem aparece na fila do RH (alinhado ao código: a conversa abre com a primeira mensagem).
- **Lado do RH:** ao abrir uma conversa, a lista de pessoas se recolhe ("← Pessoas" para voltar) para abrir espaço ao painel de rubricas.
- **Mensagens com quebra de linha** preservam as linhas digitadas.

### Painel do RH na conversa: alternativas de design (12/12, aguardando escolha)

`previa-conversa-rh-alternativas.html`: a opção 1 é a tela atual (conversa ao centro, "Rubricas em conversa" à direita); 2 a 7 são alternativas com os mesmos dados e regras: 2 três colunas (pessoas, conversa, rubricas), 3 faixa de rubricas no topo, 4 uma rubrica por vez com a conversa dela, 5 conversa em cima e mesa de decisão embaixo, 6 prévia do resumo como a colaboradora verá, 7 chips de rubrica com gaveta de decisão. Todas mantêm: regra sugere, RH edita a conclusão, Esclarecida ou Retificar, "Enviar resumo à colaboradora" só com tudo decidido. Escolha pendente. Ajuste pedido em 12/12 na opção 6: o painel se chama **"Rubricas em discussão"** (não "Resumo para a colaboradora") e cada rubrica **recolhe e abre com clique** (seta no cabeçalho, nunca ao passar o mouse); recolhida mostra nome, situação, valor e a primeira linha da conclusão. O mesmo nome vale para o painel do RH em todas as opções. **Lateral esquerda padrão (pedido em 12/12):** todas as opções usam o **trilho de fotos** já usado nos outros macros (recolhido por padrão só com as fotos, abre ao passar o mouse com título "Colaboradoras · N", busca e A–Z, a pessoa atual marcada e a pílula da fase). Na opção 2 ele fica sempre aberto. **Painel lateral direito recolhível (pedido em 12/12):** o painel "Rubricas em discussão" inteiro recolhe e abre **com clique** no cabeçalho (seta); recolhido vira uma faixa fina de 52px com a seta, a contagem de decididas (ex.: 2/3) e o título na vertical, e a conversa ocupa o espaço. Vale nas opções com painel à direita (1, 2 e 6).

### Foto em cada mensagem e painel de rubricas (12/12)

- **Foto de quem fala, em toda mensagem, no sistema e no app (regra geral):** a colaboradora aparece com a foto dela e o **RH com a foto de quem respondeu de fato** (por exemplo, a pessoa do RH do RH), com o nome ao lado da hora ("pessoa do RH · RH · 10/12 · 18:05"). Sem foto no cadastro, aparecem as iniciais, como no trilho de fotos. O resumo enviado também leva a foto e o nome de quem enviou. Vale nas duas pontas: a colaboradora vê quem do RH está respondendo, e o RH vê com quem está falando. Dado: a foto do perfil (`bizneo-profile`) e o nome do usuário que enviou a mensagem, gravados na mensagem. Protótipo: `previa-painel-rubricas-6-versoes.html`. Falta aplicar no protótipo do chat da colaboradora (`chatA`) e no do aplicativo.
- **Painel de rubricas, só na opção 1:** nome, posição e design em revisão. `previa-painel-rubricas-6-versoes.html` traz 6 versões: (1) "Rubricas a tratar" à direita, linhas recolhíveis com status e barra de progresso, faixa recolhida com uma bolinha numerada por rubrica; (2) "Pontos do recibo", cartões numerados e faixa mínima só com a contagem; (3) "Sobre" em chips no topo da conversa, com a decisão numa gaveta; (4) "Tratamento das rubricas" em gaveta acima do campo de resposta; (5) "Rubricas levantadas" à esquerda da conversa; (6) "Decidir e resumir" com duas abas (Decidir e Resumo da colaboradora). Escolha pendente.


**Fluxo único do RH (12/12):** o painel "Rubricas a tratar" decide tudo. Um botão envia o resumo à colaboradora e, só se houver rubricas marcadas "Retificar" (demanda da colaboradora), abre o pedido ao contador no mesmo ato, com aviso por e-mail sem dados pessoais. Depois do envio o painel mostra "Resumo enviado · aguardando a colaboradora" e "Correção pedida ao contador", a conversa recebe a linha "Pedido de correção enviado ao contador · rubricas" e a pílula da pessoa vira "Retificação com o contador". Sem rubricas a retificar o botão fica "Enviar resumo à colaboradora" e o contador não é acionado. Protótipo: `previa-painel-rubricas-6-versoes.html`.
**Ponto a confirmar:** momento do pedido ao contador. Proposta atual: **junto com o resumo** (um só clique). Alternativa: só depois que a colaboradora confirmar o resumo (evita pedido desnecessário se ela mudar o entendimento, mas atrasa até 12 horas e exige segundo passo do RH). Se a colaboradora responder "Ainda tenho dúvida" numa rubrica já enviada ao contador, o RH precisa poder **cancelar o pedido daquela rubrica** (a definir).

### Lista lateral só com conversas abertas e histórico (12/12)

Na tela de conversas do RH, o trilho de fotos da lateral esquerda mostra **somente quem está com a conversa aberta** (título "Conversas abertas · N"), cada uma com a pílula da situação (aguardando RH, resumo enviado, retificação com o contador). **Sem conversa aberta a lista fica vazia** ("Nenhuma conversa aberta no momento") e a tela mostra um aviso. Ao ser encerrada (pela colaboradora, resumo confirmado, inatividade ou retificação), a pessoa **sai da lista**; **só fica o histórico**, em leitura, no "Histórico recente" da tela e na ficha dela em "Pagamento e assinatura". Se ela abrir **outra conversa**, a pessoa volta à lista como "2ª conversa" e a tela traz o **histórico da conversa anterior** acima (esmaecido, com o divisor "Conversa anterior encerrada em ... · resumo confirmado" e depois "Nova conversa · data"). O painel de rubricas passa a tratar só as rubricas da nova conversa. A lista completa de pessoas com fase continua na aba Acompanhamento, que mostra todas.
Dado: a lista vem das conversas com `status: open`; o histórico lê as conversas anteriores da mesma colaboradora (`dp_payrollConversations`, mensagens por `conversationId`), sem copiar texto. Protótipo: `previa-painel-rubricas-6-versoes.html` (botões azuis "Conversa aberta", "Encerrada", "Nova conversa com histórico").

### Recibo ampliado no mês (escolha em 12/12: opção 21, "recibo de caixa", tornada interativa)

Ao ampliar o mês, a colaboradora vê o **recibo como um papel** (nome da empresa, mês, situação e data do pagamento, rubricas, linha do **LÍQUIDO** em destaque, ID e selo, e a lista do que o documento contém), no mesmo espírito da tela do contracheque do aplicativo.
- **Cada rubrica é clicável.** Ao tocar, abre uma explicação em português simples logo abaixo: se é provento ou desconto, o que é e como é calculado (por exemplo, horas extras com adicional de 50%, adicional noturno de 20% entre 22h e 5h, vale como o adiantamento de 15/11). Só uma rubrica fica aberta por vez.
- **Atalho "Perguntar ao RH sobre esta rubrica"** dentro da explicação: abre o chat já com o recibo e a rubrica escolhidos. Se a conversa anterior já estava encerrada, começa uma nova. Se já há conversa aberta, a rubrica é acrescentada ("Agora também sobre: ...").
- **Etiqueta "Em conversa"** nas rubricas em discussão, e a assinatura continua travada enquanto a conversa estiver aberta.
- Abaixo do papel ficam os botões: Baixar PDF, Tirar dúvida, Revisar e assinar e "Não vou assinar". Depois de assinado, some o atalho de perguntar.
- **Viabilidade:** o servidor e o aplicativo já trazem a explicação pública de cada rubrica (`publicExplanation` do catálogo de rubricas, usado pela linha `ExplainedRow` do aplicativo). A tela web reaproveita esse mesmo texto, sem criar texto novo. O que falta é só a tela web e o atalho para o chat. ✔/◐
- Os outros 29 estilos ficam descartados (arquivo `previa-recibo-ampliado-30-opcoes.html`, apenas para consulta).

**Layout final escolhido (12/12): modelo 7 do arquivo de variações, com a lateral em cartões.** (`previa-recibo-duas-colunas-variacoes.html`, opção 7, com a lateral da opção 11.)
- **Esquerda:** recibo em papel com **cabeçalho rosa suave** (empresa, mês, situação e data do pagamento) e as rubricas clicáveis (explicação e "Perguntar ao RH") abaixo, LÍQUIDO em destaque, ID, selo e conteúdo.
- **Direita:** **cartões brancos ligados por setinhas**, na ordem do que aconteceu. Só a **etapa atual** fica **rosa** (fundo e borda rosa suaves), com o rótulo "Próximo passo" e os botões de ação ("Revisar e assinar", "Não vou assinar"). As etapas concluídas ou futuras ficam brancas.
- Etapas: Pagamento realizado, Documento disponível (Baixar PDF), Dúvidas ou Conversa com o RH (Tirar dúvida ou Abrir o chat), Recibo corrigido (quando houver), e por fim Falta assinar, Assinado por você ou Você recusou a assinatura.
- As outras 10 variações ficam descartadas, só para consulta.

**Duas colunas no mês ampliado (12/12):**
- **Coluna da esquerda:** o recibo em papel, com as rubricas clicáveis e as explicações.
- **Coluna da direita:** uma **linha do tempo vertical** com "O que aconteceu" e "O que falta":
  1. Pagamento realizado (data e Pix do Banco Inter);
  2. Documento disponível, com o botão Baixar PDF;
  3. Dúvidas ou Conversa com o RH (aberta ou encerrada, com as rubricas), com o botão Tirar dúvida ou Abrir o chat;
  4. Recibo corrigido (só quando houve retificação, com a diferença paga e o documento anterior guardado);
  5. Último passo: **Falta assinar** (destacado em rosa, com **Revisar e assinar** e **Não vou assinar**), ou **Assinado por você**, ou **Você recusou a assinatura**.
- Enquanto houver conversa aberta, "Falta assinar" avisa "Encerre a conversa com o RH para poder decidir" e os botões ficam desabilitados.
- "Não vou assinar" abre o motivo (mínimo de 10 letras) dentro da própria coluna.
- Em telas estreitas, as colunas viram uma só (recibo em cima, linha do tempo embaixo).
- Os mesmos passos alimentam, no lado do RH, a linha do tempo da tela Pagamento e assinatura.

**Status acompanha o que o RH faz (nova regra):**
- O RH clica em **Enviar para retificação** → a conversa é **encerrada pelo sistema** ("encaminhada para retificação"), o chat fica sem campo de escrita e a retificação passa à frente.
- Recibo e rubricas ficam com a etiqueta **Em retificação**, e a assinatura continua travada.
- Estados na lista do RH: Conversa · aguardando RH ou colaboradora → Retificação com o contador → Novo recibo a conferir → Novo documento disponível → (assinatura) → Assinado ou Recusado e distribuído.
- A colaboradora recebe aviso a cada mudança relevante e, no fim, o novo documento fica disponível.
- Vale para sistema e app.

**Viabilidade (conferida no código):**
- **Uma conversa ativa por recibo/mês:** já existe (`activeConversationId` por prévia). Escolher o recibo no chat equivale a escolher a competência. ✔
- **Conversa só antes da decisão de assinatura:** já existe (`DP_PAYSLIP_CONVERSATION_FINAL`). ✔
- **Rubricas no recibo:** o recibo impresso já tem linhas com código de rubrica (`printed.lines`, `payrollRubricCatalogId`). ✔
- **Rubrica dentro da conversa:** **não existe hoje**. A conversa não guarda assunto. É preciso acrescentar a lista de rubricas e o marcador de assunto na conversa e nas mensagens. Mudança pequena de modelo e de rota. ◐
- **Encerramento pelo sistema ao enviar para retificação:** **contraria a regra atual** ("o encerramento é decisão do colaborador"). Precisa de um motivo de encerramento novo (`rectification`) e de revisão da regra. ◐
- **Estado da retificação no recibo:** o status `needs_financial_treatment` existe, mas não há um estado simples para a lista ("em retificação"). Precisa derivar um estado de etapa por pessoa. ◐
- **Chat no app:** o app já tem conversa dentro da tela do contracheque (`PayrollScreen.kt`: `payrollChatTarget`, `activeThread`, `canOpen`). Falta o ícone flutuante, a escolha de recibo e rubrica, e as etiquetas "Em conversa" e "Em retificação". Exige nova versão do aplicativo (APK). ◐
- **Chat na web:** não existe tela web de recibo hoje. Página nova e widget de chat usando as mesmas rotas do app (`/api/collaborator/payroll/conversations`). ◐
- **Travar assinatura enquanto há conversa:** já existe no servidor. Falta travar também durante a retificação. ◐
- **Risco:** o RH vê o texto da dúvida, mas a conversa e os pontos têm dados pessoais. O registro para o agente do 7º dia útil (seção 7) continua só com categorias, sem texto livre.

**Protótipos:** `previa-chat-recibo.html` (sistema, app e RH lado a lado, com a simulação da retificação) e `previa-colaborador-recibo.html` (tela de recibo no padrão do sistema).

## 7. Registro do caso e agente que aprende

- Ao fechar cada retificação ou conversa, o **sistema grava um registro estruturado**: mês, regional, tipo de ponto, alegação (categoria), resultado da regra, decisão do RH, retorno do contador, assinou/recusou depois, dias para resolver. Sem nomes nem texto livre.
- No **7º dia útil** de cada mês, o agente de RH (Natasha Romanoff, via CLI ou agendado por API) lê os registros do mês e escreve **propostas** (novas regras, textos prontos, ajustes das instruções) no Git, com origem e data, para o usuário revisar. O agente não reescreve as próprias instruções.
- O agendamento lê produção: só configurar com autorização explícita.

**Decisões do usuário em 15/12/2026 sobre as pendências (valem sobre trechos anteriores):**
- Jurídicas: **J-1** sem impacto jurídico, mantém o encerramento ao confirmar o resumo ou após 12 horas sem resposta. **J1** o documento de recusa vale como prova de que a pessoa viu e recusou; mantém. **J2** manter o relógio do servidor, sem carimbo do tempo ICP-Brasil. **J-A** o motivo da recusa não tem tamanho mínimo e pode ficar em branco. **J-B** a ciência do espelho fica no pacote e não deve haver texto "assinar não é quitação". **J-C** contracheque e espelho são recusados juntos. **J-D** retenção de 5 anos. **J-P6a-2** o pedido ao contador fica guardado até corrigir ou aceitar como está.
- **Retificação independente da conversa (J-P6a-1/3):** a conversa é só o canal para a colaboradora apontar a rubrica; a retificação nasce da decisão do RH ao enviar o resumo e não depende de ela confirmar, ter dúvida ou ficar sem responder. O RH não precisa poder abrir retificação sem conversa. Quem aceita "manter como está" é o RH com permissão de atendimento. A trava de assinar e recusar dura enquanto houver pedido aberto, e o RH vê há quantos dias cada um espera, sem prazo automático. Não há pedido criado em produção antes desta regra.
- **Contador (item 8):** recebe só as rubricas marcadas, com o recibo inteiro visível e a rubrica questionada em destaque (o destaque entra com o P6b). **Nova conversa (item 9):** sim, uma por versão do documento, com o histórico preservado. **Lembrete (item 10):** sim, para quem não clica em assinar, com estado "pendente de assinatura" no resumo do mês; prazo sugerido de 3 dias. **Comprovante (item 11):** dentro do PDF que vai para assinatura. **LGPD no chat (item 12):** não precisa de aviso; a foto de quem escreve já é copiada para a mensagem.
- **Critérios "Procede/Não procede" (item 6):** aprofundar depois; o veredito segue "Verificar". **Novas regras de sugestão (item 7):** esperar os casos reais do registro do caso (`dp_payrollCaseRecords`) e orientar o agente do 7º dia útil a documentar as categorias recorrentes como candidatas, sem implementá-las.
- **Inter e sábado (item 13):** o usuário acredita que aceita, mas a documentação pública consultada não confirma; só se confirma com um caso real.

**Revisão do Doc Brown no P6a refeito (15/12/2026; três rodadas, texto integral nos registros do chamado):** a segunda rodada bloqueou o commit porque o motivo de "manter como está" não chegava à colaboradora quando a conversa já estava fechada; a terceira liberou o commit depois da correção na web, **com condição para a promoção a produção: o Coala Go precisa mostrar a decisão (`decisions`) e o texto novo da trava, ou a lacuna ser aceita por escrito até o próximo APK**. Conforme depois das correções: histórico preservado ao reabrir (`history`), chave do aviso por resumo, falha fechada com mais de 50 pedidos abertos, o contador vê só código, nome, lado e valor, e nada toca registro, tratamento ou documento de ponto. A decisão e o motivo de "manter como está" vão para a conversa ativa, para a leitura da própria colaboradora (`decisions`, mostrada na web) e por aviso. Sem teste de renderização da página web para esse bloco (só o contrato do servidor e a leitura são testados). **Pendências nomeadas:** (a) alerta ao responsável quando um pedido passa de N dias aberto (o usuário decidiu que não há prazo automático; N a definir se quiser alerta); (b) **trava órfã**: o código anterior gravava a trava ao confirmar o resumo, sem pedido; conferir em produção, com autorização de leitura, se existe prévia travada sem pedido, e criar o caminho de limpeza se existir; (c) texto da trava no Coala Go ("até chegar o recibo corrigido") e exibir a decisão do RH no app, no próximo APK; (d) `keepAsIs` ainda não confere `supersededBy` nem assinatura dentro da transação (antes do P6b); (e) retenção do pedido `document-policy` contra a decisão de 5 anos; (f) aviso perdido por queda e troca de contador (P6a-5/6); (g) pergunta ao advogado: assinar o contracheque depois de o RH manter uma rubrica que ele mesmo reconheceu como errada pode ser lido como concordância? O parecer do Doc Brown recomenda a opção B (manter com justificativa visível à colaboradora, já implementada) como mínimo; (h) a trava adia também a ciência do espelho de ponto (J-C, decisão de negócio); (i) retificação que mude horário deve passar pelo ajuste de ponto com o original preservado (P6b).

## 8. Pontos em aberto

- Prazo de assinatura: o que acontece se ela nunca clicar em assinar? (sugestão: lembrete e estado "pendente de assinatura" visível no resumo do mês)
- Comprovante **dentro** do PDF assinado (como no protótipo) ou separado no app: o PDF atual não inclui o comprovante.
- Aceite de sábado como data de pagamento pelo Inter (agendamento para 05/12/2026): não verificado.
- Como uma linha de Pix salarial no extrato do Inter é tratada depois de já liquidada pelo caminho do pagamento: não verificado.
- Resumo do mês por regional (quem assinou, quem recusou, motivos): tela a desenhar depois.
- **12 horas**: horas corridas (sugestão) ou só em horário comercial?
- **Momento do pedido ao contador** (junto com o resumo, ou só após a confirmação dela) e **cancelar pedido** de rubrica quando ela pede revisão: ver "Fluxo único do RH".
- Resumo não confirmado quando a conversa se encerra por inatividade: as rubricas voltam para o RH decidir (sem retificação automática). Confirmar com o usuário.
- As **cinco regras** de sugestão cobrem só parte das rubricas; para as demais, o painel do RH começa sem sugestão. Definir quais regras entram depois.
- "Retificar" é por rubrica no resumo, mas o documento corrigido (`-v2`) é do recibo inteiro. Confirmar se o contador recebe só as rubricas marcadas ou o recibo todo.
- Depois de um `-v2`, a colaboradora pode abrir nova conversa sobre o novo documento? (sugestão: sim, uma nova conversa por versão do documento).
- Como o aplicativo mostra os "pontos apontados" hoje: não conferido.
- Textos de explicação das rubricas na tela web: vêm do catálogo (`publicExplanation`); rubricas sem texto mostram só nome e valor.

## 9. Estado do código local

Worktree `Coala-OP-prazo-pagamento`, branch `feat/dp-prazo-pagamento`, **sem commit**.
- Pronto e testado: prazo do 5º dia útil com feriados da regional; rota `POST /api/dp/payroll-cycles/finance/release` (cria, autoriza e envia ao Inter, com ator humano e idempotência); botão "Liberar para pagamento" em Recibos; remoção da etapa Financeiro; testes de servidor, unitários e de integração; contratos de segurança e documentação de fluxo atualizados.
- Não feito: chat do recibo (6.2) com rubricas e encerramento pela retificação; tratamento financeiro da retificação (5.1), incluindo o registro de desconto pendente para o salário seguinte; tela web da colaboradora (6.1); tela Pagamento e assinatura (lista lateral, linha do tempo, conversa no detalhe); documento disponível antes da assinatura e início da assinatura no clique; documento com tarja na recusa; etapa Retificação com rascunho por regra; portal do contador com correção e e-mail de aviso; registro do caso; agendamento do agente; resumo do mês.
- Antes de qualquer commit: revisão do Doc Brown (toca documento de ponto), rodar o E2E `dp-payroll-ui` (não foi rodado), atualizar `docs/engineering/flows/payment-requests.md`, revisão de código.
- Nada de commit, push, PR, migração em banco real, publicação ou deploy sem autorização explícita. Correção de login do portal (`fix/portal-contador-login`) também aguarda autorização.

## 10. Pacotes de implementação (na ordem)

**Regras para todos os pacotes**
- Um pacote por worktree e por branch. Antes de instalar, compilar ou rodar E2E, conferir `df -h` (mínimo de 15 GB livres).
- Nenhum commit, push, PR, migração em banco real, publicação ou deploy sem autorização explícita do usuário. Nunca `git add .` nem `git add -A`.
- Tudo que toca registro, tratamento ou documento de ponto passa pela revisão do **Doc Brown** antes do commit.
- Toda rota nova usa `secureRoute`; rodar `npm run check:security-contracts` e atualizar `docs/engineering/security-contract-inventory.md`, `surface-inventory.md` e `surface-flow-matrix.csv`. Tipos: `NODE_OPTIONS=--max-old-space-size=8192 npx tsc --noEmit` (único erro conhecido: `@/assets/brand/logosidebar.png`).
- Interface: seguir `docs/design/*` e os componentes reais, sem CSS inventado. Campos de dinheiro seguem a regra do `AGENTS.md` (formato BRL ao digitar, decimal canônico no servidor), com teste de digitação, colagem e limpeza.
- Dados pessoais: e-mails e avisos sem dados pessoais; registros de caso sem texto livre; nada de credenciais bancárias em scripts.
- Atualizar `docs/engineering/flows/dp-payroll.md` e `docs/engineering/flows/payment-requests.md` quando o fluxo mudar. Rodar server-unit, unit, integration e o E2E `dp-payroll-ui` (ainda não rodado).

**P0 · Fechamento já feito no worktree `Coala-OP-prazo-pagamento`** (prazo do 5º dia útil, botão "Liberar para pagamento", etapa Financeiro removida). Falta: E2E, atualizar `payment-requests.md`, revisão do Doc Brown e autorização para commit.

**P1 · Documento disponível, assinatura no clique e tarja na recusa**
- **Status 12/12/2026 (P2, servidor):** conversa por rubrica, resumo (pendente/confirmado/revisão/substituído), 12 horas, autoria com foto, histórico e sugestão por regra implementados. **Decisão pendente do RH/produto:** os critérios para a regra sugerir “Procede” ou “Não procede” (hoje o veredito é sempre “Verificar”, com fatos do espelho, para não inventar causa de pagamento). Padrão adotado sob a autorização geral, a revisar: horas corridas nas 12 horas; histórico = conversas encerradas do mesmo recibo; pedido ao contador junto com o resumo fica para o P6. A decisão de assinar/recusar fica travada (`rectificationPending`) depois de um resumo confirmado com rubrica a retificar, até o P6 entregar o recibo corrigido; não há tela que alcance isso antes do P3/P4. Pendências nomeadas do Doc Brown: **J-1** (decisão jurídica) efeito do aceite do resumo e do encerramento por inatividade sobre contestação posterior; os textos das telas não devem afirmar quitação nem renúncia; **P-B** mostrar o prazo de 12h com data e hora e avisar antes de encerrar (P3/P4); **P-D** a URL da foto copiada para a mensagem não acompanha troca ou exclusão da foto no perfil: definir referência por `uid` ou retenção registrada; **P-E** aviso na tela para não informar dados de saúde ou de terceiros em textos livres e retenção documentada do chat.
- **Status 12/12/2026 (P1b):** recusa pessoal gera o documento com tarja (nome, data/hora, motivo integral), assinado pelo e-CNPJ, no Acervo, com retomada. **P1c movido:** a trava durante retificação passa para o P6 (não há modelo de retificação antes do P2/P6); “disponível só depois do pagamento” já é garantido no servidor pelo portão de pagamento da assinatura e da recusa, mas a liberação automática da prévia após o pagamento segue manual (RH) e entra no P5. Pendências nomeadas da revisão do Doc Brown: **J1** (decisão jurídica) valor do documento de recusa assinado só pela empresa, a consultar com o advogado; **J2** (decisão jurídica) a data e a hora da recusa vêm do relógio do servidor e o e-CNPJ destacado não traz carimbo do tempo ICP-Brasil: decidir se basta ou se o carimbo é exigido; **B3** falta procedimento e alerta para recusa parada em `pending_storage` (reconciliação por RH/TI); **LGPD** o motivo é texto livre e pode conter dado sensível: a tela de recusa (P4/P7) deve avisar que “o texto que você escrever entra no documento e fica arquivado com ele”, e o motivo não vai para logs; **webhook** a recusa feita no link da Autentique ainda não gera o documento. Texto do registro de recusa e caracteres aceitos no motivo (sem emojis e outros alfabetos, recusados na entrada) estão em `closingRefusalText` e no schema.
- **Status 12/12/2026:** P1a (comprovante do Pix dentro do documento assinado; assinatura bloqueada enquanto a ordem salarial não está paga) em PR. Restam no P1: documento com tarja na recusa, trava durante retificação, disponibilidade automática após o pagamento e a confirmação antes de assinar (UI). A recusa depois do documento criado no Autentique deixa de ser caso, porque o documento só é criado após a confirmação.
- Arquivos: `payroll-signature.server.ts`, `delivery.server.ts`, `pdf-pages.server.ts`, `payroll-preview.server.ts`, rotas `src/app/api/collaborator/payroll/signature` e `previews`, webhook `/api/webhooks/autentique`.
- Mudanças: pagamento confirmado passa o documento a "disponível" sem criar nada no Autentique (`signatureStatus: not_started`); o clique em assinar cria o documento e devolve o link da colaboradora; a recusa passa a **gerar o documento com a tarja** (data, hora, motivo) e ID válido; o PDF único passa a **incluir o comprovante** (decidir em 8); estado "pendente de assinatura" se ela nunca clicar.
- Testes: server-unit da assinatura (clique, recusa, webhook), integração, e a regra "decisão travada com conversa aberta ou retificação em andamento".
- Aceite: pagar não cria documento no provedor; assinar leva à página do Autentique; recusar gera PDF com tarja e ID; assinado e recusado são distribuídos.

**P2 · Modelo da conversa por rubrica, resumo e 12 horas (servidor)**
- Arquivos: `payroll-conversations.server.ts`, `model.ts` (schemas), rotas `src/app/api/collaborator/payroll/conversations` e rota do RH correspondente, `payroll-notification.server.ts`.
- **Autoria em cada mensagem:** gravar `authorId`, `authorName` e `authorPhotoUrl` (foto do perfil de quem enviou; a do RH é a de quem respondeu de fato). **Histórico:** consulta das conversas anteriores da mesma colaboradora (por `employeeId`), encerradas, em leitura.
- Dados novos na conversa: `rubrics[]` (nome, código do catálogo, momento em que foi levantada), `rubricReviews{}` (`status` em análise, esclarecida ou retificar, conclusão, quem decidiu e quando), mensagens do tipo `summary` com `state` (pendente, confirmado, revisão pedida, substituído) e `closeReason` (colaboradora, resumo confirmado, inatividade, retificação).
- Regras: a conversa abre com a **primeira mensagem**; rubrica nova invalida o resumo pendente; confirmar o resumo encerra e, havendo rubricas a retificar, aciona a retificação (P6); **prazo de 12 horas** (trocar a constante `deadline`, hoje 48 horas, e os textos "O prazo de 48 horas começa após a resposta"); `closeInactivePayrollConversations` encerra com o motivo `inactivity` e deixa o resumo "substituído".
- Sugestão por regra: função no servidor que, para cada rubrica, devolve veredito, texto e sugestão, a partir do espelho de ponto e do recibo já lidos (cinco regras iniciais).
- Testes: server-unit (estados do resumo, rubrica nova, 12 horas, primeira mensagem), concorrência por revisão (CAS), segurança (colaboradora só lê a própria conversa).

**P3 · Componente de conversa compartilhado (padrão claro) e lado do RH**
- Arquivos: novo componente em `src/features/dp/payroll-cycle/` (ou `src/components/`), `payroll-conversation-queue.tsx`.
- Painel claro (cabeçalho branco com foto, SOBRE, **foto de quem fala em cada balão**, separador por dia, pílula de enviar, "Encerrar conversa"). **Lateral esquerda = trilho de fotos só com conversas abertas** ("Conversas abertas · N", vazio quando ninguém abriu; encerrada sai da lista e fica só no histórico; nova conversa traz o histórico anterior esmaecido com divisor). Lado do RH: conversa ao centro e **painel "Rubricas a tratar"** (nome em revisão) ao lado, **recolhível com clique** (faixa com uma bolinha numerada por rubrica) (cartão por rubrica, regra, texto editável, Esclarecida ou Retificar, um **único botão** que envia o resumo à colaboradora e, havendo rubricas "Retificar", o pedido ao contador (rótulo "Enviar resumo e pedir correção"; bloco "Vai ao contador" mostra o que será enviado; confirmação inline); lista de pessoas que se recolhe.
- Testes: unitários de renderização e do estado do botão de resumo; Playwright do fluxo do RH.

- **Status 12/12/2026 (P3):** `payroll-chat.tsx` (componente claro compartilhado: foto de quem fala, separador por dia, resumo com ações da colaboradora, campo em pílula, "Encerrar conversa" só para ela), `payroll-chat-model.ts` (lógica pura: dia, prazo com data e hora, trava do resumo), `payroll-conversation-rubrics.tsx` (painel "Rubricas a tratar", recolhível, sugestão da regra + conclusão editável, Esclarecida/Retificar, envio do resumo com confirmação) e fila do RH reescrita ("Conversas abertas · N", histórico das encerradas do mesmo recibo). Fica para o P4 o uso do componente pela colaboradora (trilho de fotos, aviso do prazo de 12h antes de encerrar). Nome final do painel de rubricas segue em aberto (nome de trabalho mantido). Não há consulta nova: a fila e o detalhe usam as mesmas rotas do P2.

**P4 · Tela web "Recibo de salário" da colaboradora**
- Arquivos: `src/components/collaborator-dashboard-panel.tsx` (novo cartão), nova página sob `src/app/dashboard/collaborator/`, componentes em `src/features/dp/payroll-cycle/` (ou `features/hr/`), reaproveitando as rotas `/api/collaborator/payroll/*`. Referência de estilo: `src/features/hr/documents/own-documents-page.tsx`.
- Telas: lista de meses em acordeão; mês ampliado em duas colunas (recibo em papel com cabeçalho rosa e rubricas clicáveis com `publicExplanation`; cartões com setas à direita, só a etapa atual em rosa); chat do P3 em painel lateral aberto pela bolha; assinar leva ao Autentique; recusar pede o motivo dentro da coluna.
- Testes: Playwright (acordeão, rubrica abre e pergunta, chat trava a assinatura, recusa, assinatura), acessibilidade por teclado.

- **Status 12/12/2026 (P4):** página `/dashboard/collaborator/payroll` (acordeão por mês, recibo em papel com cabeçalho rosa e explicação por rubrica, cartões de etapa com só a atual em rosa, chat do P3 em painel lateral, confirmação "Tem certeza que quer assinar?" antes de criar o documento no provedor, recusa com motivo validado pelo mesmo schema do servidor e confirmação, estados de preparo do provedor sem botões). Revisão do Doc Brown (texto integral no registro do chamado): confirmação de assinar **conforme**; validação e confirmação da recusa **conformes**, aviso LGPD **insuficiente** (reescrito no ajuste seguinte); travas de conversa/correção **conformes** após corrigir a leitura do `conversationStatus` real (`awaiting_*`); texto dos estados `preparing/creating/uncertain` **não conforme** (prometia reconciliação que não existe; reescrito); ajustes de UX (decidir só em `not_started`, ocultar conversa nova depois, recarregar após erro, link do espelho, significado da assinatura na confirmação) feitos no ajuste seguinte. **Pendências jurídicas nomeadas:** **J-A** motivo mínimo obrigatório na recusa (ou opção "prefiro não informar"); **J-B** ciência do espelho dentro do pacote assinado e texto "assinar não é quitação" na confirmação; **J-C** recusa conjunta ou separada para contracheque e espelho; **J-D** retenção do pacote assinado e do documento de recusa (`employment_plus_5y` hoje, 20 anos para evidência de ponto no plano REP-P). **Pendência técnica P0-reconciliação:** não há rotina que reconcilie assinaturas presas em `preparing/creating/uncertain/storage_uncertain`. **Lacunas do P4 frente ao desenho decidido:** cartões e rótulos diferem (decidido: Pagamento realizado → Documento disponível com Baixar PDF → Dúvidas → Recibo corrigido → Falta assinar/Assinado/Recusado; botões "Revisar e assinar" e "Não vou assinar"); não há visão do servidor para baixar o documento ainda não assinado depois do pagamento (vem com a disponibilização automática, P5); a tela não mostra conversas encerradas.

**P5 · Tela "Pagamento e assinatura" (macro 3, lado do RH)**
- Arquivos: `payroll-macro-stages.tsx`, `regional-payroll-section.tsx`, `payroll-receipts-finance.tsx` (e componentes novos).
- Lista lateral com pílula da fase, detalhe com linha do tempo, conversa embutida (P3), "Baixar PDF único", visão "Contador recebe" e etapa Retificação sob demanda.
- Testes: unitários de navegação (`dp-closure-navigation`), Playwright `dp-payroll-ui`.

- **Status 15/12/2026 (P5):** parte "Acompanhamento" em Documentos e assinatura (lista com pílula de fase, linha do tempo com horários gravados, etapa Retificação só com correção pendente), alimentada pelo `GET finance?view=status` (contrato v2). **Re-adiado com motivo:** disponibilização automática após o Pix e baixar o documento ainda não assinado; ambos exigem ator de sistema/visão nova de assinatura e revisão do Doc Brown, e não há como verificá-los contra o banco real; seguem como a pendência **P5b**, registrada para decisão.

- **Status 15/12/2026 (P6a):** feito o pedido ao Portal do Contador no mesmo clique do resumo (coleção `dp_payrollRubricRequests`), o cartão "Correção solicitada pelo RH" no portal (estados aguardando a colaboradora, corrigir, substituída) e o e-mail de aviso sem dados pessoais. **Escolhas adotadas como padrão (decisões em aberto da seção 8):** o pedido sai **junto com o resumo** e o contador o vê como "Aguardando a colaboradora" até ela confirmar; "Ainda tenho dúvida" **cancela** o pedido; o pedido exige Portal habilitado. **Não entra no P6a, por causa da trava do código** (`assertNoPriorPayrollEffect` recusa recibo novo com pagamento/assinatura registrados, e a conversa só existe depois do pagamento): recibo corrigido do contador, comparação antes e depois, `-v2` e liberação da trava de assinar/recusar. Tudo isso fica no **P6b**, junto com o tratamento financeiro, e espera revisão de contador e advogado; **a trava de assinar e recusar continua até lá**.

- **Revisão do Doc Brown no P6a (15/12/2026):** conforme no e-mail sem dado pessoal e no cancelamento por "Ainda tenho dúvida". Corrigido no código: o contador só vê a conclusão (texto livre do RH) depois que a colaboradora confirma; o texto do cartão não promete canal que não existe; falha ao gravar o resultado do e-mail não vira falso aviso ao RH; regra explícita de Firestore negando acesso direto; aviso no campo de conclusão. O apontamento "o pacote do fechamento do ponto não consulta a trava" não se aplica: o envio do pacote legado está desativado (`PTRP_LEGACY_PACKAGE_SEND_DISABLED`, `closing-package.server.ts`), restando só leitura e reconciliação de webhook. **Pendências nomeadas:** **J-P6a-1** (conversa encerrada por inatividade com rubrica já reconhecida como errada: hoje o pedido é cancelado e a rubrica sai da fila; opções A manter, B pendência do RH com prazo e nova abordagem, C seguir ao contador; recomendação B; o plano diz que "as rubricas voltam para o RH decidir", o código não faz isso); **J-P6a-2** (prazo de retenção do pedido, hoje só `document-policy`); **J-P6a-3** (momento do pedido: junto com o resumo foi adotado como padrão, sem decisão datada do usuário); **J-P6a-4** (procedimento provisório e prazo enquanto o P6b não existir, para a trava de assinar/recusar não ficar indefinida); técnico **P6a-5** (se o contador habilitado no ciclo for trocado, pedidos abertos ficam com o destinatário antigo; tratar no P6b) e **P6a-6** (aviso por e-mail que cair entre a gravação e o envio fica `pending` sem reenvio).

**P6 · Retificação e tratamento financeiro**
- Arquivos: `receipts.server.ts`, `rectification-effects.server.ts` (hoje bloqueia com `needs_financial_treatment` e `DP_PAYROLL_RECTIFICATION_MATERIAL_TREATMENT`), `corrections.server.ts`, `finance.server.ts`, portal do contador em `src/features/service-portal/`.
- Entregas: o pedido ao portal sai **do próprio painel de rubricas** (mesmo clique do resumo, sem botão "Retificar recibo" separado); rascunho por regra; cartão "Correção solicitada pelo RH" no portal; e-mail de aviso sem dados pessoais; comparação antes e depois; versão `-v2`; despesa complementar vinculada, ordem nova no Inter só da diferença, baixa própria e provisão elevada; **registro de desconto pendente** lido pela próxima folha.
- A rota de liberação hoje recusa recibo com `previousPaymentRequestId`: ajustar para o complemento.
- Testes: server-unit das regras, integração do caminho financeiro (nunca editar a despesa paga), idempotência, segurança. **Nada vai a banco real; ordens só em simulação.**

**P7 · Aplicativo Android (Coala Go)**
- Arquivo: `apps/coala-one-android/app/src/main/java/com/coalaone/go/ui/PayrollScreen.kt` (já tem `payrollChatTarget`, `activeThread`, `ExplainedRow`).
- Bolha com a foto, chat em tela cheia (recibo, rubrica, conversa), etiquetas "Em conversa" e "Em retificação", cartão de resumo com "Está esclarecido" e "Ainda tenho dúvida", assinatura travada. Nova versão do APK (chave em `~/.coala-one`; sincronizar versão e hash; publicar só com autorização).

**P8 · Registro do caso** (coleção estruturada ao fechar conversa ou retificação, sem texto livre) e **P9 · Resumo do mês por regional** (quem assinou, quem recusou, motivos; tela ainda a desenhar).

**P10 · Agente do 7º dia útil** (Natasha Romanoff, CLI ou agenda por API; escreve propostas no Git para revisão). Só depois de autorização explícita para ler produção.

**Dependências:** P1 e P2 primeiro; P3 depende de P2; P4 e P5 dependem de P1 e P3; P6 depende de P2 e P5; P7 depende de P2; P8 a P10 por último.

## 11. Fila restante (registrada em 16/12/2026)

Estado: P0 a P9, a retificação independente da conversa e o motivo da recusa opcional (Coala Go 0.3.62) estão em produção. O que falta, na ordem aprovada pelo usuário. Cada item é um pacote próprio, em worktree e branch próprios, com Doc Brown quando tocar assinatura, recusa ou documento de ponto.

| # | Pacote | O que resolve | Condição |
|---|---|---|---|
| 1 | **Assinaturas travadas (P0-reconciliação)** | Assinatura parada em `preparing`, `creating`, `uncertain` ou `storage_uncertain`, e recusa parada em `pending_storage` (B3): reconciliar com o provedor e com o Acervo, com retomada idempotente e visão para o RH. | Doc Brown. Sem escrita em produção pelo agente. |
| 2 | **Recusa feita direto no site do Autentique** | O webhook hoje não gera o documento da recusa com tarja; passar a gerar, com o mesmo motivo opcional e o mesmo registro. | Doc Brown. |
| 3 | **P5b** | Documento disponível automaticamente depois do Pix (hoje é ato manual do RH) e baixar o documento ainda não assinado. | Depende de decisão sobre o momento da disponibilização. |
| 4 | **Troca de contador com pedidos abertos (P6a-5)** e **e-mail perdido após queda (P6a-6)** | Pedido aberto não pode ficar sem destinatário nem sem aviso; reenviar o aviso que a queda impediu. | Pendências "f" do Doc Brown na retificação. |
| 5 | **Lembrete de 3 dias e "pendente de assinatura"** | Quem nunca clica em assinar recebe lembrete (marca `reminderSentAt`) e aparece como "pendente de assinatura" no Resumo do mês. | Provável índice composto em `firestore.indexes.json`; reaproveitar o gatilho do agendador que encerra conversas inativas; custo de leitura avaliado antes (sem polling). Sem alerta automático para pedidos de retificação antigos (decisão do usuário: sem prazo). |
| 6 | **Rótulos "Em conversa" e "Em retificação" na grade do mês do Coala Go** | A lista do servidor passa a expor `rectificationPending`; o app mostra os rótulos. | Nova versão do Coala Go; conferência visual pelo usuário no emulador. |
| 7 | **Regras do Firestore das coleções novas** | `dp_payrollRubricRequests` e `dp_payrollCaseRecords` já estão no arquivo de regras (negado por padrão); falta publicar. | Passo separado, com autorização própria; não é feito pelo agente sozinho. |
| 8 | **Agente do 7º dia útil (P10)** | Natasha Romanoff lê os casos e propõe regras no Git. Instrução já decidida: documentar as categorias recorrentes de `dp_payrollCaseRecords` como regras candidatas, sem implementá-las. A instrução ainda não foi escrita no perfil do agente. | **Só com autorização explícita do usuário para ler produção.** |
| 9 | **P6b (recibo corrigido)** | Comparação, versão `-v2`, recibo inteiro com a rubrica questionada em destaque, nova conversa por versão com histórico, despesa complementar, registro de desconto pendente, refinamentos de "manter como está". | Parado até revisão de contador e advogado. |

**Itens de verificação e de decisão que não são pacote:**
- **Pix de sábado no Inter (item 13):** não confirmado. Páginas públicas do Inter dizem que pagamento fora do horário ou em fim de semana é agendado para o próximo dia útil no aplicativo; a documentação de API consultada não diz nada sobre sábado. Só um caso real confirma. Alternativa: leitura (com autorização) dos estados das ordens de salário de dezembro pela CLI de consulta, dizendo o que foi lido.
- **Linha de Pix salarial no extrato já liquidada pelo caminho do pagamento:** não verificado.
- **Pendências do Doc Brown na retificação:** (a) sem alerta automático para pedido antigo; (d) `keepAsIs` não confere `supersededBy` nem a assinatura dentro da transação (resolver antes do P6b); (e) retenção do pedido na política de documentos versus os 5 anos decididos; (g) pergunta ao advogado: assinar depois de o RH manter uma rubrica que ele mesmo reconheceu como errada; (h) a trava também adia a ciência do espelho (J-C); (i) retificação que muda horas passa pelo ajuste de ponto, preservando o original.
- **Ressalvas do Doc Brown no motivo opcional:** teste que confirme a frase dentro do PDF; orientação no campo de motivo do RH para não citar terceiros; retenção de 5 anos do documento da recusa ainda não verificada.
- **Verificação visual** do Coala Go 0.3.62 e do E2E local dos pacotes P9 e da retificação (rodou só no CI) ficam com o usuário e com a próxima sessão com disco livre.

