# Catálogo de notificações do Coala

Inventário em 30/12/2026, com base na revisão `8d56801bb` da branch de produção. Os canais correspondem ao comportamento encontrado no código. Push depende da conta ativa, da opção **Perfil → Notificações** do Coala Go e da permissão do Android. O recebimento em aparelho ainda exige conferência. As rotinas de revisão de ponto às 08h, Avisos do Sistema às 08h, alertas de férias às 08h15 e o resumo por e-mail às 08h foram confirmadas como ativas no Cloud Scheduler. Horários locais.

## Avisos por pessoa, perfil ou responsabilidade

| Evento | Quem recebe hoje | Canal e disparo | Onde a regra vem hoje |
| --- | --- | --- | --- |
| Ponto com batida ausente ou ímpar, ou revisão reaberta | A pessoa dona do registro | Sino. Push quando a pessoa está escalada no dia do aviso | Rotina de revisão do ponto e escala. [Código](../../src/features/dp/time-review/service.server.ts) |
| DP solicita revisão de um dia de ponto | A pessoa indicada pelo DP | Sino no pedido. Push quando escalada e quando a consulta da escala confirma | Titular do registro e regra da revisão. [Código](../../src/features/dp/time-review/service.server.ts) |
| RH solicita correção de um dia de ponto | A pessoa do ajuste | Sino e tentativa de push no pedido | Titular da correção. [Código](../../src/features/dp/time-adjustments/day-corrections.server.ts) |
| Troca de turno | A outra pessoa da troca, quem solicitou ou quem deve aprovar, conforme a etapa | Sino nas transições previstas. Push para o destinatário individual nas ações que o preveem. A fila dos aprovadores recebe sino | Pessoas da solicitação e aprovadores habilitados. [Código](../../src/features/dp/shift-swaps/contract.server.ts) |
| Solicitação de ausência e mudança de etapa | Revisores designados quando há decisão pendente. Titular nos avisos pessoais | Sino projetado a partir do fluxo de ausência | Política de aprovação, etapa e conta autorizada. [Código](../../src/features/dp/absences/requests/notifications.server.ts) |
| Cobrir turno por ausência | A pessoa designada para a cobertura | Sino quando a cobertura é atribuída | Identidade da pessoa que passa a cobrir o turno. [Código](../../src/features/dp/absences/coverage/service.server.ts) |
| Recompor escala após ausência ou assumir pendência sem responsável | Responsáveis pela atividade e pelo escopo. Equipe de tratamento de lacunas quando falta responsável | Sino na criação ou na redistribuição da tarefa | Cadastro de responsabilidades e coberturas do DP. [Código](../../src/features/dp/responsibility-coverage/service.server.ts) |
| Revisão de retenção de documento de ausência | Custodiante do DP indicado e ainda habilitado | Sino quando a revisão exige autorização | Custódia do documento, escopo e versão da retenção. [Código](../../functions/src/absence-retention.ts) |
| Contracheque liberado ou mensagem respondida pelo RH | A pessoa titular do contracheque | Sino e tentativa de push com texto genérico. Aviso também aparece no fluxo de contracheques do Coala Go | Pessoa do contracheque e evento registrado. [Código](../../src/features/dp/payroll-cycle/payroll-notification.server.ts) |
| Resposta do contador em atraso | A pessoa responsável registrada no fluxo da folha | Sino quando chega o prazo do lembrete | Contato e responsável gravados na etapa da regional. [Código](../../src/features/dp/payroll-cycle/reminders.server.ts) |
| Certificado do ponto, Hora Legal, comprovantes pendentes e revisão das normas | Gestores de ponto com acesso a todas as unidades e acesso à central | Central de Avisos do Sistema e projeção no sino para perfis elegíveis | Público da central e permissões atuais do DP. [Fluxo](flows/system-notices.md) |
| Fechamento de ponto sem assinatura ou recusado | Quem tem permissão para fechar o ponto | Aviso do Sistema e sino, inclusive para quem tem a permissão de fechamento sem acesso à central | Permissão de fechar ponto e estado do pacote. [Fluxo](flows/system-notices.md) |

## Filas de trabalho e avisos apresentados no app

