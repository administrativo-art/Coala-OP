# Setor Operacional — cadastro e curadoria de insumos

> **Situação em 22/12/2026: Publicado com pendência.** Escrita cadastral de base, duplicidades e NCM/CEST.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

## Estado e escopo

- Data: 14/12/2026.
- Decisão do usuário: criar o Setor Operacional e colocar nele um agente de Cadastro e Curadoria de Insumos. A primeira etapa solicitada é detalhar o cadastro de insumo base e derivado e as informações que o agente solicitará.
- Etapa atual: **Setor Operacional / C-3PO configurados localmente** em 14/12/2026, com perfil, guia, catálogo, roteamento e validação estrutural. C-3PO foi acionado em quatro cenários de atendimento por leitura explícita do perfil/guia; isso não comprova carregamento ou isolamento nativo. Rotina de escrita cadastral ainda não implementada; consultas limitadas e download de nota foram verificados. A correção de contagem autorizada segue em etapa/worktree próprios.
- Levantamento: TARS consultivo, somente leitura do código em `c2e3001254107013769ea0e6210751bdc76ca996` (`origin/main` local). Consolidação documental e consultas reais somente leitura: Nemo. Nenhum cadastro ou movimento de estoque realizado.
- Este documento distingue comportamento atual verificado de proposta operacional. As propostas abaixo não alteram validações do produto nem representam decisões de negócio já aprovadas.

## Responsabilidade e distinção dos cadastros

O Setor Operacional cuidará da identidade e qualidade cadastral dos insumos. O primeiro agente deverá pesquisar informações e imagens, consultar duplicidades, preparar a ficha, identificar vínculos e conversões e executar o cadastro quando o caminho operacional estiver validado e a ação estiver autorizada. Nemo coordena; TARS presta apoio técnico.

**Insumo base** é a referência genérica de estoque, com unidade de referência e regras de abastecimento por local. Exemplo ilustrativo: `CHOCOLATE EM PÓ`, medido em kg.

**Insumo derivado**, neste cadastro, é a apresentação comercial do produto: nome, marca, conteúdo e embalagem. Exemplo ilustrativo: `CHOCOLATE EM PÓ MARCA X 400 G`, ligado ao base. O termo não indica, por si só, uma receita ou produção interna.

O tipo é a primeira informação do atendimento. Quando o pedido já disser base ou derivado, o agente o registra e segue. Quando identificar claramente um produto comercial de marca, pode explicitar a interpretação como derivado e pesquisar a apresentação; a ausência da palavra “derivado” não obriga uma pergunta. Se não conseguir determinar o resultado esperado ou houver ambiguidade, pergunta: **“O cadastro é de insumo base ou de um derivado vinculado a um base?”** Hoje o sistema usa formulários e coleções separados; não há um único campo seletor para o tipo.

## Insumo base — campos atuais

“Obrigatório” nesta tabela descreve o formulário atual, salvo indicação contrária. O servidor não replica todas as validações; ver lacunas técnicas ao final.

| Informação / campo | Comportamento verificado | Como o agente obtém ou solicita |
| --- | --- | --- |
| Nome genérico (`name`) | Obrigatório. Normalizado para maiúsculas, sem espaços externos e com espaços repetidos reduzidos. | Aproveitar o pedido; consultar duplicidades antes de propor nome novo. Perguntar quando a identidade genérica estiver ambígua. |
| Classificação (`classification`) | Opcional; referência a uma classificação existente. “Nenhuma” resulta em vazio. | Reutilizar regra aprovada e classificação interna. Propor e sinalizar dúvida; não criar classificação por semelhança. |
| Categoria da unidade (`category`) | Obrigatória: Volume, Massa, Unidade, Embalagem ou Vestimenta. | Propor conforme natureza física e cadastros existentes; não considerar o default do formulário uma escolha do usuário. |
| Unidade de referência (`unit`) | Obrigatória. A tela oferece unidades da categoria; o schema apenas exige texto não vazio. | Reutilizar padrão aprovado ou confirmar como será controlado o saldo: por exemplo kg, L ou unidade. |
| Ciclo de recálculo do mínimo (`minStockRecalcPeriod`) | Mensal ou quinzenal; default mensal. | Consultar política vigente; perguntar apenas quando faltar regra aplicável. |
| Locais/unidades (`stockLevels[kioskId]`) | Conjunto opcional no schema; formulário carrega locais acessíveis. | Sistema fornece IDs e nomes; regra operacional define parâmetros aplicáveis. Não pesquisar na internet. |
| Forma de abastecimento por local (`supplyMode`) | Via CD (`cd`) ou compra direta (`direct`); default `cd`. A UI força `cd` no local de abastecimento. | Reutilizar regra por local; perguntar por lacuna concreta. |
| Prazo de reposição por local (`leadTime`) | Não negativo; compra direta exige valor positivo e unidade comercial ativa. Com política ativa, a UI fixa via CD comercial em 2 dias. | Informar em dias conforme política/local. Não universalizar o valor fixo da UI nem inventar prazo de fornecedor. |
| Estoque mínimo por local (`min`) | Opcional, não negativo. Edição apenas na política legada, com mínimo manual ligado. | Automático na política ativa. Solicitar apenas para exceção legada autorizada. |
| Mínimo manual por local (`override`) | Booleano exigido no nível pelo schema cliente; política ativa força `false`. | Sistema/política. Não incluir como pergunta habitual. |
| Estoque de segurança por local (`safetyStock`) | Opcional, não negativo. Editável na política legada; política ativa mostra margem automática. | Sistema/política ou regra legada aprovada. |
| Meses de consumo (`consumptionMonths`) | Opcional, não negativo; mostrado e enviado apenas com política legada. | Perguntar somente se a política legada exigir a decisão. |
| Custo inicial por unidade (`initialCostPerUnit`) | Opcional no schema/payload, sem entrada visível atual. A UI mostra custo automático de compra. | Sistema. Não solicitar preço ou presumir custo zero no cadastro comum. |

