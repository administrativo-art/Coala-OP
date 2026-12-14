import type { HrFormQuestion } from "@/types";

// Modelo público de Atendente de Quiosque vinculado ao botão Candidate-se da bio.
export const KIOSK_PHONE_ID = "quiosque-1207314577180062";
export const kioskSuccessMessage = "Parabéns, você concluiu essa etapa.\n \n        Obrigado por se inscrever!\n\nRecebemos suas informações e vamos analisar seu perfil. \n\nSe você for selecionado(a), entraremos em contato pelo WhatsApp ou telefone informado. \n\n                🐨 Boa sorte  🐨";
export const kioskDescription = "Atendimento ao cliente no balcão, preparo de pedidos, operação e higienização da máquina de sorvete e controle de estoque do quiosque. É preciso ter disponibilidade para trabalhar em turnos conforme a escala da unidade. Os quiosques abrem entre 9h e 10h e fecham entre 21h e 22h.";

const fields: Omit<HrFormQuestion, "scored" | "weight" | "eliminatory">[] = [
  {
    id: "quiosque-1207314577180063",
    text: "Data de nascimento",
    type: "date",
    required: true,
  },
  {
    id: KIOSK_PHONE_ID,
    text: "Número para contato",
    type: "text",
    required: true,
  },
  {
    id: "quiosque-1207314577180075",
    text: "Endereço completo, com CEP",
    type: "text",
    required: true,
  },
  {
    id: "quiosque-1207314577180064",
    text: "Estado civil",
    type: "select",
    required: true,
    config: {"options": ["Solteiro(a)", "Casado(a)", "Divorciado(a)", "Viúvo(a)"]},
  },
  {
    id: "quiosque-1207314577180076",
    text: "Escolaridade",
    type: "select",
    required: true,
    config: {"options": ["Fundamental incompleto", "Fundamental completo", "Médio incompleto", "Médio completo", "Superior incompleto", "Superior completo"]},
  },
  {
    id: "quiosque-1207314577180083",
    text: "Já trabalhou com máquina de sorvete expresso?",
    type: "select",
    required: true,
    config: {"options": ["Sim", "Não"]},
  },
  {
    id: "quiosque-1207314577181172",
    text: "Com qual marcas?",
    type: "multi_select",
    required: true,
    config: {"options": ["Taylor", "Italianinha", "Alphagel", "Logrosoft", "Elgin", "Sorvetec", "Tecsoft", "Outras"]},
    parentQuestionId: "quiosque-1207314577180083",
    conditions: [{ questionId: "quiosque-1207314577180083", operator: "equals", value: "Sim" }],
  },
  {
    id: "quiosque-1207314577181192",
    text: "Qual outra marca?",
    type: "text",
    required: true,
    parentQuestionId: "quiosque-1207314577181172",
    conditions: [{ questionId: "quiosque-1207314577181172", operator: "includes", value: "Outras" }],
  },
  {
    id: "quiosque-1207314577181203",
    text: "Descreva o que você fazia na máquina.",
    type: "text",
    required: true,
    config: {"multiline": true, "placeholder": "Limpava? Servia o sorvete? O que mais?"},
    parentQuestionId: "quiosque-1207314577180083",
    conditions: [{ questionId: "quiosque-1207314577180083", operator: "equals", value: "Sim" }],
  },
  {
    id: "quiosque-1207314577181193",
    text: "Descreva suas experiências profissionais.",
    type: "text",
    required: false,
    config: {"multiline": true, "placeholder": "Indicar empresa, cargo, admissão, término ou seu cargo atual, e função exercida - Por exemplo: “Supermercado Oliveira – 2/2/2020 até 2/2/2021 – Caixa – Passar as compras do cliente e receber o pagamento”"},
  },
  {
    id: "quiosque-1207314577181194",
    text: "Descreva, se houver, outros cursos ou especializações que você já concluiu.",
    type: "text",
    required: false,
    config: {"multiline": true, "placeholder": "Indicar o curso, a instituição de ensino e o ano de conclusão."},
  },
  {
    id: "quiosque-1207314577181195",
    text: "Por que se interessou por essa vaga?",
    type: "text",
    required: true,
    config: {"multiline": true},
  },
  {
    id: "quiosque-1207314577181196",
    text: "Você já trabalhou com metas de venda?",
    type: "select",
    required: true,
    config: {"options": ["Sim", "Não"]},
  },
  {
    id: "quiosque-1207314577181202",
    text: "Descreva um pouco mais de como foi a sua experiência.",
    type: "text",
    required: true,
    config: {"multiline": true},
    parentQuestionId: "quiosque-1207314577181196",
    conditions: [{ questionId: "quiosque-1207314577181196", operator: "equals", value: "Sim" }],
  },
  {
    id: "quiosque-1214374155797580",
    text: "Você tem alguma restrição para trabalhar em turnos dentro do horário de funcionamento do quiosque (abertura entre 9h e 10h e fechamento entre 21h e 22h)?",
    type: "select",
    required: true,
    config: {"options": ["Sim", "Não"]},
  },
  {
    id: "quiosque-1214374155797584",
    text: "Por favor, descreva a sua limitação.",
    type: "text",
    required: true,
    config: {"multiline": true},
    parentQuestionId: "quiosque-1214374155797580",
    conditions: [{ questionId: "quiosque-1214374155797580", operator: "equals", value: "Sim" }],
  },
  {
    id: "quiosque-1214374155797572",
    text: "Você já trabalhou em ambientes com alto fluxo de clientes?",
    type: "select",
    required: true,
    config: {"options": ["Sim", "Não"]},
  },
  {
    id: "quiosque-1214374155797574",
    text: "Como você fazia para atender rápido?",
    type: "text",
    required: true,
    config: {"multiline": true},
    parentQuestionId: "quiosque-1214374155797572",
    conditions: [{ questionId: "quiosque-1214374155797572", operator: "equals", value: "Sim" }],
  },
  {
    id: "quiosque-1216269748193730",
    text: "Tamanho da camisa",
    type: "select",
    required: true,
    config: {"options": ["PP", "P", "M", "G", "GG"]},
  },
];

