# Redução de consultas e custo do Firebase

Situação em 10/12/2026: implementação local autorizada por Tiago; publicação e alterações destrutivas de infraestrutura não incluídas. Base `origin/main` em `246c6190`; produção verificada em `e2c0d6bd`.

## Evidências

O export de dezembro registra R$ 26,70 líquidos até 10/12 às 11:00 UTC. Scheduler, NAT e versões de segredos representam aproximadamente 72%. Avarias faz polling integral global a cada 30s, observado em execução. Diretório de usuários e providers de negócio também carregam dados globalmente. Sete jobs têm falhas HTTP; suas causas serão confirmadas antes de alterar comportamento.

## Decisões e critérios

- Preservar notificações globais de avarias, permissões, registros legados sem `isArchived`, cálculos completos e atualização entre usuários.
- Carregar listas por demanda, com páginas limitadas e sem polling integral. Catálogos necessários a cálculos devem carregar todas as páginas explicitamente, sem truncamento silencioso.
- Remover recarga periódica do diretório; preservar escopo de unidades vigentes e visualização como usuário. Não inventar associação de unidade para avarias.
- Excluir tarefas concluídas da consulta recorrente do checklist; revalidar estado antes de escalar.
- Manter heartbeat web estável por tela, independente da troca de slide; recuperar playlist por versão/conexão, não por ausência de publicação.
- Diagnosticar e corrigir a causa comprovada dos sete jobs, mantendo falhas visíveis quando externas. Não converter erro em sucesso vazio.
- Não alterar availability/monitores REP-P, NAT Uber, segredos ou número de agendamentos nesta implementação. Consolidação ou descarte exige demonstrar equivalência/ausência de consumidores.

## Sequência

1. Preflight e registro de custo; regressões dirigidas.
2. Avarias: resumo limitado incremental, listagem paginada, invalidação e segurança.
3. Diretório e providers: demanda explícita, deduplicação, consultas com páginas e resumo de vencimentos no cabeçalho.
4. Checklist e jobs: Shuri investiga causas e implementa correções locais verificáveis.
5. Player web: temporizador e recuperação de conexão.
6. Testes dirigidos, contratos, mapas e revisão independente. Encerramento local com evidências; publicação permanece pendente de autorização.

## Preflight de custo

Valores de documentos/usuários reais por coleção não foram coletados. Cenário comparável: uma aba, 8h/dia, 22 dias/mês.

| Superfície | Antes | Teto/desenho pretendido |
| --- | --- | --- |
| Avarias | `N avarias × 120/h × 8h × 22 dias × abas` = `21.120N` leituras/mês/aba, além da autenticação | Carga paginada na tela; notificações em listener de pendências limitado, custo inicial + alterações, sem varrer histórico |
| Diretório | `N usuários × 60/h × 8h × 22 dias × abas` = `10.560N` | Carga paginada somente quando houver consumidor, deduplicada por sessão/escopo e invalidada após mutações |
| Providers globais | Carga inicial de coleções completas em cada sessão/reconexão | Zero leituras sem consumidor; páginas limitadas no módulo e histórico separado |
| Checklist | Até `2.976 × N tarefas históricas vencidas` em dezembro | Somente pendentes vencidas, teto por execução e continuidade no ciclo seguinte |
| Heartbeat web | Até 360 POST/h/tela com slides de 10s | 60 POST/h/tela, cada POST com 3–4 leituras e uma escrita; em 8h×22 dias: 10.560 escritas e 31.680–42.240 leituras/tela/mês |

Novos listeners/queries e seus limites efetivos serão registrados no fechamento. As estimativas não prometem economia monetária nem substituem a verificação pós-publicação.

## Resultado backend local — Shuri, 10/12/2026

