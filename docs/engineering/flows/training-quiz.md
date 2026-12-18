# Quiz de treinamento (milkshakes)

## Sessões por rodadas · implementação local em 17/12/2026

Em [QuizGame](../../../src/features/training-quiz/quiz-game.tsx), Criar sessão abre o [jogo por turnos](../../../src/features/training-quiz/arena-game.tsx). O [plano](../../planos/plano-quiz-milkshakes-em-rodadas.md) detalha os desafios e as cartas. A tela usa o diretório de colaboradores ativos autorizado, permite nomes de convidados e guarda o identificador da sessão por operador no navegador e na aba, além da preferência de áudio. A tela inicial recupera esse identificador por consulta pontual à mesma API e oferece retomada direta com rodada e jogador da vez.

A [API de sessões](../../../src/app/api/treinamento/quiz/sessions/route.ts) usa POST e valida o corpo estrito. A [operação](../../../src/features/training-quiz/arena.server.ts) exige colaborador ativo, workspace correto e identidade do organizador. Criar ou retomar com terceiros exige acesso ao diretório e às unidades dos participantes. A autorização usa as permissões existentes. Convidados têm UUID limitado à partida. O servidor confere a revisão a cada ação e guarda uma cópia dos desafios com o gabarito. O [motor](../../../src/features/training-quiz/arena-engine.ts) revela o resultado da vez e libera a revisão detalhada no encerramento. O placar de competição pertence à sessão.

A coleção principal `trainingQuizSessions` tem acesso exclusivo do servidor, consulta por ID, expiração de acesso em duas horas e retenção pela política da fonte. A expiração lógica não exclui o documento. O relatório de treino usa respostas de cada sabor e a revanche acontece na tela de revisão. O cliente solicita `autoAdvance: true` ao responder: a mesma transação corrige e prepara a continuação, mantendo o feedback na resposta. Os botões Continuar e Próxima rodada apresentam as etapas já preparadas sem outra chamada; o placar intermediário continua visível. Recarregar a página retoma a vez já persistida. Uma segunda chance continua exigindo avanço explícito para iniciar a nova pergunta após o clique. Clientes anteriores preservam resposta e avanço separados. A criação, os giros, respostas, escolhas/uso de cartas e avanços de rodada continuam autenticados e com revisão; não há cache de permissões. Cada operação também revalida os colaboradores selecionados, com até três leituras adicionais por operação no exemplo com organizador e três colegas, além de autenticação, diretório e fichas. Não há polling. Sessões antigas recebem atualização do banco de questões ao retomar, preservando pontuação e histórico. A primeira retomada dessas sessões pode carregar as fichas novamente pelo cache existente e gravar uma revisão do jogo.

## Quiz individual publicado em 17/12/2026

A publicação do quiz individual foi confirmada no registro de promoção de produção `e7d9e07d2`. A conferência das fichas em 17/12 após o cadastro da montagem de Limão confirmou etapas nos 14 sabores ativos. Os números abaixo registram o levantamento inicial.

## Decisões de Tiago (17/12/2026)

| Tema | Decisão |
| --- | --- |
| Escopo | Só a linha **Milkshake** (`productSimulationCategories/Rj8fwTZMWyTFB9OatpJk`, `type: line`, gravada em `productSimulations.lineId`). |
| Perguntas | Geradas automaticamente das fichas técnicas, sem banco de perguntas manual. |
| Acesso | Rota própria `/treinamento/quiz`, fora do menu do ERP. **Livre:** qualquer colaborador ativo e autenticado; não exige `canViewTechnicalSheets` nem permissão nova. |
| Resultado | Registrado por colaborador e somado em um placar geral. |
| Placar | **Completo para todos os autenticados** (nome, melhor nota, partidas e média). |
| Visual | Tema de jogo com a identidade do Coala: palco escuro `ds-dark`, cartão creme, rosa de ação, Baloo 2 nos títulos. |

## Percurso

