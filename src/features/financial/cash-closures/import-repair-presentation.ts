import type { ImportRepairPreview, ImportRepairReason } from "./import-repair";
import type { CashClosureLine } from "./types";
import type { ElectronicChannelAudit } from "./electronic-audit";

export const repairReasonLabel: Record<ImportRepairReason,string> = {
 approved:"Operador aprovado · somente consulta", historical_cutoff:"Encerrado por corte histórico", line_set_changed:"Os canais do dia mudaram", coverage_unknown:"Cobertura incompleta", movement_changed:"Movimentos de caixa mudaram", native_changed:"Encerramento oficial mudou", stone_projection_changed:"Prova de conciliação mudou", unchanged:"Sem atualização da importação",
};
export function repairComparableAmounts(row: ImportRepairPreview["rows"][number]) {
 return { applied:row.channel === "cash" ? row.importedCashPositionCents : row.appliedSalesCents,
 candidate:row.channel === "cash" ? row.candidateCashPositionCents : row.candidateSalesCents, official:row.officialPdvCents };
}
export function repairErrorMessage(error:unknown, applying:boolean) {
 const status=error&&typeof error==="object"&&"status" in error?Number(error.status):0;
 return { uncertain:applying && ![400,401,403,404,409,503].includes(status), message:status===409?"A prévia não pode mais ser aplicada. Gere uma nova prévia antes de continuar.":status===503?"A fonte está indisponível. A comparação anterior foi preservada; esta consulta não confirma atualização.":status===401||status===403?"Seu acesso não permite esta ação.":applying?"Não foi possível confirmar o resultado. Consulte o recibo do reparo antes de tentar novamente.":"Não foi possível obter a prévia. O resultado anterior foi preservado." };
}
export function electronicAuditLabel(audit:ElectronicChannelAudit|undefined) {
 return audit?.state==="confirmed"&&!!audit.proof&&audit.expectedPdvCents!==null?"Conciliação confirmada pela Stone":audit?.state==="stone_stale"?"Conciliação desatualizada":audit?.state==="legacy_pdv"?"Registro legado · sem prova atual":"Conciliação pendente";
}

export function isElectronicAuditChannel(channel:string) { return ["credit_card","debit_card","pix"].includes(channel); }

export function legacyMissingCounts(lines:CashClosureLine[]) {
 return lines.filter(line => (!line.nativeConferenceMissing && line.reportedCents === null) || line.countedCents === null);
}
export function receiptRefreshIsSafe(draftPendingAtStart:boolean, requestedScope:string, currentScope:string) {
 return !draftPendingAtStart && requestedScope === currentScope;
}
