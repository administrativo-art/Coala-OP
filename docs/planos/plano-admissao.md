# Plano — Trilha de admissão

> **Situação em 22/12/2026: Publicado com pendência.** Auditoria do fluxo, efetivação como CLT, ensaio com Autentique. Salário-família publicado.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

**Produto:** Coala OP

**Status:** em formação; a auditoria da admissão atual vem antes de qualquer implementação

**Última atualização:** 28/10/2026

**Responsável funcional:** RH / DP

> Plano geral da admissão de todos os vínculos (CLT, aprendiz, estágio, PJ). Começa com os itens já combinados com o RH; a auditoria da trilha atual completa a situação atual, as lacunas e a ordem de execução.

## 1. Próximo passo

Auditar a admissão atual (integração, documentos, assinatura, cadastro, períodos de vínculo e eSocial) e registrar aqui o que existe, o que falta e o que melhorar. Ponto de partida: [plano de onboarding, integração, documentos e assinatura](plano-onboarding-integracao-documentos-assinatura.md).

## 2. Itens já combinados

### 2.1 Dados do estágio na admissão

Vigência do termo de compromisso, supervisor na empresa, instituição de ensino, agente integrador e seguro contra acidentes pessoais pertencem à admissão e ao perfil do estagiário. O [plano de recesso](plano-recesso-estagio.md) usa apenas a vigência do período de estágio.

### 2.2 Efetivação de estagiário como CLT (conversão de vínculo)

Decidido em 28/10/2026: a efetivação é um **processo de conversão de vínculo derivado da admissão**, e não uma admissão nova nem um desligamento seguido de admissão.

| Aspecto | Proposta |
| --- | --- |
| Gatilho | O RH inicia "Efetivar como CLT" pela ficha do estagiário ou pelo módulo de admissão, informando data de início CLT, cargo, salário e jornada. |
| O que se mantém | Mesma conta, login, unidade, histórico e pasta documental. Não aplica o mapa de efeitos do desligamento. |
| Lado do estágio | Fecha o período de estágio na véspera da data CLT; termo de realização do estágio; aviso à instituição de ensino; cancelamento do seguro; tratamento do saldo de recesso (regras no plano geral de desligamento). Sem desativar acesso. |
| Lado CLT | Reaproveita da admissão só o que se aplica: contrato de trabalho, exame admissional, eventos do eSocial, documentos CLT que faltam e a pasta "CLT". Dados pessoais já cadastrados são só confirmados. |
| Decorrências | Novo período de vínculo CLT a partir da data. Férias CLT contam desse dia; o recesso fica no histórico ([RN8 do plano de recesso](plano-recesso-estagio.md)). Ponto e escala seguem com a nova jornada. |
| Generalização | O mesmo processo serve para aprendiz → CLT e PJ → CLT. |
| A confirmar | Contrato de experiência logo após o estágio na mesma função (contador ou jurídico). |

### 2.3 Dependentes no kit admissional

Decisão de 10/11/2026: a pessoa declara individualmente, no formulário público,
se cada filho será considerado dependente para IR na folha. Somente os filhos
marcados entram na declaração de IR. O termo de responsabilidade para
salário-família entra no kit quando o operador registra a concessão após
a contabilidade concluir a ficha de registro. A análise dos critérios legais
é informativa. As duas peças são montadas junto dos demais modelos,
integram o PDF único e usam a assinatura final do pacote. Sua geração não
concede o benefício; mudanças após a admissão preservam o kit anterior e
exigem nova peça. O corte local implementado analisa os parâmetros de 2026;
em ano posterior a tela informa que não há parâmetros para concluir a análise.

A primeira versão foi publicada em 10/11/2026. A correção da decisão manual
está em `fix/family-salary-operator-decision`; os testes dirigidos e o termo v2
foram inspecionados. O ensaio integrado com Autentique permanece pendente.
