# Evolução das instruções dos agentes do Coala

## O que entra nas sessões

- **Consolidada.** Instrução na fonte oficial com teste aprovado e carregamento confirmado em nova sessão no cliente e escopo afetados.
- **Em avaliação.** Proposta, candidata em teste ou candidata validada que aguarda ativação. Use a redação candidata apenas no teste isolado.
- **Em uso, validação a confirmar.** Instrução vigente com evidência ainda não recuperada. Preserve a regra enquanto a evidência é localizada ou o teste é executado.

Mantenha uma fonte oficial por instrução. Use `workspace/AGENTS.md` para regras comuns, o guia do setor para seu procedimento, o TOML de `.codex/agents/` para o papel do agente e o `SKILL.md` para rotinas reutilizáveis. A sessão principal indica as referências pertinentes ao chamado. A regra do setor ou do perfil complementa a instrução geral e as autorizações vigentes.

## Da avaliação à incorporação

1. **Registre a origem.** Scully avalia a implementação e identifica, por contribuição, o que funcionou e o que precisa melhorar. Para cada recomendação, registre o comportamento observado, o esperado, a fonte sugerida e o teste de aceite. O executor abre uma ficha quando houver uma mudança candidata. A nota humana permanece em branco.
2. **Compare as duas versões.** Defina os critérios antes do teste. Use sessões isoladas e os mesmos casos sintéticos, variando só a instrução candidata. Teste o caso de origem, uma variação e um controle de regressão. Registre resultados, ferramenta, cliente, agente, modelo e esforço efetivos quando disponíveis. Para regra comum, cubra os clientes e papéis representativos impactados. Para regra de setor ou perfil, cubra as passagens a outros agentes quando o fluxo depender delas.
3. **Incorpore com evidência.** Quando o responsável autorizado aceitar a candidata, a mudança da fonte e a ficha seguem juntas. Registre o PR, o commit integrado e a revisão anterior. Gere e distribua as cópias pelo procedimento oficial. Confirme o carregamento e o comportamento em nova sessão do cliente aplicável antes de marcar como consolidada.
4. **Reavalie em uso.** Acrescente à ficha data, autor, evidência e decisão. Se houver regressão, registre a restauração da revisão anterior e verifique novamente o carregamento. Preserve avaliações e resultados anteriores.

As fichas versionadas ficam em `Coala-OP/docs/engineering/governanca/evolucao-agentes/`. Cada ficha liga origem, avaliação, alteração, teste, integração, ativação e reavaliação. Os relatórios da Scully permanecem em `Desktop/EVAL/Coala One`. As fichas no Git usam referências sanitizadas e evidências sintéticas, sem conteúdo financeiro ou dados pessoais.
