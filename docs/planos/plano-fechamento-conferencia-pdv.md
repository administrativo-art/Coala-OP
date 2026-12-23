# Conferência diária da base de cupons e encerramento PDV

> **Situação em 22/12/2026: Publicado com pendência.** Publicado. Confirmar a recuperação de 12–13/12.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

Situação em **14/12/2026**: o núcleo B já está publicado, inclusive comparador, evidência da importação por linha, DTO, ficha `CashConferenceSheet` e agendamento D−1 às06h de Belém com até duas novas tentativas. Referências de publicação informadas por Nemo: main `e338` e produção `2e326`. Cash visual, fontes nativas e referências canônicas também já foram entregues. Isso **não comprova a execução completa da conferência diária nas unidades**.

A etapa C continua incompleta: diagnóstico técnico de coleta com etapa/código/evento, seleção correta dos cadastros legados sem `workspaceId`, tratamento de execução sem unidades e validação operacional D−1. Parte da observabilidade existe somente na branch local `fix/cash-conference-source-diagnostics-20261213`, HEAD `a160b0228`, ainda não integrada/publicada. Este adendo é exclusivamente documental: não executa implementação, testes de produto, coleta real ou reparo financeiro. O parecer financeiro de Leia e a consulta técnica de TARS foram concluídos antes desta atualização; evidências nominativas permanecem privadas.

## O que falta no item1 e como será demonstrado

| Situação | Estado em14/12 | Próximo passo e prova exigida |
|---|---|---|
| Comparar a importação aplicada com o encerramento oficial e a coleta atual | **Publicado** | Preservar o vínculo por linha/versão e as três bases distintas; consulta nova não certifica base antiga. |
| Mostrar a diferença por operador, terminal, canal e janela | **Publicado** | Usar a ficha existente em Conciliação→Auditoria, unidade/dia, com valores, cobertura e horário comprovado de cada base. |
| Explicar falhas da integração | **C pendente de integração/publicação** | Retornar `stage`, `reasonCode` e `eventId` controlados, preservando a comparação anterior datada; comprovar sanitização e correlação no logger. |
| Incluir unidades legadas autorizadas no job | **C pendente** | Corrigir a seleção em leitura limitada segundo a política canônica de workspace/filial, sem alterar cadastros nem contornar ACL. Provar inclusão e exclusão corretas. |
| Execução com zero unidades | **Defeito conhecido, correção pendente** | Registrar falta de cobertura técnica, nunca apresentar “conferência concluída”. Testar zero unidades e seleção parcial. |
| Comprovar rotina diária completa | **Pendente após C** | Revisão, CI, rollout e observação real D−1: unidades esperadas cobertas, diagnóstico persistido e financeiros intactos. |
| Corrigir importação divergente com segurança | **Proposta, ainda não implementada** | Definir prévia, versão esperada/CAS, revalidação das origens, escopo e efeitos isolados antes de construir o reparo assistido. Não automatizar o resync atual. |

### Etapa C proposta: falhas visíveis e cobertura efetiva

1. Integrar a observabilidade local sem afrouxar o coletor: classificação protegida por boundary, inclusive erro hostil/Proxy, enums fixos e logger seletivo. Não devolver mensagem, causa, URL, header, token ou payload do fornecedor. Uma falha gera um evento correlacionado; falha do sink não apaga o diagnóstico anterior nem altera dinheiro.
2. Corrigir a seleção de quiosques conforme a política canônica: documento com workspace explícito diferente fica de fora; ausência de workspace só pode herdar o workspace padrão autorizado `coala`, com filial válida e escopo comprovado. Não preencher cadastro real, inferir filial por nome ou incluir outro workspace. O job continua limitado às unidades e limites documentados abaixo.
3. Tornar o resultado do job honesto: zero unidades não prova que nenhum fechamento precisava de conferência. Resultado vazio ou cobertura incompleta precisa aparecer como falha/limitação técnica, sem criar diagnóstico “confere”, dia zerado, aprovação ou bloqueio financeiro.
4. Integrar e revisar as alterações; executar os testes dirigidos novos e os checks necessários, depois quality CI no SHA final. Publicar pelo fluxo normal e observar uma execução D−1 com diagnóstico versionado persistido. Comparar antes/depois dos dados financeiros, humanos, Stone, canônicos, aprovações, depósitos e boletos.

