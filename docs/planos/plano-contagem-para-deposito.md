# Contar para depósito — contrato independente da auditoria

> **Situação em 22/12/2026: Publicado com pendência.** Fase 2 habilitada. Falta provar a trilha real até o depósito.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

Data:13/12/2026. Estado: contrato escolhido por Gandalf/TARS/Leia e autorizado pelo usuário; fase1 backend publicada e verificada por Nemo em8b40261/rollout004/100%tráfego com11índicesREADY e entrada fechada. UI e habilitação fase2 versionada implementadas e validadas localmente; revisão/CI/promoção pendentes. Nenhuma operação financeira real na validação da interface.

## Situação atual e decisão

A sessão existente recebe operadores pela aprovação do fechamento. A nova entrada registra a contagem humana na sessão como origem financeira independente. A auditoria consome evidência congelada/versão posteriormente. Sem cupom/PDV/Stone/sangria/suprimento/justificativa/aprovação como pré-condição de disponibilidade. Não criar fechamento sintético, receita, DRE, cobrança ou recebimento.81 contados disponibilizam81, sem deduzir fundo novamente; vazio é inválido, zero explícito é válido.

Contrato canônico: `cashCountingSessions/{sessionId}/operators/{id}` com source manual_deposit|legacy_approval, version, refDate, operador externo pdvlegal.usuariopdv separado do contador main.users, valor/instante/ator servidor e closureId opcional. `finalizedAt` é chave estável, sem falsificar autoria legada. Reserva durável única `cashCountingOperatorKeys/{SHA-256(workspace,unit,date,namespace,operator)}`; transação reserva+contagem+agregados+audit. Reenvio idêntico recupera vínculo; diferente exige correção versionada com motivo/permissão e sem histórico de emissão.

## Ordem da implementação

1. Conferir sessão/composição/alocação/emissão e resolvedor de legado limitado e exato; implementar readguard da reserva manual em TODOS os produtores concorrentes; fatos legados canônicos serializam com o pré-voo, sem criar novo estado de reserva legada.
2. Identidade autorizada independente de importação, catálogo PDV por filial/vínculos explícitos e ACL antes de detalhes.
3. SecureRoute GET/POST operators e correction; validação transacional, repetição, zero e agregados.
4. Auditoria consome referência/versão com CAS; aprovar/reabrir não aloca/detacha fonte manual mesmo com boleto emitido/pago. Import/Stone/PATCH preservam evidência.
5. Fase1 autorizada: sessão/DTO e disponibilidade para composição normais. Relatórios secundários e cash-flow-study ANTES da composição/lote ficam explicitamente fora desta entrega; ausência nessas visões não prova zero. Preservar Functions DRE e regras bancárias/denominações/moedas/teto5000.
6. Inventário/ACL/índices/custos/documentação, regressões unitárias/HTTP em DEMO e handoff DTO para Edna. Revisão/CI/publicação por Nemo.

## Legado e segurança financeira

Pré-voo exato e limitado percorre closure+canonicaloperator+cashline, operadores de sessão (limite2), itens/ajustes (101), união de sessões/lotes/splits/ajustes/interCobrancas/Ledger (até100refs). Referência quebrada/ambígua/limite impede somente aquela chave; nunca concluir ausência por primeira página ou closureIds vazio. Rascunho humano só por adoção explícita, preservando autor/hora; automático/Stone nunca humano. Aprovado/pendingallocator/split/emitido/incerto/pago não pode gerar segunda inclusão. Diretório de policies real conferido por Nemo: somente agosto2026 dre_only; preservar sem exceção. Outubro+ sem policy explícita=standard.

Todas unidades/workspace e gestão de sessão validados no servidor. Aprovar permite contar, reopen permite corrigir, bankissue permanece próprio. Identidade por ID/namespace e filial exata; filialnull somente com vínculo inequívoco pdvAccesses/pdvOperatorIds compatível. Kiosks legados sem workspaceId herdam apenas WORKSPACE_ID padrão coala, com filial válida. Sem backfill real.

## Validação e limites

