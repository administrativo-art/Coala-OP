## Comunicação com o usuário

- Quando o usuário disser **“simplifique”**, explique como se estivesse falando com uma pessoa leiga no assunto: use linguagem comum, frases diretas e exemplos concretos quando ajudarem. Explique os termos técnicos indispensáveis sem omitir riscos, limites ou decisões importantes.

## Consulta financeira pelas CLIs

- Para consultar provisões, despesas, indicação de boleto e estados de ordens já registrados, use `scripts/financial/coala-cli-read.mts`. A entrada publicada é `GET https://op.coalashakes.com/api/financial/cli-provisions`. Consulte o procedimento em `docs/engineering/access-and-privacy.md`, seção “Autorização durável de consulta local pela CLI”, e o escopo em `docs/engineering/flows/payment-requests.md`, seção “Consulta de provisões via CLI”.
- Reutilize o pareamento do usuário local por meio do script. Contas que entram pelo Google usam `pair --email EMAIL --google` e `revoke --email EMAIL --google`, com autorização pessoal no provedor. O modo por senha permanece disponível para contas que usam esse método. Deixe a CLI gerenciar sua chave privada em `~/.coala-cli-read/authorization.json`.
- Na raiz do workspace, a cópia operacional atualizada fica em `Coala-OP-cli-leitura`. Execute ali `node --import tsx scripts/financial/coala-cli-read.mts provisions --from AAAA-MM-DD --to AAAA-MM-DD`. Essa cópia atende as CLIs do mesmo usuário do computador. Reutilize as autorizações de consulta da tarefa e preserve o escopo financeiro solicitado.

## Operações financeiras pelas CLIs

- Despesas, rateios, anexos e solicitações de pagamento usam `scripts/financial/coala-authenticated-payment.mts`, com as permissões e confirmações de cada operação. Contas Google fazem `login --email EMAIL --google` para guardar a sessão renovável no Chaves do macOS. As demais CLIs do mesmo usuário reutilizam `--email EMAIL` nos comandos financeiros, com renovação automática pela CLI.
- Use o login renovável para uso recorrente. Sessões temporárias opcionais usam `session --google --memory-session NOME` ou `--temporary-session --google`. Consulte o procedimento e os comandos disponíveis em `docs/engineering/flows/payment-requests.md`. A cópia operacional local fica em `Coala-OP-cli-leitura`.
