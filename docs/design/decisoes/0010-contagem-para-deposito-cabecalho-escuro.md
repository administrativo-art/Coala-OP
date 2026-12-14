# 0010 · Contagem para depósito: cabeçalho escuro e fluxo em três etapas

Data: 14/12/2026. Escopo: modal "Contar malote", página da sessão de contagem, Kanban de contagens e fluxo do depósito (Composição física, Montagem e emissão, Pagamento).

## Decisão

- O modal "Contar malote" usa cabeçalho escuro (`bg-ds-dark`) com kicker "Contagem para depósito", nome da unidade e três etapas derivadas dos campos (Data, Operador, Valor contado). É uma exceção consciente ao modal claro de `modais.md`: o modal operacional é de uso repetido, de balcão, e o cabeçalho escuro marca o contexto de dinheiro físico. O `WizardModal` não é usado porque não há etapas para navegar, só campos numa tela única.
- A página da sessão segue o padrão de listas: `PageHero` com uma ação principal rosa (Contar malote), busca e filtro por unidade, resumo lateral com "Finalizar" confirmado na própria tela.
- Estados: "Boleto emitido" e "Aguardando pagamento" são o mesmo estado e aparecem como "Aguardando pagamento".

## Diferenças conhecidas em relação aos protótipos (14/12/2026)

- Kanban: cinco colunas (decisão posterior ao protótipo de quatro) a primeira coluna se chama "Em contagem". O cartão "Histórico de sessões" foi retirado (14/12/2026): a coluna Concluída mostra as 6 mais recentes com "Ver mais (N)", o filtro "Período" (padrão Últimos 30 dias; 7 dias, este mês, mês passado, tudo) vale só para ela, e as sessões canceladas ficam numa linha "N sessões canceladas · Ver" no fim da página. Fases em andamento nunca são filtradas por data. O filtro de unidade e o botão "Depósitos/boletos" no hero não existem no protótipo; ficam porque o sistema precisa deles.
- Chips do hero do Kanban somam os malotes visíveis ao usuário e ignoram o filtro de unidade; "pago nos últimos 30 dias" usa `paidAt`. A lista de malotes pode ser parcial, então os totais podem estar incompletos.
- Barra de moedas no rodapé: o total e a lista são por unidade (o sistema guarda moedas por unidade, não por sessão) e não tem ação de troca: o fluxo de moedas será definido à parte (14/12/2026). O botão "Depósitos/boletos" do cabeçalho e a lista global de depósitos foram retirados para quem pode contar; o fluxo do depósito continua por cartão (`?aba=depositos&sessionId=`).
- Operadores do modal: lista os que trabalharam na data. Cupons do dia só são lidos quando a conferência não nomeia ninguém ou falha; o resultado é guardado 5 minutos no servidor, exceto para o dia de hoje e para leituras incompletas.

## Por que

Prototipado e aprovado por Tiago em 13–14/12/2026. A migração dos modais operacionais fora do escopo de `modais.md` continua pendente; esta decisão registra a exceção até lá.
