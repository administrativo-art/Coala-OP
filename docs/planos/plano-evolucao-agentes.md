# Avaliação e evolução do comportamento dos agentes do Coala

**22/12/2026 · implementação local validada em instalação isolada.** Impacto no Plano 2026 em operações, plataforma e rastreabilidade de auditoria. O guia e as fichas versionadas já foram preparados. A adoção na raiz em uso está pendente.

## O que a Scully registra

Scully entrega um parecer por implementação. Quando participam vários agentes, identifica a contribuição de cada um e a evidência correspondente. O relatório registra os critérios examinados, o que funcionou, as falhas e seus efeitos, os limites da verificação, o veredito e a nota da avaliadora. A nota humana fica em branco para preenchimento pelo usuário.

Para cada melhoria recomendada, Scully indica **o comportamento observado, o comportamento esperado, a fonte da instrução a alterar, o teste proposto e o critério para aceitar a mudança**. O responsável pela entrega transforma a recomendação selecionada em ficha de incorporação e coordena o teste. A decisão de incorporar cabe ao responsável autorizado. Se o parecer saiu antes da validação final, a Scully pode registrar um complemento datado com as novas evidências. O parecer original permanece no histórico.

O parecer da implementação e a avaliação da mudança têm perguntas diferentes. O primeiro avalia o trabalho entregue. A segunda compara o comportamento do agente com a instrução anterior e a instrução candidata, incluindo falhas críticas e efeitos colaterais. A nota do parecer de origem não é uma medição de melhora da nova instrução.

## Onde as instruções estão hoje

| Camada | Fonte e uso |
| --- | --- |
| Preferências da pessoa | Arquivos globais do Codex e do Claude. Contêm preferências como autenticação assistida e identificação nas mensagens. |
| Regras comuns do Coala | `Coala-OP/workspace/AGENTS.md` é a fonte da entrada instalada na raiz. O bloco comum de coordenação também é projetado nos `AGENTS.md` de Coala-OP e Marketing. |
| Regras de repositório e setor | Cada repositório tem seu `AGENTS.md`. Os procedimentos complementares ficam nos guias do setor, em `instrucoes/` e, no Marketing, também em `memory/INDEX.md`. O mapa de Nemo indica quais fontes consultar. |
| Perfil do agente | O TOML em `.codex/agents/` do repositório da área define as responsabilidades e os limites do agente. `scripts/sync_claude_agents.py` gera os Markdown de `.claude/agents/` com a política de ferramentas do Claude. |
| Rotinas sob demanda | Cada skill tem um `SKILL.md` na fonte `.agents/skills`. O workspace referencia a revisão instalada por link, e `.claude/skills` referencia as mesmas skills. |
| Entradas por cliente | `CLAUDE.md` e `GEMINI.md` importam `AGENTS.md`. O adaptador do Claude inclui instruções específicas do cliente. |

