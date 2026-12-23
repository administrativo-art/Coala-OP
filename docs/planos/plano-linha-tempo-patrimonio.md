# Linha do tempo do patrimônio

> **Situação em 22/12/2026: Finalizado.** Publicado.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

## Situação e decisão — 30/11/2026

Pedido do programador: aplicar todas as melhorias sugeridas para o histórico.
Base local: `feat/assets-history-cards-20261127`, commit `3f8d29d8`, com mudanças
da mesma tarefa preservadas. Implementação e rollout autorizados em30/11/2026; execução operacional registrada no chamado privado.

Na base, o histórico já separava posse/local de edições e manutenção. Faltavam percurso,
datas distintas, autoria, duração comprovada, agrupamento, filtros, retificações
e rodapé de consulta. O modal conservava rolagem entre etapas e aninhava outra área
de rolagem no histórico, podendo ocultar o cabeçalho.

## Contrato aprovado e execução

1. Projetar somente rótulos e datas necessários, sem expor documentos brutos.
   Preservar a ordenação/cursor por data disponível de cada fonte. Agrupamento e
   período usam essa data do histórico; a data efetiva aparece separadamente.
2. Mostrar posse/local atuais e duração apenas com evento de origem e datas
   comprovadas. Nunca usar normalização legada como prova de permanência.
3. Oferecer busca por snapshots de pessoa/local e texto original. Aplicar período
   no Firestore e busca em lotes limitados no servidor, consumindo cursores mesmo
   sem resultados. Mesmos filtros nas exportações; rejeitar exportação truncada.
4. Retificar informações por acréscimo imutável, com motivo, autoria do servidor,
   idempotência e referência validada ao ativo/workspace/original. Não alterar o
   original, a posse/local atual nem termos/PDFs. Reutilizar `assets.edit` e
   `assets.viewHistory`, com nova fonte pessoal inventariada. Carregar retificações
   por alvo com limites e cursor; indicar quando houver anteriores.
5. Corrigir rolagem ao trocar de etapa, retirar rolagem aninhada, agrupar por dia,
   diferenciar ícones, manter filtros visíveis e mostrar Fechar na consulta sem
   alterações. Preservar salvamento se houver alterações pendentes.
6. Verificar projeção, datas, duração, filtros/cursor, segurança/idempotência,
   interface e responsividade com testes dirigidos e emuladores demo.

## Limites

Sem backfill, inferência de datas ausentes, escrita real ou mudança de permissões.
Busca não faz varredura ilimitada nem polling. Índices/regras precisam acompanhar
uma futura publicação. Evidências e estado final ficam no registro privado do
chamado; homologação real permanece separada dos testes locais.

## Resultado local verificado — 30/11/2026

Itens implementados. Testes dirigidos de projeção, duração, datas, busca e fontes
pessoais aprovados. E2E funcional passou com paginação, retry/conflito, permissões,
workspace, preservação do original e recuperação de falha de leitura após gravação.
Teste de regras confirmou bloqueio de acesso direto inclusive para administradores.
E2E visual dirigido passou em desktop, tablet e celular, com filtros recolhidos,
rolagem reiniciada, resumo compacto e PDF com texto longo. As duas páginas do PDF
e as capturas finais foram inspecionadas. Evidências privadas no registro do chamado.

Permissões existentes reutilizadas, sem ajuste de perfis. A entrega segue PR em main e promoção seletiva para production, com índices/regras
e consulta live da nova fonte pessoal como pré-requisitos. SHAs, CI e rollout são
registrados no chamado privado; não há backfill ou migração de dados neste escopo.