1. `POST /api/treinamento/quiz/attempts` inicia ou **retoma** a tentativa aberta do colaborador. Escreve, por isso não é GET. Devolve só as perguntas e alternativas.
2. O colaborador responde na página; nada é corrigido no cliente.
3. `POST /api/treinamento/quiz/attempts/[attemptId]/submit` envia `{ answers: { q1: "a", ... } }`. O servidor corrige, grava a tentativa como `graded` e atualiza o placar **na mesma transação**. Só então devolve acertos e a explicação de cada pergunta.
4. `GET /api/treinamento/quiz/ranking` lista até 100 colaboradores por melhor nota.

Identidade vem sempre do token (`requireUser`); o corpo nunca informa UID, nome ou nota. Tentativa de outra pessoa responde 404, sem revelar que existe. Enviar duas vezes responde 409; tentativa com mais de 2 h responde 422. Durante "Visualizar como usuário" o envio é recusado (somente leitura central).

## Geração das perguntas

Código em `src/features/training-quiz/`. A geração é pura e determinística por semente.

| Tipo | Origem na ficha | Alternativas erradas |
| --- | --- | --- |
| `ingredient-which` | insumos de `productSimulationItems` | insumos que existem em outros milkshakes e não estão nesta ficha |
| `ingredient-quantity` | quantidade e unidade do item | mesma quantidade em outras fichas, mais múltiplos plausíveis |
| `step-next` | ordem de `ppo.assemblyInstructions` | outros passos da mesma ficha |
| `step-number` | número com unidade no texto do passo (g, ml, segundos, voltas, colher) | mesmo tipo de número em outras fichas, mais múltiplos plausíveis |

Um quiz tem até 10 perguntas, no máximo 2 por produto, sem pergunta repetida. A ficha só entra se tiver insumos ou etapas utilizáveis; insumo não resolvido ("Insumo não encontrado") e quantidade zero são descartados. Abaixo de 4 fichas utilizáveis o servidor responde `TRAINING_QUIZ_UNAVAILABLE` em vez de montar um quiz fraco.

### O que os dados reais permitem (leitura de 17/12/2026)

- 15 fichas na linha: **1 arquivada (Charge)** e **1 sem etapas (Limão)**, restando 13 utilizáveis, com 11 a 15 etapas cada.
- `qualityStandard` vazio em todas; `allergens` só no Ovomaltine; `portionWeight` 0 em quase todas. **Por isso não há perguntas de padrão de qualidade, alérgenos ou peso da porção.** Quando as fichas forem preenchidas, esses tipos podem ser acrescentados.
- Qualidade das perguntas depende do texto das etapas, que tem erros de digitação ("liberara", "cremososo"). A correção do texto é do cadastro da ficha, não do quiz.

## Dados e privacidade

| Coleção (banco principal) | Conteúdo | Acesso |
| --- | --- | --- |
| `trainingQuizAttempts` | `workspaceId`, `userRef {namespace:"main.users", id}`, `status`, datas, `seed`, `questions`, `answerKey` (gabarito), `answers`, nota | deny-all ao SDK; só Admin SDK pela API |
| `trainingQuizScores` | um documento por UID: nome exibido, melhor nota/percentual/data, tentativas, totais | deny-all ao SDK; só Admin SDK pela API |

- Titular é o colaborador (`main.users`, papel `subject`), registrado no inventário de pessoa como `training-quiz-attempt-subjects` e `training-quiz-score-subjects` (cobertura `live`, consulta exata por `userRef.id`, política `people`, escopo `record-workspace`).
- O quiz lê `productSimulations` com projeção (`name`, `isArchived`, `ppo.assemblyInstructions`), `productSimulationItems` (`simulationId`, `baseProductId`, `quantity`, `overrideUnit`) e `baseProducts` (`name`, `unit`). Autor e histórico de edição da ficha, que contêm nomes, não são lidos. Como `productSimulations` tem autor legado sem consulta exata, entrou no inventário como lacuna declarada `product-simulation-authors-gap` e `config/person-source-classification.json` ganhou `productSimulationItems` (não pessoal) e essa lacuna aprovada. A classificação aguarda decisão de Tiago (ver *Pendências*).
- `displayName` é cópia de exibição do nome de usuário no momento da partida; a identidade é o UID. Mudança posterior de nome só aparece na próxima partida.
- **LGPD:** o placar expõe nome e nota a todos os colaboradores autenticados, por decisão de Tiago. Não há exclusão automática; a retenção segue `source-policy` e **não há TTL definido**. Pendência de decisão: prazo de guarda das tentativas e se o desligamento remove o colaborador do placar.
- O gabarito fica na tentativa e nunca sai do servidor antes da correção.

