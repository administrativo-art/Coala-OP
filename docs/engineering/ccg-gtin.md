# Consulta fiscal de GTIN no CCG

## Estado local em 14/12/2026

O comando `rep-p-signer-status` da CLI oficial consulta **somente metadados** da
rota existente. Parser, resultado fiscal e cliente com transporte injetado CCG
estão preparados e testados offline. Há adapter NodeHTTPS/mTLS para descoberta WSDL futura, sem execução autenticada
nesta etapa. Endpoint e CLI de descoberta estão na entrega cuja publicação/ativação o usuário autorizou; a consolidação está em andamento, sem rollout desta entrega comprovado. Não há serializer ou consulta SOAP/GTIN operacional.

```sh
node --import tsx scripts/financial/coala-authenticated-payment.mts rep-p-signer-status --email administrativo@coalashakes.com
```

Reutiliza sessão/renovação oficiais e exige as permissões atuais da rota: admin ou
gestão do tempo com acesso global às unidades. O transporte aceita somente GET
exato de `/api/dp/time-recording/signer-status`, sem query, fragmento ou corpo;
nenhuma outra rota DP é liberada. A saída projeta estado, CNPJ titular, validade,
dias/marco de aviso e origem gerida REP-P; omite chave, certificado, subject,
fingerprint, tokens e objetos brutos. Erros de transporte/resposta/autenticação
são sanitizados. 403/404 não autorizam ampliar permissões nem publicar.

O status é do e-CNPJ gerido para **assinatura de ponto**. Validade desse material
não prova elegibilidade no CCC. Em decisão posterior, o usuário autorizou usar esse mesmo e-CNPJ também no CCG; essa finalidade tem vínculo explícito. Em decisão posterior, autorizou finalizar/publicar e consultar CCG; Nemo coordena a implantação e a descoberta após confirmar o rollout.
Nenhum segredo é lido, copiado ou exportado pela CLI. O serviço/assinador/ponto e
seus contratos normativos não foram alterados. Credenciais e resultados reais
permanecem nos mecanismos/registros privados autorizados.

## Contrato e proveniência

