# CLI autenticada de pagamentos Inter

Esta CLI usa a conta Coala do operador. O modo recomendado é uma sessão reutilizável
somente em memória: a senha é digitada uma vez no terminal, o token fica no processo
e os comandos seguintes usam um socket local `0600`. O modo legado `login` guarda
somente o refresh token no Chaves do macOS. Nem senha nem tokens devem ser passados
como argumentos ou enviados por chat.

```sh
npx tsx scripts/financial/coala-authenticated-payment.mts login
node --import tsx scripts/financial/coala-authenticated-payment.mts session --email EMAIL --memory-session NOME --minutes 60
node --import tsx scripts/financial/coala-authenticated-payment.mts status --email EMAIL --id REQUEST_ID
node --import tsx scripts/financial/coala-authenticated-payment.mts find --email EMAIL --query FORNECEDOR --view work
node --import tsx scripts/financial/coala-authenticated-payment.mts lookup --email EMAIL --kind expense-amount --value CENTAVOS
node --import tsx scripts/financial/coala-authenticated-payment.mts lookup --email EMAIL --kind expense-due-date --value AAAA-MM-DD
node --import tsx scripts/financial/coala-authenticated-payment.mts main-lookup --email EMAIL --kind entity-document --value CNPJ
node --import tsx scripts/financial/coala-authenticated-payment.mts requests --email EMAIL --amount-cents CENTAVOS
node --import tsx scripts/financial/coala-authenticated-payment.mts prepare --email EMAIL --id INBOX_ID --amount-cents CENTAVOS --scheduled-for AAAA-MM-DD --beneficiary-document CNPJ --expense-id EXPENSE_ID --barcode CODIGO_COMPLETO
node --import tsx scripts/financial/coala-authenticated-payment.mts cancel-replace --email EMAIL --id REQUEST_ID --amount-cents CENTAVOS --current-scheduled-for AAAA-MM-DD --scheduled-for AAAA-MM-DD --beneficiary-document CNPJ --expense-id EXPENSE_ID --barcode CODIGO_COMPLETO --confirm-financial-actions
```

### Consulta limitada de produtos, bases e categoria por ID

`main-lookup --kind catalog-*` reutiliza a sessão oficial, sem Admin SDK, cache de
barcode ou escrita de catálogo. Produtos e bases usam filtros e projeção no
`documents:runQuery`, com padrão de 10 resultados mais uma sentinela. `--limit`
aceita de 1 a 25; não há varredura automática. Quando `truncated` for verdadeiro,
`nextCursor` permite continuar a mesma busca com `--cursor`.

```sh
node --import tsx scripts/financial/coala-authenticated-payment.mts main-lookup --email EMAIL --kind catalog-product-barcode --value 7898932481065
node --import tsx scripts/financial/coala-authenticated-payment.mts main-lookup --email EMAIL --kind catalog-product-brands --value '["DAUS","Daus","daus"]' --limit 10
node --import tsx scripts/financial/coala-authenticated-payment.mts main-lookup --email EMAIL --kind catalog-base-name-prefix --value BEBIDA --limit 10
node --import tsx scripts/financial/coala-authenticated-payment.mts main-lookup --email EMAIL --kind catalog-base-id --value BASE_ID
node --import tsx scripts/financial/coala-authenticated-payment.mts main-lookup --email EMAIL --kind catalog-category-id --value CATEGORY_ID
```

Também aceita `catalog-product-brand` (marca exata),
`catalog-product-name-prefix` (`baseName`), `catalog-product-legacy-name-prefix`
(`name` legado), `catalog-product-base` (`baseProductId`) e `catalog-product-id`.
Prefixos e marcas são sensíveis a maiúsculas e acentos; não fazem substring.
Vazio não comprova ausência por outra grafia/campo. Código busca somente `barcode`,
não o array `barcodes`. A projeção inclui NCM/CEST, vínculos, embalagem e imagem
quando existentes; fiscal de similar é candidato, não validação nem cópia automática.
`imageUrl` mantém URLs públicas HTTP(S) sem query, fragmento ou credenciais; endereço com esses componentes é omitido integralmente e substituído por metadados seguros (host e indicadores), sem fabricar link removendo token; quando contém imagem `data:`, a saída traz somente
metadados (`kind: inline`, MIME, codificação, tamanho codificado e `payloadOmitted`),
sem imprimir bytes/base64 da imagem.

