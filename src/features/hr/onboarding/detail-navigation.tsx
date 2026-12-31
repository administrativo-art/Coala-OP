"use client";

import { Calculator, CircleCheckBig, FileText, Flag, GraduationCap, KeyRound, ShieldCheck, UserRound, type LucideIcon } from "lucide-react";

import type { OnboardingProcess, OnboardingStageId } from "@/types";

type PhaseId = OnboardingStageId | "training";

type DetailNavigationProps = {
  process: OnboardingProcess;
  activePhaseId: PhaseId | null;
  onSelect: (phase: PhaseId) => void;
};

type NavigationStage = {
  id: PhaseId;
  label: string;
  short: string;
  owner: string;
  focus: string;
  icon: LucideIcon;
};

const FORMALIZATION_STAGES: NavigationStage[] = [
  { id: "documents", label: "Dados, documentos e ASO", short: "Dados e ASO", owner: "Candidato + RH", focus: "Coleta dos dados, conferência documental e conclusão do ASO admissional.", icon: UserRound },
  { id: "accountant", label: "Formalização com o contador", short: "Contador", owner: "RH + Contador", focus: "Revisão do formulário, composição do pacote e retorno da Ficha de Registro.", icon: Calculator },
  { id: "signature_preparation", label: "Documentação admissional", short: "Documentos", owner: "RH + Candidato", focus: "Geração, revisão, assinatura e arquivamento dos documentos admissionais.", icon: FileText },
  { id: "formalization_validation", label: "Validação da formalização", short: "Validação", owner: "RH", focus: "Definição de turno, benefícios, metas e regras operacionais.", icon: ShieldCheck },
  { id: "integration", label: "Criação de usuário e integrações", short: "Acessos", owner: "RH + Liderança", focus: "Primeiro acesso, Bizneo, PDV Legal e demais integrações da rotina.", icon: KeyRound },
];

const EXPERIENCE_STAGES: NavigationStage[] = [
  { id: "probation", label: "Experiência e treinamento", short: "Experiência", owner: "Liderança", focus: "Trilhas, avaliações dos primeiros 90 dias e decisão de efetivação.", icon: GraduationCap },
  { id: "done", label: "Finalizado", short: "Finalizado", owner: "RH", focus: "Processo encerrado e histórico consolidado para auditoria.", icon: CircleCheckBig },
];

function normalizedPhase(value?: PhaseId | null): PhaseId {
  if (value === "document_review") return "documents";
  if (value === "signature") return "signature_preparation";
  if (value === "training") return "probation";
  return value ?? "documents";
}

function actualTarget(process: OnboardingProcess, value: PhaseId): PhaseId {
  if (value === "documents" && process.currentStage === "document_review") return "document_review";
  if (value === "signature_preparation" && process.currentStage === "signature") return "signature";
  return value;
}

export function onboardingConceptualStageNumber(
  process: Pick<OnboardingProcess, "currentStage" | "status">,
) {
  if (process.status === "completed" || process.currentStage === "done") return 7;
  const phase = normalizedPhase(process.currentStage);
  if (phase === "accountant") return 2;
  if (phase === "signature_preparation") return 3;
  if (phase === "formalization_validation") return 4;
  if (phase === "integration") return 5;
  if (phase === "probation") return 6;
  return 1;
}

type MarkerState = "done" | "current" | "future" | "training";

const MARKER: Record<MarkerState, string> = {
  done: "bg-emerald-100 text-emerald-700",
  current: "bg-pink-600 text-white ring-4 ring-pink-100",
  future: "bg-stone-100 text-stone-400",
  training: "bg-violet-100 text-violet-700",
};
const LABEL: Record<MarkerState, string> = {
  done: "text-emerald-800",
  current: "font-black text-pink-700",
  future: "text-stone-500",
  training: "text-violet-700",
};

export function OnboardingDetailNavigation({ process, activePhaseId, onSelect }: DetailNavigationProps) {
  const active = normalizedPhase(activePhaseId);
  const current = normalizedPhase(process.currentStage);
  const finished = process.status === "completed" || process.currentStage === "done";
  const afterFormalization = finished || EXPERIENCE_STAGES.some((stage) => stage.id === current);
  const formalizationComplete = Boolean(process.formalizationCompletedAt || process.completedAt || finished);
  const currentIndex = afterFormalization
    ? FORMALIZATION_STAGES.length
    : FORMALIZATION_STAGES.findIndex((stage) => stage.id === current);
  const [training, done] = EXPERIENCE_STAGES;
  // "Finalizado" só entra na linha depois da formalização, ou quando a experiência está aberta.
  const showDone = formalizationComplete || active === "probation" || active === "done";

  const nodes: { id: string; label: string; icon: LucideIcon; state: MarkerState; stage?: NavigationStage; reached: boolean }[] = [
    ...FORMALIZATION_STAGES.map((stage, index) => ({
      id: stage.id,
      label: stage.short,
      icon: stage.icon,
      stage,
      reached: index <= currentIndex,
      state: (index < currentIndex ? "done" : index === currentIndex ? "current" : "future") as MarkerState,
    })),
    { id: "admission", label: "Admissão", icon: Flag, state: formalizationComplete ? "done" : "future", reached: formalizationComplete },
    {
      id: training.id,
      label: "Treinamento",
      icon: training.icon,
      stage: training,
      reached: finished || current === "probation",
      state: finished ? "done" : current === "probation" ? "current" : "training",
    },
    ...(showDone ? [{ id: done.id, label: done.short, icon: done.icon, stage: done, reached: finished, state: (finished ? "done" : "future") as MarkerState }] : []),
  ];

  return (
    <nav aria-label="Etapas da integração" className="overflow-x-auto rounded-2xl border border-stone-200 bg-white shadow-xs">
      <ol className="flex min-w-[660px] px-2 py-2.5">
        {nodes.map((node, index) => {
          const Icon = node.icon;
          const selected = node.stage?.id === active;
          const content = (
            <>
              <span className={`relative z-10 grid h-[30px] w-[30px] place-items-center rounded-full ${MARKER[node.state]} ${selected && node.state !== "current" ? "outline-2 outline-offset-2 outline-slate-900" : ""}`}>
                <Icon aria-hidden className="h-4 w-4" />
              </span>
              <span className={`max-w-full truncate text-[12px] font-bold leading-4 ${LABEL[node.state]} ${selected ? "underline decoration-2 underline-offset-2" : ""}`}>{node.label}</span>
            </>
          );
          const next = nodes[index + 1];
          return (
            <li key={node.id} className="relative flex min-w-0 flex-1 justify-center">
              {index > 0 ? <span aria-hidden className={`absolute left-0 right-1/2 top-[14px] h-0.5 ${node.reached ? "bg-emerald-300" : "bg-stone-200"}`} /> : null}
              {next ? <span aria-hidden className={`absolute left-1/2 right-0 top-[14px] h-0.5 ${next.reached ? "bg-emerald-300" : "bg-stone-200"}`} /> : null}
              {node.stage ? (
                <button
                  type="button"
                  onClick={() => onSelect(actualTarget(process, node.stage!.id))}
                  aria-current={node.state === "current" ? "step" : undefined}
                  aria-pressed={selected}
                  title={node.stage.label}
                  className="group flex w-full min-w-0 flex-col items-center gap-1 rounded-lg px-1 hover:bg-stone-50"
                >
                  {content}
                </button>
              ) : <span className="flex w-full min-w-0 flex-col items-center gap-1 px-1">{content}</span>}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