## Custo (preflight)

| Operação | Leituras | Escritas |
| --- | --- | --- |
| Iniciar quiz (cache frio) | 1 consulta de tentativas abertas (≤5) + ~15 fichas + ~90 itens + ~60 insumos ≈ 170 | 1 (+1 por tentativa vencida marcada `expired`) |
| Iniciar quiz (cache de 5 min) | ≤5 | 1 |
| Retomar tentativa aberta | ≤5 | 0 |
| Enviar respostas | 1 (checagem de dono) + 2 na transação | 2 |
| Ver ranking (a tela busca ao enviar e ao abrir a aba Placar) | até 100 | 0 |

Não há `setInterval`, listener nem polling. O cache de fichas é por instância do servidor; várias instâncias repetem a carga fria.

**Estimativa mensal** (cenário: 100 colaboradores, 1 partida por dia, 30 dias = 3.000 partidas; 1 a 2 consultas de ranking por partida): ≈ 3.000 × (5 + 3 + 100 a 200) ≈ **320 mil a 630 mil leituras/mês**, mais ≈ 170 leituras por carga fria de fichas, e ≈ **9 mil escritas/mês** (3 por partida). Ordem de grandeza de custo: poucos centavos de dólar por mês. O ranking domina; se o grupo passar de 100 pessoas, passa a mostrar só o topo, e uma versão paginada ou em cache é a evolução natural.

## Segurança e permissões

- Três contratos `secureRoute` (`training.quiz.start-attempt`, `training.quiz.submit-attempt`, `training.quiz.ranking`), identidade `active-user`, entrada do submit com schema estrito (`q\d{1,2}` → `a`–`d`, máximo de 20 respostas) e IDs de tentativa validados antes da consulta.
- **Permissões:** nenhuma criada, reutilizada ou alterada; nenhum perfil precisa de ajuste. O acesso é "colaborador ativo", como decidido. Isso significa que o conteúdo da ficha (ingredientes, quantidades e passos) fica visível a qualquer colaborador por meio das perguntas e da revisão, o que antes exigia `canViewTechnicalSheets`. Decisão assumida por Tiago.
- O ranking enviado ao navegador **não carrega o UID** dos colegas: só nome, notas e a marca `isMe` do próprio colaborador.
- Fora de escopo e não coberto: limite de partidas por hora. O colaborador só tem uma tentativa aberta por vez (a página reutiliza a anterior), mas pode jogar em sequência para melhorar a nota; o placar usa a melhor nota por isso.

## Verificação

Executado em 17/12/2026, localmente, sem credenciais reais. A revisão foi feita pela sessão principal (Nemo); nenhum especialista do departamento foi acionado.

