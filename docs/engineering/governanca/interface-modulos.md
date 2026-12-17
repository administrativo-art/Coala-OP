## Design de interface

- Todo campo de valor monetário deve mostrar a moeda informada pelo desenvolvimento; quando não houver moeda explícita, use real brasileiro (`BRL`, `pt-BR`). Formate separador de milhar e vírgula decimal durante a digitação, preservando a entrada natural de centenas e milhares (`100` → `R$ 100,00`; `1000` → `R$ 1.000,00`), inclusive colagem de `1.000` e `1.234,56`. A vírgula já exibida não pode deslocar dígitos digitados para centavos nem impedir editar valores grandes. Campo limpo permanece vazio quando obrigatório; envie ao servidor número decimal canônico, não texto formatado. Cubra digitação representativa, colagem e limpeza em teste.

- Ao criar ou alterar UI, leia `docs/design/README.md` e o arquivo do padrão que a tela usa (botões, listas, painel lateral, modais, feedback). O guia vivo está em `/dashboard/design`.
- Ao criar ou alterar UI do aplicativo Android (`apps/coala-one-android`), leia `docs/design/app.md` em vez dos padrões web: o app tem `Tokens`, componentes e regras próprios (seta `DropdownChevron`, seletor `UnitPickerHeader`, barra do início sem gesto). Atualize esse arquivo no mesmo trabalho quando mudar um padrão.
- Use os tokens `--ds-*` / classes `ds-*` e os componentes de `src/components/patterns/` (`LiftRow`, `SidePanel`, `WizardModal`, `InlineConfirm`, `Segmented`, `FilterChips`, `ControlPanel`), as variantes de `Button` e o `StatusPill`. Não use hex solto em `className` (o lint avisa).
- Mostre datas completas ao usuário em `DD/MM/AAAA` e, quando precisar de horário, em `DD/MM/AAAA, HH:mm`, no fuso do negócio definido pelo módulo. Datas civis sem hora não devem mudar de dia por conversão de fuso. Calendários podem omitir o ano quando o contexto já o identifica. Preserve ISO em dados de origem, armazenamento, APIs, IDs, logs técnicos e valores exigidos por campos de data. Siga [Datas e horários](../../../docs/design/README.md#datas-e-horários).
- Nunca use `alert()` ou `confirm()` (o lint bloqueia): erro em texto junto do campo e confirmação destrutiva inline com `InlineConfirm`.
- Uma ação principal por área; rótulos no formato verbo + objeto. Percorra o checklist de `.github/pull_request_template.md` antes de concluir.
- Decisões de design em aberto ficam em `docs/design/decisoes/`; não escolha por conta própria um ponto listado ali como "em aberto".

## Padrão de construção de módulos

- Toda implementação que passe a gerar um documento persistente (PDF, DOCX, termo, recibo, declaração ou relatório arquivado) deve registrar o modelo em `SYSTEM_DOCUMENT_TEMPLATES` na mesma alteração, para que apareça em Configurações → Pessoal → Documentos → Geração e publicação. O registro deve declarar o local/fluxo de geração e, quando a publicação estiver disponível, uma política explícita; a ausência de política mantém o documento restrito. A aba Modelos reutiliza a biblioteca oficial e não autoriza uma lista paralela. Siga `docs/engineering/generated-documents-registry.md`, atualize o teste do catálogo e documente o fluxo gerador.

- Valide entrada por schema na fronteira do sistema. Nunca confie em dados enviados pelo cliente.
- Contratos de segurança declaram garantias, não algoritmos. Um enforcer customizado pode substituir o padrão e acrescentar controles superiores, desde que satisfaça todas as garantias mínimas declaradas e tenha testes comportamentais do fluxo.
- Escritas que dependem de leitura prévia, alteram documentos correlacionados, executam transições de estado, recalculam agregados ou precisam manter auditoria atomicamente consistente devem usar transação no mesmo banco.
- Escritas simples, independentes e idempotentes podem usar `set`, `update` ou batch, conforme a garantia necessária. Não use transação apenas por simetria.
- Quando auditoria fizer parte da mesma unidade de consistência e estiver no mesmo banco, grave-a na mesma transação.
- Não trate operações entre bancos ou efeitos externos como se formassem uma única transação. Persista intenção e estado observável; execute o efeito externo com idempotência, retry e tratamento explícito de falha.
- Componentes não reinventam transporte nem autenticação. Chamada autenticada à API passa por cliente compartilhado. Hook de domínio só existe quando houver comportamento client-side que o justifique, como cache, estado compartilhado, optimistic update, paginação, revalidação, coordenação ou reuso.
- Nenhuma abstração nova sem antes procurar a existente. Se criar uma, registre no relatório por que a existente não servia.
