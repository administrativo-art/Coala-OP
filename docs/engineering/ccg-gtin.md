# Consulta fiscal de GTIN no CCG

## Capacidade e condições

A integração separa status do certificado, descoberta WSDL e consulta SOAP de um
GTIN. Cada comando usa a sessão renovável oficial do Coala. Somente o backend
consome a identidade gerida; a CLI não recebe certificado, chave, senha ou segredo.
Consulta não grava produtos, NCM/CEST, aliases, custos ou estoque e não consulta o
Financeiro. Uma resposta deve ser conferida pelo C-3PO/operador para o produto exato.

Em 14/12/2026, a descoberta foi publicada e Nemo obteve WSDL autenticado HTTP200.
O binding foi conferido e fixado no código, e a consulta SOAP foi publicada.
O diagnóstico apontou comprimento de NCM em uma recusa anterior ao resultado
fiscal, sem revelar valor ou classe de status. A causa fiscal ainda não foi comprovada. Testes offline não atestam CCC ou resultado fiscal. Publicação e consultas foram autorizadas pelo
usuário. Elegibilidade no CCC é constatada pelos retornos reais, não pelo status do
certificado ou pela obtenção do WSDL.

```sh
node --import tsx scripts/financial/coala-authenticated-payment.mts rep-p-signer-status --email administrativo@coalashakes.com
node --import tsx scripts/financial/coala-authenticated-payment.mts ccg-wsdl-discovery --email administrativo@coalashakes.com --output-dir DIRETORIO_PRIVADO
node --import tsx scripts/financial/coala-authenticated-payment.mts ccg-gtin-lookup --email administrativo@coalashakes.com --gtin CODIGO
```

O status REP-P exige as permissões atuais de ponto (admin ou gestão do tempo com
acesso global). É GET exato, sem corpo/query, e projeta somente estado, titular,
validade e origem gerida. Não altera serviço/assinador/ponto. Validade não prova CCC.
O usuário autorizou explicitamente usar a mesma identidade e-CNPJ no CCG.

## Contrato e proveniência