Testar ausência de fechamento,81semfundo,zero/null,retry/races crosssession,legado/splits/emissãoincerta,correção pré/pósemissão,ACL multiunidade,identidade sujeito/ator,importtardia/CAS e auditoria após emissão sem efeitos no depósito. Somente testes dirigidos; fulltypecheck/verify/build no CI final. Novas fontes pessoais ficam com consulta live positiva pendente até contagem humana legítima, sem fixture como evidência. Publicar índices/guardas/leitores antes da entrada nova. Reversão preserva leitores/claims e desabilita novas entradas; não voltar a versão que desconheça dinheiro já registrado.

## Interface progressiva

Implementada localmente por Edna: sessão por unidades/cards e modal progressivo Data→Operador→Valor; sucesso atualiza card, limpa campos e mantém modal aberto, erro preserva. CentsInput BRL e zero distinto de vazio. Duplicidade mantém sessão original sem transferir agregados para a atual; adoção humana é explícita, correção é separada e versionada. Auditoria consome contado independente readonly e mantém nativos132/120, comparáveis92/80 com fundo40 e humano81, snapshot anterior separado e reconferência CAS. Cartão/Pix não bloqueiam o registro. Contratos backend e índices não mudam nesta etapa. Após verificar a fase1, Nemo autorizou incluir habilitação fase2 versionada apphosting/RUNTIME no candidato. Revisão independente, CI integral e promoção permanecem com Nemo.

## Checkpoint backend

43/43 integrações DEMO e30/30 unitários passaram; catálogo/provider mockados, nenhuma API real. Contrato HTTP/DTO, CAS da auditoria, gate defaultfalse, limites/custo e lacunas documentados no [guia](../engineering/flows/count-for-deposit.md). Os11 índices estão no arquivo financeiro e preflight somente leitura de Nemo confirmou todos ausentes; implantação só após main validado. Índices, tráfego100% protegido e habilitação fase2/UI são pendências de publicação, não aprovação financeira. Guardas/leitores permanecem ligados com entrada fechada. Sem alterações de Functions.


## Revisão independente e correções73275106c

Primeiro candidato reprovado em9pontos: snapshots aprovados ao aprovar outro operador, stale após correção, vínculo implícito HR, ACL original antes de dados pessoais, tipo do finalize, atribuição agregada legada, recorte temporal, PATCH/reautoria e inventários. Corrigidos no mesmo backend, sem UI/relatórios secundários. Projeção financeira histórica aprovada fica congelada; nova evidência é atual e separada, com depositCountAuditState current/stale/unknown e reconferência CAS. Nova entrada limitada a outubro2026+, sem alterar histórico/dre_only de agosto. Matriz de superfícies e document-person-traceability atualizados. Rodada dirigida e compilação backend com limites/resultados no record; ainda sem alegar CI integral ou publicação.


## Revisão focal3b0729513

Três bloqueios tratados: cadeia de TODOS lotes referenciados comprovada antes de certificar chave livre (100refs/100itensglobais/parentACL), cinco consumidores da sessão migrados a secureRoute/resumo autorizado antes de detalhes, e remoção da criação de novas reservas legadas que prendiam o ciclo de reabertura. Decisão técnica de simplificação: guardas legadas consultam chave manual na transação e escrevem fatos canônicos já lidos pelo pré-voo; prova de corrida valida único direito/total, não exige um único HTTPsucesso. Reserva manual durável preservada; sem apagar/reassociar reserva defensiva desconhecida. Teste novo com server-only movido à etapa tests/server-unit/react-server já existente, corrigindo a falha CI sem hook/global waiver. Resultado final/manifesto v2 no record, sem inventar SHA futuro. Fase1 mantém flagfalse/11índices/UI/infra/prova live pendentes.


## Revisão focal3ea0422a5 — dois caminhos finais

Propagar contexto autorizado até helpers de associação/desligamento, não somente controllers. Validar approve/reopen+gestão+workspace+TODAS unidades antes de registros/composição; localizar todos callers, sem modo trusted por omissão e sem framework de autoridade. Rejeitar contradição explícita de closureId exato contra unidade/data, inclusive tipo inválido/null; ausência real permanece distinta. .reopen permanece secureRoute para todos métodos. Nenhuma alteração de negócio, UI, Functions ou índices além dos11. Resultados dirigidos, baseline de testes legados e manifesto v3 registrados no chamado antes de revisão/CI.