| Evento | Quem pode ver hoje | Onde aparece | Onde a regra vem hoje |
| --- | --- | --- | --- |
| Dias de ponto que precisam de atenção | A pessoa que registra ponto | Coala Go → **Para fazer** | Pendências do próprio ponto. [Código](../../apps/coala-one-android/app/src/main/java/com/coalaone/go/ui/HomeDashboard.kt) |
| Pagamentos a enviar e pagamentos com problema | Usuários com acesso ao Financeiro e a solicitações de pagamento | Coala Go → **Para fazer** e **Pagamentos**. Sem constatação de push personalizado desse evento no código de produção | Permissões atuais de pagamento, estado da ordem e escopo financeiro. [Fluxo](flows/payment-requests.md) |
| Entrega a receber | Usuários com Recebimento habilitado para o próprio escopo | Coala Go → **Para fazer** | Módulo e dados da origem. [Código](../../apps/coala-one-android/app/src/main/java/com/coalaone/go/ui/HomeDashboard.kt) |
| Contagem em curso | Usuários com Contagem habilitada para o próprio escopo | Coala Go → **Para fazer** | Módulo e estado da contagem. [Código](../../apps/coala-one-android/app/src/main/java/com/coalaone/go/ui/HomeDashboard.kt) |
| Nota de compra aguardando envio | A pessoa responsável pelo envio no aparelho | Coala Go → **Para fazer** | Fila de envio da conta ativa. [Código](../../apps/coala-one-android/app/src/main/java/com/coalaone/go/ui/HomeDashboard.kt) |
| Escala vazia | Quem consulta a escala da unidade | Cartão ou sinalização no editor mensal | Seletor **Alerta de escala vazia** na configuração da unidade. [Fluxo](flows/dp-schedules.md) |
| Pendência de sangria ou divergência de caixa | Operadores e responsáveis com acesso ao fechamento e à unidade | Fluxo de Caixa. Sem constatação de push específico para o perfil Líder no código de produção | Escopo do fechamento. O aviso à Líder por unidade foi definido para a evolução. [Fluxo](flows/cash-closures.md) |
| Pagamento de ASO, férias ou rescisão, e cadastro financeiro de PJ | Fila financeira declarada na origem | Pendência interna do processo no RH. O código registra a fila, e a entrega individual precisa de verificação separada | Estratégia financeira do processo. [ASO](../../src/app/api/hr/onboarding/%5Bid%5D/aso-workflow/route.ts) · [PJ](../../src/app/api/hr/onboarding/%5Bid%5D/pj-workflow/route.ts) · [Férias](../../src/features/hr/vacations/server.ts) · [Rescisão](../../src/features/hr/termination/server.ts) |
| ASO recebido, documentos do contador, avaliação de experiência, revisão de desligamento, revogação de consentimento, falha de comunicação e prazos de férias | Equipe do RH, destinatário do processo ou responsável definido na origem | Pendências internas do RH. Cada integração precisa ter a entrega individual verificada | Processo correspondente, pool do RH ou responsável da origem. [Pessoas e RH](modules/people-hr-dp.md) · [Alertas de férias](../../functions/src/vacation-alerts.ts) |

## E-mails e monitoramento

| Evento | Destinatário atual | Canal |
| --- | --- | --- |
| Resumo de alertas operacionais | Conta administrativa configurada no job | E-mail diário às 08h, horário de Belém. [Código](../../functions/src/daily-alerts-email.ts) |
| Convites, links de resposta e documentos de admissão, desligamento e folha | Candidato, colaborador, clínica, contador ou contato configurado no processo | E-mails transacionais dos respectivos fluxos. A seleção acompanha a finalidade e a titularidade do processo. [Pessoas e RH](modules/people-hr-dp.md) |
| Avisos de prazos do RH e alterações de cadastro | Destinatário configurado pela regra de cada automação | Alertas operacionais da integração de RH. A ativação e o canal de cada subtipo precisam de confirmação independente. [Código](../../functions/src/rh/automations.ts) |

## Como configurar nas permissões

A proposta é **Configurações → Usuários e Permissões → Perfis → Notificações**. Cada evento apresenta o tipo de destinatário e os canais disponíveis. Para a exceção individual, usar **Usuários e Permissões → Usuário → Notificações**. O Coala valida separadamente a entrega do aviso, o acesso à unidade e o direito de abrir ou resolver o item.

| Evento prioritário | Regra decidida em 30/12/2026 | Primeiro canal |
| --- | --- | --- |
| Ajuste de ponto | Pessoa do registro. A identidade vem do ajuste | Preservar sino e push conforme a regra já ativa |
| Sangria que exige ação | Perfil de Líder com vínculo à unidade da sangria ou cobertura vigente | Pendência interna e push genérico |
| Pendência de Pepper | Responsáveis pela unidade com acesso à Caixa de Cobranças e à ação pendente | **Para fazer** e push genérico. O aviso abre somente os campos necessários |
| Pagamento para o Inter | Uma pessoa indicada individualmente. Por enquanto, somente o usuário solicitante receberá esse aviso | Pendência interna e push genérico. A autorização e a aprovação bancária mantêm as próprias permissões |

Uma resposta sobre a cobrança vale para sua versão atual. O Coala registra a pessoa que respondeu e retoma Pepper no mesmo item. Quando a resposta for uma regra recorrente, o Financeiro grava essa decisão na configuração própria. [Plano de Pepper](../planos/plano-agente-diario-caixa.md)

Na primeira rodada de configuração, conferir quais perfis correspondem a **Líder** em cada unidade, quem trata pendências da Caixa e qual conta é a destinatária individual do Inter. Verificar uma pessoa elegível e uma pessoa sem acesso em cada evento antes de habilitar push.
