export type DiaristAvailability = { from: string; to: string; reason: string };

export type DiaristProfileInput = {
  fullName: string;
  cpf: string;
  phone?: string | null;
  pixKey?: string | null;
  defaultAmount?: number | null;
  availability?: DiaristAvailability | null;
};

export type DiaristStatus = 'active' | 'unavailable' | 'inactive';
export type Diarist = Required<DiaristProfileInput> & {
  id: string;
  status: DiaristStatus;
  version: number;
  createdAt: string;
  updatedAt: string;
};
export type DiaristCandidate = {
  id: string;
  fullName: string;
  availability: Omit<DiaristAvailability, 'reason'> | null;
};

export type DiaristCoverage = {
  id: string;
  scheduleId: string;
  unitId: string;
  unitName: string;
  diaristId: string;
  diaristName: string;
  date: string;
  shiftDefinitionId: string;
  shiftName: string;
  startTime: string;
  endTime: string;
  overnight: boolean;
  status: 'scheduled' | 'cancelled';
  version: number;
  reason: string;
  replacedUserId: string | null;
  replacedUserName: string | null;
  createdAt: string;
  updatedAt: string;
  /** When false, this occurrence cannot be changed or cancelled. */
  mutable: boolean;
};

export type DiaristHistoryEntry = {
  id: string;
  action: 'create' | 'update' | 'reactivate' | 'inactivate';
  actorUid: string;
  at: string;
  reason: string | null;
  changedFields: Array<keyof DiaristProfileInput>;
};
export type DiaristCoverageHistoryEntry = {
  id: string;
  action: 'create' | 'update' | 'cancel';
  actorUid: string;
  at: string;
  reason: string;
  previous: DiaristCoverage | null;
  current: DiaristCoverage;
};

export type DiaristDirectoryEntry = Pick<Diarist, 'id' | 'fullName' | 'status'>;
export type DiaristDirectoryResult = { diarists: DiaristDirectoryEntry[]; nextCursor: string | null };
export type DiaristDetailResult = { diarist: Diarist; history: DiaristHistoryEntry[] };
export type DiaristCandidateResult = { candidate: DiaristCandidate | null };
export type DiaristCandidatesResult = { candidates: DiaristCandidate[]; nextCursor: string | null };
export type DiaristCoveragesResult = { coverages: DiaristCoverage[]; nextCursor: string | null };
export type DiaristCoverageDetailResult = { coverage: DiaristCoverage; history: DiaristCoverageHistoryEntry[] };
export type DiaristInactivationCoverage = Pick<
  DiaristCoverage, 'id' | 'date' | 'unitName' | 'shiftName' | 'startTime' | 'endTime' | 'overnight'
>;
export type DiaristInactivationPreview = {
  diaristId: string;
  version: number;
  coverages: DiaristInactivationCoverage[];
  previewToken: string;
  truncated: boolean;
};

type DirectoryChange = { requestId: string; diaristId: string; expectedVersion: number };
export type DiaristDirectoryMutation =
  | { action: 'create'; requestId: string; profile: DiaristProfileInput }
  | (DirectoryChange & { action: 'update'; profile: DiaristProfileInput; reason?: string })
  | (DirectoryChange & { action: 'reactivate'; reason: string })
  | (DirectoryChange & {
    action: 'inactivate'; reason: string; mode: 'keep' | 'cancel_all' | 'cancel_selected';
    previewToken: string; coverageIds?: string[];
  });
export type DiaristCpfLookupResult = { id: string | null };

export type DiaristDirectoryMutationResult = { diaristId: string; version: number; cancelledCoverageIds: string[] };

type CoverageFields = {
  diaristId: string;
  shiftDefinitionId: string;
  reason: string;
  replacedUserId?: string | null;
};
type CoverageChange = { requestId: string; coverageId: string; expectedVersion: number };
export type DiaristCoverageMutation =
  | (CoverageFields & { action: 'create'; requestId: string; dates: string[] })
  | (CoverageFields & CoverageChange & { action: 'update'; date: string })
  | (CoverageChange & { action: 'cancel'; reason: string });
export type DiaristCoverageMutationResult = { coverages: DiaristCoverage[] };