A execução de13/12 com `unitCount:0` é evidência da lacuna do catálogo, **não causa comprovada da diferença histórica de28/11**. O histórico daquela importação confirma resposta original com94 cupons; a razão upstream da ausência continua desconhecida. Nenhuma proposta deve transformar esse indício em explicação causal definitiva.

### Como a diferença aparecerá

A ficha existente deve continuar mostrando separadamente:

- **Importação aplicada:** a projeção efetivamente gravada, com evidência/versão de cada linha. Legado sem IDs conserva apenas agregados reconstruíveis e sua limitação.
- **Encerramento oficial:** filial, namespace externo do operador, terminal, código e `dt_inicial`/`dt_final`, por canal.
- **Coleta atual não aplicada:** observação posterior, com seu próprio horário e cobertura. Mesmo que confira, não substitui nem certifica retroativamente a importação antiga.

`Confere` exige bases comparáveis e cobertura comprovada. `Diverge` mostra diferença demonstrável. `Fonte ausente` e `Evidência insuficiente` preservam o desconhecido; ausência não significa0. Falha de integração fica na tentativa atual, mantendo a comparação anterior com a data original. Após C, a interface poderá apresentar motivo técnico controlado e referência do evento, sem texto externo. Janelas/terminais distintos do mesmo canal não podem ser condensados como se fossem o mesmo encerramento.

Exemplo aritmético histórico documentado, sem identificação pessoal no plano:

| Base técnica de dinheiro bruto | Valor |
|---|---:|
| Oficial do PDV | R$132,00 |
| Importação original reconstruída | R$120,00 |
| Diferença importada − oficial | **−R$12,00** |
| Consulta posterior, ainda separada | R$132,00 |

Com fundo comprovado de R$40,00, o malote esperado é R$92,00; a declaração bruta original de R$120,00 permite o derivado Coala de R$80,00 sem fundo. O PDV fornece a declaração como total, sem breakdown comprovado. A contagem física de R$81,00 permanece humana e intacta. A consulta posterior explica a diferença numérica, mas não recupera IDs históricos ausentes nem prova por que um cupom não veio. Se a cobertura/classificação necessária da janela não estiver comprovada, o DTO mantém fundo total/derivados desconhecidos, sem fabricar certeza.

Dinheiro bruto continua **recebido − troco + suprimentos − sangrias**. O fundo integra essa posição bruta; só é deduzido uma vez na comparação com o malote, com classificação comprovada. Cartões/Pix usam valores brutos, antes de taxas. Formas desconhecidas continuam em `other`; CA/fiado/conta assinada não recebem interpretação nova sem mapeamento aprovado. A janela pode exigir D−2, sem duplicar a receita diária D−1.

### Ações existentes e correção proposta

| Ação | Comportamento atual e limite |
|---|---|
| **Recarregar** | GET do diagnóstico existente. Não coleta nem corrige financeiro. |
| **Conferir fontes** | POST `daily-conference` com `{}`. No fechamento existente, coleta e compara sem alterar financeiro; pode gravar head/versão do diagnóstico em audit. Não é um GET sem escrita técnica. |
| **Ressincronizar** | POST `sync` com `{kioskId,date}`. Pode atualizar a base aberta e protege todos os aprovados na transação. Porém não oferece CAS da prévia do cliente e o serviço pode executar `autoLinkAppPreLinks` para sangrias/despesas. É ação explícita revisada, não reparo automático neutro. |

Tratamento proposto conforme a evidência:

- **Falha transitória de coleta:** reconferência escopada para obter diagnóstico atual, sem mexer em valores.
- **Unidade omitida:** corrigir a seleção C e comprovar cobertura; não alterar cadastro ou financeiro para “fazer passar”.
- **Importação antiga incompleta e coleta atual completa:** propor reparo assistido da base aberta. A prévia deverá distinguir origem aplicada/candidata/oficial, alterações por linha e efeitos adicionais; aplicar somente contra versão esperada e após reatestação das origens/escopo. CAS e separação de efeitos ainda são proposta, não capacidade entregue pelo resync atual.
- **Coleta atual completa ainda divergente do oficial:** revisar a origem PDV e seu mapeamento. Não criar cupom, ajuste, zero ou classificação fictícios para eliminar a diferença.
- **Identidade, canal ou cobertura incertos:** manter insuficiência explícita até revisão humana. Fechamentos aprovados preservam histórico; não há reabertura automática.

