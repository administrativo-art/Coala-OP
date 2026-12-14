# Preparação offline CCG e metadados do certificado gerido

## Estado e autorização — 14/12/2026

Usuário pediu automatizar a consulta CCG e informou certificado já gerido pelo
sistema. Implementação local autorizada; Nemo executa a leitura real de metadados.
Shuri não faz autenticação/consulta CCG real, não lê material secreto real nas ferramentas nem altera produção. Decisões posteriores do usuário: usar o mesmo e-CNPJ gerido também no CCG e finalizar/publicar/consultar. Nemo coordena a publicação e a primeira descoberta autenticada após confirmar o rollout.
Base: `c7748a472a6de817d0a9d13534d38807a45c1881`, branch
`feat/consulta-gtin-ccg`. A fonte revisada foi consolidada em `release/operacional-ccg-20261214`; publicação autorizada, ainda sem rollout desta entrega comprovado.

## Situação verificada e entrega local

1. Comando fixo `rep-p-signer-status` usa autenticação/renovação oficial, GET exato
   da API segura existente e projeção mínima sem segredo. Testes mock de sessão,
   transporte, campos e403/404; checkpoint entregue a Nemo. Não altera DP core.
2. Quatro XSD oficiais da NT2022.001 obtidos no portal SVRS e fixados por hash.
   Parser/resultado CCG separado do lookup GS1/modelo CEST único; cliente exige
   transporte injetável e não modifica produtos. Casos0/1/3CEST, parciais9497/9498,
   SOAP Fault, XML hostil, tamanho/timeout e656 cobertos offline.
3. Trust resolvido em incremento posterior por CAs públicas ITI de raizICPv10 e
   SERPROSSLv1, fixadas por origem/SHA256DER e assinaturas. TARS confirmou TLS e
   hostname no GET WSDL público e recebeu403, sem certificado cliente; isso não
   prova a causa do acesso negado. Binding SOAP continua não obtido.
4. Adapter NodeHTTPS/mTLS para descoberta futura GET?WSDL preparado e testado
   offline, com porta backend-only de identidade gerida, escopo/propósito,
   certificado/chave correspondentes, hostname/TLS>=1.2, limites20s/64KiB,
   redirects/erros protegidos. Loader concreto local da fonte já gerida implementado em incremento posterior, fechado por flags/finalidade/CNPJ esperado no servidor; não foi executado com material real.
   SOAP permanece bloqueado antes de obter identidade/enviar; não há serializer
   ou consulta GTIN operacional. Handshake mTLS autenticado e CCC não comprovados.
5. Endpoint secureRoute e CLI de descoberta WSDL preparados localmente, ainda não
   publicados: conta ativa/admin/workspace/global, input vazio e loader gerido
   sem secretref/host/emitente pelo caller. API sóstatus/metadados/artefato público;
   CLI salva arquivo privado com hash/idempotência e proteção de symlinks.
   Import puro de validação CNPJ do DP revisado por Doc Brown; nenhum
   arquivo/comportamento de ponto ou assinatura foi alterado.

O [guia técnico](../engineering/ccg-gtin.md) contém contrato, fontes, limites e
caminho mínimo de integração. Evidências autossuficientes privadas em
`.ai-work/development-technology/ccg-gtin-lookup-20261214/implementation-record.md`.
Metadados empresariais reais ficam no registro privado de Nemo, sem fixtures ou
relatórios externos com identidade real.

## Critérios e próxima condição

- Preservar source/data/cStat/xMotivo/dhResp e lista CEST, sem copiar códigos por
  similaridade ou aceitar NCM rejeitado. Não gravar classificação automaticamente.
- Obter/comprovar binding oficial, mantendo trust restrito; definir identidade/CCC e mecanismo
  gerido autorizado no backend, sem exportar certificado nem reutilizar ponto
  automaticamente. Se exigir mudança DP normativa, gate Doc Brown antes de commit.
- Concluir publicação/ativação autorizadas após revisões e confirmar o rollout; Nemo então testa descoberta autenticada controlada. Depois integrar SOAP apenas com binding comprovado, revisar permissões/segurança e homologar por etapa. Descoberta, CCC e consulta SOAP real permanecem sem comprovação até a execução. Nenhuma classificação será gravada automaticamente.
- Revisão independente/commits ficam com Nemo. Worktree retido por código local
  não integrado; retirar apenas regeneráveis exclusivos após checks e preservar
  fontes públicas/evidências privadas.

Verificações deste incremento e gates finais ficam no registro privado autossuficiente `backend-increment-record.md` do chamado, sem identidade real da empresa.
