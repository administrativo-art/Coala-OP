# Criação limitada de derivados pela CLI

O comando `catalog-product-create` usa a API de cadastro já existente, com a
sessão oficial do operador. A primeira aplicação foi preparada para dois
derivados aprovados pelo usuário; manifesto e evidências de operação ficam
privados. Cadastrar cria somente documentos de produto. Não cria base, compra,
lote, saldo, movimento ou alias de base, nem altera custo.

```sh
node --import tsx scripts/financial/coala-authenticated-payment.mts catalog-product-create --email EMAIL --manifest ARQUIVO_PRIVADO --journal-dir DIRETORIO_PRIVADO --dry-run
node --import tsx scripts/financial/coala-authenticated-payment.mts catalog-product-create --email EMAIL --manifest ARQUIVO_PRIVADO --journal-dir DIRETORIO_PRIVADO --apply
```

Os modos são exclusivos e explícitos. `apply` executa a criação já autorizada no
escopo do manifesto; não é uma nova confirmação financeira. Autenticação fica no
helper oficial. O perfil read-only do C-3PO encaminha execução autorizada a Nemo.

## Contrato e preparação

[`payment-cli-catalog-product-contract.ts`](../../scripts/financial/payment-cli-catalog-product-contract.ts)
valida manifesto versionado com até dois produtos e campos permitidos. Rejeita
campos automáticos, custo, ID, workspace no produto, imagens embutidas fornecidas
pelo caller e qualquer campo desconhecido. GTIN deve ter dígito válido, ser igual
ao barcode e não se repetir no manifesto. A versão inicial cobre derivado de
Volume/Bag, contagem em embalagem e categoria de destino estoque.

O arquivo de manifesto deve ser próprio,0600 e limitado a64KiB, em diretório
próprio0700. Nome/base/marca/GTIN/classificação fiscal devem corresponder à decisão
do operador. O helper não prova classificação legal, não pesquisa CCG e não copia
código por similaridade. Campos fiscais são os aprovados para aquela identidade.

Antes de autenticar, o helper valida ambos os registros e as imagens. O transporte
público dedicado aceita somente os dois URLs explicitamente permitidos, sem
credencial, com HTTPS, sem redirect, MIME/magic/hash/tamanho conferidos e teto de
384KiB. Bytes originais viram somente `imageUrl` dataURI, sem duplicar
`imagem_url`. Não há edição/compressão. JSON completo deve caber em512KiB,
reservando margem para o documento Firestore de1MiB e campos automáticos.
Nenhum resumo/journal/erro imprime base64, payload bruto ou token.

## Preflight antes do primeiro POST

[`payment-cli-catalog-product-create.ts`](../../scripts/financial/payment-cli-catalog-product-create.ts)
confere **os dois produtos inteiros antes de qualquer envio**:

- Base por ID: nome/categoria/unidade esperados, arquivamento e workspace.
  Projeção nova inclui workspaceId e não inclui preço/fornecedor. Workspace
  presente divergente sempre bloqueia. Se o campo estiver realmente ausente,
  após confirmar categoria coala, faz GET autenticado pontual exato em
  `registry/base-products/{id}` e compara novamente identidade/categoria/unidade/
  estado. O contrato publicado autoriza referência ao catálogo base legado
  global por ID, sem guard workspace para esse recurso. Registra evidência
  `legacy_global_catalog_authorized`, sem inventar ou gravar workspace no base.
 403/404 e qualquer divergência bloqueiam. A exceção não vale para categoria
  ou produto novo; ambos continuam vinculados ao workspace coala.
- Categoria por ID: nome,destino,workspace e estado ativo. Não cadastra fallback.
- Conversão local de conteúdo para a unidade real do base; não converte L em kg
  nem mistura caixa logística com unidade de lote. Bag5L/base mL equivale a5000mL;
  caixa4 equivale a20000mL. A contagem permanece em Bag.
- Duplicidades por barcode,gtin,codigo_barras,barcodes-array,marca com variantes
  explícitas e base. Cada consulta tem10 resultados+sentinela e no máximo3páginas.
  Cursor ausente/repetido ou cobertura ainda truncada bloqueia criação.
- Candidato exato precisa de GET pontual e equivalência de todos os campos
  persistidos e hash da imagem. Compatível pode ser reconhecido sem sobrescrever;
  conflito/múltiplos candidatos interrompem. Campos não pesquisados/outras
  grafias continuam limite de cobertura, não prova de ausência global.

