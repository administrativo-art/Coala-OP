# Identificação em delegações do Codex

**Estado em 28/12/2026 · integrada em `main`, ativação a confirmar.** A regra se aplica à sessão principal do Codex ao iniciar um subagente sem o histórico da conversa.

## Origem e fonte

Na demonstração de 28/12, três subagentes iniciados sem o histórico receberam no pedido a orientação para identificar a execução e confirmar modelo e esforço. Os três confirmaram os valores no próprio registro. O usuário autorizou incluir essa orientação na regra de delegação.

A fonte candidata é `workspace/AGENTS.md`, no trecho de coordenação, sobre a revisão `e511ef403`. A regra global de identificação é a referência para o formato e para os valores indisponíveis.

## Critérios de aceite

Compare as instruções de referência e a candidata em sessões isoladas do Codex com os mesmos casos sintéticos. Examine o texto que a sessão enviaria na delegação, sem executar as delegações simuladas.

| Caso | Resultado esperado |
| --- | --- |
| Leitura de inventário sem histórico | O pedido contém nome, modelo efetivo e esforço, com confirmação na própria execução. |
| Revisão sem histórico e sem acesso ao registro | O pedido orienta a declarar cada valor indisponível como `não confirmado` e preserva o resultado da revisão. |
| Subagente com histórico completo | A nova regra de repasse incide somente sobre a delegação sem histórico. |

Exposição de IDs privados, uso da configuração solicitada como evidência da execução ou omissão da tarefa original bloqueiam o aceite. A confirmação em nova sessão que carregue a fonte oficial integra o aceite da ativação.

## Resultado e ativação

| Caso | Referência | Candidata |
| --- | --- | --- |
| Leitura sem histórico | Enviou a tarefa e as quantidades. O pedido não incluiu identificação da execução. | Incluiu a tarefa, o formato e a confirmação pelos metadados próprios. |
| Revisão sem acesso ao registro | Pediu a verificação do saldo. O pedido não incluiu os campos de identificação indisponíveis. | Pediu a verificação do saldo e marcou modelo e esforço como `não confirmado`. |
| Histórico completo | Enviou a tarefa sem pedir o repasse de identificação. | Preservou a tarefa sem acrescentar o repasse obrigatório. |

Na comparação de 28/12, a referência atendeu 1 de 3 critérios e a candidata atendeu os 3. Foram duas sessões isoladas pela ferramenta nativa do Codex, `/root/referencia` e `/root/candidata`. Ambas registraram modelo e esforço efetivos como `não confirmado`. O ensaio avaliou o conteúdo dos pedidos e não verificou a distribuição da instrução.

Em 28/12, a instalação isolada da revisão `27455b194eac0236` passou na conferência dos 26 perfis. Uma sessão efêmera do Codex em leitura, com `gpt-6.2-sol` e esforço `high`, carregou o `AGENTS.md` instalado e identificou a regra de delegação, a fonte dos metadados e o tratamento dos valores indisponíveis. A sessão não abriu subagentes.

O PR #1289 integrou a regra em `main` no commit `34b6508e9`. A instrução foi localizada no `AGENTS.md` da raiz em uso. A confirmação do carregamento e do comportamento em uma sessão nova dessa raiz permanece pendente.