O formulário base **não contém entradas visíveis de marca, embalagem comercial, foto ou nutrição**. O tipo de dados tem campos de códigos de barras, mas eles não são entradas desse formulário; não ampliar o questionário inicial para eles como se já fossem usados nessa tela.

Unidades atualmente oferecidas pela fonte usada nos formulários:

| Categoria | Unidades |
| --- | --- |
| Volume | `l`, `ml`, `bag` |
| Massa | `kg`, `g`, `mg` |
| Unidade | `un`, `pacote`, `bag`, `caixa` |
| Embalagem | `un`, `pacote`, `bag`, `caixa` |
| Vestimenta | `peça`, `un` |

`bag` aparece em categorias diferentes na implementação. Isso não constitui recomendação de padronização nem prova de conversão universal. Unidade de conteúdo e tipo de embalagem continuam informações distintas.

### Perguntas do base propostas para o atendimento

Depois de consultar as regras existentes, pedir somente o que faltar:

1. Qual é o insumo genérico e como deve ser chamado?
2. Qual é sua categoria e a unidade em que o estoque será controlado?
3. Qual classificação interna se aplica, se houver decisão necessária?
4. Para os locais aplicáveis, o abastecimento será via CD ou compra direta? Qual prazo precisa ser informado?
5. Há decisão pendente sobre o ciclo de recálculo ou uma exceção legada de mínimo/segurança?

As perguntas 3 a 5 não são obrigatoriamente feitas em todo atendimento. Regras aprovadas, locais acessíveis e campos automáticos devem ser reaproveitados.

## Insumo derivado — campos atuais

### Identificação e vínculo

| Informação / campo | Comportamento verificado | Como o agente obtém ou solicita |
| --- | --- | --- |
| Nome do produto (`baseName`) | Obrigatório; apesar do nome técnico, identifica o derivado. O schema não aplica `trim`. | Pedido, rótulo, fabricante ou consulta por código. Preparar nome consistente e conferir espaços. |
| Marca (`brand`) | Opcional. | Rótulo/fabricante/pedido. Registrar ausência ou produto sem marca sem inventar. |
| Código de barras (`barcode`) | Opcional ao salvar. Consulta valida EAN-8, UPC-A, EAN-13 e GTIN-14. | Rótulo ou fonte confiável. Preservar zeros à esquerda e tratar como código, não como quantidade. |
| Categoria operacional (`operationalCategoryId`) | Obrigatória; ID de categoria operacional ativa. Sua ausência impede concluir o cadastro. | Consultar categorias e regras internas primeiro; apresentar opções reais e perguntar se continuar sem decisão aplicável. É diferente da categoria física da unidade. |
| Insumo base (`baseProductId`) | Opcional atualmente; há opção “Sem insumo base”. | Localizar candidato por identidade, mostrar referência e confirmar vínculo quando necessário. A exigência operacional proposta está abaixo. |
| NCM (`ncm`) | Opcional; texto sem validação fiscal específica nesse schema. | Consultar o mesmo produto e similares internos, identificar o cadastro de origem e propor candidato quando houver equivalência demonstrável. Priorizar documento fiscal do produto e fonte confiável. Sugestão por similaridade não equivale a validação fiscal nem autoriza cópia automática. |
| CEST (`cest`) | Opcional; texto sem validação específica nesse schema. | Mesmo procedimento de referências internas/documentos, quando aplicável. Conferir descrição e NCM; não presumir o CEST apenas por um NCM semelhante. |
| Nomes alternativos (`aliases[]`) | Opcionais. A UI elimina repetição normalizada na própria lista e conflito com nome principal. | Pedido, notas e fontes verificadas. Não usar alias como prova de identidade de outro cadastro. |
| Observações (`notes`) | Opcionais. | Informações operacionais relevantes fornecidas ou verificadas. |

### Conteúdo, embalagem e conversão

| Informação / campo | Comportamento verificado | Como o agente obtém ou solicita |
| --- | --- | --- |
| Tipo de embalagem (`packageType`) | Obrigatório. UI: Unidade, Caixa, Pacote, Lata, Garrafa, Frasco, Sachê, Pote, Balde, Galão ou Bag. Schema exige texto não vazio. | Rótulo/fabricante/pedido. Distinguir embalagem do produto de agrupamento logístico externo. |
| Categoria da unidade (`category`) | Obrigatória: Volume, Massa, Unidade, Embalagem ou Vestimenta. Selecionar base ajusta a categoria, mas a tela permite alteração posterior. | Base e natureza física; validar compatibilidade. |
| Conteúdo por embalagem (`packageSize`) | Obrigatório, finito e no mínimo 0,001. | Rótulo/fabricante. Confirmar se a quantidade se refere a um pacote, unidade ou agrupamento. |
| Unidade do conteúdo (`unit`) | Obrigatória, com opções pela categoria. Ao escolher base, a UI redefine para a unidade dele. | Rótulo e base; reconferir conteúdo/unidade depois de selecionar o vínculo. |
| Usar agrupamento logístico (`enableLogistics`) | Controle opcional do formulário; não é persistido como campo de negócio. | Verificar se existe caixa, fardo ou outro agrupamento externo. |
| Embalagens por agrupamento (`multiplo_caixa`) | Obrigatório e positivo se agrupamento ligado. Input sugere inteiro, mas schema permite fracionário. | Fonte comercial verificada. Quantidade inteira é proposta a validar, não uma restrição já implementada. |
| Tipo do agrupamento (`rotulo_caixa`) | Obrigatório se agrupamento ligado. UI: Caixa, Fardo, Pacote, Pallet ou Tambor. | Rótulo/fabricante/fornecedor. |