- Checklist: consulta de `open`/`in_progress` vencidas, páginas de 50 e teto de 200/ciclo; transação revalida estado, prazo e papéis. Índice no banco checklist. Até 400 leituras de tarefas/ciclo e 200 escritas, mais consultas mínimas vazias, retries e papéis; excedentes seguem no próximo ciclo, sem reler histórico concluído.
- Bizneo: erro `BIZNEO_TOKEN não configurado` e ausência de binding confirmados por logs/metadados. Corrigida declaração do segredo no verificador semanal; não reativa importação nem lê credencial.
- Expiração: erro de índice ausente comprovado; manifesto adiciona `quotations(status, validUntil)` sem workspace, compatível com a query existente. Implantar índices antes das Functions que dependem deles.
- Estoque mínimo: falha de app default inexistente; inicialização idempotente e import explícito no módulo do cron. Testes carregam o módulo em processos frios, com app default prévio e com app nomeado.
- Orçamento: runtimes referenciam o mesmo segredo/versão 1; corrigido contrato reproduzível de espaços externos/newline no token HTTP, com comparação constante e `secureRoute` de serviço. Não foi lido o valor, portanto conteúdo real e causa exata do 401 não foram comprovados; validar após implantação.
- Stone: eventos sanitizados dos dois endpoints confirmaram `STONE_AGENDA_UPSTREAM_REJECTED`. Não é erro de autenticação dos jobs; nenhuma alteração mascara falha do fornecedor.
- Geração diária do checklist: após parecer de Doc Brown em 10/12/2026, o leitor oficial normaliza somente `null` nos quatro opcionais de unidade/horário/definição em cópia de memória, sem migração ou hora inventada. Obrigatórios, tipos inválidos, tombstones, manifesto, filtros e versões preservados. O teste unitário reproduziu `Official shift field invalid.` antes da correção e passou depois; integração ampliada para legado/revisão/pessoa/overlays e ausência de escrita preparada para a execução local consolidada.
- Evidência local: testes de escalonamento e autenticação, processos isolados de inicialização, build Functions e lint dirigido. Resultados e códigos sanitizados no registro privado do chamado; execução remota não realizada.

## Pendências

- Causas específicas dos jobs e configuração externa que eventualmente impeça sua correção apenas no código.
- Testes dirigidos locais de unidade, integração demo (5 casos) e E2E Chromium demo (3 cenários) passaram; verificações estáticas e revisão final registradas no chamado. CI integral fica para a entrega autorizada.
- Autorização de publicação; revisão da necessidade de cada job/versão de segredo antes de qualquer descarte.

## Revisão complementar antes da publicação — 10/12/2026

Tiago pediu revisar o restante antes de publicar. Foram consultados somente metadados/configurações e logs saneados, sem valores de segredos ou execução manual de jobs. As correções de aplicação anteriores permanecem locais; esta etapa acrescenta documentação, sem alterar código ou produção.

A [matriz da revisão](../engineering/client-data-cost.md#revisão-complementar-de-infraestrutura--10122026) registra: dois jobs Bizneo comprovadamente sem trabalho; candidatos de versões de segredos separados de referências atuais/tags antigas; retenção de backup e lacuna do checklist; recuperação recente da conciliação Stone e limite de diagnóstico do upstream; 401 do orçamento; atomicidade de avarias e dois jobs que escrevem por GET. Uma semelhança de horário ou segredo não comprova que rotinas sejam equivalentes. Toda exclusão/configuração real permanece pendente de ação explicitamente autorizada e verificação dos consumidores/rollback.

## Resultado frontend local — 10/12/2026

Providers por demanda, diretório completo por páginas de200 com recuperação de falha, resumo limitado de avarias/validades e heartbeat de60s implementados. O paginador usa intervalos estáveis de100+1 (catálogos) ou50+1 (avarias); divisão local evita reler sufixos distantes. A carga automática inicial custa aproximadamente2N mais sentinelas/confirmações, compensada por zero carga sem consumidor. Não há coleção nova, alteração de regras, migração ou permissão ampliada. O inventário pessoal reconhece lacunas legadas de atores das avarias sem declarar cobertura live. Ver [contrato permanente e preflight](../engineering/client-data-cost.md).