Fontes: [MOC Consulta GTIN](https://moc.sped.fazenda.pr.gov.br/NFe_NFCe/NFeConsultaGTIN.html),
[portal oficial SVRS](https://dfe-portal.svrs.rs.gov.br/NFe/Documentos) e pacote
[PL ConsultaGTIN1.00](https://dfe-portal.svrs.rs.gov.br/NFE/DownloadArquivoEstatico/?sistema=NFE&tipoArquivo=2&nomeArquivo=PL_ConsultaGTIN_v1.00.zip).
Os quatro XSD oficiais do pacote têm hashes fixados em
[`ccg/contract.ts`](../../src/lib/barcode/ccg/contract.ts). Incluem o leiaute e os
tipos básicos, além das raízes `consGTIN`/`retConsGTIN`. Artefatos públicos e
hashes foram preservados privadamente no chamado, sem certificado da empresa.

O MOC referencia editorialmente um schema de retorno de outro serviço; o parser
segue `retConsGTIN` do pacote oficial. A NT2022.001 permite dados parciais em
9497/9498 e o MOC diz suprimi-los. O resultado preserva status/proveniência e marca
essa divergência; nunca disponibiliza NCM rejeitado como código válido.

[`response.ts`](../../src/lib/barcode/ccg/response.ts) valida UTF-8, teto local de
64KiB, estrutura, namespace padrão NF-e, versão1.00, ordem/cardinalidade, datas e
tipos do leiaute. Rejeita DTD/ENTITY e recursos XML desnecessários ao contrato,
campos desconhecidos/duplicados e GTIN divergente. Reutiliza o validador de GTIN
existente. O payload de dados é aceito diretamente; não adivinha wrapper de
sucesso SOAP. SOAP Fault só gera erro por allowlist, sem conteúdo técnico bruto.

O resultado próprio guarda fonte, data de obtenção, contrato/hashes, cStat,
xMotivo, dhResp, versão da aplicação, GTIN/tpGTIN/xProd/NCM opcionais e lista
CEST0..3. Nenhum CEST é escolhido automaticamente. `statusAllowsFiscalData`
descreve somente a completude/status dos campos, não uma classificação tributária
definitiva nem autenticação do transporte. `transportVerification: not_proven` e
`bindingVerified: false` permanecem explícitos nesta etapa. Rejeições suprimem
dados fiscais;9497/9498 são parciais, com NCM omitido e aviso de conflito documental.
Quando GTIN e tpGTIN estão presentes, o tipo deve corresponder ao número de
dígitos retornados; divergência invalida o XML antes de oferecer dados fiscais.

Dados CCG representam informações do dono da marca via GS1/CCG, para o GTIN exato;
não autorizam aplicar código a similares nem gravar automaticamente em produtos.
Este resultado não usa GS1Provider JSON, modelo de CEST único ou cache anterior.

## Transporte e gates reais

[`client.ts`](../../src/lib/barcode/ccg/client.ts) mantém transporte injetável.
[`https-transport.ts`](../../src/lib/barcode/ccg/https-transport.ts) implementa canal
NodeHTTPS específico para **GET exato `?WSDL`**, com Agent próprio por operação:
CAs públicas fixadas, TLS mínimo1.2, validação nativa de hostname/SNI, verificação
TLS obrigatória, sem redirects, timeout total20s e teto64KiB, sem compressão.
Não usa trust global, fetch de CA em runtime, retry ou cache. Limites são locais,
não quotas oficiais. O agente é destruído ao encerrar. Erros têm allowlist e
nenhuma causa/opção/certificado/chave em sua mensagem.

A porta backend-only
[`CcgManagedIdentityResolver`](../../src/lib/barcode/ccg/managed-identity.ts)
recebe workspace/emitente/CNPJ e propósito específico de descoberta; material
transitório fica no callback gerido. O Buffer PEM já gerido é usado apenas no callback backend e no TLS nativo, sem exportação para CLI/API/arquivo.
O adapter confere escopo/propósito, certificado presente e vigente e correspondência
da chave. O [resolver concreto](../../src/lib/barcode/ccg/backend-discovery.ts)
usa somente a fonte gerida já existente, após validar finalidade e CNPJ esperado.
Confere CNPJ ICP-Brasil por otherName/CN e chave correspondente. Os Buffers próprios
da chave e cadeia de certificados são zerados no resolver e adapter, em sucesso
ou erro; nunca altera Buffer/cache do ponto. Isso não garante apagamento de
strings JavaScript ou memória interna de Node/OpenSSL. A
validação local não prova CCC ou revogação ICP-Brasil. Não há argumento de senha,
PFX, secretref ou certificado enviado pelo caller.

Há import **puro** de `icpCertificateCnpj` do módulo DP; nenhuma assinatura ou
fonte DP mudou. A revisão Doc Brown do import puro foi concluída nesta entrega; não equivale a homologação de assinatura fiscal, CCC ou consulta real.

A descoberta preserva HTTPstatus/hash/data/tamanho. HTTP200 só disponibiliza
artefato XML com raiz WSDL correta; em403/outros erros o corpo não é devolvido.
Obter WSDL não promove `bindingVerified`: namespace/action/wrappers de SOAP ainda
precisam de conferência oficial. `exchange` SOAP falha **antes** de resolver
identidade ou enviar, por `assertCcgProductionReady`. Não existe serializer.

O trust foi resolvido em incremento posterior: CAs oficiais
[raizICPv10](https://acraiz.icpbrasil.gov.br/credenciadas/RAIZ/ICP-Brasilv10.crt) e
[SERPROSSLv1](https://acraiz.icpbrasil.gov.br/credenciadas/SERPRO/v10/p/AC-SERPRO-SSLv1-v10.crt)
estão versionadas como material **público** em
[`public-trust.ts`](../../src/lib/barcode/ccg/public-trust.ts), com origem e SHA256DER.
Hashes e assinaturas da raiz/intermediária são conferidos localmente. O diagnóstico
TLS anterior foi superado: TARS confirmou TLS+hostname em trust isolado e recebeu
HTTP403 no GET WSDL público, sem certificado cliente.403 genérico não prova por
si só exigência de certificado cliente. Nenhum trust global mudou e nenhum
certificado da empresa foi lido. Não haverá exploração de rede repetida nesta etapa.

## Backend e CLI de descoberta preparados localmente

[`GET /api/integrations/ccg/wsdl-discovery`](../../src/app/api/integrations/ccg/wsdl-discovery/route.ts)
usa secureRoute, conta ativa, administração padrão e escopo global/workspace do
servidor. Não aceita query ou corpo: caller não escolhe CNPJ, emitente, host ou
segredo. O emitente é `existing-managed-ecnpj`, com CNPJ esperado apenas na
configuração gerida de servidor. O [binding runtime](../../src/lib/barcode/ccg/backend-discovery.server.ts)
falha fechado sem a configuração esperada. A entrega configura estas flags somente em RUNTIME em `apphosting.yaml`:

| Configuração de servidor | Ativação autorizada desta entrega |
| --- | --- |
| `CCG_WSDL_DISCOVERY_ENABLED` | `true`, disponível após rollout confirmado |
| `CCG_MANAGED_IDENTITY_SOURCE` | `rep_p_existing_ecnpj`, finalidade expressamente autorizada pelo usuário |
| `CCG_EXPECTED_SIGNER_CNPJ` | Metadado do emitente já aprovado, configurado em RUNTIME no App Hosting; sem hardcode no handler ou fixtures |
| `REP_P_ICP_SIGNER_PEM` | Mesma referência gerida já existente no App Hosting; sem novo cadastro/segredo ou exportação |

Configuração preparada para a publicação autorizada; ativação/rollout ainda não
comprovados nesta consolidação. O getter de material só é chamado depois
de auth/tenant/admin/flags/vínculo conferidos. API projeta apenas status,hash,data,
tamanho e artefato WSDL público limitado; recusa403 do serviço não devolve detalhe
IIS. Não há consulta GTIN, assinatura de documento ou escrita de cadastro.

```sh
node --import tsx scripts/financial/coala-authenticated-payment.mts ccg-wsdl-discovery --email administrativo@coalashakes.com --output-dir DIRETORIO_PRIVADO
```

O comando depende da nova API e só deve ser executado após confirmar a publicação desta entrega. Chama
somente essa rota Coala, reutilizando autenticação oficial; nunca recebe PFX,
senha,secretref ou URL. Valida JSON limitado128KiB, WSDL64KiB,hash/tamanho e grava
arquivo0600 em diretório próprio0700 sem symlink, com nome porhash e reutilização
idempotente. Divergência não sobrescreve; falha de gravação remove cópia parcial.
Saída mínima é status/hash/bytes/path/reuso, sem header/token/chave/certificado ou
base64 bruto.403 remoto retorna sómetadados, sem arquivo. Não segue imports ou
schemaURLs do WSDL. A CLI está em
[`payment-cli-ccg-discovery.ts`](../../scripts/financial/payment-cli-ccg-discovery.ts).

Publicação e ativação foram autorizadas pelo usuário e estão em preparação, após
as revisões locais. Nemo deve confirmar o rollout antes do primeiro teste
autenticado controlado de descoberta com a identidade já autorizada. Depois,
confirmar elegibilidade do emitente/CCC e
obter/conferir binding oficial antes de implementar serializer/consulta GTIN.
Nenhuma chamada autenticada real foi feita por esta implementação.

## Verificação e custo

Testes sintéticos: [`ccg-https-transport.test.ts`](../../tests/unit/ccg-https-transport.test.ts), [`ccg-gtin.test.ts`](../../tests/unit/ccg-gtin.test.ts) e
[`payment-cli-rep-p-signer-status.test.ts`](../../tests/unit/financial-payments/payment-cli-rep-p-signer-status.test.ts).
Testes adicionais cobrem [backend](../../tests/unit/ccg-backend-discovery.test.ts) e [CLI/writer](../../tests/unit/financial-payments/payment-cli-ccg-discovery.test.ts). Não usam rede real, env real, Keychain ou credencial da empresa. Nenhuma coleção/listener
novo, escrita ou consulta recorrente: status realiza um GET de domínio por
invocação, além da renovação oficial; descoberta nova usa auth existente (leituras pontuais de usuário/perfil já limitadas pelo middleware) e uma requisição externa por chamada, sem leituras de coleções de negócio; cliente CCG realiza no máximo uma chamada
ao transporte injetado por consulta. Firestore/cache de produtos não participam.
Testes offline inspecionam a política do Agent e usam HTTP fake; não fazem handshake de rede. Não comprovam CCG operacional, mTLS autenticado real, CCC ou configuração em produção.
