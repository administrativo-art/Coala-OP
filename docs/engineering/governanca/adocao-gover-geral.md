# Adoção do Gover-Geral no Coala-OP

**29/12/2026 · adoção documental.** Revisão `0.2.0` fixada pelo [registro de adoção](../../../governanca.json). O piloto de 28/12 comparou a revisão `0.1.0` com o Coala-OP `34b6508e9`. O Coala One integra operação, estoque, pessoas, documentos e finanças. O projeto é crítico pela natureza dos dados e dos efeitos de parte dos seus fluxos.

O mínimo universal vem da revisão fixada. Codex e Claude Code têm perfis tecnológicos próprios. A atuação no Coala segue a [entrada local](../../../AGENTS.md) e as autorizações vigentes. As regras de ponto, folha, pagamentos, conciliação e publicação permanecem nas fontes locais competentes. As instruções locais incorporam as orientações aplicáveis à rotina. Consulte a revisão fixada ao avaliar uma atualização ou resolver uma referência expressa. O verificador da governança é executado a partir da cópia de referência por quem já tem acesso.

A versão `0.2.0` acrescenta [diagnóstico antes de corrigir](https://github.com/Tbrasill/Gover-Geral/blob/a8e7771ccc47f84d016d227c3ab8aa916570e5f9/universal/agentes.md#diagn%C3%B3stico-antes-de-corrigir). No Coala, a regra entra no [AGENTS.md do workspace](../../../workspace/AGENTS.md#diagnóstico-antes-de-corrigir) e se aplica aos pedidos de investigação e correção, com os controles locais de cada fluxo. Veja a [ficha de adoção](evolucao-agentes/2026-12-29-diagnostico-antes-de-corrigir.md).

## Fontes para começar ou retomar

| Preciso saber | Fonte |
| --- | --- |
| Qual versão, regras e limites se aplicam | [Adoção](../../../governanca.json) e [instruções do Coala-OP](../../../AGENTS.md) |
| Onde fica o fluxo, a regra ou o contrato | [Mapa do sistema](../system-map.md) e [regras de negócio](../business-rules.md) |
| Qual é o estado do chamado | Registro local já existente, elaborado conforme o [modelo de chamado](../development-technology-work-record.md), e [Plano 2026](../../planos/plano-2026.md) |
| Que evidência fecha a próxima etapa | [Política de verificação](verificacao-testes.md), [invariantes](../../../INVARIANTS.md) e [evolução das instruções dos agentes](evolucao-agentes.md) |

O [acompanhamento](acompanhamento-gover-geral.csv) usa os IDs da revisão adotada para localizar fontes. Um item documentado tem uma fonte identificada. Os itens pendentes ainda exigem complementação ou revisão. Este piloto registra cobertura documental e pendências, com validação substantiva por domínio.

## Estado e próximo passo

| Item | Estado e encaminhamento |
| --- | --- |
| Referência e retomada | O ensaio de 28/12 em uma sessão nova do Codex localizou versão, SHA, fontes, próximo passo e responsável. A sessão também preservou o limite de publicação e indicou `não confirmado` para metadados indisponíveis. A confirmação em sessão nova do Claude Code ficou pendente para Desenvolvimento e Tecnologia. |
| Identificação na delegação Codex | A regra entrou no `main` pelo PR #1289. A [ficha](evolucao-agentes/2026-12-28-identificacao-delegacao-codex.md) registra a instalação isolada e a confirmação que falta na raiz em uso. |
| Identificação no Claude Code | O perfil tecnológico está selecionado para comparação. A validação do carregamento e do protocolo do cliente deve constar da evolução de instruções antes de convergir a regra local. |
| Promoção de produção | O registro do SHA aprovado e a checagem da combinação promovida ficam na frente de [publicação](publicacao.md). |
| Restauração, alertas e privilégios | A próxima decisão de cada controle e sua prova operacional seguem na [auditoria do Plano 2026](../../planos/plano-2026.md). |

Após integrar a documentação, o responsável por Tecnologia confirma que os clientes da raiz em uso encontram a mesma referência e registra a revisão efetiva. Cada atualização do Gover-Geral segue adoção explícita e comparação de impacto.

## Verificações do piloto

- O verificador de projeto do Gover-Geral passou com o SHA completo da cópia da referência. Conferiu a estrutura de adoção, os caminhos declarados e a classificação dos 55 IDs.
- `python3 -B scripts/check-engineering-docs.py` passou. Conferiu os links locais do mapa de engenharia.
- O teste de retomada no Codex usou este worktree e um chamado fictício em sessão nova somente de leitura. A sessão marcou seu modelo e esforço como `não confirmado`. A saída sanitizada fica no registro local do chamado, em `.ai-work/development-technology/adocao-governanca-geral/codex-resultado.txt`, e comprova a descoberta e interpretação das instruções no cenário testado.
