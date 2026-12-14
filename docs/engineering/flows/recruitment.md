# Vagas, candidatos e banco de talentos

**Compatibilidade:** guia trazido do levantamento `3f64b3cc` e adaptado à main `70aaab65`. Resultados históricos citados não são homologação desta versão; ver [integração documental](../main-map-integration.md).

**Estado:** rastreamento estático concluído na base `3f64b3c`, atualizado em 2026-09-26. Entradas, sequência, dados, controles e efeitos estão descritos abaixo e nos subfluxos vinculados. Verificação integrada pendente; comportamento implementado não equivale a regra aprovada.

A [página de recrutamento](../../../src/app/dashboard/hr/recruitment/page.tsx) usa [`RecruitmentShell`](../../../src/components/hr/recruitment/recruitment-shell.tsx), com permissões `recruitment.view/manage` e `recruitment.pipeline.view/manage`, além de acessos DP. A tela chama [vagas](../../../src/app/api/hr/openings/route.ts), [candidatos](../../../src/app/api/hr/candidates/route.ts) e endpoints por ID. Vagas persistem em `jobOpenings` no banco RH e validam vínculos com `jobRoles`, `jobFunctions`, `dp_units` e `dp_shiftDefinitions`. Candidatos usam `candidates` e `applications`; a atualização pode criar/vincular `onboardingProcesses` na [rota por ID](../../../src/app/api/hr/candidates/[id]/route.ts).

Há [listagem pública de vagas](../../../src/app/api/hr/openings/public/route.ts) e [formulário público do banco de talentos](../../../src/app/api/hr/recruitment/forms/talent-pool/public/route.ts), além da [configuração interna do formulário](../../../src/app/api/hr/recruitment/forms/talent-pool/route.ts). Essas entradas públicas exigem revisão de campos expostos, retenção e defesa contra abuso. Para mudança de status ou passagem a admissão, consultar [integração RH](onboarding-non-pj-creation.md). Ainda é necessário conferir todas as transições, autorização método a método, uploads, documentos e dados sensíveis antes de marcar `Verificado`. `npm run check` passou; não há verificação integrada registrada para esta cadeia.

## Portal e modelo de Atendente de Quiosque

A página inicial exibe o anúncio junto à marca no cabeçalho quando a consulta pública retorna vagas. A faixa e o total da seção de vagas somam as posições de cada anúncio. A faixa e o botão Escolher vaga levam à seção de vagas. O botão Banco de talentos abre o formulário de cadastro espontâneo. O deslocamento horizontal da faixa com a marca e o anúncio respeita a preferência de movimento reduzido.

No modelo do cargo Atendente, na etapa **Formulário**, o RH pode adicionar o modelo **Atendente de Quiosque** do botão Candidate-se da bio. O modelo inclui as opções, perguntas condicionais e obrigatoriedade do formulário público do Asana. Nome e e-mail usam o cadastro existente, e a pergunta de contato alimenta o telefone do candidato. Perguntas do modelo já presentes são preservadas. A descrição e a confirmação do modelo preenchem campos vazios. O RH revisa a descrição e as condições da oportunidade antes de salvar.

Atendente de Quiosque soma 25 pontos por atendimento, 20 por vendas, 15 por servir sorvete, 10 por higienização e 10 por abastecimento. Nunca fez, fez com orientação e fez com autonomia valem 0%, 50% e 100% em cada competência. O tempo relevante soma os meses inclusivos dos períodos declarados, descontadas sobreposições. Aos 6, 12, 24 e 36 meses vale 6, 12, 16 e 20 pontos, com interpolação e teto de 20. A quantidade de empregos e a conferência de venda de sorvete não alteram a nota. Período desconhecido aparece como pendência e mantém a nota parcial. A decisão da lista pertence ao RH.

## Superfícies públicas e passagem para admissão

A [lista pública](../../../src/app/api/hr/openings/public/route.ts) respeita a flag de disponibilidade, seleciona vagas abertas na janela de candidatura e devolve campos públicos com opções ativas de unidade/cargo/função. Falha capturada devolve lista vazia. [`apply`](../../../src/app/api/hr/apply/route.ts) valida campos, vaga/janela e URL de currículo, aplica controles de abuso e procura candidato por e-mail; grava candidato e candidatura em lote, usando identidade da candidatura derivada de candidato/vaga. A consulta anterior por e-mail não é garantia transacional de unicidade.

O [upload](../../../src/app/api/hr/upload/route.ts) aceita acesso interno de RH ou elegibilidade pública. No público, há flag, campo isca e limites em memória; vaga precisa estar aberta/no prazo, banco de talentos tem ramo próprio e integração exige token válido, processo não encerrado e documento pendente/reprovado para substituição. Aceita PDF/JPEG/PNG até 10 MB, confere assinatura de arquivo e rejeita PDF criptografado; foto exige JPEG/PNG. Salva em Storage com nome único/token de download, seguido por hash/extração/auditoria. Essa escrita não é atômica com a candidatura; limites em memória não garantem quota compartilhada entre instâncias.

No [PATCH de candidato](../../../src/app/api/hr/candidates/[id]/route.ts), `assertHrAccess` exige gestão. O status pertence aos valores de [`recruitment-pipeline`](../../../src/lib/recruitment-pipeline.ts); isso não impõe uma matriz geral de transições consecutivas. Reativação exige vaga aberta, verifica candidatura duplicada, normaliza etapa e pode reutilizar dados, gravando candidato/candidatura em lote antes da auditoria. Atualização normal e seus efeitos posteriores são sequenciais.

Ao contratar, valida empregador ativo/CNPJ, resolve cargo/função/modelos e reutiliza integração existente ou ID determinístico por candidato/candidatura. Grava `onboardingProcesses` e dispara os efeitos de criação aplicáveis; não recria indiscriminadamente integrações existentes. Continuação: [criação da integração](onboarding-non-pj-creation.md), [controle de etapas](onboarding-stage-control.md) e [ativação](onboarding-activation.md). Conferir candidato, candidatura e processo antes de retomar falha parcial. Testes de abuso, privacidade, duplicidade concorrente, permissão e reexecução continuam pendentes.

## Evidências da etapa 2

A [verificação por grupo](../flow-verification.md) aponta testes disponíveis e lacunas na main. Execuções do worktree de correções não certificam esta base; funções ou regras isoladas não certificam o percurso completo.

## Triagem do banco por cargo

Gestão da vaga e Banco de talentos usam o dashboard autenticado em produção. Cada cargo mantém seu quadro e sua fila de avaliação. Cadastros antigos com cargo identificável entram no quadro correspondente. Preferências genéricas continuam na consulta de cadastros anteriores. Vagas e reserva mantêm suas origens. O encaminhamento ajuda a avaliar a pessoa para o cargo ou uma vaga aberta desse cargo. A associação operacional a uma vaga continua no fluxo de reativação.

A rota de decisão exige gestão do recrutamento, valida o workspace, o cargo, a vaga e os candidatos, e grava as revisões em transação. A ficha do candidato registra o histórico por cargo, a data, o identificador do avaliador e o parecer. A fila é persistente e compartilhada entre usuários autorizados. Descarte exige motivo. Uma inscrição posterior reabre a triagem do cargo e preserva as decisões. Na mesma vaga, uma inscrição ainda ativa bloqueia duplicação; depois de descarte, a nova tentativa referencia a anterior. O formulário público do banco usa as perguntas do cargo quando configuradas e o modelo geral nos demais casos.