const originalQuestions: HrFormQuestion[] = fields.map(field => ({
  ...field, scored: false, weight: "low", eliminatory: false,
}));

export const SOFT_SALES_HISTORY_ID = "quiosque-historico-venda-soft";

const practiceLevels = {
  "Nunca fiz": 0,
  "Fiz com orientação": 0.5,
  "Fiz com autonomia": 1,
};

const skills = [
  ["limpeza", "Limpeza da máquina", "Você já desmontou e higienizou uma máquina de sorvete soft?"],
  ["servir", "Servir sorvete soft", "Você já operou a máquina para servir sorvete soft?"],
  ["abastecer", "Abastecimento da máquina", "Você já abasteceu a máquina com a mistura de sorvete?"],
  ["atendimento", "Atendimento ao público", "Você já atendeu clientes diretamente no balcão ou em loja?"],
  ["vendas", "Vendas", "Você já ofereceu produtos e concluiu vendas diretamente com clientes?"],
];

export const kioskAttendantQuestions: HrFormQuestion[] = [
  ...originalQuestions,
  ...skills.map(([id, label, text]): HrFormQuestion => ({
    id: `quiosque-pratica-${id}`,
    text, type: "select", required: true, active: true,
    sectionTitle: "Experiência prática",
    scored: true, weight: "medium", eliminatory: false,
    config: { options: Object.keys(practiceLevels) },
    scoring: {
      use: "scored", sourceLayer: "role", category: "experience",
      criterionCode: `QUIOSQUE_${id.toUpperCase()}`, criterionLabel: label,
      groupId: "pratica-quiosque", groupName: "Experiência prática",
      answerFactors: practiceLevels,
    },
  })),
  {
    id: SOFT_SALES_HISTORY_ID, type: "text", required: false,
    text: "Se já vendeu sorvete soft, conte onde trabalhou, em que período e quais eram suas atividades.",
    sectionTitle: "Experiência prática", config: { multiline: true },
    scored: false, weight: "low", eliminatory: false,
  },
];
