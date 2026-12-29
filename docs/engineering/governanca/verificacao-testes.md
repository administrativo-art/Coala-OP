## Verificação antes de concluir

- Nenhuma tarefa é considerada pronta sem executar as verificações aplicáveis.
- Durante a implementação, execute o menor teste capaz de reproduzir a alteração ou regressão. Antes do push, complemente apenas com os contratos diretamente afetados e `git diff --check`; não use a suíte completa como substituto de testes dirigidos.
- Em PR para `main`, o job obrigatório `quality` é a fonte final para `npm run check:vulnerabilities`, mapas de engenharia, `npm run check:rules`, `npm run verify` e build das Functions. Não execute localmente os mesmos comandos completos em paralelo nem depois do push apenas para duplicar o CI.
- Execute `npm run check` ou `npm run verify` localmente antes do CI somente quando: o CI estiver indisponível; for preciso reproduzir uma falha; a mudança alterar o próprio pipeline, build, dependências ou toolchain e uma verificação dirigida não bastar; ou o programador pedir expressamente. Um resultado verde permanece válido para o mesmo SHA, dependências, configuração e ambiente; não o repita sem mudança relevante.
- Quando o CI falhar, reproduza localmente primeiro apenas o comando ou teste que falhou. Depois da correção, rode o subconjunto afetado e deixe o `quality` validar novamente a suíte integral no novo SHA.
- Acompanhe uma única execução do CI, em intervalos de 30–60 segundos. Para merge, espere somente os checks exigidos pela proteção da branch; jobs de observação não bloqueiam entrega e não justificam repetir testes localmente.
- Mudanças cobertas por teste de integração exigem o respectivo comando dirigido verde antes do push. Mudanças de regras ou Functions continuam cobertas pelo `quality`, sem jobs obrigatórios paralelos com instalações duplicadas.
- A IA não afirma que algo funciona sem ter executado a verificação. Não descreva como resultado aquilo que não rodou.
- Falhas preexistentes devem ser identificadas como preexistentes; não podem ser omitidas nem atribuídas à mudança sem evidência.

## Política de testes E2E

- Toda mudança que crie ou altere um fluxo crítico de usuário deve criar ou atualizar o E2E correspondente. São críticos: autenticação e autorização, movimentação financeira ou de estoque, transição de etapa, operação destrutiva, processo com múltiplas telas e fluxo cuja falha impeça a operação do negócio.
- Ajustes exclusivamente visuais, de texto ou de regra isolada não exigem um novo E2E quando o comportamento já estiver protegido no nível adequado. Use teste unitário, de contrato ou de componente nesses casos.
- Correção de regressão deve deixar um teste permanente no menor nível capaz de reproduzir a falha. Adicione E2E quando a regressão depender da integração entre navegador, rota e persistência.
- E2E nunca executa contra produção nem usa credenciais reais. Use projeto Firebase com prefixo `demo-`, emuladores locais e dados determinísticos criados pelo próprio teste.
- Um E2E novo entra no CI primeiro em observação. Ele só vira gate bloqueante depois de permanecer estável e de não depender de tempo arbitrário, ordem de execução ou estado compartilhado.
- A varredura geral E2E em observação roda automaticamente em todo PR para `main`, semanalmente e sob acionamento manual. O `quality` continua sendo o check obrigatório para integrar à `main`. Os PRs de promoção para `production` seguem a verificação de promoção.
- O workflow de observação executa quatro grupos de arquivos do Playwright e três jobs de API independentes. Cada job prepara seu ambiente com cache de dependências e usa seus próprios emuladores. Cada grupo Playwright mantém um worker, executa uma tentativa por cenário e tem 50 minutos de limite no Playwright dentro de um job de 60 minutos. O orçamento deixa margem para a preparação e o relatório. As APIs têm 30 minutos por job e dispensam Chromium.
- A falha em um grupo não cancela os demais. Consulte o resultado de cada job e o resumo do workflow, que também é gerado quando houver falha. Para repetir uma falha, selecione o job afetado. Quando um grupo se aproximar do limite, meça a duração por arquivo e redistribua arquivos ou separe cenários que tenham preparação independente. Preserve a cobertura total e a ordem dos casos que compartilham estado.
- Localmente, execute o E2E do fluxo crítico afetado. Para validar a divisão do workflow, compare a listagem completa do Playwright com a união dos grupos e confirme que cada cenário pertence a um único grupo.
