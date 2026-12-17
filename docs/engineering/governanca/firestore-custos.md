## Firestore, polling e controle de custo

- Antes de alterar queries, listeners, providers globais, rotas de listagem ou crons, faça um preflight de custo: documentos retornados por execução × execuções por hora × usuários/abas simultâneos × horas de uso por dia. Registre a estimativa no relatório da tarefa.
- Considere o crescimento futuro da coleção. Uma solução não pode depender de a coleção permanecer pequena.
- É proibido implementar polling periódico de coleções ou listagens completas. Quando polling for indispensável, consulte somente deltas, contagens ou conjuntos limitados e documente a frequência, o limite e o custo estimado.
- Não use `get()`, `getDocs()` ou `onSnapshot()` sem filtros e sem `limit`/cursor em coleções que possam crescer. Exceções exigem uma coleção comprovadamente pequena e limitada, com justificativa registrada.
- Providers montados em layouts globais não devem carregar coleções de negócio completas. Carregue dados somente nas rotas/componentes que os utilizam; em áreas globais, use resumos limitados ao usuário e ao estado ativo.
- Filtros de permissão, status, período, unidade ou workspace devem reduzir os documentos na consulta ao Firestore. Evite buscar a coleção inteira para só depois filtrar em memória; quando necessário, crie índices, consultas separadas ou projeções específicas.
- Rotas `GET` devem ser livres de efeitos colaterais. Não crie ou atualize defaults nem execute seeds/migrações durante uma leitura. Faça isso em migrações ou operações administrativas idempotentes.
- Registros concluídos ou históricos não devem participar de consultas operacionais recorrentes. Use status, período, arquivamento, paginação e cursores.
- Para tempo real, prefira listeners específicos, filtrados e limitados. Não substitua listener incremental por polling completo.
- Qualquer novo `setInterval`, listener Firestore, `getDocs()` ou `Query.get()` deve ser destacado antes do commit com a estimativa mensal de leituras e escritas.
- Antes do commit, revise ocorrências com `rg -n "setInterval|onSnapshot|getDocs|\\.get\\(\\)" src functions` e inspecione especialmente as linhas alteradas.
- Não faça rollout de consulta recorrente sem filtro, limite/paginação e estimativa de custo.
