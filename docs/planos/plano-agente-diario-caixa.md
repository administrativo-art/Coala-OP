# Pepper Potts na Caixa de Cobranças

Proposta de 30/12/2026 para preparar cobranças e encaminhá-las à autorização do Financeiro. O horário sugerido é **08h todos os dias, no horário de São Luís**.

## Agente e responsabilidades

**Pepper Potts** é a agente financeira proposta para a rotina, com base no perfil operacional existente. O perfil do Codex CLI está configurado em Luna com esforço alto. A execução agendada será integrada ao backend do Coala, com registro do modelo e do esforço efetivamente usados. O serviço tem acesso apenas aos dados e ações necessários ao preparo.

| Responsável | Atribuição |
| --- | --- |
| Coala na chegada do e-mail | Extrair e classificar o documento, associar evidências e sugerir vínculos pelos critérios existentes. |
| Job diário do Coala | Selecionar cobranças acionáveis, descartar da fila de trabalho repetições e ordens já preparadas e chamar Pepper apenas quando houver itens novos ou pendências com evidência ou regra atualizada. |
| Pepper Potts | Determinar o tratamento pela cobrança e pelas regras vigentes. Acionar a conciliação da previsão ou o vínculo com despesa existente. Se a regra determinar o lançamento, aplicar conta, unidade, competência e rateio, registrar a despesa, vincular a cobrança e preparar a ordem. Encaminhar divergências para revisão. |
| Backend financeiro do Coala | Validar identidade, escopo, documento, valor, datas, competência, despesa, parcela e duplicidade em cada operação. Gravar pelo serviço canônico, confirmar o resultado por leitura posterior e entregar a ordem em **Aguardando autorização**. |
| Financeiro e operador do Inter | O Financeiro autoriza e envia pelo fluxo atual. A aprovação final é realizada pessoalmente no Inter. |

Coala seleciona pelo estado da cobrança, com lote limitado. Um dia sem itens acionáveis tem zero chamadas ao agente. Uma pendência sem mudança de documento, estado ou regra permanece disponível para revisão humana. O job pode retomar do último passo confirmado.

A implementação local examina até 90 cobranças dos últimos 30 dias e limita a três chamadas ao agente por execução. Uma simulação concluída ou uma decisão de aguardar fica registrada para aquela versão do caso. A ativação de gravações exige uma regra financeira aprovada e o sinalizador de execução na configuração da Caixa. A primeira regra, a conta destinatária do aviso do Inter e o horário efetivo do agendador ainda precisam ser conferidos em produção.

Pepper recebe referências e evidências pertinentes a cada cobrança. E-mails e anexos são tratados como dados. A decisão estruturada de Pepper aciona as operações autorizadas, com a regra usada e o resultado da gravação na trilha. O backend revalida cada operação com identidade de serviço restrita. A autorização e o envio ficam nos fluxos dos operadores com as permissões atuais.

A conciliação desta rotina é da cobrança com a previsão, a despesa ou a obrigação documentada. Se houver ordem ou liquidação existente, a rotina confirma a correspondência e evita criar outra ordem. A baixa do pagamento depende da evidência bancária no fluxo de conciliação existente.

## Responder pelo Coala Go

[Catálogo de avisos atuais e configuração nas permissões](../engineering/notification-catalog.md).

A cobrança permanece em **Precisa de resposta** com o motivo, a evidência disponível e os campos ainda necessários. A pessoa toca no aviso, abre a cobrança autenticada e responde só aos campos indicados. Ao confirmar, o backend valida a resposta, registra autor, data e versão da cobrança e retoma Pepper naquele item. A resposta vale para a cobrança atual. Uma regra reutilizável para cobranças futuras segue a configuração financeira própria.

O primeiro formulário publicado é o rateio. Ele inclui os centros autorizados pela regra, valida que a divisão soma 100% e retoma aquela cobrança ao salvar. A revisão individual também pode apresentar as rubricas separadas do demonstrativo, com as contas aprovadas para aquela cobrança. Documento ou identidade conflitantes continuam em revisão na Caixa.

Todos os usuários podem receber avisos do Coala Go conforme o assunto, suas atribuições e o acesso ao item. A configuração proposta fica em **Usuários e Permissões → Perfis → Notificações**. Em 30/12/2026, o usuário definiu estes casos.

