import assert from "node:assert/strict";
import test from "node:test";
import * as ReactNamespace from "react";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CashConferenceSheet, CashConferenceToolbar } from "../../src/features/financial/cash-closures/components/cash-conference-sheet";
import { conferenceComparisonLabel, conferenceMoney, conferenceTime, conferenceViewSourceKey } from "../../src/features/financial/cash-closures/conference-presentation";
import type { CashClosureLine, CashClosureWithLines } from "../../src/features/financial/cash-closures/types";
import type { CashConferenceResource } from "../../src/features/financial/cash-closures/use-cash-conference";
import { conferenceUiFixture } from "../helpers/cash-conference-ui-fixture";
Object.assign(globalThis, { React: ReactNamespace });

const cash = { id: "demo-op_cash", operatorId: "demo-op", channel: "cash", countedCents: 8100, countedBy: "demo-human", countedAt: "2026-11-28T22:00:00-03:00", metadata: {} } as CashClosureLine;
function resource(knownFund = false): CashConferenceResource {
  return { dto: conferenceUiFixture({ knownFund }), loading: false, error: null, attempt: null, loadedAt: "2026-11-29T03:00:00Z", outdated: false, reload: () => undefined };
}
const paper = (value: CashConferenceResource, lines = [cash], draftPending = false) => renderToStaticMarkup(createElement(CashConferenceSheet, { resource: value, operatorId: "demo-op", operatorName: "Operadora Demo", lines, draftPending }));

test("legacy base, candidate and official source remain distinct; partial fund does not become a known total", () => {
  const data = resource(), before = structuredClone(data.dto);
  const html = paper(data);
  assert.match(html, /Agregados legados/); assert.match(html, /Coleta atual consultada · não aplicada/);
  assert.match(html, /Encerramento oficial do PDV/); assert.match(html, /Diverge/);
  assert.match(html, /classificado como fundo de caixa/); assert.match(html, /Total do fundo não comprovado/);
  assert.match(html, /parcelas identificadas não comprovam o total/);
  assert.doesNotMatch(html, />PDV sem fundo</); assert.doesNotMatch(html, />Declarado sem fundo</);
  assert.equal((html.match(/>Confere</g) ?? []).length, 1);
  assert.deepEqual(data.dto, before);
});

test("proven fund displays original132/120 and Coala92/80 without inventing declared sales", () => {
  const html = paper(resource(true));
  for (const cents of [13200, 12000, 9200, 8000, 8100]) assert.ok(html.includes(conferenceMoney(cents)));
  assert.match(html, /PDV sem fundo/); assert.match(html, /Dedução Coala/);
  assert.match(html, /Não informa a divisão entre venda, fundo/);
  assert.doesNotMatch(html, /venda declarada/i);
  const data = resource(true), official = data.dto!.operators[0].conferences[0].channels[0];
  official.rawReportedCents = 0; official.withoutFund!.reportedCents = 0;
  assert.ok(paper(data).includes(conferenceMoney(0)));
});

test("mixed channel provenance is not presented as one certified coupon import", () => {
  const value = resource(true), operator = value.dto!.operators[0];
  operator.dailyChannels.push({ ...operator.dailyChannels[0], channel: "credit_card", imported: { ...operator.dailyChannels[0].imported,
    provenance: "legacy-aggregates", importId: null, committedAt: null } });
  operator.importVersion = { committedAt: null, committedTimes: operator.importVersion.committedTimes, unprovenLineCount: 1 };
  value.dto!.sourceVersion.importId = null; value.dto!.sourceVersion.originalSyncedAt = null;
  const html = paper(value);
  assert.match(html, /Base mista · inclui agregados legados/);
  assert.match(html, /Crédito · vendas legadas/);
  assert.match(html, /Horário de importação indisponível em 1 canal/);
  assert.match(html, /Horário de importação deste canal não comprovado/);
  assert.doesNotMatch(html, /Projeção dos cupons efetivamente importados/);
});

