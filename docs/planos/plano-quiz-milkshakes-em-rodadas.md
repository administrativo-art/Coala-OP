# Quiz de milkshakes em rodadas

> **Situação em 22/12/2026: Finalizado.** Publicado. Tempo de resposta é avaliação opcional.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

Planejamento consolidado em 17/12/2026.

## Ponto de partida

O [quiz de treinamento](https://op.coalashakes.com/treinamento/quiz) registra tentativas individuais e tem placar geral. Ele gera perguntas a partir das fichas técnicas. A [documentação do fluxo atual](../engineering/flows/training-quiz.md) descreve a origem dos dados e a correção das respostas.

O cadastro de produção tem 14 milkshakes ativos com etapas de montagem. A ficha de Limão 300 ml foi completada e conferida em 17/12/2026. Fichas arquivadas ficam fora do sorteio.

## Como funciona a sessão

1. **Criar sessão.** O organizador busca e seleciona um ou mais colaboradores cadastrados. Também pode adicionar um convidado pelo nome e ajustar a ordem inicial da fila. Cada participante cadastrado fica vinculado ao próprio registro no Coala One. O organizador e os jogadores usam a mesma máquina.
2. **Chamar o jogador.** A tela mostra a rodada e o nome de quem vai jogar, por exemplo, “Rodada 2 de 5 · Vez de Bruno”. Cada jogador responde a uma pergunta por rodada.
3. **Girar a roleta.** Na vez do jogador, uma roleta circular com setores coloridos, pinos e seletor fixo sorteia os desafios e a opção **Carta surpresa**, quando disponível, e desacelera até parar no resultado sorteado. Cada giro dura **3 segundos**. Se cair em um desafio, a pergunta abre automaticamente e o cronômetro, se houver, começa quando ela aparece. Se cair em Carta surpresa, o jogador escolhe a carta e volta à roleta para sortear o desafio da vez.
4. **Responder e passar a vez.** O jogo registra a resposta e chama o próximo jogador. Ao completar a fila, inicia a rodada seguinte com o próximo jogador da ordem inicial. Com Ana, Bruno e Carla, a primeira rodada começa com Ana, a segunda com Bruno e a terceira com Carla. São cinco rodadas, com cinco perguntas por pessoa.
5. **Fechar o placar.** Os acertos valem pontos conforme o desafio. Com as cartas, a proposta é mostrar o placar parcial ao fim de cada rodada e revelar o gabarito no encerramento. Uma sessão com uma pessoa apresenta o resultado e a revisão ao término de suas cinco perguntas.

## O que a roleta sorteia

| Formato | Pontos por acerto | Rodada de Ouro | Exemplo |
| --- | --- | --- | --- |
| Pergunta rápida | 1 | 2 | Qual é o tempo de batimento do Milkshake de Limão? |
| Encontre o erro | 2 | 4 | Um colega colocou todas as raspas de limão antes de bater. O que ele deve corrigir? |
| Monte o copo | 3 | 6 | Coloque as etapas do Limão em ordem, da adição do suco à finalização com as raspas. |

Os três formatos participam de cada giro, inclusive na Rodada de Ouro e no desempate. Um tipo pode voltar a sair, e a seleção de perguntas prioriza as que ainda não apareceram. O acerto vale o dobro na quinta rodada. No desempate, o acerto decide a disputa sem alterar o saldo das cinco rodadas. Ao parar, a roleta destaca o setor e mostra o nome do desafio acima da roda por 2 segundos antes da transição para a pergunta.

## Cartas de efeito

Na tela, **Carta surpresa** aparece intercalada com os desafios para o jogador que ainda pode tirar sua carta. A proposta é sortear para cada pessoa, entre a segunda e a quarta rodada, a vez em que a roleta vai parar nessa opção. Assim, todos tiram uma carta em um momento aleatório da partida.

1. Quando a roleta para em **Carta surpresa**, o jogo revela duas cartas aleatórias diferentes.
2. O jogador escolhe uma. A outra volta ao baralho.
3. O jogador faz um novo giro de 3 segundos na mesma vez, entre os formatos de desafio que ainda lhe faltam. O giro leva à pergunta, e a compra da carta fica fora da contagem das cinco perguntas.

Cada carta pode ser usada uma vez, na vez do jogador e antes de enviar a resposta. As cartas do modo solo atuam sobre o próprio desafio.

| Carta | Efeito proposto |
| --- | --- |
| Tire 2 pontos | Escolha outro jogador. Ele perde até 2 pontos e o placar dele fica no mínimo em zero. |
| Gire de novo | Faça outro giro e troque o desafio atual. O formato descartado volta para os que faltam. Quando só houver um formato disponível, troque a pergunta dentro dele. |
| Vale +2 | Ative antes de responder. Se acertar o desafio, some 2 pontos ao valor que já aparece na pergunta. |
| Roubo | Transfira até 2 pontos de outro jogador para você. |
| Dobro ou nada | Dobre o valor da questão em caso de acerto ou perca 1 ponto se errar, com saldo mínimo de zero. |
| Troca de desafio | Escolha outro formato que ainda falte antes da Rodada de Ouro. |
| Congelamento | Bloqueie a carta de um adversário durante a próxima vez dele. |
| Ajuda do público | Escolha outra pessoa da partida para conversar sobre a resposta antes de confirmar. |
| Sorte grande | Receba 2 pontos imediatamente. |
| Pista | Na pergunta rápida, elimine uma alternativa errada. No Monte o copo, revele a primeira etapa da sequência. No Encontre o erro, elimine uma alternativa incorreta. |
| Segunda chance | Ative antes de responder. Se errar, ganhe outra pergunta do mesmo formato e valor para disputar os pontos daquela vez. |

O jogo registra o efeito da carta com o turno. Os giros e tentativas extras ocupam a mesma vez, mantendo cinco rodadas. O duelo de desempate é disputado entre os empatados com as mesmas condições de pontuação.

## Desempate e revanche

- **Duelo de desempate.** Os empatados na liderança giram e respondem uma vez por rodada. Se todos acertarem ou todos errarem, os mesmos jogadores giram novamente. Se apenas parte deles acertar, só quem acertou continua. O duelo termina quando uma única pessoa acerta na rodada.
- **Revanche dos erros.** Depois do resultado, cada pessoa pode refazer as próprias questões erradas e conferir a explicação da ficha. A pontuação final é preservada.

## Apresentação, som e aprendizado

Em 17/12/2026, o jogo recebeu uma abertura com quatro fotos do acervo Coala e desafios rápidos de identificação do sabor, memória com imagem, verdadeiro ou falso, intruso e medidas. As perguntas usam fichas ativas.

A roleta circular gira por 3 segundos. O seletor bate nos pinos com som mecânico sincronizado, desacelera, o resultado brilha e sai de cena. Sons diferentes acompanham a passagem da vez, abertura da pergunta, escolha da carta, resposta certa ou errada, placar, Rodada de Ouro e vitória. O botão de som no topo silencia os efeitos imediatamente e guarda a preferência no navegador. A opção de movimento reduzido do dispositivo simplifica as animações.

O placar mostra as mudanças de posição e as cartas usadas. O relatório final exibe o aproveitamento por pessoa e sabor, com uma opção de iniciar nova sessão priorizando os sabores com erros. O desempenho considera as respostas técnicas, inclusive as tentativas extras, e exclui o duelo. As cartas afetam o placar da sessão. O quiz individual tem classificação própria.

A primeira versão local admite de 1 a 20 jogadores, permite retomar a sessão por duas horas e dá tempo livre para responder. O uso de um limite de resposta fica para avaliação em partida de teste.

## Ordem de implementação

1. Criar a seleção dos participantes e a sessão com avanço de turno e rodada. Identificar o jogador pelo registro de origem ou pela identidade de convidado da sessão. Validar no servidor a vez atual e o registro da resposta, inclusive após recarregar a página ou clicar duas vezes.
2. Gerar os três formatos a partir das fichas ativas, distribuir cinco desafios por participante e conectar o sorteio à roleta circular de 3 segundos. Manter o gabarito no servidor até o encerramento.
3. Entregar a pontuação por dificuldade e o placar da sessão. Implementar as cartas e seus efeitos no servidor, com consumo único. Fechar com duelo de desempate e revanche. Aplicar as regras de visibilidade do cadastro de colaboradores e dos resultados.
4. Testar em ambiente local com uma pessoa e com várias na mesma máquina. Conferir rotação, distribuição dos formatos, tempo do giro, avanço por rodada, pontuação e cartas, empate, revanche, recuperação após recarga e exclusão de fichas arquivadas.

## Ajustes após a primeira publicação

Em 17/12/2026, o operador identificou que o enunciado de Encontre o erro indicava a categoria da resposta e que apenas uma alternativa continha quantidade. O desafio agora usa uma pergunta neutra e quatro instruções com medidas, com uma única instrução alterada. Fichas com poucas medidas oferecem quatro sequências comparáveis, com uma inversão de etapas para identificar.

A roleta circular substitui o carretel. A trajetória do disco, as batidas do seletor e o som usam os mesmos tempos. A tela inicial mostra a sessão aberta com rodada, participante da vez e retomada direta. O identificador da sessão fica no navegador por operador e o servidor verifica seu acesso e validade antes de retornar o jogo.

O painel de desafio centraliza o enunciado e alternativas maiores em cartões, com duas colunas no computador e uma no celular. Ao retomar uma sessão da versão anterior, o servidor atualiza as questões restantes e preserva os pontos e as respostas já registradas.

## Ajuste autorizado: fluidez e perguntas

- Somente milkshakes ativos. Mix/Supermix e uma lista separada foram retirados do escopo pelo usuário.
- Roleta circular sempre visível e clicável no início da vez; giro começa em paralelo ao servidor, por três segundos, com seletor e som sincronizados e saída curta com brilho.
- Correção e preparação da continuação na mesma transação para que Continuar abra a etapa localmente. Segunda chance mantém avanço explícito. Estado, gabarito e autorização permanecem no servidor.
- Remover perguntas cujo nome do sabor entrega o ingrediente; explicitar milkshake em todos os enunciados e conferir alternativas/gabaritos contra a ficha.
- Banco balanceado por sabor, com deduplicação por conteúdo e capacidade dirigida ao limite de vinte jogadores, sem contar embaralhamento como pergunta nova.
