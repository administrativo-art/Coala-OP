# Integração: formulário público e conferência de documentos

**Compatibilidade:** guia trazido do levantamento `3f64b3cc` e adaptado à main `70aaab65`. Resultados históricos citados não são homologação desta versão; ver [integração documental](../main-map-integration.md).

**Estado:** rastreamento estático concluído na base `3f64b3c`, atualizado em 2026-09-26. Entradas, sequência, dados, controles e efeitos estão descritos abaixo e nos subfluxos vinculados. Verificação integrada pendente; comportamento implementado não equivale a regra aprovada.

## Entrada e percurso

O link enviado na [criação da integração](onboarding-non-pj-creation.md) abre o formulário público servido por [`/api/hr/onboarding/public/[token]`](../../../src/app/api/hr/onboarding/public/%5Btoken%5D/route.ts). `GET` localiza `onboardingProcesses` pelo token, confere fechamento/expiração e devolve dados apropriados ao formulário. `POST` aplica limite de tentativas em memória, campo isca, tamanho de payload e sanitização; confere novamente link e estado.

1. Para vínculo não PJ, o `POST` valida identidade, contato, respostas, aviso de privacidade, ciência de alergias e decisão opcional de imagem/voz. Nome e CPF ficam bloqueados após o primeiro envio salvo liberação explícita do RH. Documentos só podem ser reenviados quando pendentes ou reprovados e os obrigatórios precisam estar anexados; o servidor aceita URLs do domínio Firebase Storage e associa hash/extração disponível. Grava respostas, documentos, snapshots/aceites, histórico de consentimento e auditoria; move `documents` para `document_review` e status `reviewing_documents` quando aplicável. [Fonte](../../../src/app/api/hr/onboarding/public/%5Btoken%5D/route.ts).
2. Para PJ, o mesmo `POST` usa validação própria de representante, poderes, banco e nota fiscal, exige aviso de privacidade e documentos obrigatórios. Atualiza a trilha PJ, fecha o link e move para conferência. [Fonte](../../../src/app/api/hr/onboarding/public/%5Btoken%5D/route.ts).

Aviso de Privacidade da Formalização: versão 1.1 desde 24/11/2026 ([texto](../../../src/lib/hr/onboarding-privacy.ts)), que acrescenta a leitura dos documentos por serviços de inteligência artificial ao compartilhamento (item 10). Cada versão tem cópia própria em `privacy_notice_versions` (`formalization_1_1`; a 1.0 continua em `formalization_1_0`), e a gravação recusa alterar o texto de uma versão já preservada. Ciência registrada na 1.0 em formalização ainda aberta deixa de coincidir com versão/hash vigentes: o formulário volta a pedir a confirmação do aviso e a ciência de alergias, sem apagar o registro anterior.
3. O RH revisa por [`PATCH /api/hr/onboarding/[id]`](../../../src/app/api/hr/onboarding/%5Bid%5D/route.ts), que exige `documents.review` para `document_status`, revisão em lote e confirmação/correção de campos extraídos. Aprovar, reprovar ou pedir revisão exige `currentStage: document_review` e arquivo auditável; reprovação em lote exige motivo. Outras ações da rota exigem `onboarding.manage`. A [interface de recrutamento](../../../src/components/hr/recruitment/recruitment-onboarding-view.tsx) envia essas ações.
4. A rota de revisão grava `documents` no processo e auditoria da ação. A transição `advance_stage` só permite sair da conferência para contador; etapas posteriores verificam ficha do contador, assinatura, validação final e integrações antes de avançar. [Fonte](../../../src/app/api/hr/onboarding/%5Bid%5D/route.ts).

### Salvar enquanto anexa e enviar depois

No vínculo não PJ, cada arquivo anexado é salvo na hora, e a pessoa pode sair e voltar pelo mesmo link. O registro fica em `onboardingProcesses/{id}/publicDrafts/current`, com as referências dos arquivos e as respostas preenchidas. O RH consulta o preenchimento em **Ver formulário**, somente leitura e com a mesma ocultação de dados sensíveis, sem abrir os arquivos ainda não enviados.

