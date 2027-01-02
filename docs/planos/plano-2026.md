# Plano 2026 do Coala One

Plano único de 2026: reúne os planos de `docs/planos`, a auditoria, a reposição automática e as implantações futuras. Diz o que está feito, o que falta, o que conflita e o que destrava o quê. O detalhe continua em cada plano de origem.

**Conferência de 22/12/2026:** código do ramo `production` (`93acb27c3`). **Não prova** que funções, regras, índices, segredos ou APK foram implantados, nem o que há no banco. Onde isso importa, está escrito "confirmar".

**30/12/2026 — [Cobertura por diarista](../engineering/flows/dp-schedules.md#cobertura-por-diarista)** implementada e testada no emulador. Cadastro do DP e coberturas por data com histórico separado dos turnos oficiais. Impacta o alerta de escala vazia e a rastreabilidade de pessoas. Preserva jornada, falta automática, ponto e folha. Pagamento e presença não foram automatizados. A liberação depende das revisões de qualidade e segurança, dos índices e da validação da implantação.

**31/12/2026 — Repousos durante férias na escala.** A distribuição semanal da jornada reconhece semanas integralmente cobertas por gozo aprovado e interrompe a contagem de domingos no período de férias. Impacta os planos de [publicação de escalas](plano-publicacao-escalas.md) e [jornada e fechamento](plano-jornada-fechamento-rh.md). A apuração usa o registro de férias e mantém o DSR como ocorrência própria. [Fluxo de escalas](../engineering/flows/dp-schedules.md#publicação-local-em-31102026).

## Regra: consultar antes de implementar

**Toda proposta de implementação começa por este documento**, antes de desenhar ou escrever código:

1. Procurar a área na tabela "Mapa de impacto" e ler as pendências, os conflitos e os planos apontados.
2. Dizer na proposta quais projetos futuros são afetados, ajudados ou bloqueados. Se nenhum, dizer "sem impacto no Plano 2026".
3. Se a proposta contrariar uma decisão registrada ou um plano futuro, avisar e pedir a decisão antes de seguir.
4. Ao concluir ou adiar, atualizar este documento no mesmo trabalho.

Planos avulsos podem continuar sendo criados em `docs/planos/`; entram na tabela "Planos avulsos" abaixo até a próxima unificação, e contam na consulta.

### Planos avulsos ainda não unificados

- **Evidências recorrentes da Pepper (01/01/2027).** [Consulta de leitura pela CLI](plano-agente-diario-caixa.md#evidências-recorrentes-pela-cli) e preservação da versão de novas aprovações individuais. Impacta o plano da Caixa e da Pepper e a validação futura de regras recorrentes.

- **Pepper Potts na Caixa de Cobranças (30/12)** tem rotina diária às 08h, no horário de São Luís, com primeira execução validada em simulação. O [catálogo proposto](plano-agente-diario-caixa.md#catálogo-proposto-de-atuação) define reconhecimento, ajuste de valores e revisão de provisões recorrentes pelo Coala Go. Afeta os planos de provisões, identificação de favorecidos e reconhecimento de cobranças já tratadas. A autorização financeira e o envio seguem o fluxo vigente do Inter.
- **Autenticação na Caixa de Cobranças (31/12).** A rotina da Pepper passa a exigir a avaliação do provedor de recebimento. O reprocessamento individual consulta novamente mensagens legadas e mantém em revisão os casos sem confirmação. A mudança afeta o [plano da rotina da Caixa](plano-agente-diario-caixa.md) e a [triagem de cobranças](../engineering/flows/financial-inbox.md).
- **Versões do mesmo boleto (31/12).** A Caixa e a Pepper passam a usar uma versão para análise quando o mesmo link entrega PDFs com identidade financeira coincidente. O histórico preserva os arquivos e a prova de ordem existente continua baseada no hash exato. [Fluxo da Caixa](../engineering/flows/financial-inbox.md).
- **Revisão individual de valor (31/12).** A aprovação administrativa pode liberar a pendência de uma cobrança específica no Coala Go com a rotina geral em simulação. A aprovação vincula cobrança, provisão e PDF. A resposta habilitada permite a retomada da Pepper até a autorização financeira. Afeta o [plano da Caixa e da Pepper](plano-agente-diario-caixa.md).
- **Obrigações de provisões legadas (31/12).** A revisão individual confere o histórico quando a obrigação canônica indicada pela provisão ainda não existe. Com a resposta validada, o vínculo da cobrança cria a obrigação na transação da despesa. Afeta o [fluxo da Caixa](../engineering/flows/financial-inbox.md).
- **Demonstrativo da Pepper no Coala Go (31/12).** O Astra compara os valores impressos com as apropriações históricas da série para a revisão individual. O backend confere as rubricas e preserva o histórico. Afeta o [plano da Caixa e da Pepper](plano-agente-diario-caixa.md) e a confirmação móvel.

- **Evolução do comportamento dos agentes (22/12):** guia, registro e perfis reconciliados na implementação local, no worktree `Coala-OP-evolucao-agentes`, com situação em `docs/planos/plano-evolucao-agentes.md`. Instalação isolada conferida no Codex e no Claude. Piloto da Caixa teve 2/3 na referência e 3/3 na candidata, que continua em avaliação. Integração e ativação na raiz em uso pendentes. O pré-voo protegeu o perfil Scully local fora do manifesto.
- **Destino dos pareceres da Scully (01/01):** candidata local para arquivamento em subpastas, índice único e complemento no próprio parecer. Integração e ativação na raiz em uso pendentes. [Ficha de evolução](../engineering/governanca/evolucao-agentes/2027-01-01-destinos-scully.md).
- **Identificação em delegações do Codex (28/12):** integrada em `main` pelo PR #1289. A regra inclui a confirmação de modelo e esforço no pedido enviado a subagentes que iniciam sem o histórico da sessão. A ativação na raiz em uso segue a [ficha da mudança](../engineering/governanca/evolucao-agentes/2026-12-28-identificacao-delegacao-codex.md).
- **Adoção do Gover-Geral (28–29/12):** o piloto documental começou com a revisão `0.1.0`. A revisão `0.2.0` acrescenta o diagnóstico antes de corrigir às instruções locais. A adoção registra a referência fixada, o acompanhamento dos documentos e os critérios de retomada. [Registro de adoção](../engineering/governanca/adocao-gover-geral.md).

## Mapa de impacto

| Se a mudança mexe em | Ver antes | Cuidado principal |
| --- | --- | --- |
| Ponto, jornada, escala, banco de horas, feriados | Ponto, DP e folha; calendário; falta automática | Exige Doc Brown; faltas antigas podem voltar a valer |
| Folha, férias, admissão, desligamento | Ponto, DP e folha; Pessoas e RH; calendário | Assinatura para fechar e prazo de rescisão em aberto |
| Unidades, vínculos, PDV | Fonte única, vigência, reposição, Stone | Reconciliar dados reais antes de mudar acesso |
| Caixa, depósito, contagem, sangria | Financeiro; auditoria (custódia) | Somente físico em aberto; fechar o mês exige caixa aprovado |
| Stone, DRE, taxas, fluxo de caixa, fechamento mensal | Financeiro | Unidades Stone e Stone para Inter ainda não existem |
| Pagamentos, Inter, favorecidos, compras | Financeiro; auditoria (alçadas) | Alçadas concentradas; aprovação final é do usuário |
| Documentos, assinatura, nomes e pastas | Documentos e privacidade; Pessoas | Organizador, nomenclatura, armazenamento e pastas compartilham caminhos |
| Dados pessoais, localização, permissões | Documentos; auditoria (acessos) | Rastreabilidade incompleta; retenção e LGPD pendentes |
| Estoque, cadastro, medidas | Operações e plataforma | Regra do bag aberto antes da reposição |
| Rotinas agendadas, custo, publicação | Operações e plataforma; auditoria (alertas, backup) | Confirmar o que está implantado e quanto custa |

## Atenção primeiro

1. **Falta automática: sem chave de desligar** (o [plano](plano-falta-automatica.md) exigia até a resposta do advogado). Leitura do banco em 22/12: 220 faltas de 9 pessoas, trabalho de 21/10 a 27/11, a última criada em 28/11, todas "ativas"; **nenhuma nova desde a restrição de participação (29/11)**. A única pessoa participante não tem falta desde 01/11, então pela regra atual as antigas não produzem efeito. **Cuidado:** ampliar a participação com data anterior faz faltas antigas voltarem a valer. Falta confirmar: se a rotina ainda executa (exige login do Firebase) e se alguma escala ficou alterada. O desconto sem o DP (opção A de 29/10) foi revisto em 25/11/2026: o DP decide cada falta ([turno de cobertura](plano-turno-de-cobertura.md), item 5).
2. **Fechamento por dinheiro físico:** há trabalho sem commit em `copias-de-trabalho/Coala-OP-cash-only-closure`, mais de 200 commits atrás. Não apagar essa cópia. Decidir: atualizar e publicar, ou encerrar.
3. **Assinatura do espelho e da folha:** os planos dizem que só a assinatura fecha; o código fecha sem depender dela. Precisa de decisão registrada.
4. **Fechar outubro pode travar:** o fechamento mensal exige caixa aprovado, mas o depósito já não exige aprovação.

## Calendário de feriados (22/12/2026)

- **Vínculo calendário e organização:** publicado em 22/12/2026 (PRs #1283 e #1284). O calendário 2027 foi gravado em produção. Falta conferir com uso real e testar de ponta a ponta a criação de escala.
- **Rescisão (adiada):** o sistema lê `dp_units.calendarId`, que nenhuma unidade tem, e o prazo sai sem feriados quando não são informados. Perguntar ao contador ou advogado: se o 10º dia cai em sábado, domingo ou feriado, paga no dia útil seguinte ou antecipa? A convenção coletiva diz algo?
- **Prazo da folha:** unidade sem nenhuma escala no ano não entra no cálculo; o feriado de outra pode adiar o prazo dela. Testar e decidir.
- **Quem atua em duas cidades:** no dia sem turno (ou em escala sem calendário) vale o feriado de qualquer calendário das escalas da pessoa; confirmar com o advogado.
- **Unicidade de um calendário por organização e ano:** garantida só pela aplicação.
- **Banco de horas:** a escolha dos feriados mudou sem subir a versão do algoritmo; a apuração não guarda o calendário usado.
- **Testes que faltam:** dois calendários no mês, falta automática em feriado e a gravação do vínculo.
- **Confirmar:** 08/03 (lei estadual contestada), Corpus Christi (lei estadual; decretos tratam como facultativo) e feriado em dia sem turno de quem atua em duas cidades.
- **Férias:** a validação não exclui ponto facultativo.
- **Recibos de férias recebidos pelo DP:** envio autenticado na trilha do processo, com autoria e versão. A conferência do recibo e a autorização de pagamento continuam como etapas próprias. [Plano de documentos de férias](plano-ferias-documentos.md).

## Finalizados

- **Financeiro:** [Pix agendado e PF sem CPF](plano-pix-agendamento-identidade.md), [taxas confirmadas para a DRE](plano-taxas-confirmadas-recebimentos-dre.md), [pagamentos entre competências](plano-recebimentos-pagamentos-entre-competencias.md), [exportação da DRE](plano-exportacao-dre.md), [estágios do numerário](plano-visao-caixa-estagios-especie.md), [faturas de cartão no caixa](plano-visao-caixa-faturas-cartao.md).
- **Pessoas:** [férias, documentos](plano-ferias-documentos.md), [histórico de remuneração](plano-historico-remuneracao.md).
- **Documentos e operação:** [armazenamento único](plano-armazenamento-documental-unico.md), [derivados no catálogo](plano-cadastro-derivados-catalogo.md), [consulta GTIN, retirada](plano-consulta-gtin-ccg.md), [linha do tempo do patrimônio](plano-linha-tempo-patrimonio.md), [quiz de milkshakes](plano-quiz-milkshakes-em-rodadas.md).
- **Prazo vencido resolvido:** a exceção do `secureRoute` nos documentos de colaborador não existe mais.

## Publicados com pendência

### Ponto, DP e folha

- **Virada do ano (P17).** A seleção de competência no Ponto e na Folha segue a data civil do fechamento. Novembro e dezembro continuam acessíveis. Os critérios de conferência, fechamento e reabertura são os mesmos.
- [Jornada](plano-jornada-fechamento-rh.md) e [REP-P](plano-rep-p-controle-de-ponto.md): parecer jurídico, INPI e atestados, piloto e offline em aparelho, aditivo e aviso, saída do Bizneo, liquidação do banco de horas.
- [Fechamento do ponto e hora extra](plano-fechamento-ponto-politica-hora-extra.md): noturno desligado, participação restrita, dúvidas jurídicas do banco.
- [Folha](plano-fechamento-mensal-folha.md): assinaturas presas, recusa pela Autentique sem documento tarjado, lembrete, disponibilização após Pix; recibo corrigido aguarda contador e advogado.
- [Publicação de escalas](plano-publicacao-escalas.md): excluir escala com revisão ativa segue bloqueado.
- [Turno de cobertura](plano-turno-de-cobertura.md): dúvidas jurídicas; confirmar regravação de dezembro.
- [Revisão antecipada](plano-revisao-antecipada-ponto.md): pergunta jurídica; confirmar a rotina diária.
- **Coberturas do DP (P19).** Consultas atrasadas deixam de trocar a atividade exibida. A gravação exige retorno da cobertura e da versão esperadas. A mudança protege a configuração de responsáveis de Escalas, Ponto, Férias e Folha, sem alterar a resolução de permissões ou a migração pendente.
- [Responsáveis e coberturas](plano-responsaveis-dp-coberturas.md): confirmar migração no banco.
- [Fonte única das unidades](plano-fonte-unica-unidades-operacionais.md): reconciliar dados reais.
- [Vigência e PDV](plano-vigencia-quiosques-pdv.md): relatório de divergências, primeiro acesso, metas por período.
- [Localização](plano-monitoramento-continuo-celular-empresarial.md): desligada; LGPD, retenção e aparelho empresarial.

### Pessoas e RH
- [Admissão](plano-admissao.md): auditoria do fluxo, efetivação como CLT, ensaio Autentique.
- [Onboarding e assinatura](plano-onboarding-integracao-documentos-assinatura.md): ensaio real; texto muito desatualizado.
- **Aviso ao alternar entre integrações (29/12).** Correção local que restringe as respostas da consulta de assinaturas à integração selecionada. Sem impacto nas pendências de Admissão ou de Onboarding e assinatura.
- **Devolução e envio de documentos da admissão (29–30/12).** Correção sobre os planos de Admissão e Onboarding: anexos salvos antes do envio, devolução com motivo e e-mail, CTPS substituída por número e série (sem travar quem já passou da conferência), envio bloqueado sem os obrigatórios e “Enviar novo link” para convite vencido. Revisada por Velma e Trinity; publicada em 30/12, com os índices de `publicDrafts` e `documentExtractions` do banco de RH ativados antes do código. Em seguida, a tela nova de “Dados, documentos e ASO” (fora PJ) com correção campo a campo, aprovada em protótipo, com E2E nos emuladores; entregue em 30/12. Pendente: E2E do envio inicial com arquivos pelo link público.
- **Etapa do contador (31/12).** Tela “Lista e visor”, linha do tempo das etapas, devolução de documento antes do envio e PDF montado para conferência. Nome, CPF e estado civil corrigidos nessa etapa passam a valer no cadastro da pessoa. Fica fora o envio ao contador como um PDF único (exige catálogo de documentos e Acervo). Sem impacto nos demais projetos.
- **Etapa do contador, proteção da correção (01/01, P6, P7 e P15).** Lote 1 da Análise 1 protege correções em integração encerrada e o acesso ao CPF legado. Após dez minutos, upload interrompido deixa de bloquear a conclusão e segue preservado em quarentena. D4 dispensou a tela de comparação entre cadastro e formulário. [Guia da etapa](../engineering/flows/onboarding-accountant.md).
- **Formulário do contador (01/01).** A geração manual e a automática aguardam os mesmos campos obrigatórios exigidos pela API, incluindo um CNPJ válido. O RH pode salvar cada correção separadamente e vê quais campos precisam de ajuste. Sem impacto nos demais projetos.
- [Organizador de documentos](plano-correcao-organizador-documentos.md) ([checklist](../organizador-documentos-pendencias.md)): fila, testes, perfis e documentos legados.

### Documentos e privacidade
- [Acervo](plano-central-documental-acervo-fluxos-historico.md): homologar Autentique e Storage. Em 28/12, os quatro E2Es locais do Acervo passaram no Chromium. O cenário da Empresa compara a ordem de todas as pastas visíveis em A–Z e Z–A.
- [Nomenclatura](plano-nomenclatura-arquivo-documental.md): contraparte nos uploads, contratos PJ, renomear antigos.
- [Garantia de pastas](plano-garantia-pastas-documentais.md): confirmar a rotina de descarte.
- [Gerador](plano-gerador-documentos.md): retenção, modelos DOCX, IA, medição.
- [Rastreabilidade](plano-rastreabilidade-pessoa.md): cobertura, censo, backfill, arquivar por origem.
- [Arquivos de Cobranças](plano-destinacao-documental-cobrancas.md): histórico antigo, tipo "Boleto".
- **Validação do PDF no envio de RH (29/12).** Correção local do falso aviso de senha no formulário. A leitura da estrutura distingue arquivo criptografado de arquivo ilegível. Sem impacto nas pendências do Plano 2026.

### Financeiro
- **Autorizações bancárias (30/12).** A visão inicial usa os últimos 30 dias pela data da solicitação e consulta o histórico paginado pelo calendário. O envio de férias já autorizadas usa um clique e a trilha do DP acompanha a mesma ordem em segundo plano. Sem impacto nas pendências do Plano 2026. [Fluxo de pagamentos](../engineering/flows/payment-requests.md#entrada-e-percurso).
- [API Inter](plano-integracao-api-banco-inter-pagamentos.md): comprovante individual, nova tentativa. A aprovação automática de serviço está desligada de propósito (regra da Vivo).
- **Conferência de Pix sem protocolo (24/12):** ajuste local validado em testes de API e interface registra a conferência no aplicativo com auditoria por tentativa. Quando o erro ocorre antes do POST, na autenticação OAuth, a ordem volta ao estado anterior e pode ser enviada pelo fluxo normal. Resultado bancário incerto permanece bloqueado. A retomada após 503 do endpoint de pagamento depende de confirmação do contrato de idempotência ou de uma forma de consulta por referência própria no Inter. Publicação pendente.
- [Favorecidos](plano-favorecidos-pagamentos-unificados.md): confirmar migração; decisões em aberto.
- [Pix por parcela](plano-pix-fornecedor-parcelas.md): homologação real.
- [Cobranças tratadas](plano-caixa-tratamento-existente.md): conferir os casos conhecidos.
- [Compra local](plano-compra-local-leitura-nota.md): homologação, piloto de 30 notas.
- [Caixa e depósitos](plano-fechamento-caixa-depositos.md) e [contagem](plano-contagem-para-deposito.md): provar a custódia até o crédito no banco. Em 29/12, o E2E dirigido confirmou que o endereço legado abre a mesma sessão pela rota de contagem para depósito.
- **Aviso da conferência de caixa (P11).** O estado do dia é conferido depois da última recuperação, com aviso independente quando não há prova de execução. Afeta o monitoramento do [Plano de Caixa e Depósitos](plano-fechamento-caixa-depositos.md). A promoção do servidor e das funções continua pendente.
- [Conferência PDV](plano-fechamento-conferencia-pdv.md): confirmar recuperação de 12–13/12.
- [Sangrias](plano-auditoria-quinzenal-caixa-sangrias.md): confirmar o novo modo e os casos sem regra. Em 29/12, o cenário E2E administrativo passou localmente após a atualização da expectativa sobre a política por ocorrência. O responsável definiu a tolerância contábil de cinco centavos entre nota e quitação. O ajuste mantém o recibo no Coala Go e baixa a pendência no Coala One quando a auditoria comprova o lançamento pela sangria.
- [Conferência Stone](plano-conferencia-stone-caixa.md): comprovar aplicação por unidade.
- [Integração Stone](plano-integracao-stone-conciliacao.md) e [venda para conta](plano-conciliacao-recebimentos-conta-stone.md): demais unidades, Stone para Inter, tabela de taxas.
- [Pix sem vínculo](plano-resolucao-pix-stone-sem-vinculo.md) e [devoluções](plano-verificacao-devolucoes-pix-stone.md): confirmar os casos reais.
- [Taxas de vendas](plano-taxas-vendas-conciliadas-dre.md): classificação contábil e piloto.
- [Fechamento mensal](plano-fechamento-financeiro-mensal.md): fechar/reabrir, trava, relatório.
- [Fluxo de caixa](plano-estudo-fluxo-caixa.md): previsto × realizado, fontes de saldo.
- [Retomada financeira](plano-retomada-financeiro-2026-09-22.md): agendador desligado, homologação.

### Operações e plataforma
- **Observação E2E no CI (29/12).** O piloto concluiu os quatro grupos Playwright e as três APIs em cerca de 31 minutos, sem cancelamento por tempo. Os 108 cenários Playwright registraram 92 aprovações, 14 falhas e 2 casos pulados. Boleto e Instagram passaram, e conciliação registrou falha própria. O resumo foi gerado após os resultados. [Piloto no GitHub](https://github.com/administrativo-art/Coala-OP/actions/runs/52524108269) · [Política de testes](../engineering/governanca/verificacao-testes.md).
- Reposição automática (`documentos/` no workspace): desligada; snapshot, migração, piloto. A margem de 15% do amendoim não está no plano.
- **Coala Go, início novo (28/12):** "Para fazer", atalhos Ponto, Escala e Metas e Menu flutuante por área, publicação autorizada pelo usuário em 29/12 (branch `feat/coala-go-inicio-para-fazer`). Falta a conferência do usuário em aparelho. Em 29/12 o usuário decidiu levar autorizar e enviar ao app com as permissões da web, sem mudar alçadas (branch `feat/coala-go-autorizar-enviar`, publicação autorizada em 29/12). Pagamentos entrou primeiro só como consulta (rota `GET /api/mobile/payments`, mesmas permissões da web); a decisão de alçadas segue aberta.
- **Coala Go, entrada no Início (30/12):** ajuste visual local com a identidade do login durante a primeira consulta do perfil. A consulta de pendências continua no Início. Falta conferência em aparelho e integração.
- **Coala Go, Pagamentos como no protótipo (29/12):** lista por mês com filtros, consulta ao Inter antes do envio, PDF arquivado e linha do tempo (Coala Go 0.3.66), publicação autorizada pelo usuário em 29/12. Falta conferir no aparelho a consulta ao Inter e um PDF reais. Alçadas sem mudança.
- **Coala Go, competência do Pix de ASO (30/12):** ajuste local da revisão de Pagamentos. O mês de emissão da ordem preenche a competência quando a leitura não traz uma despesa com essa informação. [Regra de registro assistido do ASO](../engineering/flows/payment-requests.md#registro-assistido-da-despesa-de-aso).
- **Coala Go, continuidade do boleto (31/12).** A confirmação da Pepper abre o pagamento preparado no mesmo fluxo. **Enviar boleto** consulta o Inter e a confirmação final usa as alçadas existentes para autorizar e enviar. O backend repete a consulta antes de enviar. Sem impacto nas pendências do Plano 2026. [Fluxo de pagamentos](../engineering/flows/payment-requests.md#entrada-e-percurso).
- **Coala Go, leitura do PDF (P2).** A segunda leitura do documento confere o código de barras localmente. A integração do PR aguarda a comparação com PDFs reais. Sem impacto nas alçadas nem nos demais projetos do plano.
- **Coala Go, revisão da despesa (30/12):** o detalhe passa a mostrar a data de emissão da solicitação de ASO e os dados contábeis da despesa vinculada para quem tem acesso à despesa e à unidade. Publicação pendente. Relacionado ao fluxo de [Favorecidos e Pagamentos](plano-favorecidos-pagamentos-unificados.md).
- **Coala Go, Análise 1 lote 3 (P1 a P3).** O boleto identifica o favorecido e avisa CNPJ divergente da despesa. A tela inclui ações omitidas pela seleção e explica quando o PDF não pôde ser comprovado. A decisão D6 permite validar localmente a linha impressa quando a leitura gráfica é inconclusiva. Afeta [Favorecidos e Pagamentos](plano-favorecidos-pagamentos-unificados.md) e o [fluxo no aplicativo](../engineering/flows/payment-requests.md#identificação-e-avisos-no-coala-go).
- [Conversão nas contagens](plano-correcao-contagem-unidades.md): regra para bag aberto.
- [Custo do Firebase](plano-reducao-custo-firebase.md): validar rotinas, segredos antigos, Scheduler, medir custo.
- **Agendamentos do Inter (22/12):** conferência dos pagamentos a cada 30 minutos, 24 horas por dia. Extrato a cada 30 minutos das 06h às 23h30 em Belém. Os dois agendamentos foram atualizados no Cloud Scheduler e responderam HTTP 200 no primeiro disparo natural das 20h. O alerta dos pagamentos cobre quatro erros em 45 minutos. A [mudança no código](https://github.com/administrativo-art/Coala-OP/pull/1282) aguarda a auditoria de dependências da branch principal. A economia na fatura continua pendente de medição.
- [Analytics de formulários](plano-implementacao-analytics-formularios.md): confirmar o Scheduler em POST (sem isso o recálculo e a anonimização falham); teste de aceite.
- [Setor Operacional](plano-setor-operacional-cadastro-insumos.md): escrita cadastral de base, duplicidades e NCM/CEST.

## Auditoria (fase 6, retomada de 21/12)

Origem: `Coala-OP/docs/planos/plano-auditoria-coala-one-fase-6.md`, que está **fora do Git**, com as evidências. A rota e o cadastro (A8) estão encerrados.

| Item | O que falta |
| --- | --- |
| Custódia do dinheiro (14.3) | Suíte de custódia e depósitos aprovada em 28/12 (57 de 57); concluir a conferência da autoria e da baixa única com o extrato e o histórico de lançamentos da amostra |
| Primeira consulta lenta do Ponto | Reproduzir em processo novo e achar a causa |
| Alçadas | Decidir se Administrador e Diretoria podem criar, autorizar, enviar e conciliar |
| Alertas | Responsáveis, prazo de ciência, escalonamento |
| Backup e recuperação | Ensaios reais suspensos; definir perda e tempo de retorno; custódia fora do projeto |
| Acessos e chaves | Inventariar e reduzir privilégios; donos das chaves |
| Revisão do que está implantado | Pareceres independentes de qualidade e segurança |
| Rotação, proteção de PR e dependências | Vencimentos, aprovação mínima, alertas residuais |
| Inter | 9 casos para o operador; identidade dos lançamentos do extrato |
| Caixa, Stone e avisos | Aceite em ocorrência natural; Stone aguarda unidades; dono de cada aviso |

## Não publicado
- Fechamento somente físico (ver "Atenção primeiro").

## Não iniciado
- [Recesso do estagiário](plano-recesso-estagio.md), [auditoria de Férias](plano-auditoria-ferias.md), [desligamento unificado](plano-desligamento.md) (já existe módulo de rescisão que o plano não mapeou).
- [Implantações futuras](../implantacoes-futuras.md): link externo de despesas com IA; card de dependentes (parte já coberta na admissão).

## Não dá para confirmar pelo código
- [Provisões](plano-provisoes-financeiras-draft.md): odontológico, honorários, aluguel e internet do Shopping.
- [Triagem de rotinas](../engineering/observability-triage-backlog.md): revisão vencida desde 03/09.

## Conflitos entre planos

| Conflito | Qual vale hoje |
| --- | --- |
| Falta automática desconta sozinha × turno de cobertura e jornada: o DP decide | DP decide (código) |
| Só a assinatura fecha (jornada, REP-P, ponto) × folha com assinatura por clique após pagar | Decidir |
| Caixa e depósitos: dinheiro só entra após aprovação × contagem independe de aprovação | Contagem |
| Fluxo de caixa inclui espécie pendente × estágios do numerário deixa fora | Estágios (18/11) |
| Somente físico: aprovar exige só dinheiro × produção exige todos os canais sem contagem | Decidir |
| Rastreabilidade: arquivar por origem só depois de concluir × Acervo já abriu a função | Já consumado |
| Acervo previa anexos financeiros × Destinação de Cobranças os deixa fora | Destinação |
| Ideia futura de envelopes separados × admissão com PDF único | PDF único |

Textos só desatualizados: tolerância na jornada (hoje vem da política), conversa de 48h (hoje 12h), cobertura por cargo (hoje por pessoa), taxa mensal de despesas (hoje por venda), data do crédito à vista de 31/10 no fechamento mensal.

## Sobreposições a vigiar
- Revisão antecipada não bloqueia o dia, mas o fechamento do ponto prevê bloqueio.
- Falta automática altera escala publicada, assim como publicação e cobertura.
- Projeção usa taxas fixas enquanto há taxas confirmadas por vínculo.
- "Contagem" tem sentidos diferentes quanto à sangria (Stone, contagem, auditoria).
- Organizador, nomenclatura, armazenamento e pastas mexem no mesmo caminho e nome de arquivo.

## O que destrava o quê (ordem sugerida)
1. **Parecer jurídico único** (falta, tolerância, banco, recusa, LGPD, rescisão) libera falta automática, mais participantes, noturno, localização e recibo corrigido.
2. **Somente físico:** decidir logo; quanto mais tarde, mais caro atualizar.
3. **Caixa:** contagem → prova de custódia → aceite de depósitos → fluxo de caixa.
4. **Stone:** integrar unidades → devoluções e Pix sem vínculo → conferência do caixa.
5. **Fechar o mês:** pagamentos entre competências, provisões e taxas → fechar/reabrir e trava → relatório → fechar outubro.
6. **Ponto e folha:** coberturas → fechamento do ponto → folha → pagamento.
7. **Pessoas:** auditoria de férias → recesso → desligamento.
8. **Reposição:** regra do bag aberto → sanear cadastro → migrar → piloto.
9. **Plataforma:** validar rotinas e Scheduler → fecha a triagem vencida e os analytics.
10. **Documentos:** rastreabilidade → renomear antigos e tratar histórico de Cobranças.