## Disponibilidade pré-composição e separação de telas —13/12/2026

Direção atual do usuário: separar Auditoria de caixa no grupo Conciliação e concentrar Financeiro em Contagem para depósito reunida à composição/boletos. Internos/regras futuras da auditoria estão SUSPENSOS nesta entrega; nenhuma nova regra de aprovação/reabertura será definida aqui. Backend limitado ao bloqueio real de disponibilidade quando outros operadores do mesmo dia já possuem contagem canônica ainda sem lote. Exigir prova completa desses valores, da ausência da chave alvo e da etapa pré-composição, sem duplicar record+item e mantendo claims/race/ACL/limites. Ausência de lote isolada não prova liberdade. UI será entregue separadamente por Edna usando APIs/registros existentes; sem novo direito, migração, namespace ou alteração financeira real.

Implementado ramo alternativo de prova em `deposit-source.server.ts`: conjunto canônico completo≤50, registros exatos das sessões autorizadas, etapa explícita pré-composição e query histórica limitada por sessão. Agregado não explicado ou histórico de composição mantém bloqueio. Não altera DTO, campos legados ou auditoria. Resultado dirigido:6 integrações novas e1 corrida existente legado/manual passaram nos emuladores DEMO; gates/manifesto no record. Nenhum índice além dos11 já previstos; consulta reutiliza workspaceId+countingSessionId. Interface, navegação integrada e publicação ainda não executadas nesta etapa.

## Adendo explícito: corte histórico da auditoria

Usuário pediu incluir no mesmo release: datas até30/09/2026 encerradas por corte histórico/sem documentação; desde01/10/2026 normal. A única exceção ao adiamento dos internos da auditoria é essa política. Implementar projeção de leitura versionada somente para coala, disposição separada de status financeiro, contadores próprios da auditoria e helper para dias inexistentes sem criar documentos. Preservar todos valores/aprovações/snapshots/depósitos/sessões/bankcredits/DRE e o mínimo de outubro da entrada manual. Outros workspaces não afetados. A configuração é reversível sem migração. Nenhuma query, índice, escrita ou Function adicional.

Contrato estável para Edna: dias retornam `auditDisposition`; meses retornam `auditSummary`; helper `cashClosureAuditDisposition(workspaceId,date)` atende calendários sem dados. Usar apenas esses campos para excluir pendências antigas e rotular histórico, sem chamar aprovado/conciliado. Preservar Análise atual em Auditoria e integrar Contagens+Depósitos/boletos no Financeiro em interface simples. Validação focal e manifesto no record; sem repetir suítes de disponibilidade já aprovadas. Mapas finais serão regenerados junto à mudança de navegação da interface.


## Navegação mínima —13/12/2026

Contagem para depósito é acesso principal de Financeiro em `/dashboard/financial/cash-counting-sessions`: duas abas simples Contagens e Depósitos/boletos. Contagens reaproveita sessões ativas/histórico com Todas as unidades por padrão, sem dias pendentes do PDV ou consultas mensais. Nova sessão/detalhe usam os mesmos IDs/modelos em `/new` e `/[sessionId]`. Finish abre a aba bancária do hub com sessionId original. Depósitos é visão GLOBAL autorizada com componente existente, sem atribuir totais globais aS1 ou inferir vínculos para histórico/moedas/ajustes semSID. Somente a aba autorizada é montada: count-only não chama banco e bank-only não carrega detalhe de contagem. Sem POST no render/polling/provider novo. Aliases antigos preservam IDs/query e #deposit-ID em destino local fixo.

Auditoria de caixa em `/cash-closures` recebe apenas a Análise existente, com resumo/calendário/pendências, sem CTA/lista de sessão. Corte até30/09/2026 usa projeção e contadores separados: Encerrado por corte histórico — sem documentação. Dias sem documento são apresentados sem gravação sintética; approvedDays/status financeiro/pagamentos reais não são convertidos. Desde01/10normal. Interior da auditoria e redesenho ficam posteriores. UI local candidata à revisão/CI/publicação por Nemo; sem operação financeira real.
