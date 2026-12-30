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

O primeiro formulário implementado é o rateio. Ele inclui os centros autorizados pela regra, valida que a divisão soma 100% e retoma aquela cobrança ao salvar. Divergências de documento, identidade, valor ou regra ainda são revisadas no fluxo da Caixa.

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

## Implantação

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

O emulador confirmou o preparo com despesa já vinculada, a resposta do rateio, a retomada e a ausência de ordem duplicada ou enviada ao Inter. A publicação aguarda as revisões independentes de qualidade e segurança. O piloto real depende da confirmação da primeira regra e do caso de teste, após a publicação.