Corrigir a base de cupons não “corrige” a contagem física81, a declaração original120 ou o esperado oficial92 sem fundo. Valores oficiais, declarações, humanos, Stone e boletos continuam preservados. A divergência técnica não cria bloqueio de Kanban, contagem, malote ou depósito.

### Limite do agendamento e decisões ainda abertas

A rotina às06h consulta D−1. Cupom disponibilizado depois dessa consulta **não recebe backfill automático no dia seguinte**, pois o próximo job trata outro dia. A alternativa existente é **Conferir fontes** para unidade/dia explícitos; isso atualiza diagnóstico, não aplica reparo financeiro. Uma janela automática adicional de reconferência histórica, sua extensão, custo e gatilho continuam a definir. Não há promessa de cron de duas semanas ou varredura de meses.

Pendências de decisão/desenho antes de implementar reparo: contrato da prévia/CAS, efeitos isolados admitidos, tratamento explícito de vínculos de sangria/despesa e critérios de uma eventual reconferência automática adicional. A autorização anterior permanece, mas este pedido é de detalhamento e não executa essas mudanças de produto.

### Demonstração e aceitação planejadas

Os resultados dirigidos históricos de B (61+18, com sobreposição) e da observabilidade local C (13 unitários/11 focais, conforme records) são evidências anteriores, **não testes executados nesta atualização documental**. Ainda serão necessários testes do catálogo legado, workspace alheio, zero unidades/cobertura parcial e integração final C. A prova operacional posterior deverá conter data D−1, unidades/cobertura, estado/horário da comparação, evento técnico quando falhar, versão persistida e comparação dos dados financeiros antes/depois. Não chamar um job “success” vazio de conferência comprovada.

Nesta etapa de14/12: somente documentação, `git diff --check` e links locais dirigidos. Sem execução de testes de produto, APIs, scheduler, reimportação ou publicação.

## Contrato da importação efetivamente aplicada

`sourceHash` financeiro agrega origens e não é identidade de cupons. O builder captura a mesma projeção de cupons/movimentos utilizada nos valores: hashes separados de identidade e monetários, dias coletados, bucket diário e janelas. A linhagem `lines.importEvidence` tem regra semântica `pdv-cash-v2`, fingerprint próprio e `importId` igual ao fingerprint. Seu proprietário é o `operatorId` canônico da linha, namespace externo `pdvlegal.usuariopdv`; não duplica nomes, clientes, produtos ou UIDs. Humano, Stone, classificação de fundo e valores nativos não entram nos fatos de importação.

A transação aplica evidência somente à projeção que foi efetivamente gravada. Operador aprovado, com ou sem Stone, preserva linha, prova, autor/horário, origem importada e documento canônico. O manifesto global `closure.importSnapshot` conserva contagens/hashes da coleta e não certifica as linhas congeladas; suas janelas não são persistidas no parent. Dias mistos podem conter várias versões e legado. O binding deriva de cada referência realmente aplicada, não do manifesto global. DRE usa as vendas das linhas aplicadas, nunca a coleta candidata de aprovados.

Sem evidência original válida, reconstrói somente `pdvSales` e metadata recebido/troco/suprimento/sangria. Não fabrica IDs, hashes históricos ou prova por igualdade de agregados. `originalSyncedAt` só conserva committedAt comprovado e comum às linhas consultadas; nunca usa syncedAt do header para uma projeção preservada. Versões com horários distintos ou sem evidência deixam o global null. DTO expõe importVersion por operador e committedAt por linha; legacySnapshotSyncedAt é apenas registro do header legado, separado de importação original. O candidato atual permanece separado. Importado80+fundo40=120 diverge de132, ainda que candidato92+40=132 confira. Os logs históricos confirmaram94cupons na resposta original às09:01Z; a causa upstream da ausência continua desconhecida e o runtime legado não identifica o cupom sem IDs originais.

