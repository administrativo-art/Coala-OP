# Regras vigentes do Plano 2026 e da Scully

- **Estado** Em uso, validação a confirmar. Reconciliação local da fonte em 22/12/2026.
- **Origem** Decisões do usuário de 22/12 já estavam no `AGENTS.md` instalado. O perfil de Scully já existia nos clientes Codex e Claude, além dos 25 perfis que coincidiam com as fontes versionadas.
- **Fonte** `workspace/AGENTS.md`, `.codex/agents/scully.toml` e projeção em `.claude/agents/scully.md`.
- **Escopo** Consulta obrigatória ao Plano 2026 e avaliação independente de implementações. O perfil conserva o destino dos relatórios e as funções da avaliadora.

| Data | Evento | Autor | Evidência ou resultado |
| --- | --- | --- | --- |
| 2026-12-22 | Inventário e reconciliação local | Codex | Na base `3d6f636fd`, a diferença entre o modelo e o `AGENTS.md` instalado era o caminho reescrito pelo instalador e as duas seções já vigentes. As seções foram incorporadas à fonte local. |
| 2026-12-22 | Instalação e restauração isoladas | Codex | Manifesto base `cd00d49189736b44`, candidata `f80e0b8b205ce943`. A verificação passou de 25 para 26 perfis, repetiu com zero alterações, preservou uma edição local simulada e confirmou a restauração da base com 25 perfis. |
| 2026-12-22 | Sessões isoladas dos clientes | Codex | O diagnóstico de contexto do Codex apresentou o guia de evolução, a regra de avaliação e a ausência da instrução candidata da Caixa. O Claude Code 2.1.356 reconheceu o perfil Scully em sessão sintética sem ferramentas e preservou a nota humana em branco. |
| 2026-12-22 | Pré-voo da raiz em uso | Codex | O instalador parou em `Edição local preservada: .codex/agents/scully.toml`. O perfil Scully instalado segue fora do manifesto antigo. Nenhuma aplicação foi feita na raiz em uso. |

**Ativação da nova revisão** Pendente de integração e conferência do manifesto real. O teste isolado valida a candidata, enquanto as regras vigentes continuam orientadas pela instalação anterior. Para voltar à revisão anterior, preserve a versão e o manifesto da instalação válida e confirme o carregamento restaurado em uma nova sessão.
