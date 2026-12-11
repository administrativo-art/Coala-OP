# Consultas por demanda e controle de custo

Implementação local de 10/12/2026. O [plano](../planos/plano-reducao-custo-firebase.md) registra a autorização e a sequência. A implantação, os índices e a medição depois de publicar são etapas próprias; testes locais não comprovam economia real na fatura.

## Contextos disponíveis, dados por demanda

Os providers continuam na árvore compartilhada. `useDataConsumer` registra consumidores, e o último cleanup libera a assinatura. Produtos, insumos-base, classificações, vendas/consumo, compras/pedidos, lotes e simulações não iniciam sua carga sem consumidor. Dependências entre providers propagam a demanda; modal de avaria fechado não ativa produtos/lotes. O contexto opcional de simulações em modelos de meta também registra demanda quando aberto.

[`subscribePagedCollection`](../../src/lib/paged-firestore.client.ts) mantém páginas de 100 documentos, mais uma sentinela, ordenadas por ID. Catálogos necessários a cálculos carregam todas as páginas; não há truncamento silencioso. O paginador fixa intervalos `(after, until]`; quando uma inserção excede um intervalo, divide somente esse intervalo pela mediana observada, preservando assinaturas distantes. Exclusões podem deixar intervalos vazios até a desmontagem. Erro e desmontagem encerram as assinaturas. Uma página parcial do cache local não confirma o fim do conjunto antes da primeira resposta do servidor. `dataReady` e a prontidão das fontes relacionadas impedem apresentar cálculos como completos durante a carga. A barreira aguarda intervalos novos, mas listeners independentes conservam consistência eventual; não representam uma transação global.

O custo de uma ativação completa permanece proporcional ao catálogo necessário: aproximadamente `2N` leituras iniciais, mais sentinelas, consultas vazias, mudanças e reconexões. A confirmação dos limites estáveis relê os prefixos uma vez; em troca, inserções posteriores não reconstroem todo o sufixo. O ganho é não carregar módulos sem uso e não repetir a coleção por timer. Histórico de preços de simulação tem demanda separada; o simulador o solicita porque mostra análises e alterações recentes. A quantidade de consumidores do mesmo contexto não multiplica sua assinatura. Vendas/consumo verificam `stock.analysis.consumption` antes da assinatura; falha posterior encerra o carregamento, limpa resultados e publica erro seguro. As telas de análise mostram esse erro, em vez de manter espera ou apresentar o histórico como vazio.

## Diretório de pessoas

Consumidores chamam `useAuth({ directory: true })`; `useAuth()` continua suficiente para identidade/permissões. O atalho legado `useUser` também pede diretório, pois o expõe.

`GET /api/client/bootstrap?collections=users` lê no máximo 200 documentos por página e devolve `usersNextCursor`. O filtro de acesso continua usando `canAccessUserByUnit`, inclusive períodos operacionais e vínculos legados. O filtro residual não foi substituído por um campo que não representa todos os vínculos. `ownProfileOnly` recebe legitimamente só o próprio cadastro. Não há nova projeção nem migração de pessoas.

O cliente segue páginas mesmo quando a página autorizada fica vazia após o filtro. Só publica o diretório depois de todas as páginas; uma falha intermediária propaga erro, sem retornar o próprio cadastro como se fosse resultado completo. O recurso cacheia por identidade, pessoa representada, documento de usuário, permissões, revisão e data operacional. Uma mutação de usuário invalida o recurso; o cache completo dura até cinco minutos e não possui polling periódico.

O hook suspende o consumidor enquanto falta dado, inclusive os seletores que não consultam `loading`. `Suspense` apresenta espera; a fronteira de erro do Next e a fronteira compartilhada oferecem tentativa nova sem reutilizar população parcial. Navegação/identidade/escopo permitem sair de uma falha sem remontar providers em toda navegação saudável. Arrays de ativos/desligados preservam referência enquanto o diretório não muda.

## Avarias e notificações