## Diagnóstico informativo e persistência

Comparador `pdv-conference-v3`: filial + namespace/operador + terminal + código + janela exatos; dinheiro bruto=recebido−troco+suprimentos−sangrias, sem dedução do fundo. Cupons/movimentos são deduplicados; conflitos recusados. Borda compartilhada não é atribuída duas vezes. D−2 coletado para uma janela não aumenta a receita do bucket diário de D−1. Ausência de terminal, operador, fonte ou cobertura não vira zero.

Fechamento existente: leitura bruta, comparação importada e candidato separado; não chama resync financeiro nem concilia sangria/despesa. Inexistente: `createOnly` persiste uma única coleta na transação, incluindo a origem nativa; corrida de criação preserva a base vencedora e a comparação se vincula a ela. Operador apenas nativo é visível, com receita importada desconhecida e Financeiro pendente, sem aprovação automática de dia vazio.

Diagnóstico fica em `cashClosureAuditLogs`: versão imutável `conference-version-<hash>` e head `conference-state-<hash>`, ambos escopados por workspace/closure. Nenhum pointer, timestamp ou diagnóstico é escrito no parent `cashClosures`. Assim a observação não dispara `cashClosureSummaryWritten`, cujo evento é somente o parent, nem atualiza caches financeiros. CAS revalida binding importado, fonte nativa persistida, ciclo de aprovação/reabertura dos operadores canônicos e head anterior. Leitura canônica é limitada50; status/approvedAt/reopenedAt/approvedSourceHash/finalização de sessão e estado do parent entram no vínculo. Contado e updatedAt não entram. Contagem humana/classificação não invalidam a comparação bruta. Replay de fingerprint idêntico não escreve nem renova o horário da comparação. Fonte falha mantém o resultado anterior com sua data; tentativa atual informa falha separadamente.

## Coleta, autenticação e orçamento

Function existente `cashClosureDailySync`:06h America/Belem, retryCount2, backend com segredo e D−1 padrão; Functions intactas. Backend secureRoute aceita data válida e não futura, verifica segredo em tempo constante e workspace fixo. O catálogo publicado filtra por workspace, com limite50 e filial explicitamente configurada, sem inferir código pelo apelido; a seleção dos legados sem workspace ainda exige a correção C descrita acima. Duas workers, cache por execução, token e usuários únicos; conferência/cupom por filial/dia e movimentos/formas por data compartilhados. Não varre meses nem cria polling.

Teto:50unidades;180s absolutos e sinal de cancelamento em cada fetch;25s por fetch;8MB/resposta;64MB por execução;20mil registros de cupons,2mil movimentos,128conferências; cobertura450KB, documentos800KB e projeção transacional8MB. Um dia comum:6chamadas PDV (token, conferência, cupons, três fontes de movimentos/formas); catálogo de usuários apenas na criação, +1. Teto F=50 e Dglobais≤2:158chamadas/tentativa; até3tentativas do scheduler. O deadline cancela requests em curso, em vez de impedir somente o início da próxima unidade. Resposta limitada, formato de movimento desconhecido ou catálogo incompleto não certificam zero. Limites são conservadores, sem promessa de duração real; exceder retorna falha/pendência, permitindo retry idempotente.

Existente com L≤350linhas/O≤50operadores: leitura bruta custa atéL+O+3docs; transação e releitura idem (query vazia cobra ao menos1). Job≤1209leituras/unidade, típico7linhas/2operadores≈36; POST acrescenta pré-leitura, até1612, mais autenticação/catálogo. São valores de uma tentativa transacional; contenção pode repetir a transação pelo SDK, mantendo os mesmos tetos por query. Persistência do diagnóstico:0writes em replay, até2 em nova versão, nenhum financeiro. Para50unidades: até60450leituras e100writes diagnósticos/tentativa (até3tentativas). Catálogo usa até51leituras main por workspace para o teto50 e o registro do job usa1write/run. Head/version são leituras por ID, sem query/index novo. Criação usa importação existente:≤350linhas+50canônicos+parent+audit=402writes, mais resumos existentes; diagnóstico continua separado. Os tetos não devem ser confundidos com custo típico medido. Nova coleta/reprocessamento de históricos exige ação escopada; não há cron de meses.