Proposta de conferência: converter o conteúdo de uma embalagem para a unidade do base e exibir o resultado. Se a compra usar unidade logística, multiplicar pelo número de embalagens do agrupamento. Exemplo ilustrativo: base em kg; pacote de 400 g; caixa com 12 pacotes → **pacote = 0,4 kg; caixa = 4,8 kg**. Não assumir conversão entre massa e volume sem fator aprovado aplicável ao produto.

### Contagem e imagens

| Informação / campo | Comportamento verificado | Como o agente obtém ou solicita |
| --- | --- | --- |
| Forma de contagem (`defaultCountingUnit`) | Opcional; default `package`. Opções da tela: `package` = “Unidade do Lote”; `base` = “Unid. do Produto Base”; `content` = “Unid. do Conteúdo”. | Procedimento operacional aprovado; confirmar quando houver dúvida. Não tratar default como resposta do usuário. |
| Usar instrução de contagem (`enableCountingInstruction`) | Controle opcional do formulário, não persistido como campo de negócio. | Necessidade operacional. |
| Instrução de contagem (`countingInstruction`) e foto (`countingInstructionImageUrl`) | Se a instrução estiver ligada, é obrigatório pelo menos texto ou foto. | Procedimento aprovado ou orientação do usuário. Imagem comercial não determina como contar. |
| Foto principal (`imageUrl`) | Opcional no schema; disponível para qualquer derivado. | Imagem do produto e apresentação exatos, fornecida pelo usuário ou de fonte com uso permitido. Conferir marca, variante e conteúdo. |
| Foto da tabela nutricional (`nutritionalTableImageUrl`) | Opcional; seção aparece na categoria operacional com slug ou ID `insumo`. | Rótulo legível do produto exato; registrar fonte e versão quando disponíveis. |
| Foto da composição (`compositionImageUrl`) | Opcional; mesma condição da seção de insumo. | Rótulo legível; não substituir por foto de variante semelhante. |

A implementação rejeita arquivo acima de 10 MB e comprime imagens no cliente. O guia contém menções conflitantes a 5 MB/10 MB; não adotar o limite do guia sem correção. O caminho de upload da futura CLI/API ainda precisa ser validado.

Fotos enviadas **não geram automaticamente transcrição** de nutrição, composição ou alérgenos nesse formulário. A UI mostra dados estruturados já existentes e orienta solicitar análise no chat. `nutritionFacts`/`ingredients` da consulta e `nutritionalData`/`compositionText`/`detectedAllergens` são conjuntos distintos; sua equivalência não está comprovada. O agente deverá preservar texto, fonte e dúvidas quando houver análise autorizada, sem completar dados ou alérgenos por suposição.

### Campos condicionais de vestimenta/uniforme

Tamanho e cor são opcionais e aparecem nas condições de vestimenta/uniforme. Instruções de uniforme também são opcionais, organizadas em seções com título e etapas de texto; IDs de seções/etapas são gerados pelo sistema. Só perguntar por esses dados quando o cadastro realmente pertencer a esse contexto, sem incluí-los em um atendimento comum de insumo alimentar.

### Perguntas do derivado propostas para o atendimento

Reaproveitar o pedido e pesquisar primeiro o que for verificável. Perguntar somente pelas lacunas:

1. Qual é o produto exato, marca, variante e apresentação? Há código de barras ou rótulo para identificá-lo?
2. A qual base deve ser vinculado? Se faltar base, apresentar a pendência e preparar a ficha dele antes de prosseguir com o vínculo.
3. Qual é o tipo de embalagem e quanto contém, em qual unidade?
4. Há agrupamento externo? Qual tipo e quantas embalagens contém?
5. Qual é a forma de contagem e existe instrução específica?
6. Há decisão pendente sobre categoria operacional/classificação ou alguma divergência entre fontes?
7. Quais imagens ainda faltam depois da pesquisa? Para categoria de insumo, há rótulo nutricional e composição legíveis disponíveis?

NCM, CEST, aliases, observações e fotos opcionais ausentes não devem gerar automaticamente uma pergunta cada. Agrupar pendências e distinguir o que impede cadastrar do que apenas impede considerar a ficha completa.

## Dados de sistema e limites do cadastro

Workspace, ID do documento, autoria e datas são determinados pelo servidor. IDs e destinos de categorias vêm dos cadastros internos. `stock`, `uniform` e `asset` são destinos funcionais, não localização física ou quiosque.

O formulário do derivado não contém fornecedor, preço de compra, quantidade recebida, lote, validade ou localização física. Parâmetros por unidade/local ficam no base. Cadastrar um produto não deve criar compra, recebimento, lote, saldo ou movimento. Campos existentes nos tipos sem entrada nesse formulário (como alertas de validade, unidade secundária e atributos extras de vestimenta) não integram o questionário inicial sem nova decisão de escopo.

Se um fluxo posterior autorizado solicitar valor monetário, aplicar BRL/pt-BR quando não houver outra moeda explícita e enviar número decimal canônico ao servidor, conforme regra permanente. Não acrescentar preço ao questionário comum.

## Critério fiscal do agente — NCM e CEST

### Resultado da revisão documental

Em 14/12/2026, o usuário determinou priorizar o agente e entender a divergência fiscal antes de replicar códigos. TARS encerrou a etapa de tecnologia e deixou a correção da contagem adiada. Leia delimitou a revisão financeira; Hermione conferiu fontes oficiais e a cobertura documental. Seus papéis foram consultivos, sem classificação tributária definitiva ou escrita de negócio.