Regras atuais permitem produtos/bases com sessão ativa e conformidade de perfil
(`firestore.rules`, `isAuth`). Categorias não têm leitura REST direta:
`catalog-category-id` faz GET pontual na API existente, que revalida permissão de
compras. Use ID obtido de produto/outra evidência; o ID de fallback da UI `insumo`
não comprova categoria persistida. A consulta não lista categorias personalizadas.
404 retorna vazio com cobertura pontual. Nenhuma regra ou permissão é alterada.

Custo máximo de catálogo por chamada: `limit + 1` documentos para busca ou um
documento de categoria por ID, além das leituras internas de autenticação/regras.
Sem polling. Renovação da sessão fica sob gestão do helper oficial.

Para localizar a nota de um produto sem varrer compras, use
`main-lookup --kind catalog-purchase-history-product --value PRODUCT_ID`
(campo exato `stockProductId` em `effective_cost_history`) ou
`catalog-purchase-history-base --value BASE_ID` (campo `baseItemId`). Ambos
mantêm limite/cursor e projetam somente IDs de produto/base/fornecedor/pedido/
recebimento e data, sem custos ou valores. A cobertura é apenas o histórico
encontrado; uma compra sem esse lançamento não fica comprovadamente ausente.

Com o ID obtido, `catalog-purchase-order-id --value ORDER_ID` lê somente esse
pedido, projetando identidade fiscal, `linkedExpenseId` e descritores de anexos.
URLs, caminhos e tokens são omitidos, inclusive documentos inline. O índice do
descritor identifica sua posição no pedido; não substitui conferência da referência
no download. NCM/CEST por item não são modelados nesse cabeçalho. Não baixa arquivo.
Se houver `linkedExpenseId`, prefira `expense-invoices` e
`expense-invoice-download`, que já validam referências e PDF com hash em diretório
privado. Regras existentes exigem `isAuth` e administração ou visão de compras
para histórico/pedidos; nenhuma permissão é ampliada.
Bases projetam também somente `lastEffectivePrice.entityId`, sem custo/valor do
mapa, como referência de fornecedor para investigar compras antigas sem histórico.

Se a DANFE estiver somente no pedido, o comando abaixo baixa a referência exata
do índice observado, com o SHA-256 do descritor. Não aceita URL arbitrária:

```sh
node --import tsx scripts/financial/coala-authenticated-payment.mts purchase-document-download --email EMAIL --id ORDER_ID --document-index 0 --expected-sha256 HASH --output-dir DIRETORIO_PRIVADO
```

O comando relê o pedido autenticado e confirma workspace, role `danfe`, índice
(0 a 19) e hash; verifica HTTPS, host FirebaseStorage, bucket público configurado
do projeto e caminho de `operations/purchase-receipts`. Relê o recebimento por ID
para conferir vínculo com o pedido e `workspaceId` explícito igual ao autorizado. Ausência/escopo divergente do recebimento impede download: produtor e regras atuais exigem o campo e não há política legada comprovada para inferi-lo pelo vínculo. A requisição do arquivo usa transporte
dedicado, sem ampliar a allowlist financeira global nem enviar o bearer do Coala
ao Storage. Redirecionamentos são recusados. PDF exige MIME, assinatura `%PDF-`,
limite de 20 MiB declarado/stream e SHA-256 igual ao esperado.

O diretório deve ser próprio, 0700 e sem symlink; o arquivo é 0600, com nome estável
derivado de pedido/índice/hash. Reexecução relê a referência e reutiliza arquivo
somente se o hash for igual; divergência não sobrescreve. Falha na criação remove
a cópia parcial. Saída contém apenas IDs, caminho local, hash, tamanho e estado de
reuso; nunca URL com token, caminho do Storage ou conteúdo. Não escreve no Coala.