- A tela usa páginas de 50 e uma sentinela, com botão para carregar a próxima. A primeira consulta não abre página invisível; carregar mais fixa o limite anterior e confirma os novos intervalos. Ordenação: `createdAt` e ID, ambos decrescentes. Legado sem `isArchived` continua ativo na apresentação. Resposta de criação e snapshot são reconciliados por ID, preservando a atualização mais recente.
- O resumo global é um listener de `status == em_andamento`, limitado a 51; mostra 50 e declara excedente. O cabeçalho sinaliza contagem mínima com `+`. A lista completa permanece acessível pela rota paginada.
- Somente quem pode ler e atualizar status recebe esse resumo. Regras Firestore exigem conta ativa, versão da sessão, cadastro vigente e permissão. Criação/alteração/exclusão continuam nas APIs.
- Aba oculta encerra as assinaturas de avarias; o retorno abre consulta atual. Não há `setInterval` para listar chamados.
- `GET /api/stock/return-requests` também é paginado em 50, com cursor de timestamp/ID. GET e POST usam contratos `secureRoute`; campos de identidade enviados no POST são descartados, e o ator é definido no servidor.

`ReturnRequest` não contém unidade ou workspace. Não foi inventado filtro pela unidade do criador. Os riscos preexistentes de contador concorrente/tarefa órfã no POST permanecem documentados no [guia do fluxo](flows/stock-requests-reposition-returns.md).

## Cabeçalho de validades

O cabeçalho não ativa o inventário completo. Consulta somente lotes com quantidade positiva e validade nas próximas 48 horas, por unidades autorizadas, com até 51 documentos por grupo de 30 unidades. Administrador irrestrito usa um grupo sem filtro de unidade. Exibe até 50 e declara `50+`; erro não aparece como contagem zero. Suspende a consulta quando a aba está oculta e renova a janela nas mudanças do dia UTC e da data operacional.

As comparações preservam a regra anterior por instante para os dois formatos existentes: data civil `AAAA-MM-DD` e timestamp UTC. O limite inferior considera a igualdade exata na meia-noite, quando a data civil não possui sufixo de horário. Não foi redefinido o vencimento para outro fuso ou horário final do dia.

## Player web

Heartbeat pertence à sessão da tela: um imediato e depois um a cada 60 segundos, com o slide/versão/estado atuais por referência. Trocar slide não reinicia o timer; pedidos lentos não se sobrepõem. Ausência de publicação nova não caracteriza falha de conexão. Cache do listener não é prova de conexão saudável; fallback HTTP continua disponível quando desconectado e sem sincronização recente. `publishedAt` diferente no heartbeat solicita a versão nova. Não altera o player WGT.

## Preflight e limites

Cenário ilustrativo: uma aba, oito horas/dia e 22 dias/mês. Os totais reais de documentos/abas não foram coletados.

| Superfície | Antes | Depois |
| --- | --- | --- |
| Avarias | `21.120 × N avarias` leituras/mês/aba, além de autenticação | Resumo inicial de até 51 + mudanças/reconexões; tela 50+1 inicial, novas páginas com confirmação de limites; sem leitura recorrente de histórico |
| Pessoas | `10.560 × N pessoas` leituras/mês/aba | Zero sem demanda; carga completa por páginas de 200 quando necessária, deduplicada/cacheada; invalidação por mutação |
| Catálogos | `N` em cada sessão mesmo fora do módulo | Zero sem consumidor; aproximadamente `2N` mais sentinelas no módulo que exige o conjunto completo, em páginas de 100+1 |
| Validades | Todos os lotes carregados para o cabeçalho | Até `51 × max(1, ceil(unidades/30))` por ativação/renovação, mais mudanças; 48h/estoque/unidade reduzem a consulta |
| Heartbeat com slides de 10s | 360 POST/h/tela | 60 POST/h/tela: no cenário, 10.560 escritas e aproximadamente 31.680–42.240 leituras/mês/tela |
| Checklist | 2.976 consultas/mês × histórico vencido | Até 200 candidatos/run, páginas 50, mais até 200 releituras transacionais; somente estados operacionais |

Não há coleção nova, produtor Storage, migração, permissão nova ou alteração de configuração real nesta mudança. Os manifestos incluem índices de avarias, validades, cotações e checklist; publicar os índices antes dos consumidores. Monitores REP-P, NAT Uber, quantidade de jobs e versões de segredos permanecem em seu escopo atual.

