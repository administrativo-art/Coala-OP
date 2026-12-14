"use client";
import { useState } from "react";
import type { Candidate, JobRole, JobOpening } from "@/types";
import {
  bankLabels,
  bankStages,
  viabilityLevels,
  fitLevels,
  type Assessment,
  belongsToRole,
  decisionFor,
  type BankStage,
} from "@/lib/recruitment-role-bank";
import { apiFetch } from "./recruitment-shared";

type Props = {
  initialOpening?: JobOpening;
  roles: JobRole[];
  candidates: Candidate[];
  openings: JobOpening[];
  canManage: boolean;
  getToken: () => Promise<string>;
  refresh: () => Promise<void>;
  onOpen: (candidate: Candidate) => void;
  onOpening?: (id: string) => void;
};
const button =
  "rounded-lg border bg-white px-3 py-2 text-sm font-semibold disabled:opacity-50";
const panel = "rounded-xl border border-slate-200 bg-white p-4";
const modes = [
  "Quadrantes",
  "Avaliação guiada",
  "Abas com resumo",
  "Comparação",
  "Ficha detalhada",
];
const headings = [
  "Viabilidade",
  "Competências e aderência",
  "Experiência profissional",
  "Interações",
];
function formatAnswer(value: unknown): string {
  if (Array.isArray(value))
    return value.map(formatAnswer).filter(Boolean).join(" · ");
  if (value && typeof value === "object")
    return Object.values(value).map(formatAnswer).filter(Boolean).join(" · ");
  return value == null ? "" : String(value);
}
export function RoleBank(props: Props) {
  const [roleId, setRoleId] = useState(props.initialOpening?.jobRoleId ?? "");
  const role = props.roles.find((r) => r.id === roleId);
  if (role)
    return (
      <Board
        key={role.id}
        {...props}
        role={role}
        onBack={() => setRoleId("")}
      />
    );
  return (
    <section className={panel}>
      <h2 className="mb-3 text-lg font-bold">Recrutamento por cargo</h2>
      <div className="grid gap-3 md:grid-cols-3">
        {props.roles.map((r) => {
          const vacancies = props.openings.filter(
            (o) => o.jobRoleId === r.id && o.status === "open",
          );
          return (
            <article key={r.id} className={panel}>
              <h3 className="font-bold">{r.publicTitle || r.name}</h3>
              <p>
                {vacancies.reduce((n, o) => n + (o.slots ?? 1), 0)} posições
                abertas
              </p>
              <button
                className={button + " mt-2"}
                onClick={() => setRoleId(r.id)}
              >
                Banco de talentos
              </button>
            </article>
          );
        })}
      </div>
    </section>
  );
}
function Board({
  role,
  candidates,
  openings,
  canManage,
  getToken,
  refresh,
  onOpen,
  onOpening,
  initialOpening,
  onBack,
}: Props & { role: JobRole; onBack: () => void }) {
  const [archive, setArchive] = useState(false),
    [review, setReview] = useState(false),
    [mode, setMode] = useState(0),
    [tab, setTab] = useState(0);
  const [selected, setSelected] = useState<string[]>([]),
    [focus, setFocus] = useState(""),
    [opening, setOpening] = useState(initialOpening?.id ?? "");
  const [pending, setPending] = useState<{
      ids: string[];
      revisions: { id: string; revision: number }[];
      openingId: string | null;
      stage: BankStage;
    } | null>(null),
    [note, setNote] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [assessment, setAssessment] = useState<Assessment>({
    viability: "A confirmar",
    fit: "A avaliar",
  });
  const members = candidates.filter((c) => belongsToRole(c, role));
  const stage = (c: Candidate) => decisionFor(c, role.id).stage;
  const queue = members.filter(
    (c) =>
      stage(c) === "review" &&
      (!opening || decisionFor(c, role.id).openingId === opening),
  );
  const marked = members.filter(
    (c) =>
      selected.includes(c.id) &&
      stage(c) !== "discarded" &&
      stage(c) !== "review",
  );
  const active = queue.find((c) => c.id === focus) ?? queue[0];
  const vacancies = openings.filter(
    (o) => o.jobRoleId === role.id && o.status === "open",
  );
  function prepare(ids: string[], target: BankStage) {
    setError("");
    setNote("");
    setAssessment({ viability: "A confirmar", fit: "A avaliar" });
    setPending({
      ids,
      stage: target,
      openingId:
        target === "review"
          ? opening || null
          : decisionFor(
              members.find((c) => c.id === ids[0])!,
              role.id,
            ).openingId,
      revisions: ids.map((id) => ({
        id,
        revision: decisionFor(
          members.find((c) => c.id === id)!,
          role.id,
        ).revision,
      })),
    });
  }
  async function save() {
    if (!pending || busy) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch("/api/hr/recruitment/bank-decision", getToken, {
        method: "POST",
        body: JSON.stringify({
          roleId: role.id,
          stage: pending.stage,
          note,
          ...(review && pending.ids.length === 1 ? { assessment } : {}),
          openingId: pending.stage === "review" ? pending.openingId : null,
          candidates: pending.revisions,
        }),
      });
      setSelected([]);
      setPending(null);
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao salvar.");
      await refresh();
      setPending(null);
    } finally {
      setBusy(false);
    }
  }
  const source = (c: Candidate) => c.bankSubmissions?.[role.id] ?? c;
  const rating = (c: Candidate) => {
    const score = source(c).recruitmentScore;
    return score && score.maxScore > 0
      ? (score.relevantExperience?.pending ? "Parcial · " : "") +
          score.score +
          "/" +
          score.maxScore
      : "Sem nota calculada";
  };
  function lines(c: Candidate, index: number) {
    const data = source(c),
      score = data.recruitmentScore,
      decision = decisionFor(c, role.id);
    const questions = data.formQuestionSnapshot ?? [];
    const answers = questions
      .map((q) => ({ q, value: formatAnswer(data.formAnswers?.[q.id]) }))
      .filter((q) => q.value);
    const lastAssessment = decision.history
      .slice()
      .reverse()
      .find((e) => e.assessment)?.assessment;
    if (index === 0)
      return [
        lastAssessment?.viability || "Viabilidade a confirmar",
        c.bankSubmissions?.[role.id]?.unitPreference ||
          c.talentPool?.unitPreference ||
          c.unitName ||
          "Unidade a confirmar",
        ...answers
          .filter(({ q }) => /disponib|turno|jornada|horário/i.test(q.text))
          .map(({ q, value }) => q.text + " · " + value),
      ];
    if (index === 1)
      return [
        rating(c),
        lastAssessment?.fit || "Aderência a avaliar",
        ...(score?.questionScores ?? []).map(
          (q) => q.label + " · " + q.points + " pontos",
        ),
        ...decision.history
          .filter((e) => e.note && e.actor !== "public")
          .slice(-1)
          .map((e) => e.note),
      ];
    if (index === 2)
      return [
        ...(c.latestApplication?.softSalesReview && c.jobRoleId === role.id
          ? [
              "Conferência de venda de soft · " +
                {
                  confirmed: "Confirmada",
                  unconfirmed: "Não confirmada",
                  pending: "Pendente",
                }[c.latestApplication.softSalesReview.status] +
                " · " +
                c.latestApplication.softSalesReview.evidence,
            ]
          : []),
        ...answers.map(({ q, value }) => q.text + " · " + value),
        ...(score?.relevantExperience
          ? [score.relevantExperience.months + " meses relevantes"]
          : []),
      ];
    return [...decision.history]
      .reverse()
      .map(
        (e) =>
          new Date(e.at).toLocaleString("pt-BR") +
          " · " +
          bankLabels[e.stage] +
          (e.note ? " · " + e.note : ""),
      )
      .concat(
        (c.recruitmentHistory ?? [])
          .slice()
          .reverse()
          .map(
            (e) =>
              new Date(e.createdAt).toLocaleDateString("pt-BR") +
              " · " +
              (e.note || e.toStatus),
          ),
      );
  }
  async function linkToOpening(person: Candidate) {
    if (!opening || busy) return;
    setBusy(true);
    setError("");
    try {
      await apiFetch(
        "/api/hr/candidates/" + encodeURIComponent(person.id),
        getToken,
        {
          method: "PATCH",
          body: JSON.stringify({
            reactivateToOpeningId: opening,
            transferFromOpeningId: person.jobOpeningId,
            reactivateToStage: "screening",
            reuseCandidateData: true,
            decisionNote: "RH encaminhou a partir da avaliação do cargo.",
          }),
        },
      );
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Falha ao encaminhar.");
    } finally {
      setBusy(false);
    }
  }
  function block(c: Candidate, i: number) {
    const values = lines(c, i);
    return (
      <section className={panel} key={i}>
        <h4 className="font-bold">{headings[i]}</h4>
        {values.length ? (
          values.map((v, k) => (
            <p key={k} className="mt-2 break-words">
              {v}
            </p>
          ))
        ) : (
          <p>Sem registro.</p>
        )}
      </section>
    );
  }
  return (
    <section className={panel + " space-y-4"}>
      <button className={button} onClick={onBack}>
        ← Cargos
      </button>
      <h2 className="text-xl font-bold">
        {role.publicTitle || role.name} · Banco de talentos
      </h2>
      <div className="flex flex-wrap items-center gap-2">
        <label>
          Vaga para avaliação{" "}
          <select
            className={button}
            value={opening}
            onChange={(e) => setOpening(e.target.value)}
          >
            <option value="">Avaliação do cargo</option>
            {vacancies.map((o) => (
              <option key={o.id} value={o.id}>
                {o.title} · {o.unitName || o.location || "Todas as unidades"}
              </option>
            ))}
          </select>
        </label>
        {opening && onOpening && (
          <button className={button} onClick={() => onOpening(opening)}>
            Abrir seleção da vaga
          </button>
        )}
      </div>
      {error && <p role="alert">{error}</p>}
      {pending && (
        <form
          className={panel}
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <strong>
            {bankLabels[pending.stage]} · {pending.ids.length} candidatura(s)
          </strong>
          {review && pending.ids.length === 1 && (
            <div className="flex flex-wrap gap-3">
              <label>
                Viabilidade{" "}
                <select
                  className={button}
                  value={assessment.viability}
                  onChange={(e) =>
                    setAssessment({
                      ...assessment,
                      viability: e.target.value as Assessment["viability"],
                    })
                  }
                >
                  {viabilityLevels.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
              <label>
                Aderência ao cargo{" "}
                <select
                  className={button}
                  value={assessment.fit}
                  onChange={(e) =>
                    setAssessment({
                      ...assessment,
                      fit: e.target.value as Assessment["fit"],
                    })
                  }
                >
                  {fitLevels.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              </label>
            </div>
          )}
          <label className="block">
            Parecer do RH{" "}
            {pending.stage === "discarded" ? "(obrigatório)" : "(opcional)"}
            <textarea
              className="block w-full rounded border p-2"
              maxLength={800}
              required={pending.stage === "discarded"}
              value={note}
              onChange={(e) => setNote(e.target.value)}
            />
          </label>
          <button
            className={button}
            disabled={busy || (pending.stage === "discarded" && !note.trim())}
          >
            Confirmar decisão
          </button>{" "}
          <button
            type="button"
            className={button}
            disabled={busy}
            onClick={() => setPending(null)}
          >
            Cancelar
          </button>
        </form>
      )}
      {!review ? (
        <>
          <div className="flex flex-wrap gap-2">
            <button className={button} onClick={() => setArchive(!archive)}>
              {archive
                ? "Voltar ao quadro"
                : "Descartados (" +
                  members.filter((c) => stage(c) === "discarded").length +
                  ")"}
            </button>
            <button className={button} onClick={() => setReview(true)}>
              Abrir avaliação ({queue.length})
            </button>
            {canManage && (
              <button
                disabled={busy || !marked.length || marked.length > 50}
                className={button}
                onClick={() =>
                  prepare(
                    marked.map((c) => c.id),
                    "review",
                  )
                }
              >
                Enviar para avaliação ({marked.length})
              </button>
            )}
          </div>
          <div className="flex gap-3 overflow-x-auto pb-2">
            {bankStages
              .filter((g) =>
                archive
                  ? g === "discarded"
                  : g !== "discarded" && g !== "review",
              )
              .map((group) => {
                const list = members.filter((c) => stage(c) === group);
                return (
                  <section
                    key={group}
                    aria-label={bankLabels[group]}
                    className="min-w-56 flex-1 rounded-xl bg-slate-100 p-3"
                    onDragOver={(e) => {
                      if (canManage) e.preventDefault();
                    }}
                    onDrop={(e) => {
                      e.preventDefault();
                      const id = e.dataTransfer.getData("text/plain");
                      if (
                        canManage &&
                        members.some(
                          (c) =>
                            c.id === id &&
                            stage(c) !== group &&
                            stage(c) !== "discarded",
                        )
                      )
                        prepare([id], group);
                    }}
                  >
                    <h3 className="mb-2 font-bold">
                      {bankLabels[group]} · {list.length}
                    </h3>
                    {list.map((c) => (
                      <article
                        key={c.id}
                        className={panel + " mb-2 space-y-2"}
                        draggable={canManage && !archive}
                        onDragStart={(e) =>
                          e.dataTransfer.setData("text/plain", c.id)
                        }
                      >
                        <label className="font-semibold">
                          {canManage && !archive && (
                            <input
                              type="checkbox"
                              aria-label={"Selecionar " + c.name}
                              checked={selected.includes(c.id)}
                              onChange={(e) =>
                                setSelected(
                                  e.target.checked
                                    ? [...selected, c.id]
                                    : selected.filter((id) => id !== c.id),
                                )
                              }
                            />
                          )}{" "}
                          {c.name}
                        </label>
                        <p>{rating(c)}</p>
                        <button className="underline" onClick={() => onOpen(c)}>
                          Ficha do candidato
                        </button>
                        <details>
                          <summary>Histórico</summary>
                          {block(c, 3)}
                        </details>
                        {canManage && !archive && (
                          <select
                            aria-label={"Mover " + c.name}
                            className={button}
                            value={group}
                            onChange={(e) =>
                              prepare([c.id], e.target.value as BankStage)
                            }
                          >
                            {bankStages.map((g) => (
                              <option key={g} value={g}>
                                {bankLabels[g]}
                              </option>
                            ))}
                          </select>
                        )}
                      </article>
                    ))}
                    {!list.length && (
                      <p className="text-sm text-slate-500">
                        Nenhum candidato.
                      </p>
                    )}
                  </section>
                );
              })}
          </div>
        </>
      ) : (
        <>
          <button className={button} onClick={() => setReview(false)}>
            ← Voltar ao Kanban
          </button>
          {!active ? (
            <p>Nenhum candidato encaminhado para esta avaliação.</p>
          ) : (
            <>
              {opening && mode !== 3 && (
                <div className={panel}>
                  <b>{active.name}</b>
                  <p>
                    {active.jobOpeningId === opening
                      ? "Já vinculado a esta vaga."
                      : active.jobOpeningId
                        ? "Vaga anterior: " +
                          (openings.find((o) => o.id === active.jobOpeningId)
                            ?.title ?? "Outra seleção")
                        : "Disponível para encaminhamento."}
                  </p>
                  {active.jobOpeningId !== opening && canManage && (
                    <button
                      className={button}
                      disabled={busy}
                      onClick={() => void linkToOpening(active)}
                    >
                      {active.latestApplication?.status === "active"
                        ? "Transferir da seleção atual para esta vaga"
                        : "Vincular à vaga selecionada"}
                    </button>
                  )}
                </div>
              )}
              <nav className="flex flex-wrap gap-2">
                {modes.map((name, i) => (
                  <button
                    className={button}
                    key={name}
                    aria-pressed={mode === i}
                    onClick={() => {
                      setMode(i);
                      setTab(0);
                    }}
                  >
                    {name}
                  </button>
                ))}
              </nav>
              {mode === 3 ? (
                <div className="overflow-auto">
                  <table className="w-full text-left">
                    <thead>
                      <tr>
                        <th>Critério</th>
                        {queue.map((c) => (
                          <th key={c.id}>{c.name}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {headings.map((h, i) => (
                        <tr key={h}>
                          <th>{h}</th>
                          {queue.map((c) => (
                            <td className="border p-2 align-top" key={c.id}>
                              {lines(c, i).join(" · ") || "Sem registro"}
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <>
                  <select
                    aria-label="Candidato em avaliação"
                    className={button}
                    value={active.id}
                    onChange={(e) => setFocus(e.target.value)}
                  >
                    {queue.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  {mode === 0 || mode === 4 ? (
                    <div
                      className={
                        mode === 0 ? "grid gap-3 md:grid-cols-2" : "space-y-3"
                      }
                    >
                      {headings.map((_, i) => block(active, i))}
                    </div>
                  ) : (
                    <>
                      {mode === 2 ? (
                        <nav>
                          {headings.map((h, i) => (
                            <button
                              className={button}
                              key={h}
                              onClick={() => setTab(i)}
                            >
                              {h}
                            </button>
                          ))}
                          <b className="ml-3">{rating(active)}</b>
                        </nav>
                      ) : (
                        <h3>Etapa {tab + 1} de 4</h3>
                      )}
                      {block(active, tab)}
                      {mode === 1 && (
                        <div>
                          <button
                            className={button}
                            disabled={!tab}
                            onClick={() => setTab(tab - 1)}
                          >
                            Anterior
                          </button>{" "}
                          <button
                            className={button}
                            disabled={tab === 3}
                            onClick={() => setTab(tab + 1)}
                          >
                            Próxima etapa
                          </button>
                        </div>
                      )}
                    </>
                  )}
                  {canManage && (
                    <div className="flex gap-2">
                      {(
                        ["aligned", "question", "reserve", "discarded"] as const
                      ).map((g) => (
                        <button
                          key={g}
                          className={button}
                          onClick={() => prepare([active.id], g)}
                        >
                          {bankLabels[g]}
                        </button>
                      ))}
                    </div>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  );
}
