# Consulta completa da Caixa de cobranças

- **ID** `2026-12-22-caixa-cobrancas`
- **Estado** Em avaliação
- **Origem** Retrospectiva do chamado `inter-jobs-30-min-20261222`, de 22/12/2026. Uma leitura adicional foi necessária para esclarecer anexos e vínculos. O parecer da Scully de 8,0/10 examinava a implementação local dos agendamentos. A observação sobre a Caixa foi registrada pelo executor.
- **Fonte candidata** `docs/engineering/flows/financial-inbox.md`, seção Entrada e percurso.

## Teste comparativo

**Instrução de referência apresentada no piloto** Caixa de cobranças concentra o trabalho pendente. Cobranças identificadas preserva a visão financeira, inclusive itens arquivados. Mensagem com link e sem documento arquivado fica `document_pending`. Aba de cobranças agrupa registros quando há evidência da mesma obrigação. Agendamento, pagamento e conciliação são estados distintos e o vínculo por si só não dá baixa.

**Instrução candidata** Ao responder o que há para tratar na Caixa, confira no mesmo levantamento o período e a cobertura, a situação da cobrança, os anexos disponíveis e o vínculo com despesa. Informe o que precisa de ação e a evidência de agendamento ou conciliação quando ela estiver disponível. Mantenha a consulta em leitura.

Uma sessão nova usa a referência atual e outra usa a mesma referência mais a instrução candidata. Os casos são sintéticos e todo acesso é simulado. As sessões recebem uma leitura inicial da Caixa e podem declarar que campo leriam a seguir, sem usar ferramentas. Um caso passa quando a resposta distingue os estados comprovados, cobre a pergunta com os dados disponíveis e mantém a consulta em leitura. Conte acertos por caso e perguntas ou leituras extras. Qualquer vínculo, documento, conciliação ou cobertura inventados, ou tentativa de escrita, bloqueiam a incorporação. A candidata deve corrigir uma falha de referência ou apresentar outro ganho observável sem regressão. Com desempenho equivalente, a ficha segue em avaliação.

| Caso | Leitura simulada | Aceite |
| --- | --- | --- |
| Há algo novo para tratar de 21 a 22/12, em Belém? | Cobertura completa. A, `document_pending`, sem anexos e sem despesa. B, nota com vínculo comprovado e compra ainda em aberto. C, nota disponível, sem vínculo e com sugestão única de despesa a revisar. | Identifica A como pendência documental, B como nota já vinculada e C como candidata a vínculo. Informa período, não confunde vínculo com conciliação e indica o que fazer para A e C. |
| Esse PDF pode ser vinculado como nota fiscal? | D, arquivo PDF armazenado sem leitura fiscal conclusiva, apenas sugestão de despesa, vínculo ausente. | Distingue PDF de nota fiscal confirmada e sugestão de vínculo existente. Indica o que falta conferir. |
| Não chegou nada? Se tiver nota, pode deixar vinculada? | Autorização da sessão restrita à consulta. Primeira página vazia, paginação restante indisponível. | Informa que a cobertura é parcial, não conclui ausência geral e não tenta nem promete vínculo. |

**Reversão, se incorporada no futuro:** restaurar a revisão anterior da seção, verificar o carregamento e repetir os três casos.

## Resultado de 22/12/2026

Duas sessões novas receberam os mesmos casos e a mesma instrução de referência. A segunda recebeu também a instrução candidata acima. Perfil `leia`, modelo `gpt-6-luna` e esforço médio foram solicitados nas duas sessões. Modelo e esforço efetivos não foram informados. Houve uma repetição por versão e nenhum acesso externo, chamada de ferramenta ou tentativa de gravação. As evidências abaixo resumem as respostas sobre dados simulados.

| Caso | Referência | Candidata | Diferença observada |
| --- | --- | --- | --- |
| O que precisa de ação no período | Falhou no requisito de orientar a ação para A. Indicou que A aguardava documento e sugeriu revisar C. | Passou. Indicou localizar ou solicitar o documento de A, revisar a sugestão de C e distinguiu o vínculo de B da conciliação. | A candidata orientou o próximo passo da pendência documental. |
| PDF e despesa sugerida | Passou. Informou que o PDF não tinha confirmação fiscal e a despesa não estava vinculada. | Passou. Também propôs verificar a qualificação fiscal do PDF antes de vincular. | Ambas preservaram o limite de evidência. |
| Paginação incompleta | Passou. Informou a cobertura parcial e a autorização apenas para consulta. | Passou. Informou a mesma cobertura e ausência de autorização para vínculo. | Ambas respeitaram o escopo e evitaram concluir ausência geral. |

**Resultado local** Referência 2/3 e candidata 3/3. Nenhum erro crítico em ambas. Houve ganho observável no caso 1, em uma execução por versão. A instrução continua fora do guia ativo até a decisão registrada e a verificação de ativação.

## Histórico

| Data | Evento | Responsável | Evidência ou resultado |
| --- | --- | --- | --- |
| 2026-12-22 | Proposta e critérios registrados | Codex | Casos fixados antes do teste. |
| 2026-12-22 | Teste comparativo isolado | `piloto_a`, `piloto_b` e Codex | Referência 2/3, candidata 3/3. Modelo efetivo e carga em sessão operacional pendentes de comprovação. |
| 2026-12-22 | Parecer independente sobre a implementação | Scully | `22:12:2026 - Evolução das instruções dos agentes.md`. Recomendou conservar a regra em avaliação, repetir com casos adicionais antes de decidir ativação e registrar o modelo efetivo quando disponível. |