## Verificação

- Unitários: `data-demand`, `complete-data-resource`, `client-bootstrap-pagination`, `return-request-pagination`, `expiry-summary-window`, `signage-player-runtime`, além dos testes de backend registrados no plano.
- Integração dirigida: `node scripts/test-integration.mjs --data-demand`.
- E2E dirigido: `node scripts/test-e2e.mjs --data-demand`.
- Funções usam seu SDK do lockfile; a fixture de escala oficial usa a mesma cópia para não misturar instâncias `FieldValue` do runtime web com o de Functions. O hook Node de `server-only` é exclusivo do processo de teste.

Resultados executados, falhas iniciais de ambiente e limites de validação ficam no registro privado do chamado. Rejeições upstream Stone e confirmação remota do 401 do orçamento não são convertidas em sucesso local.

## Revisão complementar de infraestrutura — 10/12/2026

Pedido de Tiago: revisar as demais frentes antes de publicar. Consultas somente de leitura a Scheduler, Functions, Cloud Run, Secret Manager, Firestore e logs, a partir de 19:51 UTC. Não foram lidos valores de segredos, documentos dos bancos ou respostas brutas de fornecedores; nenhum job foi executado manualmente. TARS conferiu finalidade e dependências no código; Nemo cruzou metadados implantados e logs. Nenhuma mudança de aplicação ou produção foi feita nesta etapa.

| Frente | Evidência | Encaminhamento |
| --- | --- | --- |
| Agendamentos | 54 habilitados. `syncFromBizneo` e `syncBizneoUsersMonthly` retornam antes de importar por flag fixa falsa; os logs confirmam a mensagem de desativação em 11 execuções diárias e uma mensal desde 30/11. [Fonte diária](../../functions/src/rh/sync.ts), [mensal](../../functions/src/index.ts). | Candidatos concretos a retirar do cadastro e do código de registro, preservando a política de importação desligada. Excluir só o cadastro permite que um deploy o recrie. `checkFieldMapConsistency` tem função distinta e deve permanecer. |
| Consolidação | Dois e-mails semanais compartilham horário; dois jobs de checklist compartilham cadência de 15 minutos. Rotinas financeiras, de retenção e REP-P têm estados, garantias e retries diferentes. | Somente hipóteses de compartilhamento de disparador, sem equivalência comprovada. Preservar recibos, falhas e retomada independentes. Não refatorar rotinas sensíveis apenas por coincidência de agenda/segredo. |
| Versões de segredos | Entre as 13 versões acima de uma por segredo, seis não têm referência nos bindings atuais das 74 Functions nem nas 1.546 revisões inventariadas: `OPENAI_ADMIN_KEY` 1/2/3, `RESEND_API_KEY` 1/2 e `BIO_ANALYTICS_INGEST_TOKEN` 2. As outras sete têm referências em tags antigas do aplicativo. | As seis são candidatas, não ausência de consumo comprovada. Confirmar build, consumidores externos e janela de rollback antes de qualquer destruição. A consulta de auditoria retornou zero registros e não prova desuso. Nenhuma versão foi alterada. |
| Revisões/tags | O `studio` mantém 1.149 revisões e 1.029 tags; somente a revisão `studio-build-2026-12-09-002` recebe os 100% do tráfego principal. | Definir ciclo de vida e rollback junto do App Hosting antes de limpar tags/revisões e segredos dependentes. Não atribuir cobrança diretamente à quantidade de revisões nem remover tags do rollout vigente. |
| Backups | 204 backups READY: principal 97, RH 53 e REP-P 47 com retenção de 98 dias; financeiro 7 com retenção de 7 dias. Uma agenda diária em cada um desses quatro bancos, sem agenda duplicada. PITR habilitado nos quatro e no signage. | Não foi demonstrado desperdício. Os 98 dias de RH/REP-P têm [decisão e ensaios documentados](../rep-p/homologacao/iam-e-restauracao.md). Não reduzir retenção por semelhança com o financeiro; custo não foi separado por banco. |
| Lacuna de recuperação | `coala-checklist` está sem backup agendado, PITR e proteção contra exclusão; retenção padrão de versões de uma hora. `coala-signage` tem PITR de sete dias, sem agenda de backup. | Definir proteção conforme o dado exclusivo e objetivo de recuperação de cada banco. É uma decisão de cobertura, possivelmente com custo adicional; nada foi habilitado ou reduzido. |
| Rede | Um IP externo reservado, em uso pelo NAT Uber; nenhum VPC Access connector listado em `southamerica-east1`. | Não foi encontrado IP reservado órfão nem conector antigo a remover. Preservar a allowlist e Direct VPC existentes. |
| Stone | Amostra desde 08/12: 35 eventos `STONE_AGENDA_UPSTREAM_REJECTED`, todos `TRANSIENT_EXTERNAL`; o transporte só atribui essa categoria a HTTP 429 ou 5xx. A última execução de conciliação, 10/12 às 19:30 UTC, já terminou sem erro; a última sincronização de carteira ainda falhou. | Não é causa comprovada de credencial inválida. Registrar somente status HTTP numérico saneado para distinguir limite de taxa de indisponibilidade; preservar limites/backoff e falha visível. Não suprimir retry legítimo ou afirmar qual status ocorreu sem evidência. |
| Orçamento | As 30 chamadas encontradas em dezembro retornaram 401; Function e aplicativo referenciam a versão 1 do mesmo segredo. | A normalização local permanece pertinente, mas não prova a causa real. Validar após publicação; se persistir, conferir o contrato e a vinculação sem expor valores. |
| Atomicidade de avarias | O [POST](../../src/app/api/stock/return-requests/route.ts) lê contador numa transação, cria tarefa e grava pedido/contador em outra, sem reler. | Falha preexistente confirmada estaticamente: criações concorrentes podem compartilhar número; falha intermediária deixa tarefa órfã. Preparar metadados e gravar tarefa/pedido/contador na mesma transação, com identidade/idempotência estáveis e teste de concorrência/falha. Não corrigido nesta revisão. |
| Método HTTP de jobs | Scheduler confirma GET em `forms-analytics-recompute-daily` e `forms-analytics-anonymize-due`; ambos alteram dados. `forms-daily-scheduler` usa POST. | Migrar os dois primeiros para POST com contratos e alteração coordenada dos cadastros. Preservar autenticação/escopo; não invocar GET para verificar comportamento. |