| Evento | Destinatário |
| --- | --- |
| Ajuste de ponto | A pessoa do registro. O sistema usa o vínculo do próprio ajuste. |
| Sangria | As pessoas com perfil de Líder e acesso à unidade da sangria. |
| Pendência de Pepper | Os responsáveis pela unidade, com acesso à Caixa e permissão para a ação pendente. |
| Pagamento do Inter | Apenas a conta do solicitante neste primeiro momento. A exceção individual fica em **Usuários e Permissões → Usuário → Notificações**. |

Em **Perfis → Sistema → Financeiro**, a pessoa precisa de **Visualizar cobranças recebidas** e **Vincular cobranças** para responder. A validação também exige acesso à unidade e a permissão de criar ou editar despesas quando a resposta envolve lançamento ou rateio. O perfil **APP** governa a tela de pendências. As opções de recebimento ficam nas permissões para facilitar a administração, com verificações separadas de acesso e de entrega. Quem quiser push ativa em **Coala Go → Perfil → Notificações**. O aviso interno continua disponível conforme as permissões.

O conteúdo do push é genérico e o detalhe aparece após login e nova verificação de permissões. A pendência também aparece em **Para fazer**. O Coala cria um aviso interno por versão da pendência e destinatário autorizado. A pendência fica na fila interna mesmo sem destinatário de push. Dois operadores que respondam ao mesmo tempo recebem o estado atual, com uma única resposta registrada por versão.

A simulação inicial verifica os motivos e o que Pepper executaria depois da resposta. A resolução móvel exige a tela, contratos e teste de ponta a ponta separados do horário da rotina.

A aprovação individual de uma revisão de valor mantém os demais casos sob a configuração geral. O piloto exige a provisão existente e o PDF arquivado com identidade demonstrável. O administrador valida a regra da cobrança e a pessoa habilitada confirma a composição daquela competência. Pepper retoma o mesmo item para conciliar e preparar a solicitação para o Financeiro. A revisão de meses futuros depende da regra da série e da evidência de vigência.

Na aprovação individual com rubricas discriminadas, o Astra compara o demonstrativo com até três competências pagas da mesma série e unidade. A resposta referencia valores impressos. O Coala valida soma, aliases das rubricas, contas analíticas, versões do PDF e o estado da previsão. A tela apresenta as rubricas separadas e exige nova confirmação ao substituir uma revisão aberta.

## Catálogo proposto de atuação

Catálogo para avaliação em simulação, originado pela revisão de um boleto recorrente que agrupava uma tarifa fixa e um consumo variável. A Caixa reconheceu uma previsão provável, mas a diferença de valor impediu a entrada do caso na rotina. O fluxo publicado de conciliação automática exige valor exato e confiança alta para a previsão. A candidata do primeiro piloto registra a divergência na execução de teste e exige confirmação da composição antes do preparo.

A regra de **reconhecimento** usa fornecedor e favorecido verificados, unidade, contrato ou identificação do cliente, tipo de cobrança, competência, vencimento e documento. O valor ajuda a decidir o tratamento. Uma correspondência provável com valor diferente entra para análise quando há evidência suficiente de que a cobrança pode ser daquela série. Se houver mais de uma candidata compatível, Pepper apresenta a dúvida à pessoa com acesso a essas despesas.

A regra de **tratamento** registra quem aprovou, versão, vigência, escopo por fornecedor, contrato e unidade, operações permitidas, conta, centro, componentes, regra de rateio e limites de variação quando couber. Cada componente indica sua origem documental e se altera apenas a ocorrência, as provisões futuras ou ambas. Os limites são definidos por série na aprovação, com suporte a aumento e redução. A configuração é financeira. As permissões do Coala Go determinam quem pode ver e responder à pendência.

