# Design do aplicativo Coala Go

Padrões visuais e de comportamento do aplicativo Android nativo (`apps/coala-one-android`, pacote `coalaone.go`, Kotlin + Jetpack Compose, Android 8/API 26 em diante). Os demais arquivos desta pasta tratam do sistema web; **este é o único que vale para o aplicativo**.

O aplicativo não usa os tokens `--ds-*` nem os componentes React do web. Ele tem paleta, tipografia e componentes próprios, derivados do protótipo `Coala One App - Prototipo`. Onde o protótipo e o sistema real divergem, valem os limites e estados reais (ver [README do app](../../apps/coala-one-android/README.md)).

## Como ler este guia

Cada trecho traz uma destas três marcas:

- **Decidido** — é regra. Alguém decidiu, código novo segue, e há um teste ou um componente único que impede a regra de se perder.
- **Como está hoje** — é só o retrato do código em 2026-10-14 (base 0.3.8). Ninguém decidiu que deve ser assim; está aqui para você saber o que existe e manter a consistência. Se quiser que vire regra, é uma decisão a tomar.
- **Fora do padrão** — trecho do código que contraria uma regra decidida ou o resto do app. Não copie; corrija quando mexer ali.

Nenhuma tela foi conferida em emulador ou aparelho neste levantamento. Medidas, cores e tempos foram lidos do código.

## Onde fica cada coisa

| Assunto | Arquivo (`app/src/main/java/com/coalaone/go/`) |
| --- | --- |
| Paleta, fontes, tipografia, marca animada | `ui/Theme.kt` |
| Preferência de movimento, aurora, barra de progresso, ícones dos módulos | `ui/Motion.kt` |
| Página, barra superior, botões, campos, seletores, listas, cartões | `ui/Components.kt` |
| Avatares e iniciais | `ui/HomeTiles.kt` |
| "Para fazer", atalhos e Menu flutuante do início | `ui/HomeDashboard.kt` |
| Navegação, início e perfil | `MainActivity.kt` |
| Entrada, bloqueio e redefinição de senha | `ui/AuthScreens.kt` |
| Escala, Metas e Signage | `ui/ModuleScreens.kt` |
| Compra local | `ui/PurchaseScreens.kt` |
| Contagem e recebimento | `ui/StockScreens.kt` |
| Recorte da foto de perfil | `ui/PhotoCropDialog.kt` |
| Leitor de QR do Signage | `ui/QrScanner.kt` |
| Câmera e escolha de arquivo | `ui/Capture.kt` |

## Princípios

**Decidido em 12/12/2026 — revisão de nota de compra local:** durante o envio, a ação existente mostra “Lendo nota”. A revisão mostra separadamente leitura concluída, parcial, sem dados ou falha, com campos a conferir. Data e valor ausentes ficam vazios; valor em edição usa BRL/pt-BR, preserva a digitação de centenas/milhares e a limpeza do campo. A nota anexada pode ser visualizada, inclusive páginas de PDF. Uma nova leitura não substitui correções locais; o rascunho cifrado acompanha o mesmo envio e o CNPJ completo do estabelecimento, sem vínculo fiscal por nome/raiz. Consulta de cadastro negada não equivale a CNPJ ausente e não bloqueia preenchimento manual.

**Decidido em 27/10/2026 — ponto offline transparente:** preparação e renovação são automáticas, sem tela de autorização/atestação nem status técnico de prontidão. A ação principal permanece **Registrar ponto** com e sem internet. A fonte local é rotulada **Horário do registro**, e a confirmação local informa que o ponto foi salvo no aparelho e será enviado automaticamente. Comprovante e confirmação oficial aparecem somente depois do envio confirmado. O selo de ensaio permanece explícito. Quando a unidade escalada não está liberada no vínculo, mostrar unidade da escala e unidade de registro separadamente; o seletor oferece somente unidades já liberadas. A tela não altera o vínculo.

**Decidido em 30/10/2026 — permissão de localização preparada uma vez:** na primeira abertura de **Ponto** após a atualização, o Coala Go solicita a permissão de localização em primeiro plano. A concessão permanece no aplicativo, independentemente do turno, mas nenhuma leitura acontece fora da confirmação de uma batida cujo turno e unidade estejam configurados para coleta. Negar não bloqueia o ponto e a caixa do sistema não reaparece automaticamente a cada abertura; a ação contextual continua disponível quando necessário. O app nunca pede localização em segundo plano para a coleta pontual.

**Decidido em 31/10/2026 — vínculo do aparelho empresarial:** o cartão e o botão público foram removidos do Perfil. A instalação usada pela Heucilene é vinculada automaticamente ao entrar no app autenticada, com restrição de UID no servidor; outra conta não pode solicitar vínculo. Um aparelho ativo diferente impede troca automática e exige revisão administrativa. Suspensão, rejeição, revogação ou substituição também não são revertidas automaticamente. Se a classificação exigir revisão, o Perfil mostra apenas uma orientação, sem botão. O rastreio pertence à pessoa autenticada e à política copiada para a jornada; não depende dessa classificação. Em “Visualizar como”, a Home e a tela de Ponto ocultam a ação de bater ponto; a guarda local também bloqueia uma tentativa sem rede.

