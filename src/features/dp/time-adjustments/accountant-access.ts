import type { ProviderGrant, ProviderMember, ProviderOffice } from "@/features/service-portal/types";

export type AccountantAccess = { grantId: string; label: string };

/** Acessos que valem agora para o mês: não revogados e não vencidos, de profissional e escritório ativos. */
export function accountantAccesses(data: { offices: ProviderOffice[]; members: ProviderMember[]; grants: ProviderGrant[]; employers: Array<{ id: string; name: string }> },
  competence: string, now: Date): AccountantAccess[] {
  return data.grants.flatMap((grant) => {
    if (grant.competence !== competence || grant.revokedAt || !(Date.parse(grant.expiresAt) > now.getTime())) return [];
    const member = data.members.find((item) => item.id === grant.memberId);
    const office = data.offices.find((item) => item.id === grant.officeId);
    if (!member?.active || member.status !== "active" || member.profile !== "accounting" || member.accountType !== "service_provider" || !office?.active) return [];
    const employer = data.employers.find((item) => item.id === grant.employerUnitId)?.name ?? "Empregador";
    return [{ grantId: grant.id, label: `${member.name} · ${office.name} · ${employer}` }];
  }).sort((left, right) => left.label.localeCompare(right.label, "pt-BR"));
}