## DTO para Edna e endpoints

GET `/api/financial/cash-closures/{closureId}/daily-conference`: view, usuário ativo/workspace/unidade, retorna apenas DTO informativo. POST no mesmo path: resync, corpo estrito `{}`, coleta uma observação e retorna `{status,dto,attempt}`. Não retorna nem substitui draft financeiro. `status`=stored/unchanged/superseded/source_unavailable; tentativa falha não faz a comparação anterior parecer atual. Não bloquear inputs de Financeiro durante esta consulta informativa.

DTO v1 separa `sourceVersion`, `diagnostic`, `operators[].dailyChannels` e `operators[].conferences`. Comparação importada/candidata/oficial, cobertura e limitações são explícitas. Origem Financeiro usa `cashCountOrigin`: human, stone, stone_stale, pending ou legacy_pdv; manual_count null permanece pendente manual. Dinheiro físico é o valor humano diário/canal, sem distribuição inventada por turno. Fundo só é conhecido com cobertura completa da janela e classificação canônica/fingerprint válidos. Oficial132/120 e fundo40 permitem dedução Coala92/80; contado81 é preservado. O PDV fornece declaradoTOTAL, sem breakdown. Falta de contexto deixa `withoutFund`/fundo nulos.

Tudo é informativo: nenhum bloqueio novo de finalização/aprovação/depósito, nenhuma alteração de provas Stone/humanos/aprovados. A ficha lateral por operador e o empilhamento móvel já estão publicados sobre o DTO estável. Um GET atende o fechamento exibido inteiro; não há polling nem POST automático. Recarregar é GET explícito; conferir fontes é POST explícito ao diagnóstico, com permissão resync, separado da ação de ressincronização financeira. Nenhuma resposta da ficha substitui o draft financeiro; origem alterada/falha mantém o resultado anterior datado. A integração/revisão/CI/publicação restante é a etapa C, sob coordenação de Nemo.

## Validação e entrega

Testes dirigidos cobrem mistura aprovado antigo/aberto novo, legado sem linhagem, candidato que não certifica a base, meia-noite, fronteiras, cancelamento/dedupe/troco/movimentos, origem ausente e zero, classificação/fundo, CAS, falha preservando comparação anterior, deadline/cache injetados e rotas HTTP demo. O record registra comandos e resultados efetivos, inclusive falhas de ambiente. Quality CI será a validação integral única, revisão e rollout por Nemo.

Atores existentes `lines.countedBy`, `cashClosureOperators.approvedBy` e `cashClosureAuditLogs.userId` já têm escopo/policy e provas reais positivas conduzidas por Nemo. Prova antiga da coleção shadow `operators` não conta. Referências externas de operador no diagnóstico são descritas especificamente no guia de rastreabilidade, sem equivalência com UID nem cobertura pessoal nova declarada. Sem raw/PII real em Git.


## Correções da revisão de3b4ee37

Cada linha/canal com evidência aplicada aparece na comparação, mesmo sem janela nem fonte oficial; um operador que confere não encobre outro sem fonte. Candidato tem a mesma garantia. Zero da janela exige cupom próprio daquele operador/terminal/intervalo; cupom em outro turno não prova ausência. Pagamentos líquidos versus total são validados para todos os cupons usados na janela, inclusive D−2, compartilhando o cálculo com o builder diário, sem somar essa receita ao dia atual.

Modo estrito de movimentos e catálogo exige totalCount/totalRecords numérico válido e exatamente igual ao recebido, inclusive strings numéricas; inválido, parcial ou contraditório é insuficiência. Consumidor legado sem modo estrito permanece compatível.

Sincronização manual de cupons tem fonte nativa opcional. Falha nativa não cria sync_error nem bloqueia a importação válida de cupons: preserva esperado/declarado oficiais anteriores e humanos, informa nativeSourceStatus=unavailable e captura limitação NATIVE_WINDOWS_UNAVAILABLE_AT_IMPORT sem janela certificada. Observação diagnóstica continua estrita e conserva comparação anterior em falha. Nenhum total de cupom substitui origem nativa existente.