- `node --import tsx --test tests/unit/training-quiz.test.ts`: 21 testes de geração determinística, 4 alternativas distintas com a correta presente, ausência de gabarito no DTO, correção (ausente, desconhecida e chave herdada de `Object.prototype`), agregado e desempate do ranking, ranking público sem UID e decisão de teclas (`quiz-keys.ts`).
- **Fichas reais:** o quiz foi gerado com as 13 fichas ativas da linha lidas de produção (somente leitura, via consulta MCP) e inspecionado: 300 sementes × 10 perguntas = 3.000 perguntas, 4 tipos equilibrados, 0 violações das regras abaixo. Isto revelou e corrigiu: quantidade de itens em `un` ("0,5 un de tampa"), resposta certa de "qual insumo faz parte" sempre genérica (guardanapo, tampa), número repetido no passo que entregava a lacuna, lacuna dentro de fração (`1⁄2`), zero à esquerda (`03 volta`), nomes em CAIXA ALTA e o mesmo insumo perguntado várias vezes no mesmo quiz. Cada regra virou teste permanente.
- `tests/integration/training-quiz.test.mjs` no emulador do Firestore (projeto `demo-`), 6 testes: leitura com projeção só de fichas ativas da linha, retomada da tentativa aberta, correção com nota e placar na mesma transação, reenvio (409), tentativa alheia (404, sem pontuar), expiração (marca `expired` e continua expirada), melhor nota preservada e ranking filtrado por workspace. Entrou no comando padrão de `npm run test:integration`.
- `npm run test:security:rules` (22 testes): `trainingQuizAttempts` e `trainingQuizScores` negam leitura, escrita e exclusão ao SDK, inclusive a administrador.
- `npm run typecheck`, `npm run check:security-contracts` (0 violações), ESLint nos arquivos novos, `check-person-source-registration.mjs --base origin/main`, geradores de inventário com `--check` e `check-engineering-docs.py`.
- **Contraste:** 20 pares calculados com os tokens reais e registrados em [Tokens](../../design/tokens.md#contraste-verificado). Um reprovou (branco a 85% sobre `accent`, 3,79:1) e foi trocado por branco pleno.

**Não verificado:** as rotas HTTP ponta a ponta com token real (os testes chamam o serviço, não o `secureRoute`); a aparência e a interação da tela no navegador (sem autorização de navegador nesta tarefa; só typecheck e lint cobrem `quiz-game.tsx`); consulta do ranking contra o índice composto em produção (o emulador não exige índices).

## Publicação (ordem obrigatória, não executada)

1. Publicar **`firestore.rules` e `firestore.indexes.json`** e esperar o índice `trainingQuizScores (workspaceId, bestPercent desc)` ficar **pronto**. Sem ele o ranking falha em produção com `FAILED_PRECONDITION`, e o emulador não acusa isso.
2. Só depois, promover o código (PR em `main`, depois PR de promoção para `production`).
3. Nenhum perfil precisa de ajuste. Sem migração.

Commit, push e publicação exigem autorização própria e não foram feitos.

## Pendências

- **Decisão de privacidade:** classificar `productSimulationItems` como não pessoal e registrar `product-simulation-authors-gap` como lacuna legada aprovada (autor e editores das fichas, sem consulta exata por UID).
- **LGPD:** prazo de guarda das tentativas e do placar, e se o desligamento remove o colaborador do placar.
- Validar a aparência no navegador com um colaborador real (dispositivo de quiosque).
- Texto das etapas das fichas tem erros de digitação que aparecem no quiz ("liberara", "cremososo", "Adicione1"): correção é no cadastro da ficha.

## Arquivos

`src/features/training-quiz/{quiz-generator,quiz-scoreboard,quiz-keys}.ts`, `quiz-sheets.server.ts`, `quiz-attempts.server.ts`, `quiz-route-support.server.ts`, `quiz-game.tsx`; `src/app/treinamento/quiz/`; `src/app/api/treinamento/quiz/`; `firestore.rules`, `firestore.indexes.json`, `src/features/privacy/person-inventory.ts`.

## Roleta circular e qualidade do desafio

O componente `arena-wheel-view.tsx` mostra setores, pinos e seletor, usando a trajetória de `arena-wheel.ts` por três segundos. As interseções dos pinos geram o pulso visual do seletor e o som mecânico em `arena-sound.ts`. A preferência de movimento reduzido e o controle de áudio continuam disponíveis.

Encontre o erro usa quatro instruções com medidas e enunciado neutro, evitando destacar a única alternativa com quantidade. Só uma instrução diverge da ficha. Quando faltam quatro etapas com medidas, o desafio usa quatro sequências de duas etapas, com uma única inversão. A pergunta e alternativas usam o painel central com tipografia maior e cartões responsivos.

## Ajuste de fluidez e revisão de perguntas em 17/12/2026

A roleta fica visível em cada vez e toda a roda é um botão acessível. O clique inicia movimento e seletor imediatamente, junto da chamada autenticada. A animação absorve o tempo da API dentro dos três segundos combinados; se a resposta chegar depois, o giro continua até conhecer o setor verdadeiro. A saída com brilho dura 160 ms. Movimento reduzido preserva o resultado sem rotação; som mantém controle independente na tela.

A fonte continua sendo exclusivamente a linha Milkshake, excluindo arquivados. Mix e Supermix permanecem fora por orientação do usuário; nenhuma lista técnica paralela foi criada. O banco é gerado uma vez por sessão, usando o cache existente das fichas. Até 80 desafios rápidos, 60 de erro e 80 de ordem são balanceados por produto e deduplicados pelo fato perguntado; embaralhar opções ou converter uma pergunta em verdadeiro/falso não multiplica a contagem. O sorteio usa itens não usados antes de reciclar um formato esgotado. Com as 14 fichas verificadas, foram obtidos 80 rápidos, 60 de erro e 80 de ordem. Isso cobre a distribuição normal de vinte jogadores, suas cartas e um duelo, considerando uma carta por pessoa. Fichas futuras podem reduzir a oferta; o limite não garante variedade com cadastro insuficiente.

Foi removido o modelo “Qual sabor leva [ingrediente]”, e perguntas de ingrediente cujo nome já aparece no sabor são descartadas. Todos os enunciados identificam milkshake. A medida escrita no nome do produto também impede a lacuna numérica e a alteração dessa mesma medida no desafio de erro; sequências sem repetição ampliam a oferta quando restam poucas medidas. Próximo passo só usa uma etapa de texto único para evitar sucessores ambíguos. Na auditoria de 100 lotes/sementes com as fichas atuais, 23.000 perguntas respeitaram fonte, contexto, alternativas distintas e resposta; maior banco: 152.714 bytes. A auditoria confere fidelidade ao cadastro, sem certificar a prática de preparo fora das fichas.

## Guia da arena e histórico de partidas

O guia abre na página inicial e na barra da arena. Ao escolher Tire 2 pontos, o jogador indica o adversário antes de voltar à roleta. A transação aplica o desconto e consome a carta. O giro seguinte abre o desafio para a mesma pessoa. O ranking da partida aparece após as respostas e as cartas que alteram pontos. No empate na liderança, os finalistas respondem um Monte o copo por rodada. Se todos errarem ou todos acertarem, o grupo segue para outro giro. Com resultados diferentes, seguem apenas os acertos até restar um vencedor.

O placar lê resultados de partidas concluídas da conta que as organizou. A consulta usa a coleção existente, filtra organizador, workspace e status e retorna páginas de até 12 resultados. A autorização dos participantes é conferida novamente. A data vem do horário de criação do documento; a janela de retomada segue em duas horas, e o histórico consulta resultados retidos pela política da fonte.

Na seleção de jogadores, o lobby usa o diretório autorizado para exibir a foto e o primeiro e último nome, com iniciais de reserva. As fotos vêm do cadastro já carregado e ficam na seleção local. A carta na mão abre instruções e opções de uso antes de ser consumida. Ajuda do público exige escolher outro jogador da partida.

Cancelar partida aparece na arena e no cartão de retomada da tela inicial. Após a confirmação, o POST de sessões verifica organizador, workspace, validade e revisão na transação, e marca `cancelledAt` na sessão aberta. A sessão cancelada fica indisponível para novas jogadas ou retomada. A operação repetida confirma o cancelamento existente. Resultados concluídos mantêm seu estado.

Os três desafios ficam disponíveis em todos os giros, inclusive na Rodada de Ouro, no desempate e no giro após uma carta. A Rodada de Ouro dobra o valor do formato sorteado. A roleta destaca o setor e mostra o nome do resultado acima da roda por 2 segundos após o giro. A saída dura 160 ms e então o desafio abre.