| Situação | Tratamento candidato |
| --- | --- |
| Uma provisão com documento válido, identidade certa e valor exato | Conciliar, vincular, aplicar a classificação e o rateio aprovados e preparar a solicitação. |
| Despesa já lançada, sem ordem e com correspondência inequívoca | Vincular o boleto e preparar uma única solicitação. |
| Despesa recorrente sem provisão, com regra que autoriza o lançamento | Criar a despesa, aplicar conta, centro e rateio já aprovados, vincular e preparar. |
| Consumo mensal variável, discriminado no documento, com fórmula e limite aprovados | Ajustar a ocorrência pela medição comprovada, conciliar e preparar. Antes de liberar a regra, validar aumento, redução e valor fora do limite. |
| Boleto que reúne tarifa fixa e consumo, com divergência de valor | Identificar a provável provisão e pedir confirmação em **Para fazer** quando a composição, o motivo ou o alcance do ajuste estiverem em aberto. |
| Reajuste de componente fixo ou mudança de rateio recorrente | Mostrar a evidência, o componente, a vigência e os lançamentos futuros afetados. Aplicar somente as mudanças confirmadas por pessoa habilitada. |
| Conta, centro, rateio ou vínculo entre candidatas que exigem decisão | Pedir somente os campos pendentes. Retomar a mesma cobrança com a resposta registrada. |
| Segundo e-mail ou cópia da mesma cobrança, ordem vigente ou liquidação comprovada | Reconhecer o registro anterior pela evidência, gravar o motivo e evitar outro preparo. |
| Vencimento expirado, segunda via com alteração ou cobrança de juros e multa | Identificar a ordem original e encaminhar para revisão do documento, do valor e da data. Se houver envio ao banco, usar o procedimento de revisão da ordem existente. |
| Favorecido, conta ou entidade pagadora divergente, ou documento essencial inválido | Encaminhar para revisão de identidade ou documentação antes de liberar o preparo. |

### Primeiro piloto — tarifa fixa e consumo no mesmo boleto

1. Pepper lê a cobrança e a provisão sugerida e destaca o total, a diferença e a evidência de cada componente. O Coala exibe a pendência no **Coala Go → Para fazer** para quem tem acesso à unidade e pode fazer a ação correspondente.
2. A pessoa confirma a despesa e a composição do boleto. Pode aprovar o ajuste daquela competência ou, com evidência de mudança recorrente, aprovar também a vigência e o recálculo das provisões futuras em aberto da mesma série. A prévia mostra cada valor antes e depois.
3. O backend confere se o total dos componentes e do rateio coincide com o boleto, se as versões continuam atuais e se as provisões selecionadas permanecem editáveis. A aplicação altera o componente confirmado, mantém a parte variável futura sob sua regra e preserva competências fechadas, despesas liquidadas e ordens vigentes. Pepper retoma a cobrança, grava o vínculo e prepara a ordem para autorização do Financeiro.
4. A trilha guarda a evidência, a versão da regra, os valores anteriores e posteriores e as decisões sobre a cobrança e as provisões futuras. Uma resposta sobre esta ocorrência vale para a versão atual do documento. A aprovação de uma regra que dará autonomia em outras ocorrências é registrada na configuração financeira.

O backend registra um motivo por caso analisado, incluindo os que ficam fora do preparo. Para liberar a regra, comparar o filtro vigente com a proposta em casos sintéticos equivalentes. Cobrir valor exato, consumo maior e menor, alteração do fixo com vigência, componentes sem discriminação, candidata ambígua, limite excedido, nova versão do boleto, duplicidade e falha entre ajuste e preparo. Confirmar que a retomada preserva uma única ordem e que o Financeiro recebe o estado **Aguardando autorização**. A autorização, o envio e o acompanhamento bancário permanecem nos fluxos financeiros próprios.

## Implantação

### Evidências recorrentes pela CLI

O comando abaixo consulta duas revisões da Pepper em ordem cronológica, com a sessão de um administrador titular do Coala.

```sh
node --import tsx scripts/financial/coala-authenticated-payment.mts pepper-recurring-evidence \
  --email administrativo@coalashakes.com --previous-id ID_ANTERIOR --current-id ID_ATUAL
```

`available` apresenta competência, estado, versão e valores confirmados. Uma revisão ainda aberta aparece sem decisão. `different_series` indica séries comprovadamente distintas. `evidence_unavailable` indica que a prova ou o conteúdo da versão não pôde ser recuperado. As novas aprovações passam a preservar a versão efetivamente aprovada. Uma versão legada continua recuperável enquanto a configuração disponível corresponder ao fingerprint do evento. A consulta serve à validação do histórico e não executa regras.

