# Consulta CCG e metadados do certificado gerido

## Estado e autorização — 14/12/2026

O usuário autorizou implementar, publicar e consultar CCG usando o mesmo e-CNPJ
já gerido no backend para ponto. Nenhum segredo é exportado. Nemo coordena QA,
commits/publicações e chamadas reais; Shuri implementa e testa offline.

Etapa anterior publicada em main 2342b73a5a3008fc30af03db474c94511d56d2b6 e
promovida a production eab2e7cab75c659b4d838afe9fa88f38d16a10cb, rollout 011 confirmado
por Nemo. Inclui metadata CLI, descoberta WSDL e identidade gerida com flags e
vínculo esperado. WSDL autenticado HTTP200 obtido por Nemo: 3591 bytes,
SHA256 3c1099ac2dcda40aaea58ece897c0342a2a64429d05ae8fe203647635d970499.
Esse artefato público fixa o binding; não comprova CCC ou retorno fiscal de GTIN.

## Incremento SOAP

Base 2342b73a5a3008fc30af03db474c94511d56d2b6, branch
`feat/ccg-gtin-query-20261214`. Contrato 1.00 e quatro XSD públicos preservados.
O [guia técnico](../engineering/ccg-gtin.md) descreve namespaces/action/wrappers,
limites, APIs e flags. Não há alteração Android/APK ou DP core.

1. Fixar WSDL por hash e implementar serializer/parser SOAP1.2 exatos, preservando
   identidade GTIN8/12/13/14, status e CEST0..3; NCM rejeitado nunca é oferecido válido.
2. Implementar exchange HTTPS/mTLS de um POST sem retry/cache, reaproveitando
   trust exclusivo e cópias efêmeras/limpeza; propósito lookup separado da descoberta.
3. Expor GET seguro estrito por GTIN e CLI oficial com validação antes de auth,
   flags runtime e projeção mínima; nenhum campo/estoque/produto é gravado.
4. Executar testes sintéticos de XML, transporte, identity/auth/tenant/flags,
   erros e CLI, typecheck dirigido incluindo testes, contratos/mapas/docs pertinentes.
5. Nemo conduz revisão independente e ciclo main→promo→rollout; só então executa
   consultas autorizadas. Não aumentar permissões, copiar segredo ou repetir
   automaticamente recusa/656. Registrar fonte/data/status real sem inferir CCC.

Consulta SOAP publicada e primeira tentativa real recusada antes de resultado
fiscal. A autorização já existe; o gate atual é diagnosticar o formato recusado. Descoberta GET200 e pin manual não equivalem a consulta
fiscal concluída. C-3PO/operador avaliam divergência documental, sem gravar códigos
automaticamente ou encaminhar classificação cadastral ao Financeiro.

## Evidência e limites

Registro privado autossuficiente desta etapa:
`.ai-work/development-technology/ccg-gtin-query-20261214/implementation-record.md`.
Fixtures usam identidade fictícia e material sintético, sem env/Keychain/rede ou
certificado empresarial. Não criar fonte pessoal, coleção, listener ou polling.
Custo: auth pontual existente e uma requisição CCG por comando, zero leituras ou
escritas de coleções de negócio. Doc Brown prévio permanece aplicável ao import
puro de validação CNPJ; nenhuma assinatura de ponto foi alterada.

## Diagnóstico de resposta recusada

A recusa genérica não prova erro de MIME, XML ou layout. Incremento local acrescenta
somente primeiro estágio/motivo por enum em AppError.metadata.responseDetails para
o evento existente. Sem corpo/valores remotos, alteração de aceitação, cache ou
escrita fiscal. Provar com fakes que categorias chegam ao sink após sanitização e
não aparecem na API; checks dirigidos e revisão antes de rollout por Nemo.
Nova consulta real fica com Nemo após publicação do diagnóstico. Não recuperar
corpo descartado nem relaxar MIME/CDATA por hipótese.

## Placeholders fiscais em rejeições conhecidas

Incremento posterior corrige a ordem das validações: após metadados, classificar
cStat e descartar NCM/CEST de9491..9496/656 antes da semântica fiscal. Em9497/9498,
NCM é omitido e CEST conformes7dígitos permanecem candidatos; inválidos são
filtrados com aviso `rejected_fiscal_data_omitted` e completude falsa. DTO exige
os dois avisos documentados nas parciais. Não é conformidade XSD de campos vazios
ou inválidos descartados: trata-se de tolerância limitada para ler rejeições.

9490 mantém formatos estritos NCM8/CEST7 semtrim/pad/inferência. Desconhecidos não
recebem tolerância nem dados fiscais. XML/namespace/attrs/ordem/cardinalidade e
identidade exata permanecem obrigatórios. Acrescentar no evento somente classes
fechadas de status/comprimento para falhaNCM remanescente, nunca o valor.

Matriz sintética de ausência/vazio/curto/nãodígito/sucesso/rejeição/parcial, DTO e
getters/sink deve passar antes deQA/CI/rollout porNemo. Evidências privadas em
`.ai-work/development-technology/ccg-rejection-placeholders-20261214/implementation-record.md`.
A causa fiscal real permanece desconhecida; não afirmar9493/CCC ou código fiscal
com base apenas na falha de comprimento. Nenhuma consulta real porShuri.
