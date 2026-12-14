# Kanban (quadro por fase)

Padrão do quadro "Contagem para depósito" (`counting-kanban.tsx`, protótipo `kanban-contagem.html`). Reutilize-o em quadros por fase; não invente outro estilo.

## Colunas
- Grade `repeat(auto-fit, minmax(250px, 1fr))`, espaçamento 14px, `items-start` (cada coluna tem a altura do seu conteúdo).
- Coluna: fundo `bg-ds-warm`, `rounded-[28px]`, padding 20px 16px 22px. Sem linha ou borda entre colunas.
- Cabeçalho: título 15px, maiúsculas, `font-extrabold`; contador em pílula `bg-ds-muted` (mono, 12px); abaixo, a dica (12px, `ds-ink-muted`) e o total da coluna à direita (mono, 14px, `ds-accent-ink`).
- Coluna vazia: caixa tracejada "Nenhuma sessão." (`border-dashed`, 18px de raio).
- Rótulos de fase: "Em contagem", "Composição física", "Montagem e emissão", "Aguardando pagamento", "Concluída".

## Cartão
- `bg-ds-surface`, `rounded-[22px]`, padding 18px 20px, sombra dupla (`0 2px 4px` + `0 16px 32px`, 5% e 10% de preto-tinta).
- Conteúdo: nome (15,5px, extrabold) com data e responsável abaixo (12px); valor à direita em mono; `StatusPill` + "N contagens"; barra de progresso dos malotes quando houver.
- **Salto ao passar o cursor:** `hover:-translate-y-1` (4px para cima) com a sombra aumentando (`0 4px 8px` + `0 22px 40px`), `transition-[transform,box-shadow] 180ms ease-out`. Só com `motion-safe:`: quem pede menos movimento vê apenas a sombra. O cartão inteiro é um link, com `focus-visible` em `ds-accent`.

## Filtros e limites
- Barra compacta acima do quadro: selects "Unidade" e "Período" lado a lado, com a largura do texto, e a nota "O período vale só para a coluna Concluída".
- Período (padrão **Últimos 30 dias**; 7 dias, este mês, mês passado, tudo) restringe apenas a coluna Concluída. Fases em andamento nunca são filtradas por data (`kanban-period.ts`).
- Concluída mostra 6 cartões e "Ver mais (N)"; canceladas ficam numa linha recolhida "N sessões canceladas · Ver" abaixo do quadro. Não há cartão de histórico.
- Barra fixa de moedas no rodapé (escura, `sticky`) e chips de valores no cabeçalho escuro da página.

Decisões e diferenças em relação ao protótipo: `decisoes/0010-contagem-para-deposito-cabecalho-escuro.md`.