O hash financeiro é compartilhado em financial-source.ts por merge, native e Stone. O manifesto guarda dailyProjectionHash agregado dos fatos financeiros do bucket diário (não fingerprint raw/linhagem); ele exclui humanos, classificação de fundo, native e diagnóstico. Transição compara projeções equivalentes e conserva o sourceHash anterior se não houve mudança real, inclusive algoritmo legado, preservando approvedSourceHash. Mudança real de cupons/nativo continua detectada; D−2 da janela não vira receita diária.

Contrato06h é testado executando o callback da fonte real functions/src/cash-closure-jobs.ts, com apenas scheduler/params do SDK injetados, encaminhando header/body à rota demo e verificando schedule/timeZone/retryCount. Isso não é execução nem prova de implantação do Cloud Scheduler. Functions permanecem sem diff.

## Observabilidade após publicação —13/12/2026

B foi publicado, mas a observação real retornou SOURCE_UNAVAILABLE/diagnósticonull preservando todos os dados financeiros. GETinspect posterior retornou95cupons, sem provar o coletor bounded/nativo/movimentos; causa indeterminada, sem correção presumida. Nova branch source-diagnostics sobre main966fab1 instrumenta etapas/códigos, sem afrouxar regras, mudar dados ou adicionar rotas/perfis/IAM/Functions. Nenhum payload real foi copiado para Git.

PdvSourceStageError carrega enums por boundary, sem causa/texto externo e sem variável de etapa compartilhada. Transporte/parser recebem códigos de rejeição sem alterar condições. SOURCE_UNAVAILABLE acrescenta stage/reasonCode/eventId; helper de relatório usa AppError novo fixo sem cause original. Job registra a mesma referência uma vez por unidade/tentativa, inclusive antes de uma criação, sem double-report. Falha no sink preserva comportamento e comparação anterior; id não prova ingestão. Default sink é StructuredConsoleSink: há ingestão técnica em CloudLogging, não Firestore ou escrita financeira extra. Até50eventos/run e150nos3retries; POST um evento/falha, sem polling/retry adicional. Dados, custos de consultas e limites anteriores permanecem.

Testes dirigidos: stages reais default com URLs exatas e credenciais sintéticas; token/fetch/schema/cupom/movimentos/catálogo/parser/budget/cancelamento; concorrência sem etapa trocada; mensagens/getters/causas maliciosos não lidos nem emitidos; HTTP/job com financeiro integralmente preservado; evento único correlacionado; sink síncrono/assíncrono falho. Quality CI é gate integral, sem novo fulltypecheck/build/E2E local. Depois do rollout, um novo attempt tipado orientará a correção causal, sem POSTnative/sync de depuração.

A revisão focal e66c2c43 pediu proteção integral de classificação/guard do job contra Proxy.getPrototypeOf que lança e prova real da rejeição de movimento duplicado divergente; ambas têm regressão dirigida, sem alteração de regras. A pedido de Nemo, HTTP limitado passa a enums fixos por Response.status (401/403 autenticação,404 ausência,429 limite,5xx servidor, demais rejeição), sem ler mensagens/bodies nem devolver status cru. Não é correção causal nem fallback. O próximo attempt após rollout continua necessário para identificar a causa real.


## Execução integrada autorizada —14/12/2026

Retomada em worktree isolado fix/pdv-sync-recovery-20261214, basec7748a472. Escopo autorizado: integrar observabilidadeC; corrigir catálogo/job vazio; classificar automaticamente um fundo40 válido por operador/dia desde01/10; executar apenas pré-vínculos de compra confirmados pelo app por autoridade de serviço restrita; avaliar/reparar base aberta por prévia/CAS sem efeitos ocultos; entregar projeção eletrônica readonly com prova Stone atual verificada. Preservar humanos/nativo/Stone/aprovados/contagem/depósito/boletos e demais código publicado. Não API real, publicação ou migração por especialista.