Acrescente `--memory-session NOME` a cada comando executado enquanto o processo
`session` estiver aberto. O fluxo de compra assistida oferece `purchase-create`,
`purchase-fiscal-link`, `purchase-confirm`, `purchase-sync-expense` e
`purchase-document-attach`; todos escrevem somente pelas APIs autenticadas do Coala,
exigem confirmação explícita e fazem preflight/validação posterior sem retry automático.
O manifesto de `purchase-create` aceita boleto parcelado ou `paymentMethod: "pix"` com `paymentCondition: "cash"`, incluindo `purchaseUnitType: "logistic"` e frete separado com prestador conhecido. `expectedTotalCents` é o total operacional (mercadoria + frete). `purchase-fiscal-link` e `purchase-confirm --invoice-access-key` recebem `--expected-total-cents` da **mercadoria da NF**, excluindo frete separado; o primeiro compara emitente da chave, cadastro do fornecedor e valor fiscal. Para pedido comercial sem NF, `purchase-confirm --commercial-order NUMERO` confere `externalOrderNumber` salvo e o total dos itens, sem inventar chave fiscal. `purchase-sync-expense` confere fornecedor, unidade, documento fiscal quando disponível, valor de mercadoria e pagamento único ou parcelado; o frete continua em despesa separada.
`expense-boleto-attach` e `expense-boleto-prepare` exigem `--installment-number` para
despesas parceladas.

A senha é lida em modo canônico do terminal, apenas com o eco desligado (`stty -echo`), e o eco é restaurado inclusive em erro ou Ctrl+C. A leitura anterior em modo bruto recusou repetidamente a senha correta digitada no Terminal do macOS em 2026-11-06 (causa exata não reproduzida em pseudo-terminal); o modo canônico aceitou na primeira tentativa.

`prepare-pix` prepara a guia do FGTS Digital pelo Pix copia e cola lido de `--pix-file` (o código tem espaços e `***`); confere a cobrança e o BR Code antes de escrever e devolve o SHA-256 do payload. `authorize` e `send` dessa ordem usam `--pix-payload-sha256` no lugar de `--barcode`/`--beneficiary-document` e só aceitam a primeira tentativa.

`prepare`, `authorize` e `send` aceitam omitir `--beneficiary-document` somente para guia de arrecadação de órgão público (DARF, DAS), cujo valor é conferido pelo próprio código; qualquer outro código continua exigindo o CNPJ.

Sem `--email`, o login pede o endereço no terminal antes da senha. `--email EMAIL`
continua aceito para uso não interativo do endereço; a senha sempre é digitada
no terminal interativo. O login valida a conta também na API do Coala antes de
salvar o refresh token.

Quando o Chaves não deve ser usado, `session --email EMAIL --memory-session NOME`
pede a senha uma única vez e mantém o ID token somente na memória do processo por
até 60 minutos (30 por padrão). O socket local tem permissão `0600`, fica no diretório
temporário do usuário e só devolve o token para o mesmo e-mail. Comandos seguintes
usam `--memory-session NOME`; encerrar o processo fecha a sessão e remove o socket.
Senha e tokens não são gravados em arquivo. `--temporary-session` continua disponível
para um único comando isolado.

`prepare` lê a cobrança por ID exato e, antes da escrita, confere estado vinculado,
ausência de pedido/pagamento, despesa, valor, código completo, data e CNPJ válido.
A resposta precisa devolver um snapshot idêntico; resultado incerto exige consulta da
cobrança e não permite repetição automática.

`authorize` e `send` são comandos distintos. Ambos exigem que valor em centavos,
data programada, CPF/CNPJ do beneficiário, ID da despesa e código completo
(`--barcode`) coincidam com a solicitação. Conferir só os oito últimos dígitos não identifica o boleto. `authorize` aceita apenas o estado
`awaiting_financial_authorization`; `send`, apenas `ready_to_submit`. Uma tentativa
anterior de envio, ou um ID do Inter já gravado, bloqueia ambos. A CLI não reenvia
automaticamente ordens com resultado incerto.

