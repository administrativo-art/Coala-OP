17/12/2026 — [Quiz por rodadas](flows/training-quiz.md) com seleção de jogadores, estado no servidor, placar e revisão. Testes locais cobrem rodízio, cartas, autoria, concorrência de respostas, bloqueio do SDK e uma partida no Chromium com emuladores. Publicação da modalidade em grupo pendente.

10/12/2026 — Complemento Firebase: avarias com pedido/tarefa/contador atômicos e replay por chave; dois jobs analíticos somente POST com contrato de serviço; retirada local dos dois exports Bizneo desativados. Integração demo passou em concorrência, replay, conflito, permissão, commit recusado e autenticação/query dos jobs; não amplia a cobertura global dos módulos. Publicação e alterações reais seguem o procedimento em [custo de dados](client-data-cost.md).

10/12/2026 — Revisão complementar de custo somente leitura: configuração/logs de54agendamentos, referências de versões, tags/rollback e recuperação de seis bancos; [matriz e limites](client-data-cost.md#revisão-complementar-de-infraestrutura--10122026). Dois jobs Bizneo sem trabalho confirmados e seis versões sem referência encontrada são candidatos delimitados, sem exclusão. Atomicidade de avarias e GET com escrita permanecem correções pendentes; nenhuma publicação nesta etapa.

10/12/2026 — [Consultas e custo](client-data-cost.md): implementação local reduz ativações e leituras recorrentes. Testes dirigidos de paginação, autorização, carga atômica e jobs em emulador; diretório validado em Chromium demo. E2E de avarias também passou. Revisão independente identificou e a correção local trata carregamento terminal após leitura negada em vendas/consumo; evidências no chamado. Índices e publicação pendentes; os grupos preservam seu estado anterior.

2026-11-16: entrada do Coala Go consulta o estado da migração Google em segundo plano e exibe a tela obrigatória apenas para cadastro com `required && !completed`. O fluxo de pessoas/acesso permanece Traçado; a validação em aparelho real ainda é necessária.

24/11/2026: kit LGPD v6, contrato v5, metas v4, termo patrimonial v2 e aviso de formalização 1.1 em validação de entrega. Decisões: acompanhamento apenas em aparelhos empresariais, retenção de até cinco anos e aviso vigente na publicação. Coleta continua desligada até controles e ensaios próprios; ver [modelos documentais](flows/document-templates.md), [patrimônio](flows/assets.md) e [formalização](flows/onboarding-public-documents.md).
03/11/2026: [rastreabilidade por pessoa](document-person-traceability.md) ganhou inventário local por ID/papel, teste integrado em emulador e regra permanente para fontes novas. Privacidade ainda precisa da ação na interface e do censo/export legado; cobertura histórica não foi promovida a verificada.
03/11/2026: destinação de anexos da caixa separa Cobranças de Fluxos/Histórico/Acervo, mantém Empresa → Financeiro institucional, acrescenta referência privada de NF patrimonial e exclusão por arquivo/EML saneado sob confirmação e guarda de soft delete. `document-central`, `assets` e `financial-inbox` permanecem Traçado até ensaio integrado e homologação externa.
O ensaio local `tests/integration/document-central.test.mjs` cobre concorrência de análise/descarte, sidecars v1/v2, falhas parciais MIME/Storage e permissões; `tests/e2e/financial/inbox.spec.ts` cobre confirmação, cancelamento, erro/retry e visualização do vínculo no patrimônio. O E2E novo segue em observação no CI, e a homologação externa permanece pendente.

# Cobertura dos grupos de fluxo

24/11/2026: [Escalas DP](flows/dp-schedules.md) omite da exportação ao Bizneo os períodos manuais sem ID e informa a quantidade. Testes unitários conferem a classificação dessa omissão, os turnos com ID e o bloqueio para turno comum sem ID. O grupo permanece Traçado.

24/11/2026: [Escalas DP](flows/dp-schedules.md) permite exportar os turnos oficiais em XLSX com DSR ainda sem confirmação do Bizneo. O teste unitário cobre os estados de sincronização e mantém a recusa de turno e folga concorrentes. O grupo permanece Traçado.

10/11/2026: guia interativo de metas (Entenda a meta) no dashboard web, com entrada em Acompanhamento e no painel do colaborador. O exemplo usa o motor de bonificação existente e não publica o PDF. Testes de cálculo e o E2E dirigido cobrem o guia; não há equivalente no aplicativo Android.

10/11/2026: correção de `goals`/`dp-schedules` para grupo mensal sem horário e contagem de dias/turnos da escala oficial em meta ativa e no fechamento, promovida pelo PR #797. O App Hosting concluiu rollout do SHA `46e49dc6`, e a função de metas ficou ACTIVE; o evento real após a publicação não foi ensaiado. Metas fechadas não recebem alteração retroativa.

2026-11-28: criação manual por CLI e Pix de fornecedor por parcela foram traçados por API, serviço e conclusão. E2E HTTP em emulador demo cobre criação idempotente, escopo, conflito, concorrência, baixa parcial/final, replay, origem alterada, pedido global legado e boleto de outra parcela; autorização final e retorno real do Inter permanecem pendentes. `expenses` e `payment-requests` permanecem Traçado.

2026-11-14: o match de débito esperado de boleto parcelado valida o principal da parcela identificada e preserva os vínculos das demais na baixa. Testes unitários cobrem parcela, pagamento único e última parcela; a execução integrada e o retorno real do Inter ainda exigem conferência. `payment-requests` permanece Traçado.

05/11/2026: ajuste local do Acervo publicado acrescenta organização visual auditada para DP, simplifica férias até a parcela, estabiliza carregamento e remove metadados decorativos de pastas. Testes dirigidos cobrem projeção, permissão, concorrência e preservação do canônico; E2E local e publicação permanecem gates. `document-central` e `employee-documents` continuam Traçado.

03/11/2026: Acervo publicado por titular acrescentado à raiz e à cobertura de `employee-documents`/`document-central`, reutilizando APIs próprias e RH sob acesso existente. Projeção de kit assinado exercitada com sete referências e homônimos distintos; E2E local dirigido passou para árvore/pasta própria/abas retiradas e perfil comum com download canônico. Paginação DP com página filtrada vazia, cursor e unidade passou em integração; teto bruto da pasta própria e troca de titular durante Carregar mais também. Permissões e fontes conferidas no código; publicação/ACL e arquivos não mudaram.

02/11/2026: complemento de armazenamento em testes dirigidos demo: kit e assinatura individual reutilizam o objeto assinado, com hash conferido; remoção do Acervo preserva o original compartilhado e continua recusando usuário não autenticado ou fora da unidade. Auditoria real foi somente leitura de metadados. Não certifica provedor externo ou autoriza limpeza física histórica.

02/11/2026: árvore interna Empresa → Colaboradores exercitada em E2E demo; promoção de kit admissional único coberta por planejador puro (manifesto, hash, legado e repetição). Auditoria de registros gerados confirmou vínculos, sem homologar todos os binários/provedor. Guias document-central, employee-documents, document-generation e onboarding-signatures atualizados; não promove cobertura global de assinatura externa.

2026-10-27: [segurança de exportações REP-P](../rep-p/homologacao/seguranca-exportacao-rep-p.md) ampliou a candidata com validação de sessão, perfil atual e identidade real nos downloads pessoais. API/privacidade11/11, contratos/autenticação15/15 e fronteiraAFD/concorrência4/4. Conferência somente de metadados no destino não encontrou perfil canônico ausente. Sem publicação ou promoção integral de cobertura.

2026-10-27: [LGPD v5 integrada](../rep-p/homologacao/lgpd-v5-validacao-integrada.md) passou com emuladores, conversor oficial e pacote de oito modelos/24 páginas. Golden dirigido atualizado; a consulta posterior não encontrou modelo LGPD armazenado nem override no destino (`coala`), dispensando migração. Sem publicação ou promoção do grupo inteiro a Verificado.

2026-10-27: termo LGPD v5 preparado localmente com seção 3-A aprovada, referência/hash do catálogo atualizados e v4 preservada. Testes do catálogo aprovados e dez páginas inspecionadas. Publicação, aditivo dos atuais e gates de localização continuam pendentes; sem promoção de cobertura.

2026-10-27: [ensaio local de disponibilidade e localização](../rep-p/homologacao/ensaio-disponibilidade-localizacao-2026-10-27.md) verificou eventos tipo 6 concorrentes/idempotentes, AFD, captura acessória e ciclo da jornada no emulador. Consulta auditada de coordenadas, configuração/documentos de privacidade, monitoração publicada e Galaxy permanecem pendentes; o grupo continua Traçado.

2026-10-27: candidata local de máscara de horário nos pedidos de ajuste do Coala Go, para inclusão e correção (`1350` → `13:50`). Contratos e validação de horário permanecem iguais; testes direcionados e limites constam no registro go-adjustment-time-input. Grupo permanece Traçado.

2026-10-27: candidata de preparo e renovação silenciosos do Coala Go na entrada, retorno da rede e manutenção periódica. Abertura offline consulta diretamente a autorização salva; sincronização recupera pendências, valida a confirmação e preserva cadeias bloqueadas. A interface mantém Registrar ponto e distingue unidade da escala da unidade de execução quando divergem. O teste público do Galaxy teve o formato de exportação corrigido, e os logs da 0.3.28 confirmaram atestação e emissão de autorização. Testes da candidata são registrados no chamado; o grupo permanece Traçado.

2026-10-27: correção em andamento da autorização offline para distribuição por APK direto. Atestação de hardware Android substitui a dependência de reconhecimento Play no cliente novo; HLB e gates da contingência permanecem obrigatórios. A tela distingue dados não consultados de dia sem escala/batidas. Homologação física registrada no chamado; grupo continua Traçado.

2026-10-27: o Registro REP-P ganhou candidata local para simular pedidos de ajuste no ensaio em coleção segregada e para confirmar o encerramento organizacional após `Fim da jornada`. A simulação não cria tratamento nem participa de PTRP/ARP/AFD/AEJ/espelho/fechamento; o encerramento não bloqueia nova batida e não fabrica marcação. Também foram corrigidos os estados de autorização offline, tentativa pendente e cache da Home. Testes integrados, revisão final independente e aparelho físico permanecem gates; o grupo continua Traçado.

2026-10-28: [contextos de unidade](unit-contexts.md) foram separados no cadastro, na busca de coberturas e no Registro REP-P. Unidade financeira não define origem operacional; uma cobertura externa autoriza a unidade de execução na data, preservando empregador e comprovante. Candidata local em revisão Doc Brown e testes de emulador; o grupo permanece Traçado.

2026-10-27: a página Solicitações do DP passou a ter as abas Para analisar, Acompanhamento e Pendências de documento; o [fechamento do ponto](flows/dp-time-recording.md) ganhou página própria em Gestão do colaborador, a exportação AFD/AEJ foi para Configurações → Tempo e a [aprovação de ausência](flows/dp-absences.md) ganhou a etapa de cobertura do turno com elegibilidade por jornada e escala. Código local, sem publicação; revisão Doc Brown e E2E pendentes.

2026-10-26: o [Registro REP-P](flows/dp-time-recording.md) ganhou clareza local na prévia web: orientação da escala antes da primeira batida, intervalo somente após o início real, memória numérica do dia, fatos das ocorrências, faixa noturna física e resumo compacto do banco com acesso ao extrato dedicado. A apuração e os contratos fiscais permanecem inalterados; validação visual integrada e publicação desta candidata seguem pendentes. O grupo permanece Traçado.

2026-10-22: implementação local da visualização assistida no Sistema e no Coala Go, exclusiva de `administrativo@cialashakes.com`. O ator Firebase real permanece responsável por autenticação, atestação e auditoria; o usuário escolhido fornece dados e permissões apenas para métodos de leitura, com aviso persistente e saída imediata. Sistema e app mantêm seleções separadas. Testes locais cobrem autorização exata, leitura e cabeçalho Android restrito à origem; conta/aparelho reais e superfícies legadas de escrita ainda exigem homologação. Nenhum grupo foi promovido.

2026-10-22: o [Registro REP-P](flows/dp-time-recording.md) ganhou implementação local da [geolocalização pontual](time-recording-geolocation.md) na web e no Coala Go: política por unidade e participante, cálculo no servidor, evidência fora da ARP, TTL fixo de cinco anos e nenhuma consequência automática. O perfil do colaborador também passou a abrir Registro de ponto e Banco de horas; a visão de terceiros é somente leitura, usa permissão dedicada com compatibilidade para fechamento e aplica escopo de unidade no servidor. Código ainda não publicado; cláusula/aditivo, parâmetros reais, Doc Brown, aparelho físico e piloto continuam pendentes. O grupo permanece Traçado.

2026-10-19: o [Registro REP-P](flows/dp-time-recording.md) ganhou a especificação inicial de georreferenciamento; seu estado atual está na entrada de 22/10/2026. O grupo permanece Traçado.

2026-10-18: [Registro REP-P](flows/dp-time-recording.md) ganhou duas APIs autenticadas, ARP dedicada, NSR transacional, NTP público do Observatório Nacional com quórum/falha fechada e AFD 004 com contrato CAdES. O ensaio é somente local; conectividade do runtime, validação oficial de assinaturas, Coala Go e piloto seguem bloqueados. Nenhum grupo/página foi promovido.

2026-10-18: [Escalas DP](flows/dp-schedules.md) documenta simulação pura diária a partir de vínculo vigente e referências históricas explícitas, sem leitura atual de cadastro, API, UI ou persistência. Só o débito conservador de banco sob condições completas pode ser proposto; qualquer ausência ou trabalho extra vai para revisão. Não é apuração fiscal nem conclusão das Fases 1/2/3; o grupo permanece Traçado.

2026-10-17: [Escalas DP](flows/dp-schedules.md) ganha captura privada append-only de referências de planejamento nas gravações individuais e substituições em lote. Empregador é separado de lotação/cobertura; faltas cadastrais ficam pendentes. [Pessoas](flows/people-access.md) ganha serviço e API privados para publicar revisões de vigências e resolver pessoa/data, sem alterar `users`; a ficha do colaborador consulta e acrescenta períodos com CAS, preservação integral da timeline e datas civis. Ainda faltam leitura histórica pelo PTRP, cobertura de todos os escritores e validação integrada; grupos permanecem Traçados. Testes e limites da execução ficam no registro da tarefa de ponto.

2026-10-11: [Coala Go Kotlin](../../apps/coala-one-android/README.md), package `coalaone.go`, único mobile após autorização expressa de retirada do Expo/APK antigo (não havia usuários). APK assinado/metadados/hash/link `/app/CoalaGo.apk` preparados localmente; [matriz](coala-go-parity.md) registra testes/lacunas. Extensões autorizadas: foto privada do recebimento e seleção de package na atestação/versão; [acesso/privacidade](access-and-privacy.md) documenta controles. Estoque/compras/signage continuam Traçados; testes locais não homologam serviços reais/aparelhos físicos. Sem publicação.

2026-10-05: [Instagram](flows/instagram-publishing.md) passa a usar dimensões reais nas prévias e avaliação de proporção por formato; detalhes permitem editar a legenda de agendamentos ainda editáveis, com auditoria e invalidação segura do contêiner preparado. Regressões cobertas em `tests/unit/instagram-media-presentation.test.ts`; não equivale a homologação visual ou publicação real na Meta. A superfície externa permanece fora da contagem de grupos das páginas internas.

Esta lista é derivada da [matriz página → fluxo](flow-matrix.csv) na etapa 1. Os nomes são grupos de investigação, sujeitos a divisão ou fusão quando a sequência ponta a ponta for confirmada. **Localizado** significa que as páginas proprietárias foram identificadas; não significa fluxo traçado ou regra aprovada.

A [verificação por grupo](flow-verification.md) registra referências e lacunas na base principal para cada grupo; `Traçado` não significa teste integrado aprovado.

Classificação atual: **174/174 páginas** — 126 ativas, 6 de navegação, 31 redirecionamentos, 10 desativadas e 1 rota especial de modal. A matriz cita o arquivo de cada página e registra o destino dos redirecionamentos. Esses totais são verificados por [`check-flow-matrix.py`](../../scripts/check-flow-matrix.py).

| Grupo | Páginas associadas | Estado | Documento profundo |
| --- | ---: | --- | --- |
| `assets` | 1 | Traçado | [Cadastro, manutenção e histórico](flows/assets.md) — linha do tempo, filtros e retificações com E2E funcional/visual e regras locais; homologação real pendente |
| `card-statements` | 2 | Traçado | [Prévia, importação e fechamento](flows/card-statements.md) — projeção por compra/parcela coberta localmente; verificação integrada pendente |
| `cash-closures` | 5 | Traçado | [Sincronização PDV e contagem](flows/cash-closures.md) e [auditoria quinzenal](flows/cash-audit.md) — classificação/gate diário verificados antes; interface quinzenal em revisão local, sem execução E2E ainda |
| `count-for-deposit` | 5 | Traçado | [Contagem para depósito](flows/count-for-deposit.md) — UI mínima e aliases; unitários e E2E demo com banco simulado; CI e promoção pendentes. |
| `cash-deposits` | 2 | Traçado | [Lote, cobrança Inter e conciliação](flows/cash-deposits.md) — percurso complementado; verificação integrada pendente |
| `cash-flow` | 4 | Traçado | [Realizados, previsões e lançamento](flows/cash-flow.md) — cronograma de projetos e meses futuros atualizados em 2026-09-26; unitários/integração desse subfluxo executados, homologação global pendente |
| `catalog` | 1 | Traçado | [Fichas técnicas](flows/catalog.md) — verificação de acesso e custo pendente |
| `collaborator-dashboard` | 2 | Traçado | [Escala, metas e cartões](flows/collaborator-dashboard.md) — percurso complementado; verificação integrada pendente |
| `collaborator-requests` | 2 | Traçado | [Solicitações do colaborador](flows/collaborator-requests.md) — vale-transporte, análise, termos e assinatura mapeados; homologação integrada pendente |
| `collaborator-schedule` | 1 | Traçado | [Escala própria e equipe](flows/collaborator-schedule.md) — seleção final de unidades `"all"`/restrita e contrato local da UI Android cobertos; privacidade/custo e teste integrado pendentes |
| `dp-time-recording` | 3 | Traçado | [Registro REP-P](flows/dp-time-recording.md) — tela própria na barra lateral, fechamento do ponto em página própria, conferência individual pelo perfil e resumo diário preliminar na Home do Coala Go; [georreferenciamento](time-recording-geolocation.md) implementado localmente para web/Coala Go; validação oficial, gates fiscais/jurídicos e aparelho real pendentes |
| `system-notices` | 1 | Traçado | [Avisos do sistema](flows/system-notices.md) — central por permissão e público, rotina diária do certificado/comprovantes/normas; publicação e E2E pendentes |
| `company-documents` | 2 | Traçado | [Arquivo e acesso](flows/company-documents.md) — percurso complementado; verificação integrada pendente |
| `consents` | 1 | Traçado | [Imagem e voz](flows/consents.md) — percurso complementado; verificação integrada pendente |
| `document-generation` | 10 | Traçado | [Geração, leitura e auditoria](flows/document-generation.md), [revisão/finalização](flows/document-review-finalization.md), [assinatura avulsa](flows/document-standalone-signature.md) — verificação integrada pendente |
| `document-central` | 9 | Traçado | [Acervo, fluxos e histórico](flows/document-central.md) — explorador compartilhado, pasta publicada e biblioteca de modelos; homologação externa pendente |
| `document-templates` | 8 | Traçado | [Cadastro e publicação](flows/document-templates.md) — biblioteca acessível pelo Acervo; percurso complementado |
| `design-guide` | 1 | Traçado | [Guia de design](flows/design-guide.md) — página interna de referência; verificação integrada pendente |
| `dp-overview` | 1 | Traçado | [Painel DP](flows/dp-overview.md) — percurso complementado; verificação integrada pendente |
| `dp-schedules` | 4 | Traçado | [Escalas DP](flows/dp-schedules.md) — cadastro e cobertura por diarista validados em emulador local. O piloto Natasha prepara demanda, equipe, férias, horários/posições, regras e alternativas; rotas ainda não implantadas e verificação real pendente |
| `dp-settings` | 10 | Traçado | [Configurações DP](flows/dp-configuration.md) — [ausências](flows/dp-absences.md): Etapa 1 publicada; Etapas 2 e 3 fechadas localmente, inclusive SLA, escala e coberturas do DP; cutover, homologação e publicação pendentes |
| `dre` | 1 | Traçado | [Fontes de receita, despesa e CMV](flows/dre.md) — estoque sem fonte não vira zero; rateios conservam centavos e resultado provisório é explícito; card de receita líquida com explicação acessível da fórmula e competência; receita integral e diferenças físicas versionadas; fundo classificado abatido da diferença financeira, com recuperação idempotente de projeções e teste em emulador; CMV atual e congelamento mensal manual com revisões; histórico real/validação visual não executados |
| `month-closing` | 2 | Traçado | [Fechamento financeiro mensal](flows/month-closing.md) — Despesas, Vendas (PDV × Stone) e Taxas em leitura. Despesas usa competência por parcela e conciliação compartilhada. Recebimento e DRE ainda sem cálculo. |
| `employee-documents` | 6 | Traçado | [Resumo e visibilidade](flows/employee-documents.md) — aba Colaborador do Acervo (pasta completa para quem gerencia, publicada para o titular, envio com IA e visibilidade) e publicação com teste de integração |
| `expenses` | 7 | Traçado | [Lançamento e auditoria](flows/expenses.md) — destino canônico de extratos; auditoria contextual, período e consistência entre KPIs e filtros cobertos por contratos locais; vínculo documental adicional de NF em despesa efetiva testado em emulador; publicação pendente |
| `financial-assets` | 1 | Traçado | [Mesma implementação de patrimônio](flows/assets.md) — percurso complementado; verificação integrada pendente |
| `financial-inbox` | 3 | Traçado | [Recebimento, análise, vínculo e retenção](flows/financial-inbox.md) — triagem determinística, descarte, arquivamento, confirmação manual, vínculo documental adicional de NF e guarda local de primeiro dia útil após vencimento não útil; publicação e aceite bancário da nova regra pendentes |
| `financial-overview` | 1 | Traçado | [Indicadores e atalhos](flows/financial-overview.md) — percurso complementado; verificação integrada pendente |
| `forms` | 6 | Traçado | [Modelos, execução e tarefas](flows/forms.md) — percurso complementado; verificação integrada pendente |
| `goals` | 6 | Traçado | [Metas](flows/goals.md) — percurso complementado; verificação integrada pendente |
| `help` | 1 | Traçado | [Central de ajuda](flows/help.md) — revisão editorial pendente |
| `hr-integration` | 1 | Traçado | [Criação não PJ](flows/onboarding-non-pj-creation.md), [criação PJ](flows/onboarding-pj-creation.md), [formulário e documentos](flows/onboarding-public-documents.md), [ASO](flows/onboarding-aso.md), [contador](flows/onboarding-accountant.md), [assinaturas](flows/onboarding-signatures.md), [treinamento](flows/onboarding-training.md), [fluxo PJ](flows/onboarding-pj-workflow.md), [controle de etapas](flows/onboarding-stage-control.md), [ativação](flows/onboarding-activation.md) — percurso complementado; verificação integrada pendente |
| `inventory-conversion` | 1 | Traçado | [Conversão por produto](flows/conversions.md) — fonte e autorização conferidas; embalagem malformada, fallback e custo pendentes |
| `measure-conversion` | 1 | Traçado | [Conversão local](flows/conversions.md) — cálculo, acesso e ausência de escrita conferidos; renderização visual não testada |
| `operations` | 1 | Traçado | [Agregação do painel](flows/operations-dashboard.md) — percurso complementado; verificação integrada pendente |
| `organization` | 1 | Traçado | [Organograma](flows/organization.md) — percurso complementado; verificação integrada pendente |
| `payment-requests` | 2 | Traçado | [Solicitações e Banco Inter](flows/payment-requests.md) — `REALIZADO`, recuperação versionada, conciliação conservadora por conjunto, adoção de agendamento DDA, cotação de boleto vencido e revalidação local da data da Caixa possuem cobertura unitária; teste de gravação no emulador foi criado, mas sua execução local depende de Java; fronteiras bancárias reais permanecem pendentes |
| `pdv-sync` | 1 | Traçado | [Callable e reprocessamento](flows/pdv-sync.md) — percurso complementado; verificação integrada pendente |
| `people-access` | 7 | Traçado | [Colaboradores e acesso](flows/people-access.md) — percurso complementado; verificação integrada pendente |
| `platform-home` | 1 | Traçado | [Página inicial](flows/platform-home.md) — percurso complementado; verificação integrada pendente |
| `pricing` | 4 | Traçado | [Preços](flows/pricing.md) — percurso complementado; arredondamento automático por canal coberto por teste dirigido; verificação integrada pendente |
| `purchasing` | 15 | Traçado | Captura documental da sangria candidata: foto privada/Acervo e OCR sem IA; não cria compra/estoque nem altera finalização, Android e publicação pendentes; [Cotação, pedido, recebimento e estoque](flows/purchasing-order-receipt.md) — destino e avisos de recebimento cobertos localmente em testes puros/emulador; prontidão e códigos de pedidos importados cobertos por teste unitário; taxa de serviço com classificação e liquidação próprias coberta em cálculo puro, sem homologação financeira integrada; compra por volume depende do multiplicador no cadastro e exibe quantidade e custo unitário no editor; compra local sem comprovante, sessão única/retomada de vínculo na própria sangria, filtros hierárquicos de unidade e classificação operacional de itens pela IA cobertos por contrato/teste de estado, sem OCR real ou HTTP autenticado; sem criação automática de cadastro/patrimônio pendente; homologação global pendente |
| `receivables` | 1 | Traçado | [Período, carteira e posição Stone](flows/receivables-stone.md) — percurso complementado; verificação integrada pendente |
| `recruitment` | 3 | Traçado | [Vagas e candidatos](flows/recruitment.md) — percurso complementado; verificação integrada pendente |
| `registry` | 6 | Traçado | [Cadastros](flows/registry.md) — percurso complementado; verificação integrada pendente |
| `rh-bizneo` | 6 | Traçado | [Perfis e sincronização](flows/rh-bizneo.md) — percurso complementado; verificação integrada pendente |
| `sales-reconciliation` | 1 | Traçado | [Conciliação de vendas](flows/stone-sales-review.md) — visão anual/mensal desde janeiro de 2026, snapshots normalizados, rotina limitada de backfill/revisão tardia, fechamento/reabertura, eventos adversos Stone e NSU Stone do PDV cobertos localmente; amostra real confirmou somente o contrato PDV, sem homologar API Stone, scheduler/webhook, backfill real ou liquidação bancária |
| `stone-receipts` | 1 | Traçado | [Conciliação de recebimentos](flows/stone-sales-review.md) — comparador local Stone × crédito importado na conta vinculada, com estados conservadores e sem escrita financeira; Stone/banco reais, scheduler e homologação visual pendentes |
| `settings` | 4 | Traçado | [Configurações gerais](flows/settings.md) — custos de IA e Google Cloud mantêm escopo por projeto e cobertura conservadora; fatos rápidos de unidades e fluxo local de perfis cobertos por contratos; verificação integrada pendente |
| `signage` | 1 | Traçado | [Slides, publicação e heartbeat](flows/signage.md) — percurso complementado; verificação integrada pendente |
| `stock-analysis` | 9 | Traçado | [Análises de estoque](flows/stock-analysis.md) — margem padrão de 30%, exceção de 15% para AMENDOIM no CD, compra direta por unidade e comparação local; testes puro e de integração no emulador passaram; E2E, piloto e ativação pendentes |
| `stock-control` | 6 | Traçado | [Lotes, baixa e transferência](flows/stock-control.md) — percurso complementado; saldo sem lote com IDs de origem preservados e regressão dirigida; verificação integrada pendente |
| `stock-count` | 3 | Traçado | [Sessões e ajustes de lote](flows/stock-count.md) — percurso complementado; verificação integrada pendente |
| `stock-reposition` | 2 | Traçado | [Reserva e transição](flows/stock-requests-reposition-returns.md) — percurso complementado; verificação integrada pendente |
| `stock-requests` | 1 | Traçado | [Solicitação e tarefa](flows/stock-requests-reposition-returns.md) — percurso complementado; verificação integrada pendente |
| `stock-returns` | 2 | Traçado | [Devolução e bonificação](flows/stock-requests-reposition-returns.md) — percurso complementado; verificação integrada pendente |
| `stone` | 1 | Traçado | [Antecipações e vínculos](flows/stone-sales-review.md) — percurso complementado; verificação integrada pendente |
| `tasks` | 1 | Traçado | [Criação, visão e estado](flows/tasks.md) — percurso complementado; verificação integrada pendente |
| `termination` | 4 | Traçado | [Pedido do colaborador](flows/resignation-request.md), [abertura pelo RH](flows/termination-managed-start.md), [dispensa sem justa causa](flows/termination-employer-dismissal.md), [demais motivos CLT](flows/termination-other-clt-reasons.md), [distrato PJ](flows/termination-pj-agreement.md), [revisão da carta](flows/resignation-letter-review.md), [aviso e contador](flows/termination-notice-accountant.md), [auditoria, pagamento e fechamento](flows/termination-audit-payment-closure.md), [central de processos](flows/termination-process-center.md) — percurso complementado; verificação integrada pendente |
| `uniforms` | 1 | Traçado | [Uniformes](flows/uniforms.md) — percurso complementado; verificação integrada pendente |
| `vacations` | 2 | Traçado | [Agendamento](flows/vacation-scheduling.md), [aviso](flows/vacation-notice.md), [contador](flows/vacation-accountant-dispatch.md), [recibos](flows/vacation-receipts.md), [pagamento e encerramento](flows/vacation-payment-closure.md) — verificação integrada pendente |

Total atual: **59 grupos**. Atualize estado, documentos e contagem junto com cada etapa do [plano](system-map-execution.md).

Nenhum grupo é promovido a Verificado apenas pelas execuções locais. São 59 grupos traçados, 79 guias de subfluxo e validação comportamental parcial.

Atualização de 2026-09-27: consulta orçamento × despesas e projeção de pagamentos confirmados descritas nos guias de [orçamentos](flows/financial-budgets.md), [despesas](flows/expenses.md) e [caixa](flows/cash-flow.md). Grupos permanecem Traçados; verificações do subfluxo não homologam todas as superfícies.

Atualização de 2026-09-29: o workspace externo de [publicação no Instagram](flows/instagram-publishing.md) ganhou calendário, grade do feed e biblioteca privada, com mutações protegidas e consultas limitadas. A superfície fica fora da matriz das páginas internas e não altera a contagem dos 53 grupos; validação real com Meta e homologação visual permanecem pendentes.

Atualização de 2026-10-01: o relatório de [Insights do Instagram](flows/instagram-publishing.md) foi conferido visualmente contra a tela real de Resultados da Meta e reorganizado para separar desempenho da conta, conversão da bio e cobertura histórica. A interface acrescenta leitura do período, recomendação baseada nos sinais disponíveis e explicações contextuais das métricas; não apresenta relações calculadas como taxas oficiais da Meta. Ausência de coleta deixou de aparecer como zero no funil da bio. A validação local cobriu desktop, celular, tipos e testes unitários; o fluxo externo permanece fora da contagem dos 53 grupos e sem homologação de publicação nesta alteração local.

Atualização local de 2026-10-02: Insights ganhou navegação entre Visão geral, Resultados, Público, Conteúdo e Anúncios. Foram conectadas quebras agregadas de seguidores e visualizações por `follow_type`, paginação explícita das publicações e leitura da conta/campanhas de anúncios; mensagens continuam fora do escopo, e anúncios permanecem somente leitura. As permissões existentes são reutilizadas. `npm run check` passou com 1.755 testes e o build de produção concluiu; os validadores de inventário, matriz, documentos e pontos de entrada também passaram. O build emitiu avisos em módulos fora deste fluxo (`firebase-rh`/top-level await e `protobufjs`/dependência dinâmica). Não houve consulta Meta nesta etapa, navegador, gravação de dados, commit ou publicação; o fluxo permanece sem homologação integrada.

Atualização local de 2026-10-02: a operação [Uber SFTP](uber-sftp-integration.md) recebeu pré-voo de rede, destino do Scheduler, conector de rollback e política de retry testáveis sem serviços reais. A superfície `uberSftpDailySync` permanece sem homologação integrada: falta comprovar importação com viagens e o IP efetivo após Direct VPC. O grupo `expenses` continua Traçado.

### Incremento de consulta da localização

Consulta de coordenadas traçada em `location-access.server.ts` e `POST /api/dp/time-recording/location-access`, com painel na visão pessoal/administrativa, concessão expressa `dp.timeRecording.readLocation`, unidade/dia/pessoa, paginação e auditoria antes da resposta. Evidências dirigidas e limites estão no [guia REP](flows/dp-time-recording.md). Minutas de política/RIPD e plano de monitoração não representam aprovação nem ensaio publicado concluído.


2026-10-28 — Candidata local do REP-P: preparo v2 por24horas e ciclo por24horas da primeira batida. Primeira marcação online preserva a candidatura no original e projeta o ciclo após o commit; primeira offline usa prova assinada e relógio monotônico. Lease por titular/aparelho impede dois preparos concorrentes. Encerramento exige titular autenticado, atestação e prova assinada, fila confirmada e último comprovante; coleções auxiliares negadas ao cliente. Não amplia permissões do DP nem ativa coleta. Migração v1 e limites em [homologação do ciclo](../rep-p/homologacao/ciclo-offline-24h.md). Ainda não publicado.

2026-10-28: centralização local de unidades de operação/escala por data e editor contratual único, com auditoria atômica e ativação limitada. Integrações demo de concorrência, revisão original, experiência/desligamento e offline passaram; E2E de interface passou em Chromium demo com duas unidades e contrato no mesmo salvamento; publicação ainda pendente. Não promove o grupo inteiro a Verificado; ver [pessoas](flows/people-access.md).

2026-10-28: ajuste de organização do editor concentra todos os seletores de unidade na aba Unidades, substitui o quadro de ajuda por ícones e preserva motivo/data na aba. Unitários e E2E demo do editor passaram; sem mudança nas fontes ou regras do ponto. Aguardar publicação desta correção.

Ajuste documental de férias (29/10/2026): histórico interno com decisões preservadas, descarte motivado e consulta conjunta dos originais; verificação local em `vacation-receipts.md`, execução integrada completa do fluxo permanece pendente.

2026-11-03 — Inventário pessoal integrado ao painel existente de Privacidade: vínculo opcional por namespace/ID, consulta avulsa ou de pedido vinculado e leitura manual/paginada das origens. A permissão da origem âncora é exigida antes de procurar equivalências, além do workspace/unidade e das ACLs por fonte. Pedidos legados permanecem não vinculados; consulta avulsa não persiste identidade. Testes dirigidos de unidade, API em emulador e Chromium headless demo cobrem criação, catálogo, páginas, restrições, erro/repetição e resposta antiga. O grupo permanece Traçado; cobertura histórica e censo real não foram certificados. Ver [rastreabilidade](document-person-traceability.md).

2026-11-03 — Correção após revisão do inventário pessoal: escopos nativos REP-P/financeiro, origem de jornada RH, participantes cadastrados e histórico congelado de assinatura; CI modular/aliases e workspace bruto coerente. Testemunhas dirigidas em emulador/provider fake, sem ampliar cobertura histórica. [Guia e limites](document-person-traceability.md); aguarda novo passe independente.

2026-11-03 — Passe residual de rastreabilidade: paginação opaca persistente com TTL/cache/budget, fontes nativas sem unitId corrigidas, classificações comprovadas pelo recibo oficial pai, autorização de partes/seleção RH no servidor, patrimônio atual/legado/histórico e sentinel21 documental. Estado local, sem implantação/censo global; [guia](document-person-traceability.md).

Exportação DRE mensal/12meses em17/11/2026: [fluxo](flows/dre.md#relatórios-mensal-e-de-12-meses--17112026); secureRoute, PDF/XLSX transitórios e núcleo compartilhado, QA sintética local; produção não executada.


Atualização local de17/11/2026 — taxas por venda conciliada: [fluxo](flows/stone-sales-review.md#taxas-por-venda-conciliada--implementação-local-17112026), secureRoute e transações com claims/CAS, provisão antes do crédito, guarda de segundo pagamento e avisos comuns DRE. Runner dirigido no emulador demo; resultados e limites constam do registro da tarefa. Nenhuma homologação externa, publicação ou escrita real foi realizada. Não altera a contagem histórica de grupos.

2026-11-23: devolução individual e em lote de dias no saneamento do ponto, resposta do titular no One/Go, histórico por versão e bloqueio transacional do fechamento. Código local com testes dirigidos; validação visual e publicação pendentes. O grupo permanece Traçado.

2026-11-23 — People-access ganhou diretório próprio de prestadores e Portal do Contador, com convite, sessão e autorização por empresa/competência. O [contrato](service-provider-access.md) distingue o acesso da remessa de folha ainda pendente. Implementação local com validações dirigidas.

2026-11-23 — Portal do contador ganhou consulta individual de fechamento e confirmação de liberação pelo RH, com projeção minimizada, extrato canônico, histórico versionado e contracheque protegido. Testes locais dirigidos e interface simulada; publicação pendente.


Conferência local do retorno do contador: cartão de fechamento individual → API payslip-reconciliation → entrega imutável/documento ativo → comparação em minutos → revisão/ponteiro → gate transacional de assinatura. Sem OCR ou conciliação monetária. [Guia](flows/dp-time-recording.md).


Itens 6/7 do fechamento implementados localmente: grade por situação e closing-progress readonly; seção financeira seleciona título/documento, compara centavos e grava revisão/ponteiro/reserva de exclusividade. Sem escrita em títulos ou pagamentos. Fontes e verificações no [fluxo REP-P](flows/dp-time-recording.md).
01/12/2026: `payment-requests` cobre recuperação segura de Pix parcelado já pago quando o evento do extrato precedeu a baixa, com backup/censo transacionais, preservação de rascunhos e bloqueio de dupla liquidação. Testes dirigidos em emulador e revisão independente concluídos; cobertura global permanece Traçado, com publicação/operação conferidas por chamado. Ver [guia](flows/payment-requests.md).

### Remuneração de referência por função — 01/12/2026

[Fluxo](flows/function-remuneration.md): catálogo → API transacional → eventos imutáveis e referências atuais; leitura protegida na ficha DP e RH. Testes direcionados incluem base/líder, concorrência, replay, cursor, escopo e entrada BRL. Evidências de execução no chamado; implantação depende de CI e conferência do rollout.

03/12/2026 — O [reconhecimento de boleto direto](flows/financial-inbox.md#reconhecimento-de-boleto-já-tratado) liga mensagens existentes ao pedido atual com prova documental. As projeções da Caixa acompanham observação do banco, substituição e conciliação. Aplicação local com publicação e conferência real pendentes.

2026-12-10 — Folha regional no Portal do Contador traçada entre habilitação RH, prova vigente de toda a equipe, conversa individual, recepção, Acervo e revisão humana. A UI autenticada está ligada às APIs locais. O ensaio Playwright e a capacidade de upload no gateway publicado seguem pendentes. [Folha regional](flows/dp-payroll.md#portal-do-contador-integrado-ao-ciclo-regional).

10/12/2026 — A [folha regional](flows/dp-payroll.md#premiação-de-metas-na-revisão-do-extrato) consome a premiação individual congelada de [Metas](flows/goals.md#origem-de-premiação-na-folha-regional) sob prova de identidade, unidade e workspace. A cobertura legada é delimitada no guia de Metas e segue pendente no inventário pessoal.


10/12/2026 — Correção multirregional da equipe de lançamento traçada desde a conclusão canônica no RH até a prontidão, as listas, o portal e o Financeiro. A prova distingue a regional e a versão que completaram a pessoa e recusa uma parte reaberta. [Contrato, custo e limites](flows/dp-payroll.md#equipe-de-lançamento-em-fechamento-multirregional).

10/12/2026 — Retificação contábil e edições do contracheque traçadas nas fontes locais. A instrução selada é comum aos canais, com projeção individual autorizada e edição pessoal selecionada por ponteiro. A validação em demo desta alteração e a integração visual estão pendentes. [Folha regional](flows/dp-payroll.md#retificação-contábil-e-versões-pessoais).

10/12/2026 — Ajustes locais no caminho individual do contador, na retomada do job PTRP e no encaminhamento salarial foram registrados no [fluxo de retificação](flows/dp-payroll.md#retificação-contábil-e-versões-pessoais). Os cenários de integração para o novo delta aguardam execução em emulador. Os grupos mantêm sua classificação anterior.

15/12/2026 — Prévia de substituição por ID bancário exato traçada: GET autenticado e restrito por workspace; DTO limitado sem payload/identidades bancárias; mesma avaliação pura da guarda de cancel-and-replace e nenhuma escrita na consulta. Vinte testes unitários e27 de integração demo passaram. Prévia não certifica liquidação nem autoriza envio. [Contrato e limites](flows/payment-requests.md#prévia-bancária-de-substituição--somente-leitura).

18/12/2026 — A [substituição de Pix salarial cancelado](flows/payment-requests.md#substituição-de-pix-salarial-cancelado) usa a CLI autenticada, consulta o Inter pelo código da ordem original e cria a substituta em uma transação que preserva a despesa e o histórico. As etapas de autorização e envio releem os vínculos da despesa. O envio volta a confirmar o cancelamento no Inter.

15/12/2026 — Substituição de boleto CANCELADO aceita o valor de instrução numérico igual ao nominal/principal sob prova fresca completa, sem interpretar autenticação ou valorPago como baixa. O envio bloqueia consulta de duplicidade por linha inconclusiva e preserva recuperação de ordem manual. 26 testes unitários/CLI/acesso e 29 de integração demo passaram; não certificam comportamento universal do banco nem operação real. [Contrato e limites](flows/payment-requests.md#prévia-bancária-de-substituição--somente-leitura).

15/12/2026 — Data observada no envio salarial: mapa financeiro → [Solicitações e Banco Inter](flows/payment-requests.md) → submit/refresh. `bankScheduledFor` deriva exclusivamente do retorno válido do banco, persistido com ID/status/evento; refresh não usa a data solicitada para preencher observação ausente. Seis casos dirigidos do serviço no emulador demo cobrem21/22/ausência/forma inválida, sem baixa. Sem nova rota, permissão, fonte pessoal ou polling. Publicação ainda pendente.