1. **Decidido — a barra escura mostra dados, não gestos.** A barra do início traz marca, saudação, função e avatar, e nada mais: sem alça, sem deslize, sem resumo que abre. Para quem registra ponto, a hora oficial, o turno e as batidas do dia ficam num cartão imediatamente abaixo; desde 27/10/2026 (decisão do programador) o botão do cartão abre a confirmação da batida numa folha na própria tela inicial (`PunchSheet`), sem entrar em **Ponto**. Protegido por `coala-go-ui-contract.test.ts` (proíbe `TodayHeader`, `draggable` e "Deslize para").
2. **Decidido — toda seta de lista ou de seção que abre é a seta desenhada `DropdownChevron`.** Nunca um caractere (`⌄`, `⌃`, `▾`, `▼`). Detalhes em [Seta de dropdown](#seta-de-dropdown).
3. **Decidido — a Escala abre em "Todas as unidades".** Detalhes em [Comportamento de abertura das telas](#comportamento-de-abertura-das-telas).
4. **Decidido — "Todas as unidades" vem de `Rules.unitChoices`**, nunca de uma entrada montada à mão, e só existe quando a pessoa tem mais de uma unidade.
5. **Decidido — movimento é enfeite, nunca informação.** Toda animação respeita a preferência do sistema e nenhuma simula resposta do servidor. Detalhes em [Movimento](#movimento).
6. **Como está hoje — ícones são desenhados em código** (`Canvas`), sem imagens, sem biblioteca de ícones e sem rede.
7. **Como está hoje — uma ação principal por rodapé;** mensagens de erro e aviso ficam junto das ações, no rodapé, e não em diálogos.
8. **Como está hoje — nomes de pessoas aparecem como primeiro e último nome** (`personDisplayName`) nos espaços compactos.

## Cores

Fonte: objeto `Tokens` em `ui/Theme.kt`. **Decidido (23/10/2026):** o tema é claro das 06h às 17h59 e escuro das 18h às 05h59, pelo horário civil local do aparelho. A regra é somente visual, é reavaliada a cada virada de minuto e não autoriza, bloqueia nem data uma batida; a Hora Legal do cartão e o servidor continuam sendo a referência do ponto. Não há chave manual no app.

**Como está hoje — fixas nos dois temas** (a barra escura e a marca não mudam):

| Token | Cor | Uso |
| --- | --- | --- |
| `dark` | `#15151C` | Barra superior, fundo da entrada, aviso do rodapé, véu de "Aguarde…" |
| `accent` | `#D13670` | Cor primária: botão principal, seleção, progresso |
| `pink` | `#F08BB1` | Destaques sobre o escuro: "Trocar unidade", etapa ativa, rótulos em caixa alta |
| `indigo` | `#5B5BD6` | Cor secundária: ícones de Escala, Signage e Contagem, fim de degradês |
| `onDark` | `#F3F2EE` | Texto principal sobre o escuro |
| `onDark2` | `#C8C7D0` | Texto de apoio sobre o escuro; traço dos botões da barra |
| `onDark3` | `#A9A8B3` | Subtítulo sobre o escuro |
| `onDark4` | `#8E8D99` | Rótulo pequeno em caixa alta sobre o escuro ("UNIDADE", sobretítulo) |
| `track` | `#34343F` | Trilho de barra de progresso sobre o escuro |

Bordas sobre o escuro usam sempre `onDark` com 14% de opacidade (botões da barra, seletor de unidade, botão secundário escuro).

**Como está hoje — variam com o tema** (claro → escuro):

| Token | Claro | Escuro | Uso |
| --- | --- | --- | --- |
| `page` | `#F0EEE9` | `#0C0C10` | Fundo da página |
| `surface` | `#FFFFFF` | `#1C1C24` | Cartões, linhas, folha de seleção |
| `raised` | `#FFFFFF` | `#34343F` | Superfície elevada |
| `soft` | `#FAF9F6` | `#24242E` | Fundo de campo, quadro de ícone, caixa de número |
| `greyBg` | `#ECEAE5` | `#24242E` | Faixa neutra, marcador não atingido |
| `segment` | `#E6E3DC` | `#1C1C24` | Fundo de controle segmentado |
| `ink` | `#1A1B1F` | `#F3F2EE` | Texto principal |
| `muted` | `#5F646C` | `#A9A8B3` | Texto de apoio, setas neutras |
| `faint` | `#6E737A` | `#8E8D99` | Texto apagado ("folga", "—", seta de seção fechada) |
| `border` | `#E3DFD6` | `#2E2E3A` | Borda de cartão e divisórias |
| `fieldBorder` | `#DCD9D1` | `#3F3F4D` | Borda de campo e de botão secundário |
| `accentSoft` | `#FBE7EF` | `#3A1826` | Fundo de seleção e de selo rosa |
| `wine` | `#A6325B` | `#F08BB1` | Texto de ação/ênfase sobre claro ("Hoje", "VOCÊ", nome da unidade no agrupamento) |
| `danger` / `dangerBg` | `#BE123C` / `#FFE4E8` | `#FF8FA3` / `#3B1620` | Erro |
| `problemBg` | `#FFF5F6` | `#2E161B` | Fundo de item com problema |
| `ok` / `okBg` / `okBorder` / `okInk` | `#147337` / `#E8F5EE` / `#BFE3CC` / `#14532D` | `#7EE2A8` / `#12301F` / `#1F5236` / `#B7F0CD` | Sucesso, meta batida |
| `warning` / `warningBg` | `#C2410C` / `#FFF1E6` | `#FDBA74` / `#3A2413` | Sem conexão, simulação, "Em curso" |
| `info` / `infoBg` | `#1D4ED8` / `#EEF3FE` | `#93B4FF` / `#17223F` | Selos informativos dos cartões |
| `amberBg` / `amberInk` / `amberBorder` | `#FFF7E6` / `#6B4500` / `#F5D9A3` | `#33280F` / `#F5D9A3` / `#5C4718` | Aviso âmbar |
| `changedBg` | `#FFF8FA` | `#2A1820` | Linha alterada pela pessoa |
| `pillFill` / `pillInk` / `pillAccent` | `#15151C` / `#FFFFFF` / `#F08BB1` | `#F3F2EE` / `#15151C` / `#D13670` | Pílula e dia selecionados: escuro no claro, claro no escuro |

**Como está hoje, a manter:** cor entra por `Tokens`. Não escreva hex em tela nova.

**Fora do padrão — hex solto hoje no código:** `#7EE2A8` e `#FDBA74` (selos "No ritmo"/"Atrás do ritmo" e níveis atingidos no cabeçalho de Metas — são os valores escuros de `ok` e `warning`, usados direto porque a barra é sempre escura); `#B9B8C2` (dia sem meta no gráfico e no marcador); `#93B4FF` (terceira cor do degradê da marca); `Color.White` (marcas de nível na barra de metas e o papel do ícone de compra); e os cinco tons de reserva de `PersonBadge`. Ao tocar nesses trechos, crie o token em vez de repetir o hex.

## Tipografia

**Como está hoje.** Duas fontes embarcadas em `res/font`, com licenças SIL OFL em `assets/font-licenses`:

- **Inter Tight** (`InterfaceFont`, variável, pesos 400–900): toda a interface.
- **JetBrains Mono** (`CodeFont`, peso 500): só endereços e códigos (o endereço do Signage).

| Estilo | Peso | Tamanho / linha | Uso |
| --- | --- | --- | --- |
| `headlineLarge` | 800 | 28 / 36 sp | Marca; números grandes de Metas (ajustado para 32 sp, peso 900) |
| `titleLarge` | 800 | 22 / 28 sp | Título da barra (19 / 23 sp quando há ação à direita); saudação (24 / 30 sp) |
| `titleMedium` | 700 | 15 / 21 sp | Título de cartão, de linha e de seção |
| `bodyLarge` | 400 | 15 / 22 sp | Valor em seletor |
| `bodyMedium` | 400 | 14 / 20 sp | Texto corrido |
| `bodySmall` | 400 | 12 / 17 sp | Apoio, subtítulo, dicas |
| `labelLarge` | 800 | 14 sp | Rótulo de botão; ações em texto (13 sp) |
| `labelSmall` | 700 | 11 sp, espaçamento 1 sp | Rótulo em caixa alta |

Padrões recorrentes:

- **Rótulo em caixa alta sobre o escuro:** `labelSmall` a 10 sp, espaçamento 1,2 sp (1,4 sp no sobretítulo da barra), cor `onDark4` — ou `pink` com peso 900 quando nomeia o indicador ("FATURAMENTO · 3 UNIDADES").
- **Selo "VOCÊ":** 9 sp, peso 800, espaçamento 0,5 sp, cor `wine`.
- **Texto longo corta com reticências** em uma linha (título de linha: até duas).
- A interface precisa continuar legível com fonte ampliada do sistema; `DesignMotionTest` cobre esse caso.

## Formas, medidas e espaçamento

**Como está hoje.**

| Elemento | Raio |
| --- | --- |
| Barra escura (só cantos de baixo) | 28 dp |
| Cartão de atalho do início | 20 dp |
| `CardBlock`, `ListRow`, estado vazio, passo do guia | 18 dp |
| Blocos de Escala e Metas, seção da revisão, opção de orientação | 16 dp |
| Seletor de unidade, botão principal, quadro de ícone, caixa de número | 14 dp |
| Botão secundário | 13 dp |
| Campo, seletor, botão da barra, foto de produto, passo − / + | 12 dp |
| Ação em texto da barra, navegação de semana/mês | 10 dp |
| Selo, pílula | 50% (cápsula) |

- **Margens:** 20 dp nas laterais da barra e do conteúdo; 16 dp no rodapé; 24 dp na entrada.
- **Largura máxima do conteúdo:** 600 dp, centralizado (480 dp na entrada). Em tablet o conteúdo não estica.
- **Espaço entre blocos:** 10 dp no corpo da página; 8 dp dentro do rodapé; 10–12 dp dentro de cartões.
- **Área de toque mínima:** 44 dp (botões da barra, navegação de semana) e 48 dp (botões, caixas de marcar, olho da senha, passos − / +). Um desenho menor fica dentro de uma área de toque maior — o quadrado de 38 dp da barra fica numa área de 44 dp.
- **Bordas:** 1 dp; 2 dp quando o item está selecionado ou aberto.
- **Sombra:** os cartões de atalho do início são planos com borda; só o menu flutuante tem sombra (8 dp), porque fica sobre o conteúdo.

## Ícones

**Como está hoje — todo ícone é desenhado em `Canvas`,** com traço de ponta arredondada. Não há biblioteca de ícones nem imagem, exceto o ícone do aplicativo.

### Ícone do aplicativo

`res/drawable/coala_icon.png` e, a partir da API 26, ícone adaptativo (`drawable-v26/coala_icon.xml`): fundo preto com `coala_foreground.png` à frente.

### Ícones dos módulos (`ModuleIcon`, `ui/Motion.kt`)

Desenhados numa grade de 44 × 44, traço de 2, e escalados para 25 dp nos atalhos do início e 32 dp no Menu. Cada um tem um movimento próprio em laço:

| Módulo | Desenho | Movimento | Ciclo |
| --- | --- | --- | --- |
| Compra local (`purchase`) | Nota branca com contorno `accent` e três linhas; selo verde de conferido | A nota sobe e desce até 2 px (ciclo de 3,2 s); uma linha `pink` varre a nota como um leitor; o selo sobe, fica e some | 2,4 s |
| Recebimento (`receive`) | Caminhão: baú `accentSoft` com contorno `accent`, cabine e duas rodas `dark` | Entra pela esquerda, para no centro e sai pela direita | 3,6 s |
| Metas (`goals`) | Três barras: `pink`, `accent`, `indigo` | As barras crescem e encolhem em sequência, com pequeno atraso entre elas | 2,4 s |
| Escala (`schedule`) | Calendário `indigo` com duas argolas e um ponto `accent` | O ponto salta entre três posições, como dias diferentes | 3,0 s |
| Signage (`signage`) | Monitor `indigo` com pé | Parado | — |
| Biometria (`biometric`) | Impressão digital em arcos `pink` | Pulsa (±15%) e solta um anel que cresce e some | 2,4 s |
| Contagem (demais) | Caixa em perspectiva `indigo` | Flutua 3 px para cima e para baixo | 2,6 s |

Com animações desligadas, cada ícone fica no quadro de descanso (selo visível, caminhão no centro, barras cheias).

### Ícones de interface

| Ícone | Onde | Desenho |
| --- | --- | --- |
| Voltar | Barra (`TopBar`) | Seta para a esquerda, três traços de 1,8 dp, num quadrado de 38 dp com borda |
| Atualizar | Barra | Arco de 300° com ponta de seta, traço de 1,8 dp |
| Seta de dropdown | Seletores, seções que abrem | Ver [Seta de dropdown](#seta-de-dropdown) |
| Seta de linha | `ListRow` | Seta para a direita, 14 dp, traço de 2 dp, cor `muted` — indica "abre outra tela" |
| Relógio | Horário do turno na Escala (`ClockGlyph`) | Círculo com dois ponteiros, 14 dp, traço de 1,4 dp, cor `muted` |
| Olho | Campo de senha (`EyeToggle`) | Olho `pink`; riscado quando a senha está visível. Rótulo "Mostrar senha" / "Ocultar senha" |
| Foto ausente | `ProductPhoto` | Moldura com sol e montanha em `fieldBorder`, mostrada enquanto não há imagem |
| Monitor | Orientação no Signage (`OrientationPicker`) | Painel na proporção real (16:9 ou 9:16) com pé; `accent` quando escolhido |

Todo ícone clicável sem texto tem rótulo de acessibilidade (`contentDescription` ou `onClickLabel`).

**Fora do padrão — caracteres usados como ícone.** Ainda são texto, e por isso mudam de peso e altura conforme a fonte do aparelho: `‹` `›` (semana/mês anterior e seguinte), `›` em "Anexar nota ›" e "Trocar monitor ›", `✎` (lápis do avatar), `✓` (nível e faixa atingidos), `−` `+` (quantidade), `→` (de/para em contagem e recebimento). Não crie outros; ao tocar nesses trechos, prefira desenhar. As setas de dropdown já saíram desta lista.

### Seta de dropdown

**Decidido.** Qualquer coisa que abre uma lista de escolha ou desdobra uma seção usa `DropdownChevron(open, color)`, de `ui/Components.kt`. Não existe outra seta para esse papel.

- **Desenho:** um "V" de dois traços, 11 dp de largura por 7 dp de altura, traço de 1,8 dp, pontas arredondadas, recuado meio traço para não ser cortado.
- **Estado:** aponta **para baixo** quando fechado e **para cima** quando aberto. A troca é imediata, sem giro animado.
- **Cor:** a do texto que acompanha.
- **Posição:** à direita, alinhada ao centro vertical; quando acompanha um rótulo ("Trocar unidade"), fica 6 dp depois dele.
- **Proibido:** caracteres `⌄ ⌃ ▾ ▼ ▴ ▲` em qualquer texto de tela. `coala-go-ui-contract.test.ts` varre todos os arquivos de `ui/` e falha se encontrar.

| Uso | Cor fechado | Cor aberto |
| --- | --- | --- |
| Seletor de unidade do cabeçalho ("Trocar unidade") | `pink` | `pink` |
| Seletor de lista longa e de data (`SelectorCard`) | `muted` | — (abre folha ou calendário por cima) |
| Seção da revisão da Compra local (`ReviewSection`) | `faint` | `wine` |

Por que desenhada: o caractere `⌄` variava de espessura e de altura entre aparelhos e ficava desalinhado do texto.

Não confunda com a **seta de linha** (para a direita, em `ListRow`), que indica navegação para outra tela, nem com a navegação de período `‹ ›`.

## Movimento

**Decidido.** Movimento é decorativo. Toda animação consulta `LocalMotionEnabled`, que acompanha a "escala de duração de animação" do Android (`ANIMATOR_DURATION_SCALE`) e reage na hora se a pessoa mudar o ajuste. Com a escala em zero:

- nenhum temporizador de animação é criado (`motionPhase` devolve um valor fixo);
- barras de progresso aparecem já no valor final;
- transições de tela acontecem sem fade nem deslocamento;
- cartões mudam de tamanho sem interpolar;
- o endereço do Signage aparece inteiro, sem digitação.

Animação nunca é o único sinal de um estado e nunca simula resposta do servidor. `DesignMotionTest` verifica movimento ligado, reduzido e fonte ampliada.

**Como está hoje — inventário de animações:**

| Efeito | Onde | Como |
| --- | --- | --- |
| Aurora | Fundo da entrada e do bloqueio (`Aurora`) | Quatro manchas de luz em degradê radial sobre `dark`: `accent` no canto superior direito (38% de opacidade), `indigo` à esquerda (32%), `pink` embaixo à direita (22%) e `indigo` na base (25%). Cada uma vai e volta em ciclo próprio — 14 s, 17 s, 12 s e 19 s — com aceleração suave, de modo que o conjunto nunca se repete igual. Sem desfoque de sistema, para funcionar na API 26 |
| Marca | "Go" em "Coala Go" (`Brand`) | Degradê `pink` → `accent` → azul claro → `pink` correndo pelo texto, ciclo de 6 s, linear |
| Slogan | "Acredite em você" na entrada | Um brilho claro atravessa o texto rosa; ciclo de 4,5 s, com pausa no início e no fim |
| Progresso | Metas, etapas (`AnimatedProgress`) | A barra cresce de zero ao valor ao entrar na tela. 1,2 s nas barras grandes de Metas, 1 s nas de pessoa e de unidade, 0,8 s na meta do dia, 0,3 s no avanço de etapa. Curva de desaceleração (0,2 · 0,8 · 0,2 · 1) |
| Troca de tela | Navegação (`AppNavigation`) | Entrar: fade de 280 ms com subida de 6 px. Sair: fade de 160 ms. Voltar: a tela anterior reaparece em fade de 280 ms e a atual some em 160 ms descendo 6 px |
| Cartão que cresce | `CardBlock` | Mudança de altura interpolada (`animateContentSize`) quando o conteúdo aparece ou some |
| Ícones dos módulos | Atalhos do início e Menu | Ver [Ícones dos módulos](#ícones-dos-módulos-moduleicon-uimotionkt) |
| Endereço digitado | Guia do Signage (`UrlTypingMonitor`) | O endereço é digitado em 70% de um ciclo de 5,2 s e fica inteiro no restante; cursor `pink` piscando |
| Puxar para atualizar | Listas (`Page` com `onRefresh`) | Indicador padrão do Material. Só aparece quando a pessoa puxou e some 350 ms depois que o carregamento termina |
| Abertura do Início | Primeira consulta do perfil do usuário atual | Tela inteira com a aurora do login, marca Coala Go, texto "Preparando seu Início…" e barra rosa indeterminada. Com movimento reduzido, a marca e o texto sinalizam a espera. O Início abre quando a consulta termina, inclusive se o perfil estiver indisponível |
| Carregando uma tela aberta | `feedback.busy` | Véu `dark` a 72% sobre a tela inteira, com anel girando `pink` de 38 dp e "Aguarde…". Bloqueia toques |
| Folha de seleção | `PickerSheet` | Folha que sobe da base (`ModalBottomSheet` do Material), com o movimento padrão do componente |

Não há vibração, som nem animação de celebração.

## Estrutura da página

**Como está hoje — toda tela usa `Page`** (`ui/Components.kt`), que tem quatro faixas:

1. **Barra escura** no topo: fundo `dark`, cantos de baixo com raio de 28 dp, passa por baixo da barra de status do Android (que fica sempre com ícones claros). Margens de 20 dp, 8 dp em cima e 18 dp embaixo.
2. **Aviso de conexão**, só quando o aparelho está sem internet: faixa `warningBg` informa que rascunhos, notas de compra e o ponto previamente autorizado ficam guardados neste aparelho; o restante precisa de internet.
3. **Corpo** rolável, largura máxima de 600 dp, blocos separados por 10 dp. Quando a tela tem atualização, ela é por **puxar para baixo** — não há botão de atualizar na barra dessas telas.
4. **Rodapé** fixo, só quando há ação ou mensagem: fundo `surface` com divisória em cima quando há ação. Dentro dele, nesta ordem: erro, aviso, ações.

O teclado empurra o conteúdo (`imePadding`) e as áreas seguras do aparelho são respeitadas nas quatro faixas.

### Barra superior (`TopBar`)

**Como está hoje.** Altura mínima de 44 dp. Da esquerda para a direita:

- **Voltar** (quando a tela tem volta): quadrado de 38 dp com borda, seta desenhada, área de toque de 44 dp.
- **Texto:** sobretítulo opcional em caixa alta, título e subtítulo opcional em uma linha.
- **Atualizar** (raro; listas usam o puxar) e/ou uma **ação em texto** com borda, altura mínima de 34 dp.

Enquanto a tela está ocupada, os botões da barra ficam desabilitados e a 40% de opacidade.

**Decidido — a barra do início** (`HomeScreen`) não usa `TopBar`: mostra a marca pequena, a saudação ("Bom dia", "Boa tarde" ou "Boa noite" + primeiro e último nome, ou "humano" sem nome), a função da pessoa (ou "Equipe Coala") e o avatar à direita. Só isso — sem alça, sem gesto, sem conteúdo que desliza.

### Cabeçalho de etapas (`StepHeader`)

**Como está hoje.** Usado nos fluxos em passos (compra, contagem, recebimento, guia do Signage). Dois formatos:

- **Com nomes de etapa:** uma faixa de 4 dp por etapa, `pink` até a etapa atual e `onDark` a 14% nas seguintes, com "1 Nome" embaixo (texto claro na atual).
- **Sem nomes:** "Etapa 2 de 5" com uma barra de 5 dp que avança em 0,3 s.

### Seletor de unidade no cabeçalho (`UnitPickerHeader`)

**Decidido.** Escala e Metas usam o mesmo componente, dentro da barra escura, logo abaixo do título. A Compra local reaproveita o mesmo componente para a **organização** (`label = "Organização"`, `action = "Trocar"`); o texto abaixo descreve o uso padrão, de unidade.

- Caixa de largura total, borda de 1 dp (`onDark` a 14%), raio de 14 dp, 14 dp de margem lateral e 10 dp vertical.
- À esquerda: "UNIDADE" em caixa alta e, embaixo, o nome da unidade escolhida (uma linha, com reticências) ou "Escolher unidade".
- À direita, só quando há mais de uma opção: "Trocar unidade" em `pink` seguido da [seta de dropdown](#seta-de-dropdown).
- A caixa inteira é o botão (rótulo de acessibilidade "Trocar unidade"). Com uma unidade só, a caixa é apenas informação: sem texto de troca, sem seta, sem toque.
- Toque abre a folha de seleção "Unidade"; a seta vira para cima enquanto ela está aberta.
- Desabilitado enquanto a tela carrega.
- As opções vêm de `Rules.unitChoices`: com mais de uma unidade, a primeira é **"Todas as unidades"**.

### Ponto: sem seletor de unidade e comprovante em um toque

**Decidido (29/10/2026).** A tela de Ponto não usa `UnitPickerHeader`: a unidade vem da escala do dia (ou da primeira unidade liberada à pessoa) e aparece como pílula ao lado do horário do turno. A tela principal mostra só relógio, turno do dia e botão de bater; trabalhado, intervalo e diferença ficam no Detalhe do dia. O cartão de confirmação da batida não traz "Abrir comprovante" nem "Ok": tocar na batida da lista abre o PDF direto (a folha com classificação, compartilhar e salvar aparece junto). "Pedir ajuste" e "Informar ausência" ficam em Registros e no Detalhe do dia, em grade de duas colunas.

### Filtro da lista de sangrias (Compra local)

**Decidido (14/12/2026).** A Compra local abre por unidades e separa captura da sangria de compra paga pela empresa.

- **Etapa 1 — unidades:** um cartão por unidade com sangria aguardando nota, com nome, quantidade e, quando houver, notas anexadas neste aparelho. Unidade sem sangria não aparece. Abaixo, "Recurso da empresa" mantém a compra com revisão. Sangria fora da lista não admite envio sem origem: atualizar e selecionar o movimento correto.
- **Filtro (etapa 1):** só organização e grupo. Organização no cabeçalho escuro com `UnitPickerHeader`; grupos em `FilterChip`s com rolagem horizontal. **Sem números** nas opções (a contagem fica nos cartões). Aparecem todas as organizações e grupos acessíveis; o filtro só aparece com mais de uma opção. A última escolha fica salva no aparelho por conta.
- **Etapa 2 — sangrias da unidade:** tocar no cartão abre as sangrias daquela unidade. Selecionar fixa origem, unidade e dia operacional. Anexar uma imagem JPG/PNG/WEBP e tocar em **Enviar nota** termina em **Nota recebida**, com a confirmação do vínculo e o resultado da leitura rápida. O Financeiro acompanha o tratamento no Coala One. Falha de OCR não impede guardar a foto.
- **Recebimento:** fica no próprio cartão da sangria, com **Ver recebimento**. O recibo conserva origem e dia, não entra no limite de vinte envios pendentes e os bytes locais só são retirados depois do aceite durável. A auditoria automática ainda não está configurada nesta entrega. Envio offline preserva UUID, origem e imagem para a próxima tentativa.
- **Tentativa sem resposta:** a leitura OCR é guardada cifrada antes da requisição e reutilizada com o mesmo UUID, imagem e horário. **Conferir recebimento** reconcilia uma tentativa com erro; recibo de outro UUID é recusado. Se o servidor ainda estiver processando, a foto continua no aparelho para consulta/retry. O novo ramo não oferece cancelar a sangria ou retirar uma nota já recebida.
- **Notas antigas:** uma nota já analisada pela versão anterior conserva revisão/cancelamento existentes; não é convertida nem reenviada automaticamente como nova evidência. Sem origem e sem aceite, permanece guardada para conferência no financeiro. Compra por recurso da empresa continua com revisão e confirmação humanas.

### Folha de seleção (`PickerSheet`)

**Como está hoje.** Folha que sobe da base, fundo `surface`. Título em `titleLarge`; campo "Buscar" quando há **mais de seis** opções; lista com altura máxima de 420 dp, linhas de no mínimo 52 dp separadas por divisória. A opção atual fica em negrito com "Selecionado" em `accent` à direita. Tocar numa opção escolhe e fecha. Busca sem resultado mostra "Nada encontrado."

## Componentes

**Como está hoje**, salvo indicação. Todos em `ui/Components.kt`, exceto onde dito.

### Botões (`Action`)

- **Principal:** preenchido com `accent`, raio de 14 dp, largura total, altura mínima de 48 dp. Ocupado, o rótulo vira "Aguarde…" e o botão desabilita.
- **Secundário:** contorno de 1 dp (`fieldBorder`), fundo `surface`, raio de 13 dp.
- **Sobre o escuro** (`dark = true`, usado na entrada e no recorte de foto): secundário transparente com texto claro; principal desabilitado em `accent` a 32%.
- **Par de rodapé** (`FooterPair`): secundário à esquerda e principal à direita, metade da largura cada, 10 dp entre eles.
- **Ação em texto:** `TextButton` para ações de menor peso ("Esqueci minha senha", "Sair da conta" em `danger`).

Uma ação principal por rodapé. Rótulo no formato verbo + objeto ("Baixar atualização", "Usar esta foto", "Enviar link").

### Campos

- **`Field`:** campo com rótulo flutuante, raio de 12 dp, fundo `soft`. Teclado decimal quando o valor é número.
- **`LabeledInput`:** rótulo em negrito acima do campo, uma linha; a borda pode assumir uma cor de alerta.
- **`LabeledTimeInput`:** usado em todo campo de horário do app (inclusão e correção no ajuste de ponto; "Das"/"Até" da ausência por hora). Mesma aparência, com teclado numérico e separador automático de horas e minutos (`1350` → `13:50`). O separador é visual para permitir apagar e posicionar o cursor entre os dígitos; o formulário recebe `HH:mm`. Não corrige silenciosamente horários inválidos nem completa a hora com zero (decisão do programador, 27/10/2026): abaixo do campo fica o guia "Use 4 dígitos, com zero: 0840 = 08:40" (`TIME_INPUT_HINT`).
- **`QuantityField`:** campo decimal entre os passos **−** e **+** de 48 dp, para uso com uma mão. O **−** desabilita em zero; zero pode aparecer como vazio.
- **`DateField`:** abre o calendário do Material; mostra a data como dd/mm/aaaa e envia AAAA-MM-DD. Datas opcionais têm o botão "Sem data".
- **Na entrada:** campos sobre o escuro, com borda e rótulo `pink` em foco e fundo `onDark` a 6%.

### Escolhas

- **`Choices`** decide sozinho o formato:
  - uma única opção já escolhida vira **texto**, não escolha;
  - até seis opções viram **chips** em linha que quebra;
  - mais de seis abrem a **folha de seleção** com busca.
- **`PillChoice`:** pílula de filtro. Selecionada: preenchida com `pillFill` (escura no tema claro, clara no escuro). Não selecionada: `surface` com borda. Variante de destaque: fundo `accentSoft`, borda `accent`, texto `wine`. Anunciada como botão de opção.
- **`CheckRow`:** linha inteira clicável com caixa de marcar, altura mínima de 48 dp.
- **Opção em cartão** (orientação no Signage): cartão com desenho, título e dica; borda de 2 dp `accent` e fundo `accentSoft` quando escolhido.

### Listas e cartões

- **`ListRow`:** linha inteira clicável, altura mínima de 68 dp. Quadro de 44 dp com duas letras (iniciais da unidade, por `unitInitials`), título, subtítulo, selo opcional e seta de linha. Destaque: borda `pink` a 50% e quadro `accentSoft`.
- **`CardBlock`:** cartão padrão, 16 dp de margem interna, 10 dp entre itens; borda de 2 dp `accent` quando selecionado; cresce com animação.
- **`StatBox`:** caixa `soft` com rótulo pequeno e valor em destaque.
- **`StatusChip`:** selo em cápsula, 11 sp, peso 800.
- **`SectionLabel`:** título de seção em caixa alta, cor `muted`.
- **`EmptyState`:** cartão translúcido com título e dica centralizados. Toda lista trata o caso vazio com uma frase específica ("Nenhum turno neste dia", "Você não tem turno neste dia").
- **`ProductPhoto`:** quadro de raio 12 dp com o desenho de foto ausente por baixo e a imagem por cima.
- **`InlineConfirmation`:** confirmação dentro da página — mensagem, "Voltar" e a ação. **Não há diálogo de "tem certeza?"**; é assim que se confirma "Sair da conta".

### Pessoas e avatares (`ui/HomeTiles.kt`)

- **`PersonBadge`:** círculo com anel de 2,5 dp na cor cadastrada da pessoa (ou um de cinco tons de reserva, pela posição na lista) e fundo da mesma cor a 22%. Mostra a foto, se houver, ou as iniciais em `ink` — a letra fica escura porque as cores cadastradas costumam ser claras.
- **`ProfileAvatar`:** círculo de 54 dp em degradê `pink` → `indigo`, com foto ou iniciais, e um lápis no canto inferior direito. Toque abre o perfil.
- **Iniciais:** de pessoa, primeira letra do primeiro e do último nome; de unidade, duas letras ignorando palavras genéricas ("Unidade Tirirical" → TR).

### Início: "Para fazer", atalhos e Menu (`ui/HomeDashboard.kt`)

**Decidido (programador, 28/12/2026):** o início mostra, nesta ordem, o cartão do ponto, **Para fazer** e três atalhos: **Ponto**, **Escala** e **Metas**. Os demais módulos saem do início e ficam no **Menu**. Substitui a grade "Outros serviços" e a barra "N avisos".

- **Para fazer:** pendências do ponto e pagamentos com problema (em cor de aviso), pagamentos a enviar, entregas a receber, contagem em curso, notas aguardando envio e, por último, contracheques e respostas do RH. Cada linha tem o ícone do módulo. Mostra três linhas de título curto; "Ver todas (N)", no cabeçalho do cartão, abre o restante no lugar (no protótipo abria uma tela à parte). "Carregar mais avisos" continua disponível.
- **"Você está em dia" só com tudo conferido.** Enquanto carrega, "Conferindo pendências…"; se alguma fonte permitida falhar, "Não foi possível conferir tudo". Ausência de resposta nunca vira lista vazia.
- **Pagamentos:** aparece para quem já tem `financial.view` e `paymentRequests.view`. Segue a primeira alternativa do protótipo de revisão de boletos, mantendo a tela inicial e o menu flutuante. **Lista:** mês com setas e seletor, cartão "Para enviar em {mês}", busca por valor ou favorecido, filtros por situação (todas as situações caem em um deles) e linhas agrupadas pela data (pagamento, data pedida ou vencimento); "Sem data" aparece em qualquer mês, e o que está em atenção ou em outro mês é avisado em uma faixa tocável. **Revisão:** valor em destaque, motivo da atenção, favorecido e pagador, Consulta ao Inter, competência, origem e datas, e "Abrir PDF arquivado" (desenhado dentro do app). **Acompanhamento** (enviado, agendado, pago ou recusado): linha do tempo montada a partir da situação atual. CPF chega mascarado. Boleto só libera **Enviar ao Inter** depois que a consulta responde que não há pagamento; o envio consulta de novo. **Autorizar** e **Enviar ao Inter** são dois passos, só quando o servidor oferece a ação (em rescisão e ASO é um só: "Autorizar e enviar"). Cada um relê o pagamento e pede confirmação com valor, favorecido e vencimento; o aviso diz que o envio pode efetuar ou agendar o pagamento. Falha ou falta de resposta é resultado desconhecido: o app relê e nunca reenvia sozinho. Em "Visualizar como" não há botões. Reenvio de recusado, boleto vencido, lote e recibo ficam no Coala One.
- **Atalhos:** um terço da largura cada, com o estado do dia (batidas, turno, percentual da meta com barra). Sem a liberação do módulo, o cartão não aparece.
- **Menu flutuante "Início | Menu":** centralizado sobre o conteúdo, em `raised`, alvo de 48 dp. Aparece em telas sem ação no rodapé, mesmo com erro ou aviso (fica acima da mensagem); some com o teclado. O conteúdo ganha 72 dp no fim para o último item passar por cima dele.
- **Folha do Menu:** módulos permitidos agrupados pelas áreas do Coala One (Pessoal, Operacional, Financeiro, Comercial, Marketing), quatro por linha; áreas com um só módulo dividem a linha.

## Comportamento de abertura das telas

| Tela | Como abre | Marca |
| --- | --- | --- |
| Escala | Em **"Todas as unidades"**, visão "Equipe", semana atual, dia de hoje. Toda vez que a pessoa entra na tela, volta para "Todas as unidades"; a unidade escolhida vale até sair (e sobrevive a girar o aparelho). Com uma unidade só, abre nela, sem seletor ativo | **Decidido** (2026-10-14) |
| Metas | Na última escolha da pessoa neste aparelho — unidade ou "Todas as unidades" —, guardada por conta. Sem escolha guardada, na primeira unidade | Como está hoje |
| Início | Saudação; resumo informativo da jornada; "Para fazer"; atalhos Ponto, Escala e Metas; demais módulos no Menu | Decidido (2026-12-28) |
| Signage | Lista de unidades; depois o painel da unidade; depois o guia em passos | Como está hoje |
| Ponto | Operação de hoje; cartões abrem Registros, Histórico de ajustes, Banco de horas e Espelhos mensais. Os três primeiros reutilizam Detalhe do dia. Sem "Todas as unidades": a batida precisa de uma unidade; turno Entre unidades permite escolher a unidade atual | Decidido (2026-10-23) |
| Solicitações | A entrada usa cartões: Jornada contém ausência e troca de turno; Benefícios contém vale-transporte. Ausência e troca também podem começar no dia escolhido da Escala. Ajuste de ponto fica exclusivamente em Ponto, ligado ao dia e às batidas | Decidido (2026-10-22) |
| Aplicativo | Bloqueado com conta conhecida: pede a biometria sozinho, se a pessoa ativou. Sem conta: entrada. A conferência inicial da conta Google ocorre sem tela intermediária; a vinculação ocupa a entrada somente quando a API confirma pendência obrigatória. | Decidido (2026-11-16) |

A regra da Escala está em `ModulesState.selectedScheduleUnit` (valor inicial `Rules.ALL_UNITS`) e no reinício a cada visita em `ScheduleScreen`; `coala-go-ui-contract.test.ts` e `ViewModelsTest` protegem as duas partes.

"Todas as unidades" na Escala é só apresentação: agrupa os turnos do dia por unidade (nome da unidade em caixa alta, cor `wine`), sem leitura nova e sem ampliar o que a pessoa já podia ver.

## Navegação

**Como está hoje.**

- Uma pilha simples: início → módulo. O menu flutuante volta ao início ou abre outro módulo sem empilhar um sobre o outro. O perfil abre pelo avatar.
- **Voltar** da barra e do sistema fazem o mesmo. Dentro de fluxos em níveis (Signage, etapas), voltar recua um nível antes de sair da tela.
- Voltar fica bloqueado enquanto a tela está ocupada.
- Tarefas de conta ficam no **perfil**, fora do início: foto, versão do app, atualização e "Sair da conta".
- **Perfil (decidido em 03/11/2026):** cabeçalho escuro com a foto grande (mesmo degradê `pink` → `indigo` do início), nome, cargo e e-mail; o badge de câmera sobre a foto abre uma folha inferior com a foto atual e as ações "Tirar foto" e "Galeria" (sem "Remover foto"). Abaixo, listas agrupadas — Segurança (Biometria, Conta Google), Avisos (Notificações) e Aplicativo (versão) — com chaves liga/desliga no lugar de parágrafos e botões "Ativar". Quando há versão nova, um banner `accent` com "Atualizar" aparece acima das listas. Notificações bloqueadas no Android: a chave fica desabilitada e uma linha leva às configurações do sistema. Desligar a biometria pede confirmação e a biometria uma vez, e avisa que sem ela o app não abre nem registra ponto sem internet (o desbloqueio por senha precisa do servidor). Componentes em `ui/ProfileComponents.kt`. "Sair da conta" fica no fim, em `danger`/`dangerBg`, com a confirmação inline de sempre.
- Para o único login de desenvolvimento autorizado, o perfil inclui **Visualizar como usuário**, com busca e seleção de contas ativas. A seleção troca os dados e permissões apresentados, nunca a identidade autenticada. Enquanto ativa, todas as páginas exibem uma faixa persistente "Visualizando como … · somente leitura"; o perfil oferece retorno ao usuário real e oculta ações de foto, atualização e notificações.
- **Como está hoje — notificações:** o perfil oferece ativação voluntária por conta/aparelho e desativação; o app não solicita notificações gerais ao abrir. Consentimento e permissão do Android são estados diferentes: bloqueio no sistema é informado e oferece acesso às configurações também antes do Android 13. O push mostra somente aviso genérico; as notificações de solicitações continuam abrindo na web. O indicador técnico do Android para o acompanhamento de localização em primeiro plano não é um aviso geral e existe somente durante a jornada ativa. Pedir ausência e vale-transporte já é nativo (Solicitações); acompanhar a análise completa e anexar depois do envio seguem no Coala One. Simulação não registra dispositivos.

## Estados e mensagens

**Como está hoje.**

- **Carregando:** véu sobre a tela inteira com "Aguarde…". Uma operação por vez — a tela ignora um segundo pedido enquanto o primeiro corre.
- **Erro:** texto `danger` em faixa `dangerBg`, no rodapé, junto das ações. Na entrada, em `pink` abaixo dos campos.
- **Aviso de sucesso:** faixa `dark` com texto claro, no rodapé.
- **Sem conexão:** faixa âmbar abaixo da barra, dizendo o que continua funcionando.
- **Simulação:** faixa "Simulação · nenhum dado é enviado" no início.
- **Atualização disponível:** cartão com borda de destaque no início; a checagem acontece toda vez que o app volta para a frente.
- **Vazio:** frase específica do contexto, nunca tela em branco.
- **Selos de situação** usam cor **e** texto (verde "No ritmo", laranja "Atrás do ritmo"); a cor nunca é o único sinal.

## Telas com desenho próprio

**Como está hoje.**

- **Entrada e bloqueio:** aurora ao fundo, marca grande com slogan, campos sobre o escuro, botão principal escuro. Olho para mostrar a senha.
- **Escala:** faixa de sete dias sempre na largura da tela, cada dia com a hora de início da pessoa, "folga" ou "—"; dia escolhido em `pillFill`, hoje em `wine`. "Ver mês" troca para a grade do mês. Linhas de turno com avatar, nome, cargo e horário com o relógio. O detalhe do dia mostra ausências e trocas existentes e permite pedir apenas **ausência** ou **troca de turno** daquele dia; vale-transporte continua na área central de Solicitações.
- **Metas:** número grande, selo de ritmo, barra de 12 dp em degradê `accent` → `pink` com marcas brancas nos níveis. Abas Dias, Equipe e Prêmio. Gráfico de barras por dia: verde bateu, `accent` abaixo, `pink` hoje, linha tracejada na meta do dia, com legenda.
- **Signage:** guia em passos numerados (círculo `accentSoft` com o número), monitor com o endereço sendo digitado, escolha de orientação em cartões, leitor de QR em tela cheia.
- **Recorte da foto:** tela cheia escura; a foto num quadrado de cantos de 20 dp com tudo fora do círculo escurecido a 72%. Arrastar posiciona, dois dedos ou a barra aproximam.
- **Compra local:** revisão em seções numeradas que abrem e fecham; a aberta ganha borda de 2 dp `accent` e a [seta](#seta-de-dropdown) para cima. Na captura, comprovante é opcional somente quando o servidor identifica NF-e/DANFE ou NFC-e autorizada; cupom comum, recibo ou contingência pendente exige o anexo. A IA mostra em cada item uma destinação sugerida: item existente, item não encontrado, possível patrimônio, uso imediato ou revisão necessária. Essas opções não viram um seletor manual adicional no app; produto, quantidade e validade continuam revisáveis. A seleção de sangria pode ser cancelada antes do envio. A primeira etapa filtra por organização e grupo e abre cartões de unidade; não há um terceiro filtro por unidade. O vínculo posterior de compra aguardando sangria usa confirmação inline **dentro do cartão da própria sangria**: enquanto a escolha local estiver aberta, o cartão mostra “Retomar vinculação”, volta automaticamente para a área visível e não abre uma segunda captura. Cancelar ou voltar limpa a escolha sem chamar a API.
- **Ponto (`ui/TimeScreens.kt`):** os cartões `dark` do início e de Registro de ponto usam o rótulo "HORA LEGAL BRASILEIRA", relógio de segundos em `CodeFont` e hierarquia sem pílulas: fuso discreto no título e unidade abaixo. A fonte do relógio é explícita (`ClockSource`): sem rede ou sem Hora Legal, com autorização local válida, o rótulo vira "HORA ANCORADA PELA AUTORIZAÇÃO LOCAL" com a nota "Hora Legal não confirmada agora"; sem fonte válida, "Indisponível". Nesses casos o botão diz "Preservar ponto neste aparelho" (no ensaio, "Preservar ensaio neste aparelho"), nunca "Registrar". O início mostra o estado da jornada ("Em jornada desde…", horas até agora como prévia) e a sequência das batidas: cada quadradinho leva o nome da finalidade (Início · Pausa · Volta · Fim; com mais de uma pausa planejada, P1 · V1 · P2 · V2) e a próxima é destacada só pela cor rosa, sem rótulo "Próxima". O botão abre a folha de batida (`PunchSheet`), que relê as batidas de hoje antes de mostrar a confirmação ("Conferindo as batidas de hoje…") e usa o mesmo conteúdo da confirmação de Ponto (`PunchConfirmation`); o resultado e o comprovante aparecem na própria folha. Folha e Ponto compartilham o view model (escopo da entrada `home`), então uma tentativa pendente é reenviada de qualquer um dos dois. Quando existe unidade definida na escala e ela está entre as do vínculo, ela já vem selecionada e o seletor não é exibido; escala numa unidade fora do vínculo mostra o aviso e o seletor, nunca troca a unidade em silêncio; **Entre unidades** permite informar a unidade atual. A confirmação destaca a hora exata e exige uma finalidade (opções com 48 dp) entre início da jornada, início do intervalo, volta do intervalo e fim da jornada. A opção sugerida vem da última finalidade declarada, mas é organizacional: qualquer opção continua permitida e nunca bloqueia a batida. Cada batida exibe a finalidade e oferece **Alterar classificação** no mesmo painel do comprovante, sem mudar horário, NSR ou documento fiscal. A finalidade pode apenas coordenar o acompanhamento operacional Entre unidades; sua edição reconcilia esse estado, e uma sequência ambígua o encerra. Todo turno novo exige intervalo; jornada finalizada sem ele continua registrada e fica para conferência. A página principal preserva a ação frequente e abre as consultas por cartões. O ajuste escolhe o dia numa faixa semanal com navegação e calendário para outras semanas. Batida desconsiderada pelo DP fica riscada em `faint`, incluída leva "incluída pelo DP". On-line, a confirmação mostra registro oficial e comprovante do servidor. Sem conexão e com autorização ainda válida, a finalidade escolhida e a marcação ficam cifradas no aparelho, sem registro oficial nem comprovante até sincronizar. A tela mostra quantidade pendente e caso bloqueado sem apagar a evidência. Uma tentativa sem resposta do servidor abre como "Reenviar a mesma batida": mostra a hora da primeira tentativa e a finalidade original travada, e o botão é "Reenviar batida". Registros abre com três contagens tocáveis (dias com batida, a conferir, ajuste em análise) que filtram a lista; cada dia mostra os horários com um ponto colorido pela finalidade e as horas trabalhadas ou o selo da situação, e a exportação fica no fim. Histórico de ajustes lista cada pedido com tipo, horário e situação visíveis, filtros por situação e, aberto, original riscado → horário informado, motivo e trilha. Registros, Histórico e Banco abrem a mesma tela **Detalhe do dia**, com previsto, trabalhado, intervalo, resultado, memória de cálculo, batidas e ajustes. Banco de horas traz saldo com selo (prévia, pendente ou fechado), barra do ciclo, créditos, débitos e folha, avisos num só bloco, filtros e lançamentos agrupados por competência com o motivo visível; cada um expande para competência, apuração e "Ver dia". Espelhos aparecem em cartões de ano e mês com ponto de cor e legenda, atalho para o último espelho disponível e "fecha após" no mês aberto; somente competências fechadas abrem o PDF. Comprovante abre numa folha com "Abrir comprovante", "Compartilhar" e "Salvar no aparelho"; comprovante pendente mostra só o aviso de indisponibilidade. No turno Entre unidades, a permissão de localização é contextual e nunca pedida na abertura do app; a explicação vem antes do pedido. Falta de permissão ou GPS nunca bloqueia a batida. Enquanto o gate jurídico da coleta contínua estiver desligado, nenhum serviço periódico é iniciado.
- **Avisos de intervalo no Ponto:** duração excedida, intervalo insuficiente ou ausência do intervalo não ocupam a tela operacional de batida. Essas ocorrências permanecem no **Detalhe do dia**, em **Ajustes e ocorrências**, junto do registro correspondente.
- **Pedidos em duas etapas (ajuste de ponto, ausência, vale-transporte):** formulário → "Revisar …" → resumo em `SummaryLine` (rótulo `muted` sobre o valor) → `FooterPair` "Editar" / "Enviar …". O resumo do ajuste diz quem pede e que a batida original nunca é apagada. Textos longos usam `NoteInput` com contador do limite do servidor.

## Acessibilidade

No Ponto sem internet, dados ainda não consultados aparecem como indisponíveis, nunca como ausência de turno/batidas. Sem autorização local, a tela explica falta, vencimento ou reinício e mantém a ação bloqueada. A finalidade exige escolha quando o histórico não foi confirmado. Pedidos de ajuste precisam de conexão. A distribuição é pelo APK direto; a verificação da instalação usa certificado de hardware Android e assinatura do Coala Go, sem exigir loja.

**Como está hoje**, a manter em tela nova:

- Áreas de toque de 44 dp ou mais.
- Ícone clicável sem texto tem rótulo falado.
- Papéis declarados: botão, botão de opção (pílulas e opções em cartão), aba (dias da Escala), caixa de marcar.
- Barras de progresso expõem o valor; o gráfico de Metas tem descrição.
- Cor nunca é o único sinal de estado.
- Movimento respeita o ajuste do sistema.
- Texto ampliado não pode cortar conteúdo.

## Checklist para mexer na interface do app

- [ ] Cores por `Tokens`; nenhum hex novo na tela.
- [ ] Seta de lista ou de seção que abre é `DropdownChevron`; nenhum caractere de seta.
- [ ] Seletor de unidade no cabeçalho é `UnitPickerHeader` com `Rules.unitChoices`.
- [ ] Nada de gesto, alça ou conteúdo deslizante na barra do início.
- [ ] Animação nova consulta `LocalMotionEnabled` e tem um estado parado que faz sentido.
- [ ] Ícone novo é desenhado em `Canvas` e, se clicável, tem rótulo.
- [ ] Confirmação é inline (`InlineConfirmation`); erro e aviso ficam no rodapé.
- [ ] Carregando, vazio e sem conexão tratados.
- [ ] Área de toque de pelo menos 44 dp.
- [ ] Rodou `:app:testDebugUnitTest`, `:app:lintDebug` e `tests/unit/coala-go-ui-contract.test.ts`.
- [ ] Mudou um padrão descrito aqui? Atualize este arquivo no mesmo trabalho.

## Lacunas

- Nenhuma medida deste guia foi conferida em aparelho; tudo foi lido do código em 2026-10-14.
- Ponto e Solicitações (Etapa 7, 2026-10-19) foram verificados só por testes de unidade, contrato e lint, sem emulador nem aparelho, a pedido do programador.
- Os trechos marcados "Como está hoje" não passaram por decisão de design. Se um deles for contestado, o código atual não serve de argumento.
- O protótipo `Coala One App - Prototipo` não foi reaberto para este levantamento; diferenças entre ele e o app não estão listadas aqui.
- Os pontos fora do padrão de [Cores](#cores) (hex solto) e de [Ícones de interface](#ícones-de-interface) (caracteres como ícone) seguem abertas.

### Ciclo de contingência v2 na candidata local

Preparo e renovação continuam automáticos e invisíveis como operação técnica:24horas para iniciar e24horas do primeiro registro. Encerrar ciclo só informa conclusão autoritativa depois da confirmação servidor e do envio de pendências; a visualização de cliente legado é identificada como local. O próximo preparo é tentado automaticamente, sem botão de autorização. Batida local confirmada no armazenamento reabre a visualização do novo ciclo, mantendo separadas confirmação local e confirmação fiscal. O [guia REP](../engineering/flows/dp-time-recording.md) descreve os limites e a recuperação; sem mudança de layout ou componentes visuais.

23/11/2026 — Em Ajustes, dias devolvidos pelo RH mostram orientação, resposta e situação. O colaborador seleciona explicitamente o ajuste relacionado ou envia justificativa. O fluxo continua usando o pedido de ajuste existente para alteração dos horários. Implementação local com compilação em validação.

## Revisão antecipada no Ponto (25/11/2026)

Em Registros, quando há pedidos abertos, um `CardBlock` no topo mostra "N dias para revisar" com a ação secundária "Ver dias para revisar" (alterna o filtro). O dia aberto mostra o `ReviewCard` (fundo `Tokens.accentSoft`): motivo do DP ou da rotina e a ação secundária "Revisei este dia"; em dia ímpar ou sem batidas a ação não aparece e o texto orienta ajuste ou ausência. O chip "Para revisar" usa `Tokens.wine` sobre `Tokens.accentSoft`. Na Política de jornada de cobertura, o dia aberto mostra "Pode estender até HH:MM" em texto `Tokens.muted`.

**Decidido (03/12/2026) — aviso de pendências do ponto:** o cartão inteiro é o alvo do toque (sem botão dentro), com `titleMedium` no título, `bodyLarge` nas datas e "Toque para resolver"; abre a tela **Pendências do ponto**, que é o único lugar da lista de devolutivas (não repetir em Registros). Na visualização como outra pessoa o cartão também abre a tela, com "somente consulta" no lugar de "Toque para resolver"; o servidor recusa qualquer envio (decisão do programador, 03/12/2026, Coala Go 0.3.51). Desde 28/12/2026, no início esse aviso é a primeira linha de "Para fazer", em cor de aviso, e o cartão inteiro segue como alvo do toque.

## Contracheque pessoal e avisos condensados (09/12/2026)

**Decidido (programador, 09/12/2026): aplicar a prévia do app.** Substitui a primeira tela publicada no mesmo dia (contagem por origem com botão "Ver avisos", entrada em largura total e detalhe em cartões soltos).

**Início.** Os avisos de contracheque são linhas de "Para fazer" (substituiu a barra "N avisos" em 28/12/2026). Cada linha tem título e apoio e abre o mês ou a conversa.

**Ano.** Sobretítulo "Contracheques", ano como título e setas ‹ ›. Grade de 12 meses em 2×6: "Disponível", "✓ Assinado" (fundo `Tokens.okBg`), "Não assinado", "Consultar pagamento" (mês sem contracheque, esmaecido, ainda tocável) ou "Ainda não" (futuro, desativado). A paginação "Carregar mais meses" continua.

**Mês.** Sobretítulo com a competência, título "Meu contracheque". Ordem: líquido grande com selo da assinatura; Pagamento (a ordem atual é consultada ao abrir; a anterior, só no toque); Resumo (bruto e líquido); O que entra; O que sai; Outras linhas; Bases de cálculo; Folha de ponto recolhida, com o aviso de espelho incompleto sempre visível; "Conversa deste mês" e o resultado da última conversa. Nome de rubrica sublinhado: o toque mostra a explicação cadastrada ou, sem ela, o caminho para perguntar ao RH. Bruto e líquido vêm do rótulo impresso reconhecido; o app não soma nem dá orientação tributária. Pagamento recusado, expirado, com falha ou cancelado aparece como "Pagamento não concluído", nunca "Em processamento".

**Rodapé fixo (`Page(footer=)`).** Sem decisão e sem conversa aberta: "Assinar contracheque", "Conversar com o RH" e "Não assinar" (não exige conversa anterior). Com rubrica a corrigir pedida pelo RH (`rectificationPending`) o cartão do mês e o rodapé dizem quais rubricas travam e desde que dia (fuso de São Paulo) e que assinar e recusar liberam quando chega o recibo corrigido ou o RH decide manter como está; a decisão do RH e o motivo aparecem em "Decisões do RH sobre o recibo". Na recusa o motivo é opcional (campo "Motivo (opcional)"; sem texto o documento da recusa diz que nenhum motivo foi informado pela titular). Com conversa aberta: assinar desativado e "Finalize a conversa para assinar ou não." Com rubrica reconhecida como errada pelo RH (`rectificationPending`): assinar desativado, aviso "O RH reconheceu uma correção neste recibo…" e cartão "Correção em andamento" no mês, até o recibo corrigido. Assinatura iniciada: "Continuar assinatura" (navegador externo, mesma lista de endereços permitidos) ou o estado em andamento. Assinado: "Baixar PDF assinado". Recusado: "Assinatura encerrada. O pagamento não muda." Assinar pede confirmação no próprio rodapé com "Tem certeza que quer assinar? Você vai receber o seu link pessoal…" e o botão "Sim, assinar"; não assinar pede confirmação e a recusa exige motivo de 10 caracteres.

**Conversa por rubrica (15/12/2026).** Ao abrir a conversa, cartão opcional "Sobre quais rubricas?" com as linhas do recibo que têm código (seleção múltipla, `RubricChoice`); com a conversa aberta, "Rubricas em conversa" e "Incluir outra rubrica na conversa" (ação `addRubric`). O resumo do RH aparece como `SummaryCard` (rubricas com "Esclarecida" ou "Será corrigida" e a conclusão); só o resumo pendente que a conversa aponta mostra "Está esclarecido" (`confirmSummary`, encerra a conversa) e "Ainda tenho dúvida" (pede o texto e envia `requestReview`). Balões com a foto de quem fala (`PersonBadge`, iniciais sem foto). O prazo é de 12 horas corridas, pausado enquanto o RH deve responder, e o texto de encerramento diz se foi ao confirmar o resumo ou por falta de resposta (`payrollConversationHint`).

**Subtelas.** "Conversa com o RH" (balões, as próprias à direita em `Tokens.accentSoft`; somente leitura depois da decisão) e "Finalizar conversa" (cartões Resolvida e Não resolvida, nenhum pré-marcado, explicação de 10 caracteres). Voltar do Android: finalizar → conversa → mês → ano → início. Ao tocar em "Finalizar conversa" na conversa, o aviso de mensagem enviada some; erros continuam.

**Datas do contracheque.** Horário da mensagem e prazo aparecem como `DD/MM/AAAA, HH:mm` em `America/Belem`, como na web, qualquer que seja o fuso do aparelho (`payrollDateTime`). Sem data confiável, o balão omite o horário e o prazo vira "Confira o prazo com o RH.". Onde só o dia aparece (resultado e abertura de conversa, pagamento, folha de ponto), `payrollDate` mostra o dia de Belém para instantes e mantém datas civis como vieram; sem data confiável, "—".

**Batida incluída pelo DP.** Na lista do dia, a inclusão por ajuste não tem selo de comprovante, nem "Pendente", e não abre comprovante; mantém o texto "Incluída por ajuste aprovado pelo DP". As batidas originais, inclusive as desconsideradas, mantêm o selo.

A consulta pessoal se oculta em Visualizar como e seus callbacks continuam revalidando o UID real. Ficaram de fora da prévia, por não haver dado no servidor: resumo de horas do mês, motivo e quantidade de mensagens na lista de conversas e assinatura dentro do app. A fonte nativa passou por 167 testes JVM, lint e compilação. A tela atual foi inspecionada em AVD Pixel 7/API35 com DemoApi, incluindo avisos, conversa, calendário e pagamento sem recibo. O instalador oficial 0.3.55/código60 foi compilado e teve pacote, certificado e hash conferidos. Esses ensaios não executaram assinatura nem pagamento em provedor real.

## Compra local: busca histórica da sangria (15/12/2026)

A lista recente continua como entrada principal. Quando a API informa `history`, a tela oferece as unidades cobertas dentro dos filtros de organização e grupo já escolhidos. Em cada unidade, o operador informa a data civil original em `DD/MM/AAAA`; o intervalo inclusivo vem do servidor. Uma página sem sangrias pode ter continuação, então a ação de carregar mais permanece enquanto houver cursor. Trocar unidade, data ou identidade limpa a seleção e ignora respostas antigas. A nota é fotografada e enviada pelo mesmo fluxo da sangria recente, preservando a data original. O operador não classifica a despesa nem cria entrada de estoque nessa tela. Estados de carregamento, vazio, erro e acesso negado são mostrados junto da busca.
