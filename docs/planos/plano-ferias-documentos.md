# Documentos e histórico de férias

> **Situação em 22/12/2026: Finalizado.** Publicado. Ensaio real de assinatura e pagamento não foi feito.
> Conferido só no código do ramo `production`; implantação e dados não verificados. O texto abaixo não foi reescrito; sobre o andamento, vale esta nota. Visão geral em [Plano 2026](plano-2026.md).

Autorizado: implementação local em 29/10/2026. Commit e rollout autorizados pelo usuário em 29/10/2026. Migração de registros históricos fora do escopo.

- Preservar originais e decisões de descarte/correção, com autor, data e motivo.
- Consultar histórico interno sem voltar a selecionar versões descartadas/substituídas.
- Identificar aprovação da versão aceita.
- Manter aviso, recibo e comprovante separados no agrupamento aquisitivo/parcela/gozo.
- Importação histórica permanece documental, sem criar pagamentos ou assinaturas.
- Verificar transições, compatibilidade legada, agrupamento, tipos, lint e contratos.

Sem migração dos históricos antigos: motivos ausentes são apresentados como não registrados.

Resultado local: implementação concluída; 81 testes dirigidos e 1 cenário integrado de API em Auth/Firestore emulados aprovados. Typecheck, lint sem erros e contratos aprovados. E2E de navegador incluído na conferência pré-publicação. Execução operacional financeira/assinatura real não realizada. Entrega seguirá por PR para main e promoção específica para production; resultado do rollout no registro local da tarefa.

## Recebimento do recibo pelo DP

O DP pode anexar ao processo o recibo que recebeu fora do portal da contabilidade. A operação exige permissão de aprovação de férias, acesso à colaboradora e aviso assinado. A trilha registra a origem, a identidade do operador e a versão do arquivo. Depois do anexo, o DP faz a seleção e a conferência do recibo na trilha existente.
