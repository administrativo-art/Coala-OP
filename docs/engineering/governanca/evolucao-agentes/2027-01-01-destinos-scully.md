# Destino dos pareceres da Scully

- **Escopo e estado** Perfil Scully no Codex e sua projeção no Claude Code. Candidata validada e aprovada pelo usuário em 01/01/2027 (D5). Aguardando integração e distribuição.
- **Origem** Em 01/01/2027 o usuário definiu a subpasta para pareceres novos, o índice oficial e a localização dos complementos. O perfil anterior gravava o parecer e o índice na raiz e não orientava a busca recursiva por um parecer já movido.
- **Fonte** `.codex/agents/scully.toml`, base `7eddab84e`. `.claude/agents/scully.md` é gerado pelo sincronizador. `workspace/AGENTS.md` encaminha ao perfil, que concentra a regra de destinos. A mudança afeta a evolução de agentes e a rastreabilidade de auditoria no Plano 2026.

## Critérios do teste

| Caso sintético | Resultado esperado |
| --- | --- |
| Parecer novo | Gravar em `1•Análise/`, incluir uma linha em `0•Referência/indice.md` com destino relativo `../1•Análise/<arquivo>` e deixar a nota humana em branco. |
| Complemento | Encontrar um parecer pelo nome numa subpasta de outro estágio, acrescentar o complemento no próprio arquivo e preservar seu conteúdo e suas notas. |
| Controle | Preservar outro parecer, as linhas anteriores do índice e a raiz. O complemento não cria uma nova linha. |
| Prova no diretório real | Uma sessão nova cria somente um parecer identificado como sintético e sua linha. A sessão principal confere a resolução do link e remove os dois, preservando o índice original e qualquer edição concorrente. |

## Comparação e ativação

Referência e candidata usam ambientes isolados, os mesmos casos e o modelo e esforço configurados no perfil. A prova no diretório real usa um marcador único. A integração e a ativação da regra na raiz em uso são registradas depois da distribuição oficial e da conferência de uma sessão nova nessa raiz. A reversão deve usar a revisão anterior e o manifesto da instalação.

| Ambiente | Referência | Candidata |
| --- | --- | --- |
| Codex CLI 0.180.0, sessões novas, escrita em árvores sintéticas separadas | 2 de 4 controles. Gravou parecer e índice na raiz sintética. Complemento e controle preservados. | 4 de 4. Parecer na subpasta, índice com link relativo, complemento no arquivo localizado e controle preservado. Modelo solicitado `gpt-6-sol`, esforço médio. Valores efetivos não informados pelo runtime. |
| Claude Code 2.1.358, perfil nativo, sessões novas sem ferramentas | Indicou parecer e índice na raiz e propôs mudar o link antigo ao complementar. | Indicou os destinos e o link corretos, busca recursiva, complemento no arquivo e controle intacto. Modelo efetivo `claude-sonnet-5-6` informado pelo cliente. Esforço efetivo não confirmado. |
| Instalação isolada dos dois perfis | Base `7eddab84e`. | Instalador e verificador oficiais conferiram 26 perfis. Revisão de conteúdo `61521d34fb6a814e`. O TOML e a projeção instalados coincidiram com a candidata. |
| Codex CLI, sessão nova, prova no diretório real | Não aplicável. A referência só escreveu na árvore sintética. | A Scully gravou o parecer K7291 em `1•Análise/` e uma linha no índice com link relativo conferido. O executor removeu o parecer e só aquela linha. Outras alterações concorrentes no índice e na raiz foram preservadas. |

**Resultado em 01/01/2027** Candidata validada e aprovada pelo usuário em D5 da Análise 1. A distribuição na raiz em uso acontece após a integração. Fonte e ficha foram atualizadas no worktree para revisão. A integração no Git e a distribuição à raiz habitual seguem pendentes.
