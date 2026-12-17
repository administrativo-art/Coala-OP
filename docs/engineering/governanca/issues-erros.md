## Protocolo de issue

- Antes de alterar código, caracterize o comportamento atual e reproduza a falha quando isso for tecnicamente viável.
- Classifique a issue como ocorrência isolada, regra de negócio, contrato entre componentes, integração, regressão, arquitetura ou ambiente/produção.
- Identifique o contrato ou invariante violado, as superfícies afetadas e o que está fora do escopo.
- Busque o menor nível de abstração que elimina a classe do problema, não apenas a ocorrência, sem overengineering.
- Uma issue não termina quando o caso reportado passa a funcionar; termina quando a regra violada volta a ser garantida por um artefato permanente.
- Antes de fechar, responda: "se amanhã outra implementação tocar neste componente, o que impede a falha de voltar?". Resposta aceitável é um artefato, como teste, tipo, schema, constraint, validação central, autorização no servidor ou regra no CI. "Corrigi aquela linha" não é.
- Não transforme hipótese em causa comprovada. Diferencie evidência, inferência e decisão.

## Observabilidade e tratamento de erros

- Erro esperado e erro inesperado são categorias diferentes. Erro interno não é mensagem pública, e nenhuma nova rota pode expor `error.message`, stack, causa ou metadados internos diretamente ao cliente.
- Toda falha inesperada capturada pela camada central recebe `eventId`; requisições instrumentadas recebem `requestId`; eventos técnicos passam por sanitização antes de qualquer sink.
- Observabilidade nunca pode quebrar o fluxo principal. Falha do sink, sanitizador ou resolução de release deve ser contida e não pode substituir a falha original.
- Auditoria de negócio não substitui observabilidade técnica. Preserve eventos de domínio e conecte-os por identificadores opacos quando útil.
