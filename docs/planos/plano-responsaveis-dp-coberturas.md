# Responsáveis do DP definidos uma vez (Coberturas)

> **Situação em 22/12/2026: Publicado com pendência.** Publicado. Confirmar a migração no banco; sem cobertura de Ponto configurada a decisão de ausência fica bloqueada.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

## Situação verificada (08/12/2026, leitura de código)

- Nas ausências, o responsável é configurado **por tipo**, em Configurações → Pessoal → Ausências (`approvalAssignments`, por etapa). Só a etapa do gestor cai no gestor direto; sem responsável nas demais, o pedido falha com `ABSENCE_APPROVAL_UNCONFIGURED`.
- Configurações → Pessoal → Coberturas (`src/features/dp/responsibility-coverage`) tem a atividade Ausências, mas `absences/requests/approval.server.ts` não a consulta.
- O indicado precisa de `dp.requests.review` e acesso à unidade.

## Decisões (programador, 08/12/2026)

- Os responsáveis do DP pelas ausências são definidos **uma vez**, e não tipo por tipo: a saída de uma pessoa se resolve num só lugar.
- A configuração de Coberturas fica junto de **Perfis de acesso**, abaixo dos perfis. A atividade “Contracheques” (conversas) entra nela; ver o plano de fechamento de ponto.

- (08/12/2026) As coberturas são **por assunto**, cada uma com suas pessoas. Uma única cobertura **Ponto** responde por tudo que altera o ponto: ajustes de registro, troca de turno e ausências. **Contracheques** é outra cobertura.

| Cobertura | Responde por |
|---|---|
| Ponto | Ajuste de registro, troca de turno, ausências e decisão de hora extra (pagar ou banco) |
| Contracheques | Conversas sobre contracheque |
| Escalas | Montagem da escala (como hoje) |
| Férias | Como hoje |

Confirmado em 08/12/2026: Escalas e Férias continuam separadas; a hora extra é do responsável por Ponto. Cada cobertura aceita uma ou mais pessoas, e a mesma pessoa pode estar em várias. A cobertura Contracheques aceita somente pessoas do DP, escolhidas por nome.

## Estrutura prevista

- Local: junto de **Perfis de acesso**, abaixo dos perfis.
- Atividades: `schedules`, `vacations`, nova `time` (absorve `absences`) e nova `payslips`, por unidade ou grupo de unidades.
- Cada autorização do ponto passa a resolver o responsável pela cobertura `time`, sempre validada no servidor, mantendo as exigências de permissão e acesso à unidade. A cobertura define quem responde; não concede permissão.
- Etapa do gestor nas ausências continua no gestor direto; indicação por tipo vira exceção.
- Configurações existentes da atividade `absences` precisam ser migradas para `time`; escrita em banco real exige autorização própria.

## Decisões complementares confirmadas (08/12/2026)

- Conferir e fechar o mês também entram na cobertura **Ponto**, mantendo as permissões próprias de cada ação.
- Unidade sem cobertura válida: **bloquear a decisão** e indicar a configuração que falta; sem responsável geral implícito.
- Pedidos em andamento seguem os **responsáveis atuais**, preservando o histórico anterior.
- Troca de turno exige o **aceite do colega e depois a aprovação do DP**. O aceite pessoal não altera os turnos; a aplicação ocorre na aprovação do responsável por Ponto.

## Execução local (08/12/2026, sem publicação)

- Backend de `time` e `payslips`, elegibilidade, aprovação de ausências, troca em duas fases, ajustes, hora extra, banco e fechamento/reabertura implementados. `dpApprovalOverride: true` é a exceção explícita para indicação de DP por tipo; configuração legada não vira exceção automaticamente.
- Nova permissão `dp.payslips.respond`, dependente de `dp.view`; Contracheques aceita somente pessoas nomeadas, com permissão e abrangência validadas no servidor. Cobertura não concede acesso.
- Testes dirigidos de Coberturas, ausências, ajustes, trocas e fechamento passaram no emulador; tipos e contratos de segurança passaram. Evidências detalhadas no registro privado do chamado.
- Interface da etapa 1 em implementação local: Coberturas colocada abaixo de Perfis de acesso, atividades Ponto/Contracheques, exceção explícita de DP por tipo de ausência e fila de aprovação de trocas em Solicitações. A rota mínima de candidatos paginados por atividade/abrangência foi integrada com Auth e Firestore em emulador, sem diretório global; E2E real com perfil restrito salvou cobertura Contracheques pelo formulário. A migração `absences` → `time` tem rotina reutilizável, dry-run padrão e ensaio idempotente no emulador; a rotina atual recusa acesso real. Pendentes: revisão de ponto, revisão independente, autorização/cutover em banco real e publicação. Nenhuma escrita de migração em banco real executada.

## Ordem de execução

1. Levantar autorizações atuais e configurações por tipo de ausência.
2. Fechar os pontos a definir.
3. Atividades `time` e `payslips`, com migração ensaiada.
4. Passar ausências, ajustes, trocas e hora extra a resolver pela cobertura, com testes de permissão.
5. Mover Coberturas para junto de Perfis de acesso.
6. Revisão de ponto (Doc Brown) antes do commit.
