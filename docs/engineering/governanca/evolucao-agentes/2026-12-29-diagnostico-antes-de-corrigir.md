# Diagnóstico antes de corrigir

- **Escopo.** Regra comum do Coala para investigações e correções iniciadas no Codex ou Claude Code.
- **Origem.** Em 29/12/2026, a investigação de um problema na Integração avançou para edição antes de comunicar a falha confirmada. O programador pediu explicitar a identificação, o teste de causas e a decisão de corrigir.
- **Referência adotada.** Gover-Geral `0.2.0`, revisão `a8e7771ccc47f84d016d227c3ab8aa916570e5f9`. A [regra local](../../../../workspace/AGENTS.md#diagnóstico-antes-de-corrigir) usa os controles e autorizações do Coala.
- **Critérios de aceite.** Num pedido de verificação, reproduzir a falha e entregar o parecer sem editar. Num pedido explícito de correção, comunicar o diagnóstico antes da edição, reproduzir o caso corrigido e verificar uma regressão pertinente. Quando a causa segue em aberto, comunicar a evidência e a pendência.
- **Incorporação.** PR #1291 do Coala-OP. A confirmação na instrução instalada depende de uma sessão nova em cada cliente. Preserve a versão anterior até concluir a instalação e a conferência.
- **Reavaliação.** Confira o próximo chamado que comece com o pedido de verificação de um problema. Caso haja regressão, registre a revisão restaurada e confira novamente o carregamento.

| Data | Evento | Evidência | Resultado |
| --- | --- | --- | --- |
| 29/12/2026 | Origem | Retorno do programador na investigação da Integração | Diagnóstico comunicado antes de editar |
| 29/12/2026 | Fonte geral | [Gover-Geral #1](https://github.com/Tbrasill/Gover-Geral/pull/1) | Regra integrada na revisão 0.2.0 |