Fontes: [MOC ConsultaGTIN](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/NFeConsultaGTIN.html),
[portal SVRS](https://dfe-portal.svrs.rs.gov.br/NFe/Documentos) e
[pacote oficial 1.00](https://dfe-portal.svrs.rs.gov.br/NFE/DownloadArquivoEstatico/?sistema=NFE&tipoArquivo=2&nomeArquivo=PL_ConsultaGTIN_v1.00.zip).
Os quatro XSD têm hashes fixados em
[`contract.ts`](../../src/lib/barcode/ccg/contract.ts). O erro editorial do MOC ao
referir schema de outro serviço não substitui `retConsGTIN` desse pacote.

O [WSDL público conferido](contracts/ccgConsGTIN.wsdl), obtido do GET oficial
`https://dfe-servico.svrs.rs.gov.br/ws/ccgConsGTIN/ccgConsGTIN.asmx?WSDL`, tem 3591 bytes
e SHA256 `3c1099ac2dcda40aaea58ece897c0342a2a64429d05ae8fe203647635d970499`.
Nenhum import/schemaURL é seguido automaticamente.

| Item fixado | Valor |
| --- | --- |
| Namespace do binding | `http://www.portalfiscal.inf.br/nfe/wsdl/ccgConsGtin` (case exato) |
| SOAP | 1.2, document/literal |
| Request/input | `ccgConsGTIN` / `nfeDadosMsg` |
| Response/output | `ccgConsGTINResponse` / `nfeResultMsg` |
| Action | `http://www.portalfiscal.inf.br/nfe/wsdl/ccgConsGtin/ccgConsGTIN` |
| Inner XML | Namespace NF-e `http://www.portalfiscal.inf.br/nfe`, versão1.00 |

[`soap.ts`](../../src/lib/barcode/ccg/soap.ts) produz somente esse envelope, usando
GTIN validado. São aceitos 8/12/13/14 dígitos/checksum e prefixo GS1 Brasil 789/790,
conforme a localização do prefixo no MOC. GTIN14 iniciado em zero é recusado.
Padding serve somente à verificação do prefixo; o código enviado e comparado nunca
é truncado, convertido em número ou confundido com outra embalagem GTIN13/14.

[`response.ts`](../../src/lib/barcode/ccg/response.ts) exige wrapper SOAP1.2 e
namespaces comprovados na consulta real. Valida UTF-8, teto 64KiB, profundidade,
ordem/cardinalidade/tipos/datas e identidade exata; GTIN/tpGTIN presentes devem ter
comprimento compatível. Rejeita DTD/ENTITY, XML desconhecido/duplicado e excessos.
Fault vira erro por allowlist, sem detalhe remoto. O parser de payload interno
permanece disponível para inspeção/testes; o cliente real exige envelope completo.

O resultado próprio preserva fonte/data/contrato, cStat/xMotivo/dhResp/verAplic,
GTIN/tpGTIN/xProd/NCM opcionais e lista CEST0..3. Status 9490 só expõe completude
fiscal quando os campos necessários estão presentes. Rejeições 9491..9496/656
suprimem campos fiscais; não são sucesso nem provocam retry. A NT permite dados
parciais 9497/9498 e o MOC diz suprimir: preservamos status/candidatos/aviso, omitindo
NCM rejeitado. A leitura de placeholders segue uma tolerância limitada, sem afirmar
conformidade XSD desses campos descartados:

| Classe do retorno | NCM | CEST |
| --- | --- | --- |
| 9490 | Opcional; se presente, exatamente8dígitos | Somente7dígitos por candidato, até3 |
| 9491..9496/656 | Descartado antes da validação semântica fiscal | Todos descartados antes da validação semântica fiscal |
| 9497/9498 | Sempre descartado antes da validação semântica fiscal | Preserva somente candidatos7dígitos; inválidos são omitidos |
| Desconhecido | Sem tolerância; validação estrita antes da supressão fiscal | Sem tolerância; validação estrita antes da supressão fiscal |

NCM presente vazio/curto não é conforme ao XSD, mesmo em rejeição. O descarte evita
que um placeholder soterre o status negativo; não corrige/preenche valor. Em9490
não há trim, padding ou inferência. Estrutura, namespaces, atributos, ordem,
cardinalidade, limites e identidade exata permanecem obrigatórios em todos os casos.
Parciais mantêm `partial_documentation_conflict` e `rejected_fiscal_data_omitted`;
este último também sinaliza o descarte seguro de candidatos CEST inválidos.
O DTO exige ambos os avisos e completude falsa para9497/9498, nunca aceita NCM
nessas classes e nunca expõe NCM/CEST em rejeição integral. Status desconhecido
não recebe tolerância nem dados fiscais. Nenhum CEST é escolhido automaticamente
ou copiado para similares.
`statusAllowsFiscalData` descreve status/completude, não conclusão tributária.

`contract.bindingVerified: true` com `verification: manual_official_wsdl_sha256`
significa conferência manual desse artefato, não CCC nem prova de handshake dos
testes. A descoberta mantém o DTO histórico `bindingVerified: false`: GET200 por
si só não faz conferência semântica de binding. `transportVerification: not_proven`
é conservador na projeção do parser/CLI e não afirma teste de TLS real.
GS1Provider JSON, cache legado e modelo CEST único permanecem separados.

## Backend, identidade e transporte

As rotas [descoberta](../../src/app/api/integrations/ccg/wsdl-discovery/route.ts) e
[consulta](../../src/app/api/integrations/ccg/gtin-lookup/route.ts) usam secureRoute,
conta ativa/admin padrão/global e workspace esperado do servidor. Não criam
permissão/IAM. Descoberta não aceita corpo/query. Consulta aceita somente um
`gtin` válido em query, sem corpo ou outros campos. Caller não escolhe host,
secretref, CNPJ, emitente, propósito ou SOAP arbitrário. Resposta é privada/no-store.

| Configuração somente RUNTIME | Condição |
| --- | --- |
| `CCG_WSDL_DISCOVERY_ENABLED` | `true` habilita descoberta |
| `CCG_GTIN_LOOKUP_ENABLED` | `true` habilita consulta, independentemente da descoberta |
| `CCG_MANAGED_IDENTITY_SOURCE` | `rep_p_existing_ecnpj` |
| `CCG_EXPECTED_SIGNER_CNPJ` | Emitente esperado, aprovado e configurado no servidor |
| `REP_P_ICP_SIGNER_PEM` | Mesma referência gerida existente, sem novo segredo/exportação |

O [loader gerido](../../src/lib/barcode/ccg/backend-discovery.ts) só acessa a fonte
após auth/escopo/flags/vínculo. Confere CNPJ ICP-Brasil, vigência e chave. Cada
resolver é vinculado exclusivamente a `ccg_wsdl_discovery` ou `ccg_gtin_lookup`;
um propósito não autoriza o outro. O import puro `icpCertificateCnpj` do DP já foi
revisado por Doc Brown; nenhum código/comportamento de ponto/assinatura mudou.

O [adapter HTTPS](../../src/lib/barcode/ccg/https-transport.ts) usa endpoint fixo,
Agent por operação, CAs ITI públicas pinadas em
[`public-trust.ts`](../../src/lib/barcode/ccg/public-trust.ts), TLS>=1.2,
hostname/SNI e verificação obrigatórios. Sem trust global, redirect, compressão,
polling, cache ou retry. Timeout total 20s e teto 64KiB são limites locais, não quotas
oficiais. Descoberta envia GET?WSDL; consulta envia um POST SOAP. HTTP não200 nunca
confirma dados fiscais; 500 SOAP Fault é sanitizado e demais recusas preservam
somente status. 656 não gera retry.

PEM/Buffer permanece no callback backend/TLS. Resolver e adapter destroem Agent e
zeram suas cópias próprias de chave e cadeia em sucesso/erro, sem alterar fonte
compartilhada do ponto. Isso não promete apagar strings JS ou memória interna de
Node/OpenSSL. Não há causa bruta, SOAP, credencial, header ou PEM na saída/erro.

A [CLI de consulta](../../scripts/financial/payment-cli-ccg-lookup.ts) valida GTIN
antes da autenticação, faz um GET somente da rota Coala e valida/projeta JSON até
16KiB. Retorna campos fiscais/proveniência por allowlist; nunca corpo SOAP/base64.
A [CLI de descoberta](../../scripts/financial/payment-cli-ccg-discovery.ts) limita
JSON 128KiB/WSDL 64KiB e salva somente artefato público em diretório 0700/arquivo 0600,
com hash/idempotência/proteção de symlinks; recusa HTTP não salva corpo IIS.

## Diagnóstico de resposta recusada

Erros mantêm código, status e mensagem pública anteriores. Somente o evento interno
recebe `metadata.responseDetails`, chave já permitida pelo sanitizador central.
O [projetor tipado](../../src/lib/barcode/ccg/response-details.ts) conserva o primeiro
estágio/motivo por enum: HTTP, XML, envelope/header/body/response/result SOAP,
retorno ou campo. Opcionais são status HTTP, categoria MIME/namespace, nome de campo
somente dos nove campos oficiais e contagem0..3/`many`. Falha remanescente de NCM
acrescenta somente `statusClass` (9490..9498/656/other) e `ncmLengthClass`
(empty/short/eight/long), por snapshots de propriedade lidos uma vez e allowlist.
Essas classes não são registradas para outro campo/estágio. Não contém strings remotas,
nomes desconhecidos, valores fiscais, charset/header bruto, SOAP ou credencial.
Categoria MIME é diagnóstico, não uma regra nova de aceitação.

UTF8, declaração, DTD/ENTITY, comentário/CDATA, sintaxe/limites, wrappers,
namespaces e identidade continuam sujeitos às mesmas recusas. A única tolerância
fiscal é a supressão delimitada de placeholders nas classes acima;9490 e status
desconhecido continuam estritos. Uma próxima chamada após rollout poderá
distinguir a classe do caso real sem registrar o NCM. Corpo anterior descartado
não permite reconstituir causa.
API/CLI não expõem esses detalhes; não há armazenamento paralelo de resposta.
O teste [de diagnóstico](../../tests/unit/ccg-response-diagnostics.test.ts) percorre
executor/AppError→reporter/sanitizador→sink real com saída fake e verifica a ausência
do diagnóstico no JSON público. Nenhuma alteração no sanitizador ou sink central.

## Verificação e custo

Testes sintéticos de [SOAP](../../tests/unit/ccg-soap-query.test.ts),
[HTTPS](../../tests/unit/ccg-https-transport.test.ts),
[backend](../../tests/unit/ccg-backend-discovery.test.ts) e
[CLI](../../tests/unit/financial-payments/payment-cli-ccg-lookup.test.ts) exercitam
contrato, permissões, status, limites, identidade, limpeza e ausência de leaks.
Não usam rede, certificado empresarial, env real ou Keychain; fakes verificam
política TLS, não handshake real.

Por comando: auth existente com leituras pontuais já limitadas, uma requisição
externa e zero leituras/escritas de coleções de negócio. Nenhum listener/cron,
consulta recorrente ou efeito colateral GET. Resultado real e elegibilidade CCC
dependem da resposta da SEFAZ após rollout e chamada autorizada de Nemo.