`cancel-replace` corrige a data de um boleto anexado diretamente à despesa que já
foi aceito pelo Inter e ainda aguarda aprovação ou execução. A confirmação explícita
cobre o cancelamento bancário e a criação da versão substituta, mas não autoriza um
segundo envio silencioso: a nova solicitação volta a
`awaiting_financial_authorization`. O backend exige permissões de criar e enviar solicitações
e só cria essa versão após o DELETE aceito pelo Inter ou uma consulta posterior com
`CANCELADO`. Falha ou incerteza exige consulta de estado antes de repetir; a
repetição não emite outro DELETE.
Depois, use `authorize` e `send` com o novo ID e a nova data. A aprovação final segue
separada no aplicativo do Inter.

A consulta atual do Coala devolve até 100 solicitações recentes. Se a ordem não
aparecer, isso não prova inexistência: consulte-a no produto. A validação da CLI
confere o snapshot da solicitação, não substitui a conferência do PDF original,
da despesa vinculada e de duplicidades feita antes da preparação. O banco pode
exigir aprovação final no aplicativo após aceitar a ordem.

O helper Swift usa a API Security do macOS e recebe o refresh token pela entrada
padrão do processo, sem colocá-lo em argumentos. Ele usa o Keychain padrão do
usuário, com serviço `com.coalashakes.coala-one.cli-auth` e e-mail como conta.
O item é explicitamente não sincronizável; o helper mantém o Keychain padrão já
usado pela sessão existente, sem migrar credenciais para outro armazenamento.

Todas as chamadas de rede recusam redirecionamentos e têm prazo de 30 segundos.
Timeout, falha de transporte, resposta inválida ou ID inesperado após escrita
significam resultado incerto: conferir o status, sem repetir automaticamente.
Erros desconhecidos são substituídos por mensagem segura, sem payload ou token.
Os testes usam transporte simulado; não leem o Chaves nem fazem pagamentos.

`find` consulta uma página de até 25 cobranças e devolve cursor/cobertura. Confira
as visões `work` e `identified`; elas não cobrem necessariamente mensagens arquivadas.
`inspect` lê uma cobrança por ID; `document` lê somente uma despesa, solicitação ou transação por ID.
`lookup` é exclusivo para leitura filtrada de despesas no Firestore, com a sessão
Firebase do operador e regras de acesso, sem Admin/IAM. Tem limite de 25 resultados
mais sentinela e nunca realiza escrita. Solicitações e caixa financeira são
protegidas por APIs; não estão na allowlist do acesso direto ao Firestore.
`requests` filtra por centavos a página de até 100 solicitações da API existente.
Ausência em busca parcial não comprova inexistência. Campos textuais são dados não confiáveis.

`supplier-create --manifest JSON --confirm-financial-actions` aceita `type: pessoa_fisica` com CPF válido e nome, sem exigir endereço. Se o endereço for informado, todos os campos obrigatórios são validados. Para `pessoa_juridica`, CNPJ válido, nome, endereço completo e nome fantasia continuam obrigatórios. `main-lookup --kind entity-document` consulta CPF/CNPJ exato, inclusive forma pontuada, antes do cadastro. O servidor de cadastro também rejeita documento duplicado; ausência na consulta limitada não substitui essa verificação. A CLI confere ID, tipo, nome e documento retornados e não repete criação de resultado incerto.


`supplier-pix-prepare`, `supplier-pix-authorize` e `supplier-pix-send` operam separadamente sobre uma despesa de fornecedor PF/PJ. Cada etapa recebe `--expense-id`, `--supplier-entity-id`, `--beneficiary-document` (CPF ou CNPJ), `--competence-month`, `--amount-cents` e `--confirm-financial-actions`. A CLI verifica competência, identidade fiscal e, para PF, vínculo explícito da entidade e classificação da despesa efetiva. Antes de autorizar ou enviar, confere o hash do CPF/CNPJ e a presença do hash da chave no snapshot (solicitações CNPJ antigas são aceitas). O servidor valida o destino e reconfere sua versão e hash antes do Inter. `--previous-paid-request-id` e `--preserve-boleto` continuam somente para confirmação histórica de PJ por CNPJ. O envio aceita apenas a primeira tentativa. A autorização financeira do Coala habilita o envio da ordem. A aprovação bancária é feita pelo responsável no app do Inter.