Ordem: (1) integração seletivaC+catálogo/zerojob com testes; (2) fundo determinístico/proveniência e proteção dos aprovados; (3) pré-vínculo confirmado executor restrito/idempotente; (4) contrato de correção assistida e eletrônico paraEdna; (5) testes/gates dirigidos, documentação e congelamento para revisão/CI/Nemo. Novos efeitos ou arquitetura maior serão comunicados antes de ampliar. Nova UI fica com Edna após DTO estável. Fontes Stone reais continuam sem prova de funcionamento após última falha reportada13/12; nenhum valor presumido.


### Checkpoint backend local para TARS —14/12/2026

Implementados localmente: delta C por caminhos seletivos (não checkoutB inteiro); catálogo explicitamente scoped +3 IDs/filiais coala comprovados e dedupe; zero job503/falha técnica; fundo40 único com origem automática e proteção de troco; executor app confirmado restrito, sem falso contexto/UID, retomável também para cabeçalho existente; DTO eletrônico readonly com prova atual/íntegra. Núcleo B publicado não foi refeito, UI não foi alterada. Functions sem diff. Ainda não houve commit/push/rede real/publicação por especialista.

Validação efetiva:12unitáriosC+fundos,2server-unit eletrônicos,15casos de integração (13pass no pacote+2bridges repetidos após corrigir fixture de conta para dre_position vigente),1callback da Function real com boundarySDK injetado,1regressão privacidade. Primeira integração não executou asserts por import incorreto, corrigido. Grafo backend dirigido passou; não fulltypecheck/verify/build. Gates e hashes no record.

Nemo revalidou fonte Stone hoje em preview readonly: crédito/débito elegíveis em26/11; Pix não confirmado por pix_refunds_unproven. Nenhum apply/contagem alterada; elegível não é confirmado e depósito não é bloqueado. Lote real posterior pertence a Nemo após rollout e prévia fresca, não ao especialista.

Consulta TARS antes da próxima etapa:4gaps exatos de fontes pessoais preexistentes (descoberta negada, nenhuma live fictícia); orçamento/retomada do bridge (pendência própria não dispara retry por si e teto por unidade100links, deadline global ainda requer adjudicação); desenho mínimo do reparo assistido com prévia/CAS dentro da transação/reatestarfonte e sem autoLinkAppPreLinks oculto. Nova rota/reparo NÃO foi codificada. Resync antigo mantido compatível. Não prometer backfill automático. Edna liga ficha e DTO existentes após contrato revisado.


### Adjudicação TARS14/12 — implementação final autorizada

Quatro gaps preexistentes aceitos como exceção técnica delimitada nesta consulta, descoberta genérica continua negada/não live. Bridge só usa dataset completo fresco da MESMA execução e exige fingerprint candidato=persistido na transação mais tuple confirmado no app, sem inventar fingerprint histórico. Envelope3unidades/1linkporunidade/3linksrun, txmaxAttempts2,5379reads/shareddeadline/reserva commit; continuação mínima no job existente ligada ao ordered source set, sem retry cego de resultado incerto. Reparoassistido passa a implementação separada coupon-only: movimentos comprovadamente iguais, prévia/applyhash+CAS completo, nenhuma política/fundo/native/contagem/Stone/aprovado/sessão/depósito/boletos/autoLink alterados. Novos/removidos IDs podem ser recusados conservadoramente. Testes focais adicionais e revisão antes publicação.


### Marco final de backend local14/12 — ainda não publicado

C/catálogo/fundo/prova app foram complementados conforme TARS: bridge exige candidato completo same-run e fingerprint de todos movimentos do operador=persistido, budget5379reads/3unidades/1linkporunidade/3run/2attempts, shareddeadline anteswrite e continuação no job existente; pending/deferred já não ficam verdes. Prova não retryável avança cursor, fonte alterada reinicia, uncertain exige consultar estado antes de repetir. Os4gaps preexistentes foram aceitos como exceção técnica delimitada desta consulta, descoberta permanece negada/não live.

Reparo dedicado implementado localmente: strictpreview/applyhash, CAS forte, apenas cupons com movimentos/nativo comprovadamente iguais. Protege cutoffhistórico, aprovações parciais porlinha, contagem/atores/drafts, Stone/vínculos e cashDepositPolicy. Não usa upsert/resync genérico ou autoLink; originalRessincronizar fica compatível/explicita. Manifesta coleta separada de aplicação; lineage porlinha não certifica candidato de aprovado congelado. Audit mínimo de hash/deltas/locators com namespace, sem duplicar snapshot pessoal completo. UI na ficha existente fica com Edna.