test("preserved older operator and new operator show only their proven import times; mixed versions are explicit", () => {
  const value = resource(true), old = value.dto!.operators[0], oldAt = "2026-11-28T20:00:00-03:00", newAt = "2026-11-28T23:00:00-03:00";
  old.importVersion = { committedAt: oldAt, committedTimes: [oldAt], unprovenLineCount: 0 };
  old.dailyChannels[0].imported.committedAt = oldAt;
  old.dailyChannels[0].imported.amounts.salesCents = 8000;
  const fresh = conferenceUiFixture({ knownFund: true, operatorId: "demo-new" }).operators[0];
  value.dto!.operators.push(fresh);
  value.dto!.sourceVersion.originalSyncedAt = null;
  value.dto!.sourceVersion.legacySnapshotSyncedAt = newAt;
  const html = paper(value);
  assert.match(html, /Importação comprovada do operador: 28\/11\/2026,? 20:00/);
  assert.match(html, /Importação comprovada deste canal: 28\/11\/2026,? 20:00/);
  assert.doesNotMatch(html, /Importação comprovada[^<]*23:00/);
  assert.match(html, /Registro do cabeçalho legado: 28\/11\/2026,? 23:00/);
  assert.match(html, /Não comprova o horário de importação destes canais/);
  const freshHtml = renderToStaticMarkup(createElement(CashConferenceSheet, { resource: value, operatorId: "demo-new", operatorName: "Operador novo", lines: [] }));
  assert.match(freshHtml, /Importação comprovada do operador: 28\/11\/2026,? 23:00/);
  old.dailyChannels.push({ ...old.dailyChannels[0], channel: "credit_card", imported: { ...old.dailyChannels[0].imported, committedAt: newAt } });
  old.importVersion = { committedAt: null, committedTimes: [oldAt, newAt], unprovenLineCount: 0 };
  const mixed = paper(value);
  assert.match(mixed, /Múltiplos horários de importação neste operador/);
  assert.match(mixed, /Importação comprovada deste canal: 28\/11\/2026,? 20:00/);
  assert.match(mixed, /Importação comprovada deste canal: 28\/11\/2026,? 23:00/);
  assert.doesNotMatch(mixed, /Importação comprovada do operador:/);
  assert.doesNotMatch(mixed, /demo-applied-fingerprint|demo-candidate-fingerprint/);
});

test("each comparison labels its terminal and business-date interval, including two shifts of one channel", () => {
  const value = resource(); value.dto = conferenceUiFixture({ windowedCredit: true });
  const second = value.dto.operators[0].importedComparison[2].window!;
  second.startedAt = "2026-11-29T01:00:00Z"; second.endedAt = "2026-11-29T03:30:00Z";
  const html = paper(value);
  assert.match(html, /Consolidado diário · sem recorte de janela comprovado/);
  assert.match(html, /Terminal TERM-B<br\/>28\/11\/2026 09:00 → 28\/11\/2026 12:00 · horário de Belém/);
  assert.match(html, /Terminal TERM-C<br\/>28\/11\/2026,? 22:00 → 29\/11\/2026,? 00:30 · horário de Belém/);
  assert.equal((html.match(/data-testid="conference-comparison"/g) ?? []).length, 4);
});

test("missing observation stays unverified and failed attempts retain the dated prior result", () => {
  const empty = resource(); empty.dto!.diagnostic = null;
  empty.dto!.operators[0].conferences[0].observedAt = null;
  assert.match(paper(empty), /Não conferido: horário de consulta indisponível/);
  const old = resource(); old.attempt = { state: "failed", attemptedAt: "2026-11-29T07:00:00Z" };
  const html = renderToStaticMarkup(createElement(CashConferenceToolbar, { resource: old, canObserve: false }));
  assert.match(html, /Resultado anterior de 28\/11\/2026,? 23:30 preservado/);
  assert.doesNotMatch(html, />Conferir fontes</);
  assert.equal(conferenceMoney(null), "Não comprovado");
  assert.equal(conferenceTime("2026-11-28T15:46:00"), "28/11/2026 15:46");
});

test("loading, errors and dated DTO never replace the live financial draft", () => {
  const value = resource(); value.dto = null; value.loading = true;
  assert.match(paper(value), /Carregando ficha/);
  value.loading = false; value.error = "Ficha indisponível";
  assert.match(paper(value), /contagem continua|valores da conferência ao lado continuam/);
  const html = paper(resource(), [{ ...cash, countedCents: 9900 }], true);
  assert.ok(html.includes(conferenceMoney(9900))); assert.match(html, /rascunho · aguardando salvar/);
  assert.match(html, /Não distribuído entre turnos ou janelas/);
});

test("incomplete equality is not certified and edits to physical amount do not invalidate the source-view marker", () => {
  const row = conferenceUiFixture().operators[0].importedComparison[0];
  assert.equal(conferenceComparisonLabel({ ...row, state: "confere", coverageComplete: false }), "Cobertura incompleta");
  const data = { closure: { sourceHash: "source-a" }, lines: [cash] } as unknown as CashClosureWithLines;
  const key = conferenceViewSourceKey(data);
  assert.equal(conferenceViewSourceKey({ ...data, lines: [{ ...cash, countedCents: 12300 }] }), key);
  assert.notEqual(conferenceViewSourceKey({ ...data, closure: { ...data.closure, sourceHash: "source-b" } }), key);
});