Retirar os dois jobs e, se o desuso for confirmado, destruir as seis versões em replicação automática corresponde a aproximadamente US$ 0,56/mês de preço tabelado, antes de câmbio, impostos e créditos. A estimativa não inclui runtime e não é economia aplicada. O [Scheduler cobra por cadastro, inclusive pausado](https://cloud.google.com/scheduler/pricing); o [Secret Manager também cobra versões desabilitadas](https://cloud.google.com/secret-manager/pricing). Esses cortes isolados não demonstram que o orçamento de R$ 25 será suficiente.

**Correção local complementar — 10/12/2026:** o POST de avarias agora prepara metadados fora e grava pedido, tarefa e contador em uma transação do mesmo `dbAdmin`; a chave da tentativa fica no próprio pedido, vinculada a usuário/workspace/hash do payload, sem coleção nova. Teste em emulador demo cobriu concorrência, replay, conflito 409, permissão e falha de commit sem pedido/contador parcial. Os dois handlers analíticos expõem somente POST com contrato de serviço e erro saneado; seus cadastros reais seguem GET até a promoção coordenada. Os exports agendados Bizneo foram removidos localmente, preservando chamada manual e verificador. Nenhuma exclusão de Scheduler, implantação ou economia medida nesta etapa.

A revisão acrescenta prioridades antes da entrega: atomicidade das avarias; contrato HTTP dos dois jobs; depois ciclo de vida de tags/segredos e retirada controlada dos dois cadastros sem trabalho. Configuração de backups requer decisão própria de recuperação. O material primário, aliases resolvidos, consumidores e limites ficam no registro privado `firebase-cost-rest-review-20261210`; nenhum conteúdo de segredo foi preservado.

## Medição e limpeza após a publicação

O pacote inicial foi publicado em `4d462001` em 10/12/2026: CI aprovado, rollout confirmado, cinco índices READY e dez Functions ACTIVE. Os ajustes complementares acima não foram incluídos naquele SHA e seguem entrega própria.

Use `python3 scripts/firebase-cost-report.py --from 2026-12-03 --to 2026-12-10 --include-billing --output /caminho/privado/baseline.json`. `--to` é exclusivo no fuso America/Belem. Sem datas, o coletor usa os sete últimos dias completos. O diretório precisa existir; o arquivo novo recebe modo 0600 e nunca é sobrescrito. A CLI gcloud instalada gerencia autenticação/renovação por seu transporte oficial; o coletor não imprime nem exporta tokens e não lê valores de segredos. Falha de autorização exige o fluxo assistido da CLI.

As métricas são totais do projeto para leituras/escritas Firestore e requests do serviço studio; requests incluem probes e não equivalem a usuários ativos. Compare períodos completos equivalentes, volume de operação, erros/retries e dias da semana; a métrica não atribui custo a uma coleção ou comprova causalidade. Ausência de pontos é `no_data`, nunca zero presumido. A consulta de cobrança filtra projeto, uso e partições, executa dry-run, tem teto de 20 MiB e rejeita resultado truncado. Uma execução diária implica até 31 consultas/mês, limitadas a 620 MiB faturados de varredura; não adiciona leituras de documentos Firestore. O export tem atraso e ajustes posteriores, registrados nos timestamps por SKU. O script coleta um relatório por chamada e não cria agendamento.

A [política oficial do App Hosting](https://firebase.google.com/docs/app-hosting/build#build_cleanup_policy), consultada em 10/12/2026, retém builds bem sucedidos dos últimos 14 dias e pelo menos os cinco últimos, preservando tráfego ativo/rollouts em andamento. O inventário real será confrontado com os estados de build: idade sozinha não autoriza invalidar um rollback ainda READY. Revisões sem requests não têm cobrança de execução, salvo configurações de instâncias mínimas; quantidade de tags não mede economia. Segredos candidatos sem referência inventariada exigem confirmação de uso externo antes da destruição.

### Referências de tráfego na limpeza de revisões

Na entrega de 10/12/2026, 120 revisões de 2025 estavam `EXPIRED`, sem tag, percentual positivo ou instância mínima. A exclusão deixou entradas de percentual zero em `Service.traffic`. O build `build-2026-12-10-002`, do SHA aprovado `195d4d88`, compilou e gerou revisão saudável, mas o rollout falhou porque a atualização do serviço ainda referenciava uma dessas revisões excluídas. A versão anterior manteve 100% do tráfego.

O reparo usou somente metadados `name`, `etag`, `traffic`, `trafficStatuses` e nomes de revisões existentes. Um PATCH com `updateMask=traffic` e eTag retirou apenas as 120 referências inválidas, preservou as 1.031 tags válidas e manteve a distribuição efetiva anterior. A operação terminou com serviço saudável. A nova tentativa pelo Firebase CLI aponta explicitamente para o mesmo SHA já integrado e aprovado; não exige alterar código ou produzir commit vazio em production. Os resultados finais ficam no registro privado `firebase-cost-followup-20261210`.

Para próximas limpezas, confira que não há rollout em andamento, cruze estado do build e revisão existente, e trate as referências de percentual zero antes da exclusão. Preserve tags válidas e a distribuição efetiva de `trafficStatuses`, use eTag para conter concorrência e aguarde a operação concluir. Depois de excluir, confira que nenhum ID removido continua em `traffic`, inclusive com percentual zero. Se houver tag, tráfego positivo, estado divergente ou referência fora do manifesto aprovado, investigue a divergência antes de continuar. As consultas devem projetar apenas metadados, sem valores de ambiente ou segredos.

A revisão mais recente pronta (`latestReadyRevision`) pode estar saudável sem receber tráfego principal. A validação da publicação relaciona SHA do build, rollout `SUCCEEDED` e os alvos com percentual positivo em `trafficStatuses`. Uma revisão pronta, isoladamente, não comprova a publicação.