**Decisão posterior do usuário:** o próprio **C-3PO** tratará NCM e CEST da ficha diretamente com o operador, **sem encaminhamento ao Financeiro**. A consulta acima é histórico do levantamento; não cria uma etapa obrigatória de Leia/Hermione, aprovação externa ou transferência de responsabilidade. C-3PO pesquisa, compara documentos e resolve a divergência com as evidências disponíveis; quando faltar informação indispensável, apresenta a pendência ao operador.

**A causa da diferença não está comprovada.** Os produtos têm o mesmo uso operacional proposto, mas não foram comparadas fórmulas/processos exatos nem analisados XML/NF-e ou declarações fiscais dos fabricantes.

| Evidência | Daus LactoProV | Brigatta baunilha de 2 L |
| --- | --- | --- |
| NCM publicado | 0404.90.00 no perfil do produtor/distribuidor. | 0403.90.00 no cadastro de revendedor. |
| Fonte oficial específica | Consulta paulista menciona nominalmente Lacto Pró M/V e adota o NCM como pressuposto, sem validar a classificação federal. | Não localizada na revisão. |
| Fórmula/processo comparados | Não. | Não. |
| XML/NF-e ou declaração fiscal exata analisados | Não. | Não. |
| Estado técnico da pesquisa | Candidato com suporte documental, aprovação do usuário registrada separadamente. | Código encontrado em revendedor; divergência pendente. |