- O Aviso de Privacidade é confirmado antes do primeiro anexo. A rota de upload recusa o arquivo sem a ciência da versão vigente, também na devolução. Respostas sobre alergia só entram no rascunho depois da ciência específica.
- O envio final junta os arquivos salvos, mesmo que tenham sido anexados por um link anterior do processo. Essas referências vêm do registro do servidor. Referências enviadas pelo navegador continuam precisando ser do link atual.
- O envio é recusado enquanto faltar documento obrigatório aplicável.
- O rascunho é esvaziado na mesma transação do envio e apagado no encerramento sem conclusão. Arquivos removidos ou trocados antes do envio continuam no Storage até o descarte do processo.

### Devolução pelo RH

Na conferência de uma admissão de pessoa física com formulário já enviado, quem tem permissão de gestão da integração devolve os documentos reprovados e os obrigatórios que faltam. O RH pode devolver quantas vezes precisar.

- A pessoa recebe e-mail com os itens, o prazo de 72 horas e o link. A página mostra o motivo padronizado de cada item; outras anotações são internas.
- Com o link de devolução ainda aberto, uma nova devolução mantém o endereço e renova o prazo. Encerrado ou vencido, gera outro.
- A falha ou a recusa do e-mail aparece no painel, que permite reenviar.
- O envio exige todos os itens pedidos, fecha o link e devolve os arquivos à conferência. Se a análise automática falhar, o painel orienta a conferência manual.

### Correção campo a campo (30/12/2026)

Na conferência, o RH com `documents.review` marca um campo do formulário com uma das justificativas padrão ou um texto próprio (`mark_field_correction`, `clear_field_correction`; só na etapa de conferência, depois do envio, fora de PJ). A marcação fica em `onboardingProcesses.fieldCorrections` e a auditoria registra apenas o ID do campo. O catálogo de campos é único (`src/lib/hr/onboarding-field-corrections.ts`) e é usado pela tela do RH, pela rota, pelo e-mail e pela página da pessoa.

A devolução leva junto documentos reprovados e campos marcados. A página pública entrega e aceita somente os campos pedidos, com o valor que a própria pessoa tinha enviado; o servidor saneia o conjunto e grava apenas as chaves pedidas. Campo pedido obrigatório não volta vazio, restrição alimentar exige a ciência própria, mudança de nascimento de filho recalcula os documentos esperados e mudança de nome ou CPF pede nova guia de ASO quando ela ainda não foi enviada. O campo respondido fica como “corrigido” até o RH confirmar.

Enquanto houver campo marcado, pedido ou respondido sem confirmação, o processo não vai ao contador. O e-mail à clínica exige o documento de identidade aprovado e nenhuma correção pendente de nome ou CPF. Na reprovação de documento, `personNote` é o texto que a pessoa lê; `note` continua interno.

A tela da etapa (fora PJ) é `src/features/hr/onboarding/data-stage.tsx`: abas Conferência, ASO e Histórico, um cartão por pessoa (candidato e cada filho) e um resumo único da devolução. O Histórico é derivado das datas do próprio processo, não é a trilha de auditoria.

E2E: `tests/e2e/hr/onboarding-corrections.spec.ts` percorre marcar, devolver, corrigir e confirmar nos emuladores, sem Storage nem envio real de e-mail.

### Link da pessoa física

O link não é entregue ao RH, porque quem o tem age como a pessoa. Ele segue só por e-mail: no convite, na devolução, na liberação de correção de nome/CPF, em **Reenviar convite** e em **Enviar novo link**. Este último aparece quando o convite venceu sem envio: gera um link de 72 horas, invalida o anterior e mantém o que estava salvo. Um e-mail cadastrado errado não tem correção pela tela: é preciso cancelar a integração e abrir uma admissão manual, porque reaplicar a contratação na candidatura reaproveita a integração cancelada. O fluxo PJ não mudou.