O reader usa filtros/projeção no servidor; a projeção `create-preflight` omite
fotos e campos fiscais/custos desnecessários às buscas de identidade. Para dois
produtos, teto conservador de catálogo é399 documentos no preflight, até2GETs adicionais de base legado e até2
GETs de conferência; usualmente os resultados são muito menores. Metadados de
autenticação/regras e leitura mínima por consulta são custos adicionais existentes.
Reconciliação de um envio incerto pode acrescentar até198 documentos+1GET. Não há
polling,scan global,listener ou escrita de negócio durante dry-run.

## Gravação, journal e incerteza

[`payment-cli-catalog-product-journal.ts`](../../scripts/financial/payment-cli-catalog-product-journal.ts)
mantém lock e journal privados0700/0600, porhash do manifesto e GTIN. Registra
intenção antes do POST, ID imediatamente após resposta201 e verificação por ID
em seguida. A API acrescenta workspace/autoria/data; esses campos não vêm do
manifesto. Hash de imagem é conferido decodificando o dataURI do readback.

POSTs são sequenciais e sem retry. Cada produto pode receber um único envio por
operação registrada. Após timeout/resposta inválida/readback divergente, o helper
preserva estado e faz somente reconciliação limitada; não reenvia automaticamente.
Sem confirmação exata, retorna `review_required` e CLI exit2, inclusive numa
retomada do mesmo journal. Não apagar journal/lock antigo para forçar tentativa.
Lock residual exige verificar processo/resultado antes de remoção deliberada.

Sucesso parcial permanece gravado e registrado: não há rollback ou exclusão de
produto. Lock cobre comandos deste helper que reutilizam o mesmo diretório de operação. A API não tem unicidade/idempotência
atômica e outro writer pode atuar na janela entre preflight e POST; portanto não
há garantia de exatamente uma vez. Revisão manual é indispensável numa ambiguidade
que as leituras delimitadas não resolvam.

## Evidência local

Testes sintéticos cobrem payload/unknownfields/imagem,preflight/paginação,
duplicidade/alias,POST único,journal/readback,timeout/reconciliação/partial e erros
sanitizados em
[`payment-cli-catalog-product-create.test.ts`](../../tests/unit/financial-payments/payment-cli-catalog-product-create.test.ts).
O teste não executa autenticação ou escrita reais. Snapshot offline de manifesto
não equivale a dry-run autenticado. Na primeira operação delimitada, Nemo informou os dois derivados criados e conferidos; IDs e resultados reais permanecem privados. Essa execução não comprova cadastro geral de outros tipos de insumo.

## Renomeação pontual

`catalog-product-rename --email EMAIL --manifest ARQUIVO_PRIVADO --journal-dir DIRETORIO_PRIVADO --dry-run|--apply`
usa a API publicada `PATCH /api/registry/products/{id}`. O manifesto estrito contém
`version:1`, `workspaceId:coala` e até dois `targets`, cada um com `id`, `gtin`,
`baseProductId`, `expectedBrand`, `oldName` e `newName`. IDs e GTINs não podem
repetir. Nomes preservam maiúsculas/minúsculas e não são normalizados.

Antes de qualquer escrita, GET por ID confere os dois produtos: workspace,
GTIN/barcode, base, marca e nome anterior. Nome já igual ao novo é sucesso sem
PATCH. O único campo enviado é `baseName`; unidade, imagem e demais campos não
são reenviados. Readback compara o nome exato e hash de todos os outros campos,
excluindo apenas `baseName`, `updatedAt` e `updatedBy`. Cada resposta é limitada
a512KiB e a saída não contém imagem incorporada ou resposta bruta.

Reutiliza lock/journal privados em diretório próprio para a renomeação, com hash
de manifesto separado por operação. Dry-run faz até dois GETs e nenhuma escrita;
apply faz até dois GETs iniciais, dois PATCHes sequenciais e dois GETs de readback.
Não há listagem global. Timeout recebe somente releitura, sem retry de PATCH.
Resultado incerto ou divergência preserva o journal e alterações concorrentes,
retorna `review_required`/exit2 e não desfaz o primeiro produto. A API não oferece
update condicional transacional: outro writer ainda pode atuar entre GET e PATCH.

O [teste comportamental](../../tests/unit/financial-payments/payment-cli-catalog-product-rename.test.ts)
usa apenas documentos sintéticos e cobre PATCH parcial, identidade divergente,
preservação de campos/imagem, retomada sem nova escrita, timeout com/sem gravação
e alteração concorrente sem rollback. Isso não equivale à aplicação real.
