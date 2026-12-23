# Rollout do Departamento de Desenvolvimento e Tecnologia

## Escopo desta entrega

Este rollout abrange os oito especialistas tecnológicos entre 21 perfis locais no Codex e no Claude Code. Não altera o produto em execução, banco de dados, permissões de usuários finais ou infraestrutura de produção. O coordenador é a sessão principal, TARS; o programador pode apresentar o objetivo sem escolher um especialista.

## Pré-requisitos no ambiente de cada programador

1. Abrir o repositório na revisão publicada e executar `npm run agents:validate` para conferir os oito perfis e os limites estáticos. `npm run check` inclui essa validação.
2. Conferir a versão do Claude Code. `enforceAvailableModels` exige 2.1.175 ou posterior. Nesta máquina, em 2026-09-23, `claude` no `PATH` apontava para 2.1.76; `/Users/imated/.npm-global/bin/claude` era 2.1.281. Usar a instalação compatível até corrigir o `PATH`. Conferir a versão também no editor, caso ele use instalação própria.
3. Conferir a configuração efetiva e os oito perfis carregados em cada CLI. No Claude Code, verificar a seleção disponível de modelos sem iniciar Fable; no Codex, conferir o modelo efetivo do chamado. As configurações do projeto são padrão e restrições locais, não um limite administrativo global de consumo.
4. Antes do primeiro chamado, conferir permissões da sessão e conectores disponíveis. Velma e Trinity só atuam como revisores de leitura quando a sessão efetiva também impede escrita.

## Instalação compartilhada

Requer Python 3.11+, links simbólicos, Git e Claude Code 2.1.217+ para o teto de concorrência. Use caminhos absolutos OP, MKT e WS para as revisões selecionadas e a raiz. Execute os comandos na ordem abaixo. Não materialize a instalação dentro dos repositórios fonte.

```sh
python3.13 "$OP/scripts/sync_claude_agents.py" "$MKT"
python3.13 "$OP/scripts/install-agent-workspace.py" "$WS" "$MKT"
python3.13 "$OP/scripts/install-agent-workspace.py" "$WS" "$MKT" --apply
python3.13 "$OP/scripts/check-agent-workspace.py" "$WS" "$MKT"
python3.13 "$MKT/codex-marketing.py" --check
```

Edite o bloco comum em workspace/AGENTS.md, o adaptador em workspace/CLAUDE.md e a política de modelos Claude em .claude/settings.json do OP. Mantenha o restante de cada AGENTS.md no repositório respectivo. Edite responsabilidades no TOML canônico de cada área e as listas de ferramentas Claude em scripts/sync_claude_agents.py. Para projetar uma mudança revisada, use o primeiro comando com --apply sobre destinos limpos e confira os dois diffs antes de instalar. Ele recusa edições locais nos destinos e perfis sem política definida. Uma atualização intencional do contrato de modelos requer revisão do instalador e dos validadores. Não edite cópias instaladas. Em caso de conflito, salve e reconcilie as alterações na fonte.

Use .agents/skills como origem e .claude/skills como alias. Na entrada de Marketing ficam os três perfis locais. Inicie na raiz instalada para o catálogo completo. No Claude, mantenha Pepper em revisão local sem CLI. No Codex, preserve o fluxo segregado. Ao trocar de cliente, retome o registro do chamado. Preserve as versões instaladas e o manifesto anterior para reversão. Reinicie as sessões e valide ferramentas e modelo antes de operar.

### Reconciliação de uma instalação existente

Se o pré-voo preservar arquivos locais, confira o conteúdo de cada divergência com a fonte que será distribuída. Registre a decisão e a revisão candidata no chamado. Gere o plano somente leitura em uma pasta privada, a partir da revisão aprovada.

```sh
python3.13 "$OP/scripts/install-agent-workspace.py" "$WS" "$MKT" --preview-reconciliation > "$PLANO_RECONCILIACAO"
python3.13 "$OP/scripts/install-agent-workspace.py" "$WS" "$MKT" --reconcile "$PLANO_RECONCILIACAO"
python3.13 "$OP/scripts/install-agent-workspace.py" "$WS" "$MKT" --reconcile "$PLANO_RECONCILIACAO" --apply
python3.13 "$OP/scripts/check-agent-workspace.py" "$WS" "$MKT"
```

O plano vincula a raiz, o manifesto anterior, a revisão de conteúdo candidata e os hashes antes e depois de cada arquivo divergente. Se o conjunto de divergências ou um hash mudar, repita a conferência antes de aplicar. O instalador preserva uma cópia privada com os arquivos e o manifesto anteriores e registra permissões, links e caminhos originalmente ausentes em `restore.json`. O manifesto é atualizado por último. Uma falha durante a aplicação inicia a restauração das alterações feitas na tentativa. Havendo edição concorrente ou falha de restauração, preserve a cópia e confira a instalação antes de tentar novamente. A nova sessão confirma o carregamento da revisão ativada.

## Ativação

1. Integrar este commit pela rotina normal de revisão do repositório. Push, merge e deploy requerem autorização própria.
2. Iniciar um chamado pequeno pelo Codex ou Claude Code, declarando objetivo e escopo. TARS escolhe os especialistas e modelos apropriados, conforme o limite e a independência definidos em AGENTS.md.
3. Criar o registro em `.ai-work/development-technology/<id>/record.md` a partir do modelo versionado. Esse diretório é ignorado pelo Git; não colocar segredos nele.
4. Se trocar de CLI, encerrar a execução anterior, registrar a entrega ou ponto de retomada e conferir arquivos e processos antes de a nova sessão continuar.

## Sinais de sucesso e limites

- Os oito perfis aparecem em cada CLI; `npm run agents:validate` e `npm run check` passam.
- O chamado registra especialista, modelo solicitado e efetivo quando disponível, alterações, testes executados, resultados e pendências.
- Nenhum especialista delega; as passagens dependentes ocorrem depois de encerrar o anterior. A coordenação entre duas sessões independentes depende do registro e da disciplina operacional, pois os limites técnicos são por sessão.
- A configuração de projeto evita Fable na seleção normal do Claude Code compatível e inicia o Codex em Sol. Ela não impede que configurações de maior precedência ou uma seleção explícita alterem o modelo. Um limite obrigatório para toda a conta exige política gerenciada fora do repositório.
- As restrições de leitura declaradas para revisores precisam ser conferidas na sessão efetiva e nos conectores externos. Se não houver isolamento verificável, a revisão deve ocorrer em ambiente de leitura isolado.

## Interrupção e reversão

Se um perfil não carregar, a versão do CLI for incompatível, a seleção de modelos fugir da margem autorizada, um especialista delegar ou um revisor conseguir escrever, interromper o uso do departamento naquele ambiente e registrar a evidência. A reversão do rollout consiste em reverter o commit de configuração e documentação; nenhum dado de produção precisa ser migrado. Não executar uma operação real sensível para testar bloqueios.
