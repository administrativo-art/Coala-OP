/** Situação do mês por organização, como a tela a recebe. */
import type { ClosureOrganizationKey } from './closure-organization';

export type OrganizationPerson = {
  uid: string; name: string | null;
  /** Dias do mês nesta organização; os demais aparecem apagados e só para consulta. */
  days: string[];
  pending: number;
  /** Teve dias em outra organização ainda aberta: banco, espelho e entrega esperam por ela. */
  awaiting: boolean;
};
export type OrganizationSummary = {
  key: ClosureOrganizationKey; status: 'open' | 'closed'; version: number | null; closedAt: string | null; finalizedAt: string | null;
  people: OrganizationPerson[];
  pending: { adjustments: number; absences: number; shiftSwaps: number };
};
export type OrganizationOverview = {
  competence: string;
  /** `whole`: a competência foi fechada de uma vez e não separa organizações. */
  mode: 'whole' | 'organization';
  /** Contador usado ao fechar a próxima organização. */
  organizationVersion: number;
  organizations: OrganizationSummary[];
  /** Organizações com equipe no mês que quem consulta não alcança por inteiro. */
  hiddenOrganizations: number;
  /** Pessoas com cadastro de vínculo inconsistente: sem organização definida, impedem o fechamento. */
  inconsistent: Array<{ uid: string; name: string | null }>;
  can: { close: boolean; reopen: boolean };
};