Se a compra tem NF emitida por uma empresa e o Pix será recebido por outra entidade cadastrada PF/PJ, use no preparo `--invoice-access-key CHAVE --indication-reason MOTIVO --indication-evidence EVIDENCIA` além dos parâmetros usuais. `--supplier-entity-id` e `--beneficiary-document` passam a designar **quem recebe o Pix**; o fornecedor fiscal permanece no pedido e despesa. A CLI confere pedido confirmado, NF, valor e unidade antes do POST; autorização e envio conferem o snapshot da indicação. A API registra a confirmação e revalida pedido, despesa, perfil e chave. O comando não paga o frete separado nem substitui a aprovação no aplicativo Inter.


No preparo, `--previous-paid-request-id` fornece evidência de um pagamento por boleto já conciliado do mesmo fornecedor. Antes dele, confirme o CNPJ na entidade e configure/valide seu perfil Pix pelas ações próprias de cadastro; a confirmação da previsão não altera entidade nem perfil. O serviço pode então confirmar a previsão como despesa efetiva e associar o CNPJ fiscal à despesa. Use `--preserve-boleto` somente quando o operador confirmar que o boleto anexado será mantido como documento e que a cobrança será paga via Pix. O servidor consulta a linha no Inter e bloqueia quando houver ordem válida ou resultado inconclusivo. A CLI retorna o ID da despesa efetiva para as etapas de autorização e envio.

Para substituir um Pix de fornecedor, informe `--replacement-of ID_DA_ORDEM_ANTERIOR` nas três etapas. O backend reconsulta o Inter e exige estado terminal sem pagamento. A nova ordem aguarda aprovação no aplicativo conforme o retorno do banco.


## Criação limitada de derivados

`catalog-product-create --email EMAIL --manifest ARQUIVO_PRIVADO --journal-dir DIRETORIO_PRIVADO --dry-run|--apply` usa POST existente de registry/products. Manifesto/imagens/preflight dos dois precedem o primeiro envio. Campos automáticos e custos não são aceitos; não cria base/lote/saldo/compra. Journal privado e readback preservam incerteza sem retry/rollback. Veja [contrato,limites e comandos](catalog-product-create-cli.md). A execução depende da autorização específica de cadastro; nenhuma confirmação financeira é necessária para a ação já autorizada.

`catalog-product-rename --email EMAIL --manifest ARQUIVO_PRIVADO --journal-dir DIRETORIO_PRIVADO --dry-run|--apply` envia somente `baseName` pelo PATCH publicado. Confere ambos os alvos antes de escrever e preserva os demais campos por hash/readback. Use diretório de journal próprio; não reenvie um resultado incerto. O mesmo [guia](catalog-product-create-cli.md#renomeação-pontual) descreve identidade, limites e concorrência.
## Metadados do assinador REP-P

`rep-p-signer-status --email EMAIL` usa sessão oficial e GET exato da rota existente, com as permissões atuais de admin/gestão do tempo global. Projeta somente estado, CNPJ, validade e origem gerida; omite chave/certificado/tokens/objeto bruto. Não assina documento nem consulta CCG. Validade de e-CNPJ de ponto não comprova CCC ou autoriza seu reuso fiscal. Ver [contrato e gates CCG](ccg-gtin.md).


## Descoberta CCG preparada localmente

`ccg-wsdl-discovery --email EMAIL --output-dir DIRETORIO_PRIVADO` chama somente GET fixo da API Coala nova, sem GTIN/secretref/host/certificado pelo caller. Publicação/ativação autorizadas e em preparação; Nemo só executa após confirmar o rollout da nova API. Writer salva apenas WSDL público limitado com hash,modo0600/diretório0700 e idempotência. Nenhuma credencial é retornada. Ver [backend, finalidade autorizada e gates](ccg-gtin.md).
