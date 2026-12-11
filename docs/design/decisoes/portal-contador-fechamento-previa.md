# Portal do Contador: lançamento e divergências por colaborador

**Status em 10/12/2026.** Interface aprovada e integrada às APIs autenticadas. O percurso foi ensaiado em Auth/Firestore demo, com armazenamento e transcrição substituídos no teste. Desktop e celular foram inspecionados; a publicação segue o fluxo de revisão e promoção do projeto.

## Direção aprovada

O programador considera o portal mais controlável que o e-mail. A contabilidade usa uma página dedicada, dentro do [Portal do Contador existente](../../engineering/service-provider-access.md), para receber o fechamento, lançar os dados em seu sistema, entender e corrigir as divergências apontadas pelo RH, anexar o extrato e os recibos e conversar com o RH. O contador vê somente essa área, sem menus ou telas internas.

**Direção aprovada em 10/12/2026:** usar no portal a mesma interface por colaborador da etapa **Extrato**. O cartão expansível com avatar e resumo de proventos, descontos e líquido, a seção de achados e a transcrição de rubricas reutilizam os componentes da tela interna. O portal mantém os motivos e ajustes solicitados pelo RH e a conversa da pessoa. O programador autorizou a execução direta pelo Codex.

## O que a prévia mostra

- Cabeçalho com escritório e seleção de regional e competência. A organização por regional preserva a decisão já registrada no plano, inclusive quando há mais de um CNPJ.
- Lista de colaboradores com busca por nome ou matrícula, ordem A–Z reversível e filtros de divergências e conferidos. Abre diretamente na primeira pessoa com divergência.
- Mesmo cartão expansível do Extrato, já aberto para a pessoa selecionada: avatar, matrícula, situação, proventos, descontos e líquido no resumo. O corpo usa os mesmos blocos de achados, proventos, descontos, totais e bases impressas. Valores monetários da prévia são transcrições fictícias fixas, sem cálculo de folha.
- Identificação, cargo, unidade, admissão, salário de referência e resumo de dias, faltas, noturno e movimento do banco. Os identificadores e dados pessoais da prévia são fictícios.
- Rubricas por pessoa, separadas entre proventos e descontos, com código, descrição, referência e valor. “Dados do Coala para lançamento” reúne a apuração, a comparação de referências e as orientações; começa aberto quando ainda não há extrato analisado. Natureza eSocial e dias de origem ficam disponíveis. Horas apuradas e equivalentes são identificadas separadamente, sem aplicar o adicional duas vezes.
- Cada divergência tem motivo informado pelo RH, valores comparados, correção solicitada, versão analisada e registros de origem. Há exemplos distintos de horas extras, falta descontada a mais e pessoa sem divergência.
- Uma única conversa por colaborador, reunindo lançamento, divergências, correções e dúvidas. Basta escrever o comentário, sem escolher tipo de resposta. Cada mensagem tem “Responder”, com citação do original, troca ou cancelamento da citação e acesso à mensagem respondida. Respostas podem preservar o vínculo de origem com uma divergência, mas não dividem o histórico em conversas separadas. Comentários não encerram a conferência do RH.
- “Anexar novo extrato” fica no topo, durante a revisão do extrato. Após a aprovação do RH, a etapa de revisão dos recibos oferece “Anexar recibos”. O bloco de arquivos no corpo foi retirado; o histórico fica recolhido em “Arquivos e versões”. Os arquivos são da regional e competência, independentes da pessoa selecionada. Um novo anexo preserva as versões anteriores e não simula leitura nem aprovação.
- Resumo de lançamento selecionável, detalhes e anexo em `SidePanel`. No celular, há seleção de colaborador e os blocos empilham.

## Como abrir

Somente em desenvolvimento, com `NEXT_PUBLIC_ACCOUNTANT_PORTAL_PREVIEW=1`, em `/prestadores?previa=folha`. Os dados são fictícios e ficam em memória. O controle “Cenário da prévia” não faz parte do produto. Não há consulta a APIs, persistência, envio de comentário ou leitura do conteúdo de arquivos. O portal autenticado existente continua sendo exibido sem essa combinação de ambiente, opção e parâmetro.

## Tela autenticada

A regional e os colaboradores vêm das concessões vigentes e do ciclo habilitado pelo RH. A busca e a ordem abrangem os nomes carregados. As telas de lançamento usam rubricas versionadas, horas apuradas e equivalentes, instruções e dias autorizados. O painel da pessoa abre ao selecionar. A conversa mostra comentários livres e citações persistidas, inclusive de páginas anteriores. A origem dos motivos do RH é a publicação explícita por achado.

O envio fica no topo, com um PDF de até 15 MiB e 1.000 páginas por ação. O servidor exige cobertura integral para os arquivos regionais. Após a aprovação do extrato, a faixa passa à revisão dos recibos. O histórico recolhido mostra protocolos e estados. Os fluxos por e-mail e o acesso anterior aos fechamentos individuais seguem disponíveis. A opção de aviso futuro por e-mail e a liberação de campos adicionais continuam em aberto. [Contratos e escopo da tela](../../engineering/flows/dp-payroll.md#portal-do-contador-integrado-ao-ciclo-regional)

O painel documental completo é compartilhado por meio de [PayrollStatementPersonPanel](../../../src/features/dp/payroll-cycle/payroll-statement-person-panel.tsx), usado pela etapa interna e pelo portal. Mantém a mesma ordem: identificação/CNPJ, achados, proventos, descontos, resumo e bases; a resolução detalhada é acrescentada depois desse conteúdo. Componentes internos do painel: `PayrollPersonRow`, `PayrollAmount` e `PayrollDisclosure` em [payroll-cards.tsx](../../../src/features/dp/payroll-cycle/payroll-cards.tsx), e [PayrollPrintedValues](../../../src/features/dp/payroll-cycle/payroll-printed-values.tsx). O portal não incorpora as ações internas de vínculo, catálogo de rubricas ou aprovação humana do RH.

Referências: [Botões](../botoes.md), [Listas e linhas](../listas.md) e [Painel lateral](../painel-lateral.md).

## Retificação identificada

Os painéis de e-mail e portal compartilham a conferência de retificação. O RH responde se houve lançamento anterior e informa a referência da conferência com o escritório e o motivo por pessoa. Uma mudança de seleção ou de prévia requer nova revisão. A tela externa preserva o painel compartilhado, o comentário livre e a citação. A instrução individual informa competência, primeira remessa ou retificação, versão anterior e indicação de cópia quando aplicável. Justificativa e conferência internas ficam na trilha do RH. A entrega do contracheque identifica a edição vigente e pede confirmação antes de disponibilizar uma substituta. A pendência de pagamento, assinatura ou efeito anterior interrompe a ação e orienta o tratamento. [Contratos e limites da cobertura](../../engineering/flows/dp-payroll.md#retificação-contábil-e-versões-pessoais).
