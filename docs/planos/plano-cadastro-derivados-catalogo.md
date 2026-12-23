# Criação limitada de derivados no catálogo

> **Situação em 22/12/2026: Finalizado.** Helper integrado e publicado.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

## Estado e autorização — 14/12/2026

Usuário autorizou cadastrar dois derivados Daus, confirmando os mesmos campos
para chocolate e baunilha, com sabor/imagem próprios. Fichas/links/hash ficam no
manifesto privado aprovado; não há nova confirmação genérica a solicitar. Nemo executou os POSTs autenticados e informou dois derivados criados e conferidos. Shuri implementou e validou somente com fakes; não fez escrita real.

Branch `feat/cadastro-insumos-daus`, base
`7a8710719c94a5853fa3e7282e10dc6c1de9db83`. Reutiliza leitores validados e API
existente `POST /api/registry/products`, caminho do formulário. Não exige deploy
de API nem altera rotas, base, alias, compras ou saldo. A integração CCG foi retirada por solicitação do usuário em 15/12/2026; este
helper de cadastro permanece independente. Não há consulta CCG pendente neste plano.

## Entrega local

Helper e comando `catalog-product-create`: manifesto estrito, imagens aprovadas
com bytes originais limitados, preflight dos dois antes do primeiro POST,
deduplicação limitada por campos/marca/base, journal+lock privados, criação
sequencial sem retry e readback completo incluindo hash da imagem. Cobertura
truncada/conflito interrompe; estado incerto apenas reconcilia e não reenvia.

Testes fake19/19 iniciais,seguidos por9/9 dirigidos do helper com referência legada,lint e typecheck dirigido aprovados. Disco disponível14GiB:
nenhuma instalação,build ou typecheck global. Snapshot offline confirma apenas
campos/GTINs e orçamento; autenticação/preflight/gravação reais ficam com Nemo.
CLI/helper/readers foram congelados em checkpoint antes da operação real. Dry-run de Nemo interrompeu antes dePOST por workspace ausente em bases legados. A fonte API foi conferida: referência global autenticada por ID, sem workspace guard para base. Incremento mínimo passou a conferir GET pontual, registrar `legacy_global_catalog_authorized` e rejeitar divergência explícita/403/404, sem alterar bases. Novo checkpoint congelado entregue para repetir dry-run.

O [guia técnico](../engineering/catalog-product-create-cli.md) registra contrato,
limites/custo,comandos e risco residual de concorrência da API sem unicidade.
Evidências/comandos/exitcodes ficam privados em
`.ai-work/development-technology/cadastro-insumos-daus-20261214/`.

## Encerramento

Nemo repetiu dry-run real após o ajuste legado, executou apply já autorizado e confirmou os dois documentos por readback de campos e imagens. Usuário foi notificado da conclusão. IDs,manifestos/resultados e journal reais permanecem somente no registro privado de operação, excluídos da evidência de QA. Se houver parcial
ou resultado incerto, preservar documentos/journal sem rollback e investigar com
leituras delimitadas. Dados fiscais permanecem decisão documentada do operador,
sem alegar validação CCG/fabricante exato que não ocorreu.

Worktree/código permanecem até integração/revisão; dependências locais somente
enquanto necessárias à execução concreta do helper. Preservar evidências/journals privados até o arquivamento, sem dependência da
integração CCG retirada ou manutenção de checkout temporário por conveniência.

## Ajuste posterior dos nomes

Usuário solicitou dois nomes cadastrais exatos, preservando a caixa das letras.
Comando local `catalog-product-rename` usa PATCH parcial da API existente,
somente `baseName`, após GET dos dois alvos e identidade completa. Readback
confere todos os demais campos por hash, exceto os campos esperados de auditoria.
Não altera modal, outros produtos, unidade, classificação ou saldo. Manifesto,
nomes e IDs operacionais ficam privados; exemplos/testes usam dados sintéticos.

Teste comportamental1/1, lint e typecheck dirigidos aprovados; checkpoint entregue
congelado a Nemo para dry-run/apply já autorizados. Timeout não recebe retry nem
rollback; divergência preserva journal e exige revisão. O contrato e seus limites
ficam no guia técnico acima. Resultado real deve ser atribuído à execução de Nemo,
sem confundir teste local com gravação.

Nemo informou dry-run pronto e apply concluído com dois alvos verificados,
nomes exatos e hash dos demais campos preservado; nenhum retry ou parcial.
Resultados identificáveis continuam somente no journal privado. Shuri não
executou a operação nem fez homologação visual.