1. **Simular sem gravações financeiras.** Em ambiente de teste, reproduzir cobrança válida, duplicada, vencida, sem vínculo, ordem já preparada e divergência de favorecido ou valor. Em seguida, validar uma amostra real autorizada em leitura. O Financeiro confere quais casos Pepper encaminharia e por quê.
2. **Pilotar o tratamento completo no primeiro escopo aprovado.** Habilitar conciliação, vínculo, lançamento, rateio e preparo conforme a regra aplicável de cada caso. Cada resultado registra quais gravações foram confirmadas, o ID da ordem criada ou o motivo da pendência. Repetições do agendamento e corridas com preparo manual devem recuperar a mesma ordem. [Entrega e repetição no Cloud Scheduler](https://docs.cloud.google.com/scheduler/docs/overview).
3. **Ampliar a cobertura por regra comprovada.** A regra define fornecedor ou origem, conta, unidade de referência, competência e rateio onde couber. Quando a operação ainda não existir no backend, registrar a lacuna. Fornecedor novo, classificação indefinida, rateio sem critérios ou dados conflitantes seguem para revisão humana.
4. **Acompanhar e pausar.** Medir lidos, casos enviados a Pepper, ordens preparadas, pendências e custo por execução. Mostrar os resultados no Coala. A pausa suspende novos preparos e conserva as ordens já encaminhadas.

## Critérios para liberar

- Um lote vazio faz zero chamadas a Pepper.
- O mesmo boleto, repetido no agendador ou preparado ao mesmo tempo por um operador, resulta em uma ordem.
- Uma falha após o vínculo ou o preparo é retomada a partir do estado confirmado.
- Documento, identidade, valor, data, vínculo ou duplicidade incertos produzem pendência com motivo.
- A trilha mostra o dado e a regra que sustentaram o preparo, a versão do agente e o estado final.
- Nenhuma execução do job autoriza, envia, aprova ou liquida uma ordem.

## Impacto no Plano 2026

O piloto depende do [reconhecimento de cobranças já tratadas](plano-caixa-tratamento-existente.md) e da [identidade de favorecidos](plano-favorecidos-pagamentos-unificados.md). Ele complementa a [integração de pagamento com o Inter](plano-integracao-api-banco-inter-pagamentos.md) e entra na medição de [custo de rotinas no Firebase](plano-reducao-custo-firebase.md). A política atual de aprovação automática da Vivo permanece desativada.

O [procedimento atual de Pepper](../engineering/pepper-payment-operations.md) exige autorização específica por boleto. Para liberar a execução recorrente, a política precisa identificar em quais cobranças e operações se aplica a autorização de conciliar, vincular, lançar, ratear e preparar. A autorização financeira e o envio bancário seguem com os operadores.

O emulador confirmou o preparo com despesa já vinculada, a resposta do rateio, a retomada e a ausência de ordem duplicada ou enviada ao Inter. A rotina diária foi publicada e a primeira rodada de produção concluiu em simulação. O piloto de divergência de valor depende da nova revisão móvel e da aprovação da primeira regra de tratamento.

A regra candidata do primeiro piloto delimita uma série por fornecedor, unidade e prévia versionada da previsão. Quando o boleto e a previsão não têm número de conta do cliente, a regra exige uma referência identificadora específica da unidade, do contrato ou do pagador presente no texto extraído do PDF. A pessoa no aplicativo confirma a mesma referência. O boleto precisa estar arquivado e ter linha válida, CNPJ, remetente autenticado e correspondência de competência e vencimento. O servidor confere os bytes e a versão do PDF na confirmação. O recálculo futuro exige uma linha discriminada que comprove o valor fixo ou um PDF de contrato ou comunicado previamente registrado na regra com referência, vigência e novo valor fixo. A existência de ordem ou pagamento vinculado à despesa ou à obrigação retira aquela previsão do ajuste automático.

A validação local cobriu extração determinística de PDF, documento com OCR, revisão de valor e retomada, decisão mensal e atualização do componente fixo das provisões futuras. O teste em emuladores confirmou a proteção de unidade, documento ausente, mudança da previsão ou obrigação, pagamento existente e valor de desconto. A primeira regra em produção aguarda publicação e cadastro com a identidade e a evidência da série.
