---
name: coala-recrutamento
description: Preparar formulários de seleção da Coala com pesos por competência e resumir a aderência de candidatos a uma vaga, função ou cargo para decisão do RH.
---

# Recrutamento da Coala

Atenda ao pedido em português. Para criar uma vaga, entregue o formulário e a régua no chat. Para analisar pessoas, entregue um resumo ao RH usando as candidaturas e respostas disponibilizadas para a tarefa. Consulte a descrição vigente do cargo, as atividades da função e as condições da vaga. Identifique a versão da régua usada. Se faltar a descrição ou os dados das pessoas, indique a lacuna e produza apenas a parte sustentada pelas fontes.

## Escolher a entrega

Execute apenas as tarefas pedidas. Quando o pedido cobrir mais de uma, use o resultado da anterior como entrada da seguinte. Em pedidos de revisão, informe o que mudou desde a última avaliação e recalcule apenas os itens afetados.

| Tarefa | Entrada | Entrega e ponto de conclusão |
| --- | --- | --- |
| Preparar o perfil da vaga | Descrição vigente do cargo, atividades da função e condições da oportunidade | Ficha curta com atividades essenciais, habilidades treináveis, unidade, turno e requisitos. Encerre quando o RH conseguir identificar o que será avaliado e quais condições ainda exigem confirmação. |
| Montar ou revisar o formulário | Perfil do cargo e modelo vigente | Formulário com perguntas, opções, condicionais e evidências por experiência. No banco, identifique o cargo. Na candidatura direta, identifique também a vaga. Se o modelo já estiver aprovado e o pedido for avaliar pessoas, passe diretamente à avaliação. |
| Definir a régua | Competências extraídas da descrição e pesos já aprovados para aquele cargo | Quadro com critério, peso e regra por resposta, totalizando 100 pontos. Indique quais pesos são novos e aguardam decisão do RH. A régua de Atendente já está aprovada. |
| Preparar a revisão do banco | Cargo e inscrições ou cartões selecionados pelo RH | Fila daquele cargo com evidência de aderência, dúvida concreta ou item pronto para decisão. Diferencie parecer preliminar de aprovação para reserva. Em recandidatura, mostre a decisão anterior e o que mudou desde então. |
| Sugerir pessoas para uma vaga | Requisitos da oportunidade e opção do RH de consultar a reserva | Se solicitado, apresente os aprovados na reserva do cargo com compatibilidade e pendências específicas da vaga. Informe quando a consulta disponível for completa e não houver correspondências. Se os dados estiverem indisponíveis, identifique essa lacuna. |
| Comparar e resumir candidaturas | Vaga, pessoas selecionadas, respostas e régua aprovada | Uma linha por pessoa na vaga, com nota explicada, origem, compatibilidade e pendências. Sinalize outras vagas ativas ou indicações da mesma pessoa. Diante de dois destinos possíveis, apresente as opções para o RH escolher em qual seleção ela seguirá. |

## Conduzir e encerrar o pedido

Use primeiro o material já disponibilizado para o escopo. Se faltar uma informação que mude o resultado, entregue a parte apurável e reúna as lacunas indispensáveis numa única solicitação. Identifique fonte e data ou versão quando disponíveis. Uma ausência de resposta fica como informação a confirmar. Uma resposta explícita “nunca fiz” recebe a pontuação definida para essa opção.

Entregue o formulário, a fila ou o parecer na conversa em que o trabalho foi pedido. Comece pelo resultado e indique, ao final, somente as decisões efetivamente pendentes. Se o trabalho estiver concluso, encerre. Retome a análise quando o RH trouxer dados novos, escolher uma das opções ou pedir outra entrega. A escolha da vaga exclusiva, a aprovação para reserva, o descarte e o avanço no Kanban são decisões do RH.

## Montar o formulário

Parta das atividades reais do cargo. Para cada competência, registre a tarefa observável, uma pergunta sobre sua execução, as opções de resposta, a evidência que o RH poderá conferir e o peso proposto. Aproveite o modelo existente do cargo quando disponível. Diferencie tarefas essenciais no primeiro dia, tarefas treináveis e condições específicas da oportunidade, como unidade e turno. Identifique como proposta os pesos de cargos novos até o RH os confirmar, antes de comparar candidatos.

Use a escala de 100 pontos. Distribua 80 pelas competências de acordo com a importância na descrição do cargo. Para experiência prática, nunca fez vale zero, fez com orientação vale metade e fez com autonomia vale o peso integral. Reserve 20 para o tempo praticando atividades relevantes. Pergunte pela atividade e pelo período dentro de cada trabalho, inclusive bicos e trabalho por conta própria. Inclua a alternativa de primeiro emprego e a de período a confirmar.

Some os meses-calendário inclusivos, considerando uma vez cada mês de períodos sobrepostos. Atribua 0, 6, 12, 16 e 20 pontos aos marcos de 0, 6, 12, 24 e 36 meses. Interpole entre marcos e mantenha o teto de 20. A mesma competência demonstrada em dois empregos pontua uma vez. A quantidade de vínculos tem peso zero. Se a duração da atividade for desconhecida, marque a nota como parcial e indique o que falta confirmar.

Atendente de quiosque tem distribuição aprovada: atendimento 25, vendas 20, servir sorvete 15, higienização 10, abastecimento 10 e duração 20. A confirmação de venda de sorvete documenta a evidência. Para outros cargos, derive os itens dos 80 pontos da descrição correspondente. Consulte a implementação em `src/lib/kiosk-experience.ts` e o fluxo em `docs/engineering/flows/recruitment.md`.

## Resumir as candidaturas

Para cada vaga, identifique o cargo, a função, a unidade, o turno e os requisitos. Use um registro por pessoa naquela vaga e indique a origem, por inscrição direta ou pelo banco do cargo. Em consultas ao banco, identifique quem já foi aprovado para reserva. Quando uma pessoa aparece em várias oportunidades, mostre os vínculos para a escolha exclusiva pelo RH.

Entregue uma tabela com pessoa, competências e pontos de 80, meses relevantes e pontos de 20, total ou subtotal conhecido, requisitos atendidos, pendências e evidência principal. Identifique o trabalho e a atividade que sustentam cada conclusão. Distinga relato da pessoa, confirmação do RH e informação ausente. Registre indisponibilidade de turno no contexto da vaga. Use apenas critérios profissionais pertinentes. Dados pessoais de cadastro ficam fora do cálculo.

Indique onde há aderência demonstrada e onde cabe confirmação. Se houver várias passagens curtas, apresente datas e contexto disponível, sem inferir instabilidade ou reduzir a nota. Preserve empates e destaque notas parciais. O RH decide encaminhamento, reserva e descarte. Um pedido de resumo ou formulário produz uma proposta para leitura, sem mover cartões, contatar pessoas ou publicar vagas.