Provas novas efetivas:3budgetunit e grafo backend dirigido;11integrações repair/fresh primeiro pacote, depois6fresh/continuação+1ACL; sem somar repetições como casos novos. Callback/C/eletrônicos/privacidade verdes anteriores reutilizados onde inalterados. Não executado fullverify/build/globaltypecheck. Falta revisão independente/CI/UI/rollout/observação real das3unidades e recuperação12/13 porNemo. Sem operação real ou publicação por especialista. Logs/manifests no record; fonteStone14Dec previewreadonly funcionou, crédito/débito eligible não confirmed, Pix refunds unproven sem inferência.

### Interface local validada — 14/12/2026

Toolbar global do diário lista a prévia do fechamento inteiro antes de aplicar por hash. Dinheiro compara posições120→132 com oficial132; vendas80→92 são nota separada. Agregados legados e operadores aprovados mantêm limitação/elegibilidade visíveis. Rascunho, época de navegação e lock de apply impedem aceitar resposta antiga ou perder edição. Sucesso exige conferir fontes novamente;409 pede nova prévia e resultado de transporte incerto exige consulta explícita antes de nova tentativa, sem retry automático.

Crédito/débito/Pix são readonly pelo DTO eletrônico; confirmação somente com prova atual persistida, sem inferência por preview/esperado ou recebimento bancário. Canais saem do autosave manual; resumos físicos visuais usam sócash. Contagem para depósito, nativos/declarados/fundo, vouchers/outros, análise mensal e regras internas de aprovação permanecem no escopo anterior.

13unitários UI e1E2E crítico DEMO passaram, com grafo TypeScript dirigido. O E2E simula todas as APIs financeiras: comprova fluxo, conservação e corridas de interface, não persistência/banco real nem timeout pós-commit. Capturas desktop/móvel inspecionadas. Revisão independente, quality integral, promoção, consultas reais e recuperação12/13 continuam pendentes com Nemo.


### Revisão focal do candidato local —14/12/2026

A revisão independente reprovou o candidato `1f1b2953`; correções backend locais cobrem serialização estrita do job, origem obrigatória da compra no executor, precedência manual/automático com aprovados preservados, cobertura única por fato/canal/janela, oficial fresco da prévia, ACL completa do lote, DTO eletrônico recalculado após salvamento e digest específico server-only da prova de troco. Consulta exata de recibo foi adicionada ao contrato existente; ausência mantém resultado incerto. Testes focais backend passaram; ajustes UI e nova revisão/CI/publicação ainda pendentes. Autorização de publicação foi reafirmada, mas nenhum push/merge/rollout foi feito nesta etapa pelo implementador. Não há mudança de regra de aprovação/depósito nem nova conciliação financeira automática.


Recuperação assistida de dias ausentes: modo `sync.createOnly=true` adicionado com guarda transacional de escopo/ausência e `didImport`, sem autolink nem gravação de erro financeiro nesse modo. Isso protege a criação concorrente por outro administrador, sem alterar o modo normal ou executar recuperação real nesta etapa. CI identificou três regressões backend estáticas (ordem canônica de fontes e regex antiga da origem); corrigidas de forma delimitada e verificadas nos arquivos afetados. Nova revisão/CI/publicação permanecem com Nemo.


Correção causal posterior: a falha `supplies_validate/MOVEMENT_COVERAGE_INCOMPLETE` na coleta de dezembro foi comprovada por consulta oficial de Nemo: endpoint desde-data inclui o dia posterior. Delta local valida/deduplica o lote estrito antes do recorte diário e testa a janela cumulativa de dois dias; revisão/CI/rollout ainda necessários antes da recuperação operacional. Isso não comprova a causa upstream da ausência histórica do cupom de novembro, que permanece desconhecida. Valores oficiais/declarados/contagens/provas/aprovações/depósitos permanecem inalterados por esse ajuste de seleção.