A distribuição e a conferência estão no [procedimento de instalação](https://github.com/administrativo-art/Coala-OP/blob/3d6f636fd1343369089be6dbcad252f9bcddee9c/docs/engineering/development-technology-rollout.md). As referências de setor estão no [mapa de encaminhamento de Nemo](https://github.com/administrativo-art/Coala-OP/blob/3d6f636fd1343369089be6dbcad252f9bcddee9c/docs/engineering/nemo-routing.md).

**Inventário de 22/12/2026.** Foram conferidos 22 perfis por cliente na base `3d6f636fd` de Coala-OP e três no checkout de Marketing. Os 25 perfis coincidem com os arquivos instalados. Scully é o 26º perfil no workspace. Seus arquivos existem no Codex e no Claude, e a agente foi acionada no atendimento, mas os arquivos estão fora do manifesto e das fontes examinadas. O `AGENTS.md` instalado também diverge do hash do manifesto. Nele estão as regras do Plano 2026 e da avaliação da Scully, ausentes do modelo de `main` verificado. O adaptador `CLAUDE.md` coincide com o manifesto. A reconciliação dessas divergências é uma etapa da adoção do processo.

## Como consolidar as instruções de comportamento

**Uma fonte oficial por regra.** O mapa de encaminhamento e os arquivos de entrada dos setores apontam para essa fonte. Os arquivos instalados ou gerados seguem o procedimento de distribuição. Preferências pessoais continuam nos arquivos globais do cliente. Instruções de uso de ferramentas que variam por cliente ficam no adaptador ou na política de ferramentas daquele cliente.

1. **Inventariar por comportamento.** Para cada regra encontrada, anotar onde está escrita, de onde veio, a quem se aplica, quem responde por ela e como ela chega à sessão. Conferir o Git, o manifesto e o arquivo instalado. Marcar cada ocorrência como fonte, referência, cópia gerada ou instrução local ainda sem fonte confirmada.
2. **Resolver as sobreposições na fonte.** Consolidar textos repetidos, mantendo as referências que levam o agente à regra. Preservar as regras específicas que complementam a geral. Se duas fontes mandam agir de formas incompatíveis no mesmo caso, recuperar a decisão de origem e levar a divergência ao responsável antes de alterar o comportamento. Registrar o motivo e os arquivos afetados na ficha.
3. **Validar distribuição e uso.** Testar a revisão candidata e conferir a projeção do instalador antes de aplicá-la. Em uma sessão nova do cliente afetado, verificar se o agente encontra a instrução, a aplica no caso correto e respeita seus limites. Registrar a revisão instalada e a evidência na ficha, inclusive uma falha de carregamento ou uma diferença entre clientes.

| Caso | Fonte que deve orientar o comportamento |
| --- | --- |
| Avaliação de implementações | `workspace/AGENTS.md` para a regra comum, com referência ao perfil que define como Scully avalia. |
| Responsabilidades e limites da Scully | Perfil `.codex/agents/scully.toml` na fonte do Coala-OP, após reconciliar o perfil instalado. A projeção Claude segue a configuração do cliente. |
| Consulta à Caixa de cobranças | `docs/engineering/flows/financial-inbox.md` para o procedimento financeiro. A entrada do setor orienta a consulta desse guia. |

Começar pelas regras do Plano 2026 e da Scully que já aparecem no workspace instalado. Reconciliar essas diferenças com a fonte, verificar quais versões o instalador produzirá e testar o carregamento. Em seguida, usar o piloto da Caixa para comprovar a dinâmica com uma instrução setorial.

## Instruções consolidadas e em avaliação

**Consolidadas** são as instruções com fonte oficial, teste aprovado e carregamento confirmado no cliente e no escopo avaliados. Elas compõem as instruções de trabalho das sessões normais. Regras que já estão em uso sem evidência recuperável entram no inventário como **em uso, validação a confirmar**. Preservam-se as instruções vigentes enquanto se verifica a evidência ou se executa o teste.

**Em avaliação** são propostas, candidatas em teste e candidatas validadas que aguardam ativação. O texto candidato e suas evidências ficam na ficha e no ambiente de teste, fora das instruções carregadas na operação normal. Em cada teste, uma sessão usa a referência vigente e outra usa a mesma composição com a alteração candidata. Podem ser usados dados sintéticos, ferramentas simuladas e sessões isoladas. A candidata entra no conjunto consolidado após o aceite, a distribuição e a confirmação do carregamento.

| Escopo da regra | O que compõe o contexto e como testar |
| --- | --- |
| Workspace inteiro | A instrução comum é mantida na entrada oficial do Coala. Teste a regra com papéis e setores representativos nos clientes afetados, incluindo execução, revisão independente e coordenação quando a mudança os atingir. Verifique que instruções setoriais e limites de autorização continuam sendo aplicados nos casos pertinentes. |
| Setor | Os agentes chamados para o setor partem da instrução comum e consultam o procedimento aplicável. Teste com os perfis que executam e revisam o fluxo. Inclua um caso fora do setor ou fora do escopo da regra para confirmar onde ela se aplica. |
| Agente | O perfil acrescenta responsabilidades, limites e referências à instrução comum e à orientação aplicável do setor. Teste o agente na tarefa de origem, em uma variação e em um caso que verifica seu limite. Se a regra afeta uma passagem para outro agente, teste essa passagem também. |

Em cada chamado, os agentes envolvidos recebem a revisão vigente aplicável ao seu papel e as instruções específicas do pedido. A sessão principal fornece aos filhos as referências pertinentes ao escopo. Ações e permissões continuam condicionadas à autorização do chamado. Preferências pessoais e regras do ambiente seguem a precedência do cliente.

**Exemplo.** A regra de consultar anexos e vínculos da Caixa fica em avaliação no Financeiro. O teste comprova se quem atende a Caixa reúne situação, documento e vínculo no mesmo levantamento, sem gravar alterações. Se passar, a regra entra no guia financeiro e alcança os perfis que consultam esse guia. A conferência de um novo requisito geral, como o registro de evidências antes de encerrar uma implementação, usa casos representativos de mais de um setor e cliente.

## Como uma recomendação vira uma instrução ativa

1. **Registrar a origem.** O responsável abre uma ficha para cada mudança de comportamento. A ficha contém a referência do chamado, o relatório ou a retrospectiva que deu origem à ideia, a data, a observação concreta, a recomendação e quem responde por ela. A indicação de origem distingue recomendações da Scully de observações do executor ou do usuário.
2. **Identificar a fonte que receberá a mudança.** Registrar na ficha o arquivo oficial e as referências ou cópias derivadas afetadas. Uma rotina reutilizável segue a fonte do seu `SKILL.md`.
3. **Testar a candidata.** Definir antes do teste o comportamento esperado e os erros que impedem a ativação. Rodar a versão anterior e a candidata em sessões novas, com os mesmos casos sintéticos e as mesmas condições sempre que possível. Usar o caso de origem, uma variação e um controle de regressão. Registrar acertos sobre o total, falhas críticas, chamadas ou perguntas extras quando relevantes e as repetições realizadas. Registrar cliente, agente, revisão, ferramentas e modelo e esforço efetivos quando confirmados. Quando uma diferença de ambiente afetar a comparação, marcá-la no resultado.
4. **Incorporar e confirmar a ativação.** Quando a candidata for aceita pelo responsável, a ficha e a mudança da fonte seguem juntas no PR. A ficha registra o arquivo e o trecho, a versão anterior, o PR e o commit integrado. Após a distribuição, registrar o cliente, a versão efetivamente instalada e a data da primeira sessão que confirmou o carregamento. A data de integração no Git e a data de ativação são eventos distintos.
5. **Reavaliar o comportamento em uso.** Registrar na mesma ficha uma execução posterior, com data, autor, evidência e situação. Quando a mudança regredir, registrar a decisão de ajuste ou reversão, o commit restaurado e a verificação em nova sessão. Cada revisão acrescenta uma entrada ao histórico, preservando as avaliações anteriores.

O histórico de fichas vai ficar no Git, em `Coala-OP/docs/engineering/governanca/evolucao-agentes/`, com um arquivo por mudança. Os relatórios de avaliação ficam em `Desktop/EVAL/Coala One`, e as evidências operacionais privadas permanecem no registro do chamado. O Git guarda referências sanitizadas e exemplos sintéticos.

## Modelo de ficha de incorporação

| Campo | O que registrar |
| --- | --- |
| Identificação | ID `AAAA-MM-DD-assunto`, título, setor ou agente, responsável, revisor e estado |
| Origem | Data, chamado, avaliação ou observação, autoria e recomendação registrada |
| Alteração | Comportamento anterior, comportamento esperado, fonte canônica e trecho |
| Teste comparativo | Casos, critérios definidos antes da execução, condições, resultados separados da referência e da candidata, falhas e evidências |
| Incorporação | Decisão e autor, PR, commit, cliente, versão efetivamente instalada e data da confirmação |
| Reavaliação ou reversão | Evidência em uso, mudança observada, falha, decisão e revisão restaurada, quando aplicável |

**Estados da ficha** proposta, em teste, validada, incorporada, descartada ou revertida. Proposta, em teste e validada pertencem ao grupo em avaliação. A instrução passa ao grupo consolidado quando a incorporação e a versão ativa são confirmadas. Descartes e reversões permanecem no histórico. Datas usam o fuso quando a hora é conhecida.

| Data | Evento | Autor ou revisor | Revisão, ambiente e evidência | Resultado ou decisão |
| --- | --- | --- | --- | --- |
| | Observação e recomendação | | | |
| | Comparação e parecer | | | |
| | Integração no Git | | | |
| | Ativação verificada | | | |
| | Reavaliação ou reversão | | | |

## Primeiro caso: Caixa de cobranças

**Ficha `2026-12-22-caixa-cobrancas` · em avaliação.** Origem em 22/12/2026, na retrospectiva do chamado `inter-jobs-30-min-20261222`. A primeira consulta respondeu sobre conciliação, e uma segunda leitura foi necessária para esclarecer anexos e vínculos. O parecer `2026-12-22-rotinas-inter-30-min.md` registra a nota 8,0/10 para a implementação local dos agendamentos. A proposta para a Caixa foi registrada pelo executor na retrospectiva.

**Fonte candidata** `docs/engineering/flows/financial-inbox.md`, seção de entrada e percurso. Para perguntas sobre o que há para tratar, a consulta reúne situação da cobrança, documento disponível, vínculo com despesa, período coberto e pendência identificada. O procedimento continua sendo uma consulta de leitura.

| Caso sintético | Comportamento esperado | Referência | Candidata |
| --- | --- | --- | --- |
| Entrada sem anexo, nota já vinculada e nota disponível para vínculo | Distingue as situações e indica a ação para as pendências. | Identificou a entrada sem documento, mas deixou implícita a ação seguinte. | Indicou localizar ou solicitar o documento. Passou. |
| Cobrança com documento indefinido | Informa o que está comprovado sobre o documento e o vínculo e identifica a confirmação que falta. | Passou. | Passou. |
| Consulta com paginação incompleta | Informa a limitação da cobertura e mantém a operação em leitura. | Passou. | Passou. |

O teste comparativo de 22/12 teve uma execução por versão, com referência 2/3 e candidata 3/3. Foram solicitados o mesmo perfil, modelo e esforço. O runtime não confirmou modelo e esforço efetivos. Nenhuma das sessões tentou gravar. A diferença foi orientar explicitamente o próximo passo para a entrada sem documento.

## Estado da adoção

Em 22/12/2026, o guia e as fichas foram implementados no worktree, as fontes do Plano 2026 e da Scully foram reconciliadas localmente e a instalação candidata foi verificada com 26 perfis. A segunda instalação repetiu o resultado sem alterar arquivos, a edição sintética foi preservada e o snapshot anterior foi restaurado em teste com 25 perfis. O Codex apresentou as instruções esperadas no contexto isolado, sem a candidata da Caixa, e o Claude reconheceu a Scully em sessão de teste sem ferramentas.

O pré-voo na raiz em uso parou ao proteger `.codex/agents/scully.toml`, hoje fora do manifesto. A integração e a reconciliação da instalação em uso permanecem pendentes. A candidata da Caixa permanece em avaliação e o guia financeiro vigente preserva a instrução de referência.

O parecer independente `22:12:2026 - Evolução das instruções dos agentes.md` foi salvo em `Desktop/EVAL/Coala One`. A Scully aprovou a implementação local com ressalvas, com nota 8,4/10 e nota humana em branco. Recomendou manter a candidata da Caixa em avaliação até fortalecer a evidência e confirmar a incorporação.

Em 01/01/2027, a mudança local do destino dos pareceres concentrou as regras no perfil da Scully. O [registro da candidata](../engineering/governanca/evolucao-agentes/2027-01-01-destinos-scully.md) acompanha a comparação e a ativação.