### Carteira de Trabalho

O anexo da CTPS deixou de ser pedido. O formulário pede número e série em campo livre, para acompanhar mudanças no padrão de emissão; são obrigatórios, exceto no estágio, também na devolução quando faltarem. Arquivos de CTPS em análise ou aprovados continuam visíveis; os pendentes ou reprovados deixam de aparecer. A devolução pode pedir só o número e a série, e o processo não avança para o contador sem eles. Quando a leitura automática do anexo antigo achou os valores, o formulário já vem preenchido para a pessoa conferir. PIS continua sendo pedido.

## Dados, acesso e dependências

| Item | Operação | Controle observado |
| --- | --- | --- |
| `onboardingProcesses` no banco RH | Leitura por token, respostas, documentos, estágio e revisão | Link público com validade; `documents.review` para conferência. |
| Subcoleções `audit`, histórico de consentimento e snapshots | Registro de acesso, submissão e aceite | Escritas na rota pública; aprovação no RH gera auditoria. |
| Firebase Storage e extrações documentais | URLs, hashes e análises | Esta rota recebe referências; verificar o upload físico e regras de Storage separadamente. |
| Dados de colaborador existente | Sincronização posterior de privacidade/consentimento | Tentativa após submissão não PJ; falha é capturada e registrada. |

**Ponto de atenção observado:** o `GET` público registra `PUBLIC_LINK_ACCESSED` na subcoleção de auditoria. Isso é uma escrita durante leitura; avaliar o contrato de auditoria antes de aplicar a orientação geral de GET sem efeitos de [`AGENTS.md`](../../../AGENTS.md). **Inferência de impacto:** processo, snapshots, histórico, auditoria e Storage não formam uma transação única, então falhas parciais precisam ser tratadas ao alterar a submissão.

## Verificação e limites

Os [testes de integração de RH](../../../tests/unit/hr-onboarding) cobrem partes da política documental e de privacidade; conferir casos concretos antes de atribuir cobertura ao `POST` público, à revisão ou a uploads. Para mudança, verificar link expirado/fechado, identidade corrigida, documentos rejeitados, conteúdo sensível, consentimento, arquivo auditável e transição ao contador. O upload físico está detalhado abaixo; validação das regras de Storage e testes integrados permanecem pendentes.

## Upload físico e fronteira de autorização

[`POST /api/hr/upload`](../../../src/app/api/hr/upload/route.ts) é a entrada física. Para integração pública, resolve o token, rejeita processo fechado/cancelado/concluído ou link expirado e restringe substituição a documentos pendentes/reprovados. Aplica campo isca e limites em memória; aceita até 10 MB de PDF/JPEG/PNG com conferência dos bytes iniciais, rejeita PDF criptografado e restringe foto a JPEG/PNG. Há também ramos interno, vaga e banco de talentos; ver [recrutamento](recruitment.md).

Após conferir o tipo e o tamanho, a rota lê a estrutura do PDF com `pdf-lib`. PDFs criptografados e PDFs cuja estrutura ou páginas não podem ser lidas recebem mensagens diferentes antes do registro e do armazenamento. A rota grava os bytes originais dos PDFs aceitos.

Salva em `hr/onboarding/{token}/...` com nome único e token de download, e depois registra hash/extração e auditoria. A submissão pública do processo associa a referência posteriormente. Inferência: arquivo pode existir sem submissão concluída; Storage, extração, processo e auditoria não têm commit único. O handler usa acesso administrativo, portanto sua autorização precisa ser conferida diretamente, além das regras para acessos de cliente. Testes de expiração, reenvio, conteúdo real, URL/token de download, falha parcial e regras de Storage continuam pendentes; a localização do upload está concluída.

## Evidências da etapa 2

A [verificação por grupo](../flow-verification.md) aponta testes disponíveis e lacunas na main. Execuções do worktree de correções não certificam esta base; funções ou regras isoladas não certificam o percurso completo.
