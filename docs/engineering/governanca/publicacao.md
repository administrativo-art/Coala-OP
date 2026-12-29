## Publicação do Coala-OP

- Este produto usa Firebase App Hosting, não Sites. O backend é `studio` em `us-central1`; o projeto Firebase é o configurado em `.firebaserc`. A branch `production` é acompanhada pelo App Hosting e atende `https://op.coalashakes.com`.
- Fluxo estabelecido: integrar a mudança por PR em `main`, com as checagens exigidas; depois abrir PR de promoção específico para `production`. O CI de produção usa `scripts/verify-production-promotion.mjs` para exigir que os arquivos promovidos sejam idênticos aos do `main` validado. Merge em `main` não publica o produto.
- O typecheck continua obrigatório no CI antes da promoção. O build gerenciado pode omitir apenas a repetição interna do Next por variável restrita a `BUILD`; o padrão local mantém typecheck e um worker. O App Hosting usa no máximo dois workers até um build remoto comprovar margem de memória diferente. `runConfig.cpu` configura o runtime Cloud Run e não deve ser alterado para tentar acelerar build. O contrato e a verificação ficam em `next.config.mjs`, `apphosting.yaml`, `tests/unit/apphosting-build-config.test.ts` e `docs/engineering/modules/platform-integrations.md`.
- Em cada publicação, confira apenas o estado que pode variar: autorização para commit/push/merge/deploy, branch e alterações locais, escopo e SHA da promoção, checagens atuais e eventual mudança no contrato acima. Não reinvestigue a plataforma nem substitua esse fluxo por `firebase deploy` ou por instruções genéricas de hospedagem.
- Após o merge em `production`, confirme que o build do App Hosting usa o SHA promovido, que o rollout terminou em `SUCCEEDED` e que a URL responde. PR integrado ou build iniciado não bastam para declarar a publicação concluída. Se a plataforma ou o canal de promoção mudar, atualize esta seção junto com o procedimento.

### Proporção por publicação

- **Sempre:** PR em `main` com `quality`, PR de promoção e conferência do que foi ao ar. Localmente, só testes dirigidos; no branch de promoção, não reinstalar nem retestar.
- **Mudança visual, de texto ou ajuste isolado:** sem revisores.
- **Dinheiro ou banco, folha, ponto, permissões, login, dados pessoais ou migração:** revisor independente (Trinity, Velma ou os dois, conforme o risco), em uma rodada. Nova rodada só se a correção de um problema grave mudar a lógica. No ponto, Doc Brown antes do commit, como hoje.
- **Scully:** roda em paralelo e não segura a publicação.