A [TIPI da Receita Federal atualizada em novembro de 2026, p. 26](https://www.gov.br/receitafederal/pt-br/acesso-a-informacao/legislacao/documentos-e-arquivos/tipi.pdf/@@download/file#page=26) distingue o grupo 0403, ligado a fermentados/acidificados, do grupo 0404, de soro/componentes naturais do leite não compreendidos noutras posições. Isso orienta a investigação, mas não prova que Brigatta é fermentado nem que todo não fermentado pertence a 0404. O tamanho de 2 L/5 L e o vínculo ao mesmo base não explicam, isoladamente, esse par de códigos.

As hipóteses são diferença efetiva de composição/processo, enquadramento específico do produto ou erro/desatualização cadastral de uma fonte. Não escolher uma hipótese como causa sem documentação. A [RC SP 28335/2023](https://legislacao.fazenda.sp.gov.br/Paginas/RC28335_2023.aspx), itens 4 e 6, relata decisão judicial referente a Lacto Pró M/V, porém assume o NCM como correto; a decisão original e sua correspondência com o GTIN desta ficha não foram analisadas.

### Regras de evidência e atendimento

1. Identificar fabricante, GTIN, apresentação e ficha técnica vigente. O nome pode permanecer **LactoProV sem versão**, conforme o usuário, mas a evidência deve identificar a fórmula correspondente.
2. Consultar documentos disponíveis antes de perguntar ao operador: XML/NF-e, declaração fiscal/ficha do fabricante, rótulo, fontes internas e oficiais. Código de um similar é pista de pesquisa, não autorização para replicar.
3. Registrar código, produto exato, fonte/emissor, data/versão e pendências. Documento fiscal prova o código declarado pelo emissor, não infalibilidade do enquadramento.
4. Conferir os critérios técnicos pertinentes: ingredientes e proporções quando necessários, fermentação/acidificação, tratamento e natureza da preparação. Não deduzir processo apenas pelo NCM encontrado.
5. Conferir existência/vigência do código na tabela oficial e, para CEST, a descrição e o segmento além do NCM. Não deduzir CEST somente do NCM ou do uso em sorvete. CEST e aplicação de ST em uma operação são análises diferentes.
6. Se houver conflito, apresentar uma pendência objetiva: “Encontrei códigos diferentes; preciso da ficha fiscal ou XML deste produto para resolver.” Não transferir ao operador um questionário técnico inteiro nem escolher silenciosamente o código mais frequente.
7. Separar **código documentado**, **candidato pesquisado** e **divergência pendente**. Aprovação humana da ficha é decisão registrada em campo/registro próprio, sem transformar hipótese técnica em fato confirmado.

**Decisão do usuário em 14/12/2026:** manter o NCM informado pelo **fabricante para o produto exato**. Essa será a fonte prioritária do agente, preservando GTIN/apresentação, origem e data. O agente não reclassificará autonomamente o produto com base no nome, no similar ou num cadastro de revendedor. XML/NF-e emitido pelo fabricante é declaração direta; documento de distribuidor comprova a declaração desse distribuidor e não deve ser rotulado como manifestação direta do fabricante. Divergência exige conferência, sem substituir silenciosamente o código escolhido.

O usuário informou que há nota fiscal nas Compras; antes de solicitar documento novamente, o agente deve consultar as referências existentes e abrir o anexo exato ligado ao pedido/item. Para comparar **CEST Daus × Brigatta**, buscar o código individual de cada produto; ausência do CEST na representação DANFE não prova inexistência/não aplicação e não autoriza concluir igualdade. Não estender o CEST aprovado para Daus ao Brigatta sem evidência correspondente.

### Conferência de documento já existente nas Compras

Documento fiscal já arquivado foi consultado pelas referências exatas do produto e do pedido, sem solicitar novo envio ao operador. O aprendizado é de proveniência: produtos da mesma base podem trazer NCMs diferentes; o documento comprova a declaração do seu emitente e não substitui a documentação do fabricante para o produto exato. Ausência de CEST na representação DANFE não comprova não aplicação, igualdade entre produtos nem autoriza confundir CST com CEST.

Identidade da nota, emitente, datas, IDs, hash, PDF e demais evidências detalhadas permanecem no registro privado do chamado. As instruções duráveis preservam a regra de conferir identidade, fonte e vigência e de resolver divergências documentalmente com o operador, sem copiar códigos de similares.

### Critério de completude proposto

Uma ficha pode estar tecnicamente salvável e ainda ter pendências de curadoria. O atendimento deverá separar:

- **Pronta para cadastro:** todos os campos obrigatórios do tipo e os condicionais aplicáveis estão válidos; identidade e duplicidades conferidas; no derivado de estoque, base e conversão confirmados segundo a proposta abaixo.
- **Pendência de curadoria:** campo opcional ou imagem relevante não encontrado, com ausência explícita e fonte pesquisada. Ausência não autoriza inventar nem anunciar ficha completa.
- **Bloqueada para escrita:** ambiguidade de identidade, vínculo/conversão incompatível, regra operacional indispensável ausente, duplicidade não resolvida ou caminho de escrita sem validação suficiente.

Esses estados são propostos para o atendimento; não são novos status persistidos no produto.

## Lacunas técnicas verificadas

1. **Validação no servidor:** a API genérica normaliza unidade e valida políticas de estoque do base, mas não aplica todo o schema cliente de nome, categoria, conteúdo e vínculo. O percurso `/api/products` aceita lookup ou nome antes de montar o payload. Antes de operação autônoma, reforçar validação no servidor e validar o preflight.
2. **Duplicidade:** as criações manuais não garantem unicidade atômica. Lookup pode localizar e atualizar o primeiro resultado existente. A rotina `findOrCreateProduct` pertence a outro percurso e comparação por nome/conteúdo/unidade não prova identidade de marca. Exigir consulta e tratamento explícito de conflito, sem sobrescrita automática.
3. **Campos perdidos após lookup:** o modal envia `multiplo_caixa`, `rotulo_caixa`, `countingInstruction` e `countingInstructionImageUrl`, mas `productPayloadFromLookup` não os inclui. O percurso manual `/api/registry/products` preserva o payload; isso não comprova segurança ou equivalência integral. Corrigir e verificar antes de operação que dependa desses campos.
4. **Vínculo/conversão:** base é opcional e compatibilidade de categoria/unidade não constitui invariante forte na escrita atual. A seleção do base redefine unidade; reconferir conteúdo depois disso.
5. **Política de reposição:** a UI fixa dois dias via CD comercial na política ativa; o parser não impõe esse mesmo valor. Não transformar default técnico em regra universal sem decisão.
6. **Imagens e fiscal:** são opcionais hoje; não apresentar completude proposta como obrigatoriedade já implementada. Upload e transcrição para o agente ainda precisam de caminho validado.
7. **Ferramentas:** há APIs autenticadas para bases/produtos e consulta por código; nenhuma CLI dedicada ao fluxo foi identificada no inventário consultado. Perfil textual não prova execução, acesso ou isolamento.

## Decisões pendentes para a implantação

| Tema | Proposta / lacuna |
| --- | --- |
| Vínculo de derivado de estoque | Proposta: exigir base identificado e conversão validada para o agente considerar a ficha pronta, mesmo que a UI atual aceite vínculo vazio. Não impor essa regra automaticamente a outros destinos funcionais. |
| Fotos e completude | Proposta: pesquisar foto principal e, quando aplicável, nutrição/composição; registrar ausência. Definir se alguma imagem deve impedir o cadastro ou apenas a conclusão da curadoria. |
| Agrupamento fracionário | Proposta: exigir quantidade inteira de embalagens por agrupamento; schema atual só exige positivo. Confirmar exceções reais antes de alterar contrato. |
| Proveniência e transcrição | Definir onde persistir fontes, pendências e transcrições; não criar campos avulsos ou assumir equivalência entre schemas existentes. |
| Divergência fiscal | Resolver NCM/CEST por identidade e documentação específica. Fórmulas/processos e documentos fiscais Daus/Brigatta ainda não foram comparados; CEST Daus aprovado na ficha continua sujeito a conferência documental. |
| Nome próprio do agente | **C-3PO**, escolhido pelo usuário em 14/12/2026 para Cadastro e Curadoria de Insumos no Setor Operacional. Catálogo e definições Codex/Claude dos worktrees consultados não mostraram uso prévio do nome. Alfred Pennyworth foi rejeitado; os outros nomes sugeridos não foram reservados. |
| Caminho operacional | Validar consulta, upload, preflight, deduplicação, escrita e releitura com permissões reais delimitadas; corrigir lacunas pertinentes antes de anunciar operação disponível. |

## Simulação de cadastro — Daus baunilha, bag de 5 litros

O usuário pediu a simulação e informou: bag de 5 litros, caixa com 20 litros, contagem nas unidades por bag. Isso determina quatro bags por caixa; não perguntar novamente a quantidade por caixa. A ficha inicial abaixo foi proposta antes da consulta real. Nenhum cadastro ou movimento foi realizado; a consulta posterior está registrada na subseção seguinte e substitui as hipóteses de base e categoria da ficha inicial.

Decisões posteriores em 14/12/2026: manter a linha no nome como **LactoProV**, sem sufixo de versão; consultar bases/categorias e similares reais antes de pedir ao operador informação já disponível internamente. A referência fiscal de um similar deve ser apresentada como sugestão fundamentada, não copiada automaticamente. Conta padrão das CLIs definida pelo usuário: `administrativo@coalashakes.com`, registrada no AGENTS do workspace e sua fonte versionada. A consulta real foi concluída após preparar o leitor limitado; a proposta inicial abaixo fica identificada como histórica.

### Ficha proposta

| Campo | Valor / estado |
| --- | --- |
| Base genérico proposto | `BEBIDA LÁCTEA SABOR BAUNILHA`; existência/ID a consultar antes de vincular ou criar. |
| Categoria/unidade do base | `Volume` / `l`, propostas conforme conteúdo declarado. |
| Classificação/política por local | Consultar regras internas; não presumir. |
| Tipo de cadastro | Derivado, interpretação explicitada do produto comercial. |
| Nome do derivado (`baseName`) | `BEBIDA LÁCTEA LactoProV SABOR BAUNILHA`, sem versão por decisão do usuário. Não repetir marca e conteúdo nesse campo. |
| Marca (`brand`) | `DAUS`. |
| Categoria operacional | Pendente impeditiva: consultar categorias/regras internas; perguntar com opções reais se a decisão não estiver determinada. Não inventar ID. |
| Categoria/unidade do conteúdo | `Volume` / `l`. |
| Embalagem / conteúdo | `Bag` / `5`. |
| Agrupamento logístico | Ativado: `Caixa`, `multiplo_caixa = 4`. Equivalente a 20 litros. |
| Contagem | `package`, exibida para esse derivado como `Bag`, conforme usuário. |
| Instrução de contagem proposta | Contar em bags. Uma caixa corresponde a quatro bags; cada bag tem 5 litros. Política para bag aberto ainda não definida. |
| Código de barras candidato | `7898932481065`, localizado em distribuidor para apresentação de 5 L; conferir rótulo/identidade antes de gravar. |
| Foto principal candidata | [Abrir a imagem do bag](https://images.tcdn.com.br/img/img_prod/1408658/daus_beb_lactea_baunilha_5lt_1_20251008134111_36039add56be.png), encontrada na [Tudo Sorvetes](https://www.tudosorvetes.com.br/daus-beb-lactea-baunilha-5lt). A imagem foi inspecionada e mostra DAUS LactoPro V1300, baunilha, 5 litros. O operador deve conferir a versão do produto antes da seleção definitiva. |
| Fotos/transcrição nutricional e composição | Pendentes de fonte legível e da conferência da versão. A foto principal encontrada não basta para transcrição confiável. |
| NCM | `0404.90.00`, aprovado pelo usuário para a ficha Daus em 14/12/2026, após apresentação das fontes. Sem escrita real. |
| CEST | `23.002.00`, aprovado pelo usuário para a ficha Daus em 14/12/2026, após apresentação das fontes. Sem escrita real. |
| Aliases e observações adicionais | Não definidos nesta simulação. Não preencher por suposição. |

Fontes públicas consultadas em 14/12/2026: [fabricante, linha LactoPro V](https://daus.global/produtos/lactopro-v/) e [distribuidor, apresentação de 5 L e código candidato](https://embol.com.br/produto/bebida-lactea-uht-daus-5lts-baunilha/). O dado de caixa com 20 litros e a contagem por bag foram fornecidos pelo usuário. Peso indicado em metadado de distribuidor não é fator aprovado para converter litros em kg.

### Consulta real posterior — base, categoria e referências fiscais

Em 14/12/2026, Nemo consultou o catálogo com a sessão oficial da conta indicada pelo usuário, por comandos `main-lookup` com filtros/projeção no servidor e limite de 10 mais uma sentinela. Categorias foram lidas por ID, uma por chamada. Autenticação existente reutilizada; nenhum login novo, Admin SDK, alteração de permissões ou escrita de negócio.

| Informação consultada | Resultado e efeito na proposta |
| --- | --- |
| Base existente | **BEBIDA LÁCTEA DE BAUNILHA**, categoria Volume, unidade **mL**. Propor sua reutilização em vez de criar o base genérico inicial em litros. |
| Outro base encontrado | **BEBIDA LÁCTEA DE CHOCOLATE**, também em mL. |
| Derivado do base baunilha | Brigatta, Bag de 2 L, caixa com 10 bags, contagem `package`/bag. |
| Derivado do base chocolate | Brigatta, Bag de 2 L, caixa com 10 bags, contagem `package`/bag. |
| Categoria persistida | **Perecíveis**, ID/slug `insumo`, destino `stock`; indicada nos dois derivados e conferida por leitura pontual. É indicação fundamentada para a ficha Daus, não decisão anterior do usuário nem levantamento de todas as categorias. |
| NCM/CEST dos similares | Ausentes nos dois documentos retornados; não há código interno preenchido para copiar desses similares. |
| Produto Daus | Buscas pelo código 7898932481065 e pelas marcas exatas DAUS/Daus/daus não retornaram resultado. A busca é parcial/sensível a campos, caixa e acento; não comprova ausência global. |

IDs, comandos/cobertura e respostas sem payload de imagens ficam no registro privado do chamado, não em instruções de cadastro por semelhança. A consulta real não autoriza vincular, editar ou criar esses registros nesta simulação.

A ficha Daus mantém conteúdo **5 L por bag**, enquanto o base existente continua em **mL**: um bag = **5.000 mL**; uma caixa de quatro bags = **20.000 mL**; oito bags = **40.000 mL / 40 L**. Os helpers aceitam `L`/`mL` sem distinguir caixa (`src/lib/conversion.ts:64–81`, `replenishment-display.ts:62`, `purchasing-units.ts:64–84`). Não é necessário alterar a unidade do base.

**Conferência ao preencher:** selecionar o base redefine a unidade do derivado para mL. Repor/conferir conteúdo **5 + unidade L/l**, ou sua equivalência exata, para não gravar inadvertidamente 5 mL (`add-edit-product-modal.tsx:375`).

Referências fiscais públicas candidatas, sem gravação e pendentes de conferência em documento fiscal do produto: **NCM 0404.90.00** informado para LactoPro V no [perfil Daus do AgroBR/CNA](https://agrobr.org/produtores/daus-global/) e pelo [distribuidor para o EAN informado](https://ligaparasorvetes.com.br/produto/bebida-ourolac-baunilha-5lts/); **CEST 23.002.00**, cuja descrição é preparados para fabricação de sorvete em máquina, inclui posição 0404 no Anexo XXII, item 2, do [Convênio ICMS 142/18](https://www.confaz.fazenda.gov.br/legislacao/convenios/2018/CV142_18). O candidato vem da pesquisa específica do produto/uso, não de copiar qualquer bebida láctea classificada no capítulo 22.

**Decisão posterior do usuário:** aprovou os dois códigos para a ficha **Daus** em 14/12/2026. A aprovação foi registrada nesta especificação; não houve gravação no produto real e ela não se estende automaticamente ao Brigatta.

**Brigatta permanece pendente:** NCM/CEST estão vazios nos documentos internos consultados. A pesquisa específica encontrou **NCM 0403.90.00**, diferente do Daus, nas fichas Sorpan de [baunilha 2 L](https://www.sorpan.com.br/bebida-lactea-baunilha-2l-brigatta-58799-14) e [chocolate 2 L](https://www.sorpan.com.br/bebida-lactea-chocolate-2l-brigatta-58800-14); CEST não informado nessas páginas. Não tratar o dado do distribuidor como classificação fiscal validada nem copiar os códigos Daus; conferir a nota fiscal/ficha fiscal do fornecedor para resolver a divergência.

### Nome e apresentação no estoque

O formatador monta `nome - marca (conteúdo+unidade)`. Com a ficha acima, o título será **BEBIDA LÁCTEA LactoProV SABOR BAUNILHA - DAUS (5l)**. Não é necessário digitar marca ou `bag 5 L` no nome; embalagem/conteúdo pertencem aos campos próprios.

O título não inclui automaticamente `Bag`. A lista/detalhe de estoque inclui uma linha própria, como **DAUS · Bag com 5l · 1 Caixa = 4 Bag(s)**. O agrupamento por base mostra o nome genérico; derivados/marcas aparecem abaixo. Títulos podem coincidir para mesma marca/conteúdo com embalagem distinta; conferir especificação, não apenas título.

Evidências: `src/hooks/use-products.ts:21`, `src/components/products-provider.tsx:215`, `src/components/stock/lot-presentation.ts:80`, `src/components/expiry-control.tsx:329`, `:588`, `:651`.

### Unidades e formas de contagem

- Quantidade física do lote (`lots.quantity`): embalagens do derivado, aqui **bags**.
- Conteúdo de cada embalagem: **5 l**.
- Unidade proposta do base: **litros**.
- Agrupamento logístico: **caixa com quatro bags**.
- Equivalências: um bag = 5 l; uma caixa = quatro bags = 20 l; oito bags = 40 l = duas caixas equivalentes.

O controle pode mostrar **40 l · 8 bags · 2 caixas**. A equivalência em caixas é matemática, não uma afirmação de que todas estão lacradas. A apresentação arredonda caixas para uma casa decimal (`src/components/stock/lot-presentation.ts:51`).

| Modo configurável | Intenção | Situação do fluxo auditado atual |
| --- | --- | --- |
| `package` — Unidade do Lote | Contar embalagens; neste caso, bags. | Número coincide com a unidade física do lote. Modo escolhido pelo usuário para o exemplo. |
| `base` — Unid. do Produto Base | Contar em unidade do base; neste exemplo, litros. | Rótulo muda, mas a quantidade inicial não é convertida. Não recomendar troca sem correção/verificação. |
| `content` — Unid. do Conteúdo | Contar na unidade do conteúdo do derivado; neste caso, litros. | Mesma lacuna de conversão no fluxo auditado. |

**Lacuna técnica:** web e app iniciam a sessão com `systemQuantity = lot.quantity`; a finalização aplica diferença diretamente em quantidade de embalagens. Um lote de oito bags pode aparecer indevidamente como `8 l` se só mudar o modo. O equivalente correto seria 40 l. Evidências: `src/components/stock-session-management.tsx:596–607`, `src/features/stock-count/mobile-count.server.ts:118`, `src/features/stock-count/lib/finalize.ts:171`.

Efeito prático possível: ao corrigir a quantidade exibida para 40 pensando em litros, o resultado numérico pode ser aplicado como 40 bags, equivalentes a 200 l. A transformação correta é mostrar `8 bags → 40 l` e converter de volta `40 l → 8 bags` ao persistir. No modo Bag escolhido pelo usuário, quantidade e unidade física coincidem. Não foi identificada nem investigada ocorrência real dessa corrupção; o achado é estático e não foi corrigido nesta etapa.

A contagem auditada usa sistema − saídas + entradas; não há campos separados de fechados/abertos/litros restantes. Exemplo: sistema 11 Bag, saída de consumo 2 Bag, ajustado 9 Bag (45 l). Evidências: `stock-session-management.tsx:111`, `:202`.

O modelo aceita fração de bag, mas isso não define a regra operacional para aberto. Como hipótese, oito bags cheios mais 2,5 l restantes equivalem a 8,5 bags / 42,5 l. A preferência por bag não decidiu se o aberto vale uma embalagem inteira ou uma fração. Não apresentar o exemplo como política aprovada nem inventar medição automática. Evidências: `stock-session-management.tsx:65`, `src/features/stock-count/mobile-count.ts:18`, `src/components/add-edit-lot-modal.tsx:40`.

### Solicitação, despacho, recebimento e saldo

A solicitação recebe quantidade de embalagens e mostra equivalente na unidade base. Separação, despacho e recebimento trabalham em bags do derivado, sem substituir automaticamente oito bags por duas caixas no campo principal. Não foi encontrado campo “volumes” no percurso de reposição rastreado; não igualar volume de transporte a caixa por suposição.

Exemplo ilustrativo, sem divergência, outras reservas ou alterações simultâneas:

| Etapa | Registro no CD | Registro na unidade |
| --- | --- | --- |
| Inicial | 24 bags = 120 l. | 3 bags = 15 l. |
| Solicita 8 bags | Sem mudança física. | Pedido de 8 bags = 40 l. |
| Cria separação | 24 físicos, 8 reservados, 16 disponíveis. | Saldo continua 3 bags. |
| Despacha | Envia 8 bags, fisicamente duas caixas; saldo registrado ainda 24 e reserva 8. | Aguarda recebimento. |
| Confirma recebimento de 8 bags | Aguarda Efetivação. | Saldo registrado ainda 3 bags. Não digitar 2 se chegaram duas caixas com oito bags. |
| Efetivação | Debita 8 bags; saldo 16 bags = 80 l. | Credita 8 bags; saldo 11 bags = 55 l. |
| Consome 2 bags e finaliza contagem | Sem mudança adicional. | Sistema 11 − saída 2 = ajustado 9 bags = 45 l. |

A reserva acontece ao criar atividade. Despacho e confirmação de recebimento alteram estado; **a Efetivação altera os saldos dos lotes**. Divergência no recebimento exige resolução da quantidade aplicável antes de efetivar; esta tabela cobre somente recebimento integral.

Evidências: `src/components/restock-analysis.tsx:237`, `:262`, `:400`, `:1649`, `:1948–1974`; `src/components/reposition-management.tsx:159`, `:501`, `:655`, `:918`, `:957`; `src/app/api/stock/reposition-activities/route.ts:183`; `src/features/reposition/lib/server.ts:79`, `:126`, `:207–242`; `src/app/api/stock/reposition-activities/[activityId]/finalize/route.ts:48`.

O rastreamento acima é estático, no commit-base; não houve teste de interface nem confirmação de comportamento publicado.

O plano de conversão das contagens está separado na branch `fix/contagem-conversao-unidades`, caminho `docs/planos/plano-correcao-contagem-unidades.md`. Ela mantém os lotes em embalagens e converte exibição/entradas/saídas de ida e volta com fator fixado na sessão. A correção foi inicialmente adiada para priorizar o agente. **Depois, o usuário autorizou implementá-la assim que a configuração do C-3PO terminar**, em etapa e worktree próprios. A implementação e validação são locais nesse ramo, ainda sem publicação; só assumir o comportamento corrigido após confirmar disponibilidade e validação no ambiente consultado.

## Ordem de execução

1. **Atual:** revisar este inventário e definir as regras operacionais pendentes de vínculo, imagens e completude. Registrar as respostas neste mesmo plano.
2. Documentar o **Setor Operacional**, reservar **C-3PO** e configurar o perfil com roteamento por Nemo, respeitando um responsável por etapa e os limites de ferramentas. A criação e o nome foram autorizados; o usuário pediu detalhar os campos primeiro.
3. TARS delimita a implementação necessária; Nemo encaminha sequencialmente aos especialistas habilitados. Shuri pode preparar contratos/API/CLI no escopo autorizado. Perfis consultivos não assumem escrita operacional.
4. Validar em ambiente local descartável os percursos base/derivado e campos condicionais, incluindo perda de campos, conversão, duplicidade, imagens e permissões. Registrar verificações executadas; não anunciar cobertura antes disso.
5. Realizar operação real somente quando o caminho estiver validado e houver um cadastro concreto ordenado no escopo autorizado. Publicação/implantação e ampliação de acesso conservam suas autorizações próprias.

## Evidências do levantamento

Referências abaixo são do commit `c2e3001254107013769ea0e6210751bdc76ca996`; linhas podem mudar em versões futuras.

| Fonte | Trechos verificados |
| --- | --- |
| [Formulário base](../../src/components/add-edit-base-product-modal.tsx) | Schema: 29–49; locais/defaults: 100–204; custo e ciclo: 335–398; identificação/classificação: 451–468; política por local: 580–635. |
| [Formulário derivado](../../src/components/add-edit-product-modal.tsx) | Schema: 49–110; condições: 311–381; upload: 529–560; payload/rotas: 606–656; aliases/contagem: 843–861; identificação: 1011–1031; categoria/base: 1150–1225; fiscal/uniforme: 1270–1314; embalagem/logística: 1406–1518; instrução/fotos: 1587–1768. |
| [API de cadastros](../../src/app/api/registry/%5B...path%5D/route.ts) | Política: 157; normalização/gravação: 232–312. |
| [Políticas por local](../../src/lib/base-product-stock-levels.ts) | Abastecimento/prazo/política: 35–45. |
| [Repositório de lookup](../../src/lib/barcode/internal-product-repository.ts) | Payload: 38–98; encontro de código: 104; criação/proveniência: 155–208. |
| [Validador de código](../../src/lib/barcode/barcode-validator.ts) | Tipos e validação: 7 em diante. |
| [Conversões](../../src/lib/conversion.ts) e [unidades de compra](../../src/lib/purchasing-units.ts) | Categorias/unidades e conversão: 4–48; quantidade logística: 53 em diante. |
| [Tipos](../../src/types/index.ts) | Destino funcional: 36; campos sem input e base: 2327–2359. |
| [Catálogo de agentes](../engineering/agent-names.md) e [roteamento](../engineering/nemo-routing.md) | Ausência de setor/perfil operacional dedicado no catálogo consultado. |

Investigação orientada por `docs/engineering/system-map.md`, `investigation-harness.md`, `modules/commerce-stock.md` e `flows/registry.md`, conforme registro do chamado. Inspeção estática não comprova disponibilidade das integrações ou comportamento em produção.

## Atualização de pendências — 15/12/2026

A integração oficial CCG foi retirada por solicitação do usuário. Pesquisa e
classificação cadastral NCM/CEST continuam com C-3PO/operador por evidência
documental; não há pendência de consulta/ativação CCG para cadastrar ou revisar
insumos. A retirada não modifica cadastros, imagens, vínculos, estoque/contagem
ou o perfil do agente. Divergências fiscais ainda exigem fonte e decisão
fundamentadas, sem preencher códigos por ausência de evidência.
