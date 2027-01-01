import { type Timestamp } from 'firebase/firestore';
export const unitCategories = ["Volume", "Massa", "Unidade", "Embalagem", "Vestimenta"] as const;
export const packageTypes = ['Unidade', 'Caixa', 'Pacote', 'Lata', 'Garrafa', 'Frasco', 'Sachê', 'Pote', 'Balde', 'Galão', 'Bag'] as const;

export type UnitCategory = (typeof unitCategories)[number];
export type PackageType = (typeof packageTypes)[number];

export const absenceReasons = ["Atestado Médico", "Falta Injustificada", "Atraso", "Outros"] as const;
export type AbsenceReason = (typeof absenceReasons)[number];

export type Kiosk = {
  id: string;
  name: string;
  pdvFilialId?: string;
  bizneoId?: string;
  signageEnabled?: boolean;
  deviceToken?: string;
};

export type Location = {
  id: string;
  name: string;
  kioskId: string;
  code?: string;
};

export type Classification = {
  id: string;
  name: string;
  slug: string;
  createdAt: number;
  updatedAt: number;
  usageCount: number;
};

export type OperationalItemDestination = 'stock' | 'uniform' | 'asset';
export type UniformCondition = 'novo' | 'usado';
export type UniformStockStatus = 'disponivel' | 'em_avaliacao';

export type OperationalItemCategory = {
  id: string;
  name: string;
  slug: string;
  destination: OperationalItemDestination;
  isArchived?: boolean;
  workspaceId?: string;
  createdAt: string;
  updatedAt?: string;
  createdBy?: string;
};

export type PriceHistoryEntry = {
  id: string;
  baseProductId: string;
  productId: string;
  price: number;
  pricePerUnit: number;
  entityId: string;
  confirmedBy: string; // userId
  confirmedAt: string; // ISO String
}

export type BaseProductStockLevel = {
    min?: number;
    safetyStock?: number;
    leadTime?: number;
    override: boolean;
    supplyMode?: 'cd' | 'direct';
    effectiveLeadTime?: number | null;
    calculationStatus?: 'calculated' | 'pending' | 'partial' | 'no_dependents';
    source?: 'pdv_internal' | 'transfer_proxy' | 'none';
    sourceLimitation?: string;
    validDays?: number;
    windowStart?: string;
    windowEnd?: string;
    avgDaily?: number | null;
    lastAutoCalculatedAt?: string; // ISO string, set by recalculateMinimumStock job
    lastAutoCalculatedMean?: number | null; // mean consumption for the selected monthly/biweekly cycle
};

export type MinStockRecalcPeriod = 'monthly' | 'biweekly';

export type ConversionUnits = {
  [key in UnitCategory]: { [unit: string]: number };
};


export const units: ConversionUnits = {
    Volume: {
      'L': 1,
      'mL': 0.001,
    },
    Massa: {
      'kg': 1,
      'g': 0.001,
      'mg': 0.000001,
    },
    Unidade: {
      'un': 1,
      'pacote': 1,
    },
    Embalagem: {
      'un': 1,
      'pacote': 1,
    },
    Vestimenta: {
      'peça': 1,
      'un': 1,
    }
};

export type LotEntry = {
  id:string;
  productId: string;
  productName: string;
  lotNumber: string;
  expiryDate: string | null; // ISO String or null
  kioskId: string;
  quantity: number;
  reservedQuantity?: number;
  condition?: UniformCondition;
  uniformStockStatus?: UniformStockStatus;
  workspaceId?: string;
  apparelType?: string;
  apparelSize?: string;
  apparelColor?: string;
  uniformCareInstructions?: InstructionSection[];
  imageUrl?: string;
  locationId?: string | null;
  locationName?: string | null;
  locationCode?: string | null;
  createdAt?: any;
  updatedAt?: any;
};

export type MovementType = 
    | 'ENTRADA' 
    | 'SAIDA_CONSUMO' 
    | 'SAIDA_ENTREGA_UNIFORME'
    | 'SAIDA_DESCARTE_VENCIMENTO'
    | 'SAIDA_DESCARTE_AVARIA'
    | 'SAIDA_DESCARTE_PERDA'
    | 'SAIDA_DESCARTE_OUTROS'
    | 'SAIDA_CORRECAO'
    | 'ENTRADA_CORRECAO'
    | 'ENTRADA_DEVOLUCAO_UNIFORME'
    | 'MIGRACAO_ESTOQUE_UNIFORME'
    | 'TRANSFERENCIA_SAIDA' 
    | 'TRANSFERENCIA_ENTRADA' 
    | 'ENTRADA_ESTORNO' 
    | 'SAIDA_ESTORNO'
    | 'Divergência na contagem do turno - decréscimo';


export type MovementRecord = {
  id: string;
  lotId: string;
  productId: string;
  productName: string; // Full name for easy display
  lotNumber: string;
  type: MovementType;
  quantityChange: number;
  fromKioskId?: string;
  fromKioskName?: string;
  toKioskId?: string;
  toKioskName?: string;
  userId: string;
  username: string;
  timestamp: string; // ISO String
  notes?: string;
  activityId?: string;
  reverted?: boolean;
  revertedFromId?: string;
  /** Exceção manual e auditável: mantém o movimento no estoque, mas o exclui do CMV da DRE. */
  excludeFromDreStockCmv?: boolean;
  dreStockCmvExclusionReason?: string;
  dreStockCmvExcludedAt?: any;
  dreStockCmvExcludedBy?: string;
  sourceType?: string;
  sourceId?: string;
  uniformEventId?: string;
  deliveredToUserId?: string;
  deliveredToUserName?: string;
  deliveredAt?: string;
  itemClass?: 'uniform';
};

export type AssetStatus =
  | 'ativo'
  | 'em_manutencao'
  | 'fora_de_uso'
  | 'extraviado'
  | 'vendido'
  | 'descartado'
  | 'baixado';

export type AssetMovementType =
  | 'CRIACAO'
  | 'EDICAO'
  | 'TRANSFERENCIA'
  | 'MOVIMENTACAO'
  | 'TRANSFERENCIA_POSSE'
  | 'MIGRACAO_BASE'
  | 'MANUTENCAO_ORDEM'
  | 'MANUTENCAO_DESATIVADA'
  | 'ALTERACAO_STATUS'
  | 'BAIXA'
  | 'ETIQUETA_REIMPRESSA'
  | 'RETIRADA'
  | 'COMPONENTE';

export type AssetOwner = {
  type: 'company' | 'external';
  entityId?: string;
  nameSnapshot: string;
};

export type AssetOwnershipRegime = 'owned' | 'leased' | 'loaned' | 'third_party' | 'unknown';

export type AssetCustody = {
  holderType: 'company' | 'employee' | 'third_party';
  holderId?: string;
  holderNameSnapshot: string;
  since: string;
  sourceEventId: string;
  legacyImported?: boolean;
};

export type AssetLocation = {
  type: 'unit' | 'company_site' | 'external' | 'in_transit' | 'maintenance';
  refId?: string;
  nameSnapshot: string;
  details?: string;
  since: string;
  sourceEventId: string;
};

export type AssetActorSnapshot = { userId: string; nameSnapshot: string };
export type AssetPerformedBy = { type: 'user' | 'employee' | 'third_party'; id?: string; nameSnapshot: string };

export type Asset = {
  id: string;
  code: string;
  name: string;
  category?: string;
  subcategory?: string;
  brand?: string;
  model?: string;
  serialNumber?: string;
  assetTag?: string;
  description?: string;
  currentKioskId: string;
  currentKioskName?: string;
  department?: string;
  exactLocation?: string;
  responsibleUserId?: string;
  responsibleName?: string;
  responsibilityStatus?: 'assigned' | 'pending_assignment';
  previousResponsibleUserId?: string;
  previousResponsibleName?: string;
  responsibilityVacatedAt?: string;
  inUse?: boolean;
  possessionStatus?: string;
  owner?: AssetOwner;
  ownershipRegime?: AssetOwnershipRegime;
  custody?: AssetCustody;
  currentLocation?: AssetLocation;
  lifecycleVersion?: number;
  status: AssetStatus;
  purchaseDate?: string;
  purchaseValue?: number;
  supplierId?: string;
  supplierName?: string;
  invoiceNumber?: string;
  paymentMethod?: string;
  costCenter?: string;
  accountingAccount?: string;
  documentUrl?: string;
  inboxInvoiceRefs?: Array<{ key: string; messageId: string; fileId: string; sha256: string; version: number; confirmedAt: string }>;
  usefulLifeYears?: number;
  residualValue?: number;
  depreciationMethod?: string;
  accumulatedDepreciation?: number;
  bookValue?: number;
  marketValue?: number;
  conservationState?: string;
  operationalCondition?: string;
  conditionNotes?: string;
  lastInspectionDate?: string;
  inspectedBy?: string;
  nextInspectionDate?: string;
  hasWarranty?: boolean;
  warrantyEndsAt?: string;
  serviceCompany?: string;
  serviceContact?: string;
  maintenanceFrequency?: string;
  lastMaintenanceDate?: string;
  nextMaintenanceDate?: string;
  maintenanceCostTotal?: number;
  retiredAt?: string;
  retirementReason?: string;
  saleValue?: number;
  buyerOrDestination?: string;
  retirementAuthorizedBy?: string;
  retirementDocumentUrl?: string;
  imageUrl?: string;
  notes?: string;
  sourceType?: 'manual' | 'purchase_receipt';
  plateStatus?: 'vinculada' | 'pendente';
  plateLinkedAt?: string;
  plateLinkedBy?: string;
  purchaseOrderId?: string;
  purchaseReceiptId?: string;
  purchaseReceiptItemId?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
};

export type AssetCategory = {
  id: string;
  name: string;
  description?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
};

export type AssetMovement = {
  id: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  type: AssetMovementType;
  fromKioskId?: string;
  fromKioskName?: string;
  toKioskId?: string;
  toKioskName?: string;
  fromStatus?: AssetStatus;
  toStatus?: AssetStatus;
  userId: string;
  username: string;
  occurredAt: string;
  notes?: string;
  sourceType?: string;
  sourceId?: string;
  workspaceId?: string;
  actor?: AssetActorSnapshot;
  performedBy?: AssetPerformedBy;
  custodyFrom?: AssetCustody;
  custodyTo?: AssetCustody;
  locationFrom?: AssetLocation;
  locationTo?: AssetLocation;
  source?: { type: 'audit' | 'maintenance' | 'purchase' | 'custody_transfer' | 'system'; id: string };
  lifecycleVersion?: number;
};

export type AssetCustodyTransferStatus =
  | 'recorded'
  | 'term_generation_pending'
  | 'term_generation_in_progress'
  | 'term_generation_failed'
  | 'awaiting_signature'
  | 'signed'
  | 'archive_failed'
  | 'rejected'
  | 'expired'
  | 'cancelled';

export type AssetCustodyTransfer = {
  id: string;
  workspaceId: string;
  assetId: string;
  assetCode: string;
  assetName: string;
  fromHolder: AssetCustody;
  toHolder: AssetCustody;
  effectiveAt: string;
  conditionSnapshot?: string;
  accessories: string[];
  notes?: string;
  actor: AssetActorSnapshot;
  performedBy: AssetPerformedBy;
  status: AssetCustodyTransferStatus;
  generateTerm: boolean;
  generatedDocumentId?: string;
  signatureRequestId?: string;
  providerDocumentId?: string;
  employeeDocumentId?: string;
  createdAt: string;
  updatedAt: string;
};

export type UniformEventType =
  | 'UNIFORME_ENTREGA'
  | 'UNIFORME_TROCA'
  | 'UNIFORME_DEVOLUCAO'
  | 'UNIFORME_PERDA'
  | 'UNIFORME_DANO'
  | 'UNIFORME_DESCARTE'
  | 'UNIFORME_COBRANCA';

export type UniformReturnedCondition = 'bom_estado' | 'usado' | 'danificado' | 'inutilizavel';
export type UniformStockDisposition = 'retorna_estoque' | 'descartar' | 'reter_avaliacao';
export type UniformChargeStatus = 'pendente' | 'aprovada' | 'cancelada' | 'quitada';

export type UniformEvent = {
  id: string;
  eventType: UniformEventType;
  movementId?: string;
  lotId?: string;
  productId: string;
  productName: string;
  kioskId: string;
  kioskName?: string;
  quantity: number;
  collaboratorUserId: string;
  collaboratorName: string;
  occurredAt: string;
  registeredByUserId: string;
  registeredByUserName: string;
  notes?: string;
  returnedQuantity?: number;
  returnedCondition?: UniformReturnedCondition;
  stockDisposition?: UniformStockDisposition;
  returnLotId?: string;
  chargeAmount?: number;
  chargeReason?: string;
  chargeStatus?: UniformChargeStatus;
  apparelType?: string;
  apparelSize?: string;
  apparelColor?: string;
  uniformCareInstructions?: InstructionSection[];
  imageUrl?: string;
  createdAt: string;
  updatedAt: string;
  workspaceId?: string;
  assignmentId?: string;
  sourceDeliveryEventId?: string;
  issuedCondition?: UniformCondition;
  uniformTransactionId?: string;
  termDocumentId?: string;
  termStoragePath?: string;
  termContentHash?: string;
  signatureStatus?: 'signed';
  exchangedFromAssignmentId?: string;
  exchangedToAssignmentId?: string;
  exchangedFromProductId?: string;
  exchangedFromProductName?: string;
};

export type UniformAssignmentStatus = 'em_posse' | 'devolvido_parcial' | 'devolvido';

export type UniformAssignment = {
  id: string;
  workspaceId: string;
  deliveryEventId: string;
  sourceLotId: string;
  productId: string;
  productName: string;
  collaboratorUserId: string;
  collaboratorName: string;
  issuedCondition: UniformCondition;
  quantityDelivered: number;
  quantityReturned: number;
  quantityInPossession: number;
  status: UniformAssignmentStatus;
  deliveredAt: string;
  apparelType?: string;
  apparelSize?: string;
  apparelColor?: string;
  uniformCareInstructions?: InstructionSection[];
  imageUrl?: string;
  deliveryTransactionId?: string;
  deliveryTermDocumentId?: string;
  createdAt: string;
  updatedAt: string;
};

export type UniformTransactionType = 'delivery' | 'exchange' | 'return';

export type UniformTransactionItem = {
  direction: 'outgoing' | 'incoming';
  assignmentId?: string;
  lotId?: string;
  productId: string;
  productName: string;
  quantity: number;
  condition: UniformCondition | UniformReturnedCondition;
  stockDisposition?: UniformStockDisposition;
  apparelType?: string;
  apparelSize?: string;
  apparelColor?: string;
};

export type UniformTransaction = {
  id: string;
  workspaceId: string;
  type: UniformTransactionType;
  status: 'signed_committed';
  collaboratorUserId: string;
  collaboratorName: string;
  occurredAt: string;
  notes?: string;
  items: UniformTransactionItem[];
  eventIds: string[];
  movementIds: string[];
  assignmentIds: string[];
  signatures: {
    collaborator: { name: string; imageHash: string; capturedAt: string };
    responsible: { name: string; userId: string; imageHash: string; capturedAt: string };
  };
  term: {
    documentId: string;
    templateId?: string;
    fileName: string;
    storagePath: string;
    contentHash: string;
    mimeType: 'application/pdf';
    size: number;
    archiveStatus: 'archived' | 'pending' | 'failed';
  };
  registeredByUserId: string;
  registeredByUserName: string;
  createdAt: string;
  updatedAt: string;
};


export type ConsumptionAnalysisItem = {
  productId: string;
  productName: string;
  consumedQuantity: number;
  baseProductId: string | null;
};

export type ConsumptionReport = {
  id: string;
  reportName?: string;
  month: number;
  year: number;
  day?: number;
  kioskId: string;
  kioskName?: string;
  createdAt: string; // ISO String
  status?: 'completed' | 'processing' | 'error';
  consumptionQuality?: { version: 1; issues: number };
  results: ConsumptionAnalysisItem[];
};

export type SalesReportItem = {
  sku: string;
  productName: string;
  simulationId: string;
  quantity: number;
  timestamp?: string; // ISO String ou HH:mm
  unitPrice?: number;
};
 
export type SalesReport = {
  id: string;
  reportName?: string;
  month: number;
  year: number;
  day?: number; // Optional: for daily reports
  kioskId: string;
  kioskName?: string;
  createdAt: string;
  consumptionReportId?: string;
  items: SalesReportItem[];
  hourlySales?: { [hour: string]: number };
  productHourlySales?: { [simulationId: string]: { [hour: string]: number } };
  productQtyByOperator?: { [pdvOperatorId: string]: { [simulationId: string]: number } };
};

export type Shift = {
    id: string;
    userId: string;
    username: string;
    kioskId: string;
    date: string; // YYYY-MM-DD
    startTime: string; // HH:mm
    endTime: string; // HH:mm
    notes?: string;
};

export type AbsenceEntry = {
  userId: string;
  reason: AbsenceReason;
  notes?: string;
};

export type DailySchedule = {
  id: string; // YYYY-MM-DD
  diaDaSemana: string;
  [kioskTurnKey: string]: any; // "Quiosque Tirirical T1": "Edna" or "Edna + Carliane"
};

export interface MonthlyScheduleContextType {
  schedule: DailySchedule[];
  previousMonthSchedule: DailySchedule[];
  loading: boolean;
  fetchSchedule: (year: number, month: number) => void;
  updateDailySchedule: (dayId: string, updates: Partial<DailySchedule>) => Promise<void>;
  createFullMonthSchedule: (scheduleData: Record<string, any>, year: number, month: number) => Promise<void>;
  bulkUpdateSchedules: (dayIds: string[], kioskId: string, turn: string, employeeNames: string[], action: 'add' | 'replace') => Promise<void>;
  currentYear: number;
  currentMonth: number;
}

// Pricing Simulator Types
export type SimulationCategory = {
  id: string;
  name: string;
  color?: string;
  type: 'category' | 'line' | 'group';
};

export type SalesChannelType = 'balcao' | 'delivery_proprio' | 'ifood' | 'rappi' | 'custom';

export type SalesChannelDefaultPriceRule = {
  mode: 'none' | 'markup';
  value: number;
} | null;

export type SalesChannel = {
  id: string;
  name: string;
  type: SalesChannelType;
  active: boolean;
  defaultPriceRule: SalesChannelDefaultPriceRule;
  createdAt: string;
  updatedAt: string;
  createdBy?: {
    userId: string;
    username: string;
  };
  updatedBy?: {
    userId: string;
    username: string;
  };
};

export type PriceOverrideSource =
  | 'override:unit+channel'
  | 'override:unit'
  | 'override:channel'
  | 'channel-default-rule'
  | 'global'
  | 'unit-disabled'
  | 'channel-inactive';

export type PriceOverride = {
  id: string;
  simulationId: string;
  unitId: string | null;
  channelId: string | null;
  finalPrice: number | null;
  available: boolean;
  createdAt: string;
  updatedAt: string;
  createdBy: {
    userId: string;
    username: string;
  };
  updatedBy: {
    userId: string;
    username: string;
  };
};

export type EffectivePriceResolution = {
  price: number | null;
  available: boolean;
  source: PriceOverrideSource;
  override: PriceOverride | null;
};

export type SimulationPriceHistory = {
  id: string;
  simulationId: string;
  oldPrice: number;
  newPrice: number;
  changedAt: string; // ISO string
  changedBy: {
    userId: string;
    username: string;
  }
};

export type SimulationChangeHistory = {
  timestamp: string; // ISO String
  userId: string;
  username: string;
  action: 'batch_edit';
  details: {
    field: 'lineId' | 'categoryIds' | 'groupIds';
    from: string | string[] | null;
    to: string | string[] | null;
  }[];
};


export type ProductSimulationItem = {
  id: string;
  simulationId: string;
  baseProductId: string;
  quantity: number;
  useDefault: boolean;
  overrideCostPerUnit?: number;
  overrideUnit?: string;
};

export type PPO = {
  sku?: string;
  ncm?: string;
  cest?: string;
  cfop?: string;
  assemblyInstructions?: {
    id: string;
    name: string;
    etapas: {
      id: string;
      text: string;
      quantity?: number;
      unit?: string;
      imageUrl?: string;
    }[];
  }[];
  qualityStandard?: { id: string; text: string }[];
  allergens?: { id: string; text: string }[];
  preparationTime?: number; // in seconds
  portionWeight?: number; // in grams or mL
  portionTolerance?: number;
  referenceImageUrl?: string;
  assemblyVideoUrl?: string;
};

export type InstructionSection = {
  id: string;
  name: string;
  etapas: {
    id: string;
    text: string;
    quantity?: number;
    unit?: string;
    imageUrl?: string;
  }[];
};


export type ProductSimulation = {
  id: string;
  name: string;
  kioskIds?: string[];
  categoryIds: string[];
  lineId: string | null;
  groupIds: string[];
  userId: string;
  salePrice: number;
  profitGoal?: number | null;
  totalCmv: number;
  profitValue: number;
  profitPercentage: number;
  markup: number;
  notes?: string;
  ppo?: Partial<PPO>;
  historicoAlteracoes?: SimulationChangeHistory[];
  isArchived?: boolean;
  createdAt: string; // ISO String
  updatedAt: string; // ISO String
  updatedBy?: {
    userId: string;
    username: string;
  };
};


// Manager's Diary Types
export type DiaryOccurrence = {};
export type DiaryActivity = {};
export type DailyLog = {
    id: string;
    logDate: string;
    status: 'draft' | 'submitted' | 'validated' | 'aberto' | 'em andamento' | 'finalizado';
    author: {
        userId: string;
        username: string;
    },
    totalDurationMinutes?: number;
    totalActivities?: number;
    notes?: string;
};


export type PermissionSet = {
  notifications?: { pepperPending?: boolean };
  dashboard: { view: boolean; operational: boolean; pricing: boolean; audit: boolean; technicalSheets: boolean; collaborator?: boolean; };
  registration: { view: boolean; items: { add: boolean; edit: boolean; delete: boolean; }; baseProducts: { add: boolean; edit: boolean; delete: boolean; }; entities: { add: boolean; edit: boolean; delete: boolean; }; };
  stock: {
    view: boolean;
    inventoryControl: { view: boolean; addLot: boolean; editLot: boolean; writeDown: boolean; transfer: boolean; viewHistory: boolean; };
    uniforms: { view: boolean; deliver: boolean; return: boolean; dispose: boolean; manageEvaluation: boolean; };
    // `audit` permissions are now synced with `stockCount` for backward compatibility with Firestore rules, but UI uses `stockCount`.
    stockCount: { view: boolean; perform: boolean; approve: boolean; requestItem: boolean; };
    audit: { view: boolean; start: boolean; approve: boolean; };
    analysis: { view: boolean, restock: boolean, consumption: boolean, projection: boolean, valuation: boolean },
    purchasing: { view: boolean; suggest: boolean; approve: boolean; deleteHistory: boolean; };
    returns: { view: boolean; add: boolean; updateStatus: boolean; delete: boolean; };
    conversions: { view: boolean },
    predefinedLists: { view: true, manage: true }
  };
  assets: { view: boolean; create: boolean; edit: boolean; transfer: boolean; retire: boolean; printLabels: boolean; viewHistory: boolean; };
  pricing: { view: boolean; simulate: boolean; manageParameters: boolean; };
  commercial: {
    technicalSheets: {
      view: boolean;
      create: boolean;
      edit: boolean;
      delete: boolean;
      export: boolean;
    };
  };
  settings: { view: boolean; manageUsers: boolean; manageKiosks: boolean; manageProfiles: boolean; manageLabels: boolean; managePublicBio: boolean; viewAiCosts: boolean; viewSystemNotices: boolean; };
  tasks: { view: boolean; manage: boolean; };
  goals: { view: boolean; manage: boolean; };
  help: { view: true };
  reposition: {
    view: boolean;
    prepareDispatch: boolean;
    receive: boolean;
    finalize: boolean;
    cancel: boolean;
  };
  // itemRequests is now managed under stock.stockCount
  itemRequests: { add: boolean; approve: boolean; };
  signage: { view: boolean; manage: boolean; };
  dp: {
    view: boolean;
    schedules: { view: boolean; create: boolean; edit: boolean; publish: boolean; delete: boolean; export: boolean; publishBizneo: boolean; assignExternal: boolean; };
    diarists?: { manage: boolean };
    vacation: { viewAll: boolean; request: boolean; approve: boolean; manageSettings: boolean; };
    requests: { view: boolean; review: boolean; };
    /** Responder conversas de contracheques; perfis antigos não recebem a permissão. */
    payslips?: { respond: boolean; };
    /** Monthly payroll permissions are separate from point closure and financial bank approval. */
    payroll?: { view: boolean; manageContacts: boolean; sendToAccountant: boolean; bindIdentity: boolean; approveStatement: boolean; confirmRubrics: boolean; sendCorrections: boolean;
      releaseReceipts: boolean; reviewReceipts: boolean; handoffFinance: boolean; };
    /** Consulta somente leitura do registro e banco de horas de terceiros; ausente em perfis antigos (desligado). */
    timeRecording?: { view: boolean; readLocation?: boolean; };
    /** Fechamento do ponto por competência; ausente em perfis antigos (desligado). */
    timeClosure?: { close: boolean; reopen: boolean; };
    responsibilities: { manage: boolean; receiveUnassignedAlerts: boolean; };
    collaborators: { view: boolean; ownProfileOnly?: boolean; add: boolean; edit: boolean; terminate: boolean; syncProfile: boolean; };
    settings: { manageUnits: boolean; manageShifts: boolean; manageCalendars: boolean; manageTime: boolean; manageAbsences?: boolean; /** Define quem enxerga cada campo do perfil; ausente em perfis antigos (desligado). */ manageFieldVisibility?: boolean; };
    rh_role?: 'employee' | 'manager' | 'admin';
    rh?: {
      collaborators: { view: boolean; edit: boolean; };
      can_view_salary: boolean;
    };
  };
  financial: {
    view: boolean;
    dashboard: boolean;
    cashFlow: { view: boolean; create: boolean; };
    financialFlow: boolean;
    dre: boolean;
    expenses: { view: boolean; create: boolean; edit: boolean; pay: boolean; import: boolean; delete: boolean; };
    inbox: { view: boolean; analyze: boolean; link: boolean; discard: boolean; deleteFiles?: boolean; };
    audits: { view: boolean; import: boolean; edit: boolean; ignore: boolean; effectuate: boolean; manage: boolean; };
    reconciliation: { view: boolean; confirm: boolean; correct: boolean; classifyAdjustments: boolean; administer: boolean; };
    cardStatements: { view: boolean; import: boolean; audit: boolean; close: boolean; reconcile: boolean; };
    personnelCosts: { view: boolean; edit: boolean; export: boolean; };
    beneficiaries: { view: boolean; viewMaskedPaymentData: boolean; managePaymentData: boolean; };
    paymentRequests: { view: boolean; create: boolean; authorize: boolean; submit: boolean; refresh: boolean; viewProof: boolean; };
    cashClosures: { view: boolean; edit: boolean; approve: boolean; adjustExpected: boolean; reopen: boolean; resync: boolean; };
    /** Fechamento financeiro mensal da empresa. Perfis salvos antes deste campo não o têm: ausência equivale a negado. */
    monthClosings?: { view: boolean; close: boolean; reopen: boolean; };
    cashDeposits: { view: boolean; issue: boolean; cancel: boolean; adjust: boolean; };
    interIntegration: { manage: boolean; };
    settings: { view: boolean; manageAccountPlans: boolean; manageResultCenters: boolean; manageBankAccounts: boolean; manageImportAliases: boolean; manageExpenseDescriptions: boolean; manageBudgets: boolean; };
  };
  purchasing: {
    view: boolean;
    createQuotation: boolean;
    finalizeQuotation: boolean;
    createPurchase: boolean;
    receivePurchase: boolean;
    cancelPurchase: boolean;
    revertPurchaseStage: boolean;
    manageFinancialLink: boolean;
    manageBaseItems: boolean;
  };
  /**
   * Coala Go (aplicativo Android). Lista separada da do sistema web: ter uma permissão
   * no sistema não libera a função correspondente no aplicativo, e vice-versa.
   */
  app: {
    pepperReviews?: { respond: boolean };
    localPurchase: {
      /** Enviar nota e comprovante e registrar a compra local. */
      register: boolean;
      /** Dar entrada no estoque da própria unidade ao registrar a compra. */
      stockEntry: boolean;
    };
    stockCount: {
      /** Iniciar, salvar e concluir a contagem de estoque da unidade. */
      perform: boolean;
    };
    reposition: {
      /** Conferir e registrar o recebimento das reposições destinadas às unidades do usuário. */
      receive: boolean;
    };
    goals: {
      /** Ver as metas em andamento, o placar da equipe e a previsão de prêmio das unidades do usuário. */
      view: boolean;
    };
    schedule: {
      /** Ver a escala publicada das unidades em que a pessoa está lotada, com todos da equipe. */
      view: boolean;
      /** Gestão: ver também a escala das demais unidades do acesso da pessoa, mesmo sem estar escalada nelas. */
      viewAllUnits?: boolean;
    };
    signage: {
      /** Adicionar telas do Coala Signage às unidades do usuário, lendo o QR code do monitor. */
      manage: boolean;
    };
    /** Ausente em perfis anteriores à Etapa 7 do REP-P: vale como desligado. */
    timeRecording?: {
      /** Mostrar o Ponto no app: bater ponto, comprovantes e pedido de ajuste (as rotas continuam conferindo vínculo e permissão de colaborador). */
      mark: boolean;
    };
    requests?: {
      /** Mostrar Solicitações no app: ausência e vale-transporte do próprio colaborador. */
      create: boolean;
    };
  };
  // Conceptual groupers — granular fields defined in Plano Técnico de Formulários
  hr: {
    view: boolean;
    employees: { view: boolean; manage: boolean };
    org_chart: { view: boolean; manage: boolean };
    roles: { view: boolean; manage: boolean; propagate: boolean };
    functions: { view: boolean; manage: boolean };
    navigation: { view: boolean };
    formalization: {
      view: boolean;
      onboarding: { manage: boolean };
      aso: { view: boolean; manage: boolean };
      accountant: { view: boolean; manage: boolean };
      documents: { view: boolean; generate: boolean; review: boolean };
      companyDocuments: { view: boolean; manage: boolean };
      templates: { view: boolean; manage: boolean; publish: boolean };
      signatures: { view: boolean; send: boolean };
      consents: { view: boolean; manage: boolean };
      sensitiveData: { view: boolean };
    };
  };
  recruitment: {
    view: boolean;
    manage: boolean;
    pipeline: { view: boolean; manage: boolean };
    templates: { view: boolean; manage: boolean };
    talent_pool: { view: boolean; manage: boolean };
    hire: boolean;
  };
  forms: {
    global: {
      view_all_projects: boolean;
      create_projects: boolean;
      manage_templates: boolean;
      view_analytics: boolean;
    };
    analytics: {
      view: boolean;
      manage_taxonomy: boolean;
      configure_templates: boolean;
      view_occurrences: boolean;
      edit_occurrences_admin: boolean;
      export_occurrences: boolean;
      reprocess_occurrences: boolean;
      view_personal_targets: boolean;
      export_personal_targets: boolean;
      view_collaborator_rankings: boolean;
      manage_retention_policy: boolean;
      manage_task_rules: boolean;
      resolve_occurrences: boolean;
      validate_occurrence_resolution: boolean;
    };
    projects: Record<
      string,
      { view: boolean; operate: boolean; manage: boolean }
    >;
  };
};

export type Profile = {
    id: string;
    name: string;
    isDefaultAdmin?: boolean;
    permissions: Partial<PermissionSet>;
}

export type UserPdvAccess = {
  externalUserId: string;
  unitId?: string | null;
  unitName?: string | null;
  filialId: string;
  filialName?: string | null;
  profileId: string;
  profileName?: string | null;
  status: 'active' | 'inactive' | 'error';
  updatedAt?: string | null;
};

export type UnitAccessScope = 'linked' | 'selected' | 'all';
export type PersonRecordType = 'employee' | 'director' | 'partner' | 'pj' | 'internship' | 'test';

export type User = {
  onboardingPersonRef?: { namespace: "hr.onboardingPersons"; id: string } | null;
  onboardingProvisioningId?: string | null;
  id: string; // Firebase Auth UID
  username: string;
  email: string;
  /** Conta Google Workspace autorizada para substituir o login legado sem trocar o UID. */
  corporateGoogleEmail?: string | null;
  phone?: string;
  phoneVerifiedAt?: Timestamp | string;
  phoneVerificationSource?: 'hr' | 'onboarding' | 'user';
  profileId: string;
  assignedKioskIds: string[];
  avatarUrl?: string;
  color?: string;              // hex color for avatar/schedule display
  // Operacional (PDV)
  /** @deprecated Legado. Escala, ponto e férias usam o vínculo (`employmentRelationshipType`); não ler nem gravar. */
  operacional?: boolean;
  /** @deprecated Legado. Metas valem para qualquer pessoa ativa; não ler nem gravar. */
  participatesInGoals?: boolean;
  pdvOperatorIds?: { [kioskId: string]: number };
  pdvAccessProfileId?: string;
  pdvAccessProfileName?: string;
  pdvAccessFilialId?: string;
  pdvAccessFilialName?: string;
  pdvAccesses?: UserPdvAccess[];
  /** Acesso ao PDV ligado: as unidades da vigência com filial recebem acesso. Ausente = "Sim" para quem já tem acesso ativo. */
  pdvAccessEnabled?: boolean;
  /** Pendência do job após uma vigência agendada entrar em vigor: quiosques atribuídos e PDV. */
  operationalFollowUpPending?: boolean;
  operationalFollowUpError?: string | null;
  // Departamento Pessoal (RH)
  /** ID canônico do cadastro em coala-rh/employees. */
  hrEmployeeId?: string;
  /** Natureza cadastral da pessoa; não concede permissões de acesso. */
  personRecordType?: PersonRecordType;
  profileCompliance?: {
    status: 'pending' | 'complete' | 'overdue';
    policyVersion: number;
    missingFields?: string[];
    invalidFields?: string[];
    evaluatedAt?: Timestamp | string | null;
    completedAt?: Timestamp | string | null;
    lastConfirmedAt?: Timestamp | string | null;
    nextReviewAt?: Timestamp | string | null;
  };
  registrationIdBizneo?: string;   // matrícula no Bizneo HR
  registrationIdPdv?: string;      // código no PDV
  jobRoleId?: string;
  jobRoleName?: string;
  jobFunctionIds?: string[];
  jobFunctionNames?: string[];
  employmentRelationshipType?: 'clt' | 'apprenticeship' | 'pj' | 'internship' | 'partner';
  onboardingId?: string | null;
  /** Unidade jurídica responsável pelo vínculo; não se confunde com a unidade de trabalho. */
  employerUnitId?: string | null;
  employerUnitName?: string | null;
  employerCnpj?: string | null;
  employerAddress?: string | null;
  responsibleUnitIds?: string[];
  /**
   * Limite territorial do acesso aos dados.
   * Ausente equivale a `linked`, preservando o comportamento legado.
   */
  unitAccessScope?: UnitAccessScope;
  /** Usado somente quando unitAccessScope === `selected`. */
  unitAccessUnitIds?: string[];
  jobRoleProfileSyncDisabled?: boolean;
  mustChangePassword?: boolean;
  passwordChangedAt?: Timestamp;
  lastLoginAt?: Timestamp;
  /** Unidade financeira: onde entram os custos da pessoa nos relatórios e que define as regras de ausência. Não é onde ela trabalha (isso vem da vigência de operação). */
  unitId?: string;
  /** Unidades em que a pessoa pode ser escalada e atuar. */
  unitIds?: string[];
  admissionDate?: Timestamp;
  /** Fonte datada das unidades habituais de operação e escala. Ausente em cadastros legados. */
  operationalUnitPeriods?: import('@/lib/operational-unit-periods').OperationalUnitPeriod[];
  birthDate?: Timestamp;
  shiftDefinitionId?: string;
  /** Política de cobertura por pessoa, com vigência (cadastro do colaborador, 01/12/2026). Ausente ou nulo = desligado. */
  coveragePeriod?: import('@/lib/dp-person-flex').PersonFlexPeriod | null;
  /** "Entre unidades" por pessoa, com vigência. Ausente ou nulo = desligado. */
  crossUnitPeriod?: import('@/lib/dp-person-flex').PersonFlexPeriod | null;
  overnight?: boolean;
  loginRestrictionEnabled?: boolean;
  needsTransportVoucher?: boolean;
  transportVoucherValue?: number;
  transportVoucherHistory?: Array<{
    id: string;
    fromStatus: 'none' | 'active' | 'suspended';
    toStatus: 'active' | 'suspended';
    effectiveDate: string;
    reason: string;
    value?: number;
    changedAt: string;
    changedBy?: {
      userId: string;
      username: string;
    };
  }>;
  isActive?: boolean;
  /** Incrementada ao suspender acesso; tokens com versão anterior permanecem inválidos após readmissão. */
  sessionVersion?: number;
  /** Revisão monotônica do vínculo; protege retenção documental contra desligamento/readmissão concorrente. */
  employmentCycleVersion?: number;
  /** Trava interna e temporária. Nunca deve ser exibida ou alterada pelo cliente. */
  absenceDocumentDeletionFence?: {
    protocolVersion: 1;
    workspaceId: string;
    caseId: string;
    operationId: string;
    state: 'executing' | 'execution_unknown' | 'release_pending' | 'review_required';
    employmentCycleVersion: number;
    terminationDate: string;
    startedAt: string;
    updatedAt: string;
  } | null;
  inactivationType?: 'temporary' | 'contract_termination';
  inactivationHistory?: Array<{
    type: 'temporary' | 'contract_termination' | 'reactivation';
    at: string;
    actorUid?: string;
    reason?: string | null;
    cause?: string | null;
    notes?: string | null;
    terminationDate?: string | null;
    employmentRelationshipType?: 'clt' | 'apprenticeship' | 'pj' | 'internship' | 'partner' | null;
  }>;
  terminationDate?: Timestamp;
  terminationReason?: string;
  terminationCause?: string;
  terminationNotes?: string;
  terminationRelationshipType?: 'clt' | 'apprenticeship' | 'pj' | 'internship' | 'partner';
  terminationProcessId?: string;
  terminationEmployerUnitId?: string | null;
  terminationEmployerName?: string | null;
  terminationEmployerCnpj?: string | null;
  terminationEmployerEntityId?: string | null;
  employmentStatus?: 'active' | 'terminated';
};

export type HrQuestionType =
  | "text"
  | "yes_no"
  | "select"
  | "multi_select"
  | "number_range"
  | "date"
  | "location"
  | "file_upload";

export type HrQuestionWeight = "low" | "medium" | "high" | "critical";

export type RecruitmentCriterionCategory =
  | "availability"
  | "experience"
  | "technical"
  | "behavioral"
  | "interest"
  | "retention"
  | "differentials";

export type RecruitmentQuestionScoringUse = "informational" | "scored" | "eliminatory";
export type RecruitmentScoringSourceLayer = "role" | "function" | "opening";
export type RecruitmentCompositionPreset =
  | "role_100"
  | "role_70_function_30"
  | "role_60_function_40"
  | "role_50_function_50";
export type RecruitmentQuestionConditionOperator =
  | "equals"
  | "not_equals"
  | "includes"
  | "answered"
  | "not_answered";

export type RecruitmentQuestionCondition = {
  questionId: string;
  operator: RecruitmentQuestionConditionOperator;
  value?: unknown;
};

export type RecruitmentQuestionScoringConfig = {
  criterionCode?: string;
  criterionLabel?: string;
  category?: RecruitmentCriterionCategory;
  groupId?: string;
  groupName?: string;
  use?: RecruitmentQuestionScoringUse;
  importance?: HrQuestionWeight;
  justification?: string;
  sourceLayer?: RecruitmentScoringSourceLayer;
  answerFactors?: Record<string, number>;
  finalWeight?: number;
  rubric?: Array<{
    factor: number;
    label: string;
    description?: string;
  }>;
};

export type RecruitmentQuestionScoringSnapshot = RecruitmentQuestionScoringConfig & {
  finalWeight: number;
  layerWeight: number;
  originalLayerWeight: number;
  duplicateOf?: string | null;
  duplicateStrategy?: string | null;
  alerts?: string[];
};

export type RecruitmentScoringAlertSeverity = "info" | "warning" | "blocking";

export type RecruitmentScoringAlert = {
  code: string;
  message: string;
  severity: RecruitmentScoringAlertSeverity;
  questionId?: string;
  criterionCode?: string;
};

export type RecruitmentScoringSnapshot = {
  version: number;
  preset: RecruitmentCompositionPreset;
  totalPoints: number;
  layerWeights: Record<RecruitmentScoringSourceLayer, number>;
  questionWeights: Record<string, RecruitmentQuestionScoringSnapshot>;
  categoryTotals: Partial<Record<RecruitmentCriterionCategory, number>>;
  duplicateCriteria: Array<{
    criterionCode: string;
    keptQuestionId: string;
    mergedQuestionIds: string[];
    strategy: string;
  }>;
  alerts: RecruitmentScoringAlert[];
  createdAt: string;
};

export type RecruitmentScoringAlertAcknowledgement = {
  note: string;
  alertCodes: string[];
  acknowledgedAt: string;
  acknowledgedBy: string;
};

export type RecruitmentEligibilityStatus = "eligible" | "not_eligible" | "not_evaluated";

export type RecruitmentQuestionScore = {
  questionId: string;
  criterionCode?: string;
  category?: RecruitmentCriterionCategory;
  label: string;
  weight: number;
  factor: number;
  points: number;
  answer?: unknown;
  eliminatory: boolean;
  failedEliminatory: boolean;
};

export type RecruitmentScoreResult = {
  relevantExperience?: { months: number; points: number; pending: boolean };
  status: RecruitmentEligibilityStatus;
  rankingEligible: boolean;
  score: number;
  maxScore: number;
  percentage: number;
  failedEliminatory: RecruitmentQuestionScore[];
  questionScores: RecruitmentQuestionScore[];
  categoryScores: Partial<Record<RecruitmentCriterionCategory, { points: number; max: number; percentage: number }>>;
  calculatedAt: string;
};

export type HrFormQuestion = {
  id: string;
  text: string;
  type: HrQuestionType;
  sectionId?: string;
  sectionTitle?: string;
  sectionOrder?: number;
  parentQuestionId?: string;
  subquestionOrder?: number;
  required: boolean;
  active?: boolean;
  scored: boolean;
  weight: HrQuestionWeight;
  eliminatory: boolean;
  expectedAnswer?: unknown;
  tags?: string[];
  config?: Record<string, unknown>;
  conditions?: RecruitmentQuestionCondition[];
  scoring?: RecruitmentQuestionScoringConfig;
};

export type RecruitmentFormKind = 'talent_pool' | 'job_opening';
export type RecruitmentFormStatus = 'draft' | 'published';

export type RecruitmentFormConfig = {
  id: string;
  kind: RecruitmentFormKind;
  title: string;
  description?: string;
  status: RecruitmentFormStatus;
  questions: HrFormQuestion[];
  consentText?: string;
  lgpdContractText?: string;
  successMessage?: string;
  submitLabel?: string;
  version: number;
  createdAt?: string;
  updatedAt: string;
  updatedBy?: string;
  publishedAt?: string | null;
};

export type JobRoleSalaryRange = {
  label?: string;
  min?: number;
  max?: number;
  currency: string;
  visible?: boolean;
};

export type JobFunctionSalaryCalculation = {
  type: 'base_plus_percentage';
  baseFunctionId: string;
  additionalPercentage: number;
};

export type RecruitmentDisplaySettings = {
  locationLabel?: string;
  workType?: 'presencial' | 'remoto' | 'hibrido';
  contractTypeLabel?: string;
  deadlineLabel?: string;
  buttonText?: string;
  successMessage?: string;
  lgpdContractText?: string;
};

export type CandidateStatus = 'applied' | 'screening' | 'interview' | 'technical_test' | 'offer' | 'hired' | 'rejected' | 'withdrawn' | 'talent_pool';

export type CandidateDecisionAction =
  | 'created'
  | 'advanced'
  | 'status_changed'
  | 'hired'
  | 'rejected'
  | 'withdrawn'
  | 'talent_pool';

export type CandidateStageHistoryEntry = {
  id: string;
  fromStatus?: CandidateStatus | null;
  toStatus: CandidateStatus;
  action: CandidateDecisionAction;
  note?: string | null;
  actorId?: string | null;
  actorEmail?: string | null;
  createdAt: string;
};

export type RecruitmentStage = {
  id: CandidateStatus;
  label: string;
  order: number;
  required?: boolean;
  dueDays?: number | null;
};

export type OnboardingStageId =
  | 'documents'
  | 'document_review'
  | 'accountant'
  | 'signature_preparation'
  | 'signature'
  | 'formalization_validation'
  | 'integration'
  | 'probation'
  | 'done';

export type OnboardingStage = {
  id: OnboardingStageId;
  label: string;
  order: number;
  required?: boolean;
  dueDays?: number | null;
};

export type OnboardingDocumentTemplate = {
  id: string;
  label: string;
  documentTypeCode?: string;
  description?: string;
  required?: boolean;
  order?: number;
};

export type OnboardingDocument = OnboardingDocumentTemplate & {
  /** Devolvido na etapa do contador: segura o processo até ser aprovado. */
  accountantReturnedAt?: string | null;
  status: 'pending' | 'received' | 'ai_approved' | 'review_required' | 'approved' | 'rejected';
  fileUrl?: string | null;
  filePath?: string | null;
  fileHashSha256?: string | null;
  receivedAt?: string | null;
  approvedAt?: string | null;
  updatedAt?: string | null;
  note?: string | null;
  /** Texto do RH que a pessoa lê na devolução; `note` é interno. */
  personNote?: string | null;
  extractedFields?: Record<string, unknown>;
  fieldConfidences?: Record<string, number>;
  confirmedExtractedFields?: string[];
  extractedFieldsConfirmedAt?: string | null;
  extractedFieldsConfirmedBy?: string | null;
  correctedExtractedFields?: string[];
  extractedFieldsCorrectedAt?: string | null;
  extractedFieldsCorrectedBy?: string | null;
  aiAnalysis?: {
    status: 'completed' | 'fallback' | 'skipped';
    provider: 'openai' | 'local_fallback' | 'not_applicable';
    model: string;
    sourceFileHashSha256: string;
    expectedDocumentTypeCode?: string | null;
    detectedDocumentTypeCode?: string | null;
    documentTypeConfidence?: number | null;
    employeeMatchStatus?: 'MATCH' | 'POSSIBLE_MATCH' | 'MISMATCH' | 'UNKNOWN' | null;
    identifiedEmployeeName?: string | null;
    legibility?: 'GOOD' | 'PARTIAL' | 'POOR' | null;
    multipleDocumentsDetected?: boolean;
    pageCount?: number | null;
    issues?: string[];
    warnings?: string[];
    inputTokens?: number | null;
    outputTokens?: number | null;
    estimatedCostUsd?: number | null;
    promptVersion?: string | null;
    schemaVersion?: string | null;
    analyzedAt: string;
    durationMs?: number | null;
  };
  promotedDocumentId?: string | null;
  promotedAt?: string | null;
  promotedBy?: string | null;
};

export type OnboardingFinalizationSettings = {
  /** @deprecated Legado; a tela não envia mais. */
  operational?: boolean;
  /** @deprecated Legado; a tela não envia mais. */
  participatesInGoals?: boolean;
  loginRestrictionEnabled?: boolean;
  needsTransportVoucher?: boolean;
  transportVoucherValue?: number | null;
  shiftDefinitionId?: string | null;
};

export type OnboardingTrainingItem = {
  id: string;
  label: string;
  detail?: string | null;
  status: 'pending' | 'current' | 'done';
  order: number;
  completedAt?: string | null;
  createdAt?: string | null;
};

export type OnboardingFirstAccessState = {
  status?: 'pending' | 'used' | 'revoked' | 'expired';
  tokenId?: string | null;
  createdAt?: string | null;
  expiresAt?: string | null;
  usedAt?: string | null;
  createdBy?: string | null;
};

export type OnboardingAccessProvisioningState = {
  status?: 'pending' | 'awaiting_delivery' | 'awaiting_password' | 'completed' | 'failed';
  userCreatedAt?: string | null;
  completedAt?: string | null;
  operationalChecks?: {
    odontoprev?: {
      completed: boolean;
      updatedAt: string;
      updatedBy: string;
    };
    transportVoucherSystem?: {
      completed: boolean;
      updatedAt: string;
      updatedBy: string;
    };
  };
  email?: {
    status?: 'not_sent' | 'pending' | 'accepted' | 'delivered' | 'delayed' | 'bounced' | 'failed' | 'complained' | 'suppressed';
    providerId?: string | null;
    recipient?: string | null;
    acceptedAt?: string | null;
    deliveredAt?: string | null;
    failedAt?: string | null;
    lastEventAt?: string | null;
    lastError?: string | null;
  };
};

export type PjOnboardingStepId =
  | 'contract_definition'
  | 'provider_registration'
  | 'registration_review'
  | 'contract_preparation'
  | 'contract_signature'
  | 'financial_registration'
  | 'access_configuration'
  | 'provider_activation';

export type PjOnboardingStepStatus = 'pending' | 'active' | 'completed' | 'correction_required';

export type PjServiceScopeItem = {
  id: string;
  front: string;
  deliverable: string;
  order: number;
};

export type PjOnboardingWorkflow = {
  version: 1;
  currentStep: PjOnboardingStepId;
  steps: Record<PjOnboardingStepId, {
    status: PjOnboardingStepStatus;
    completedAt?: string | null;
    completedBy?: string | null;
    note?: string | null;
  }>;
  provider: {
    cnpj: string;
    legalName: string;
    tradeName?: string | null;
    email: string;
  };
  terms: {
    contractStartDate: string;
    termType: 'fixed' | 'indefinite';
    contractEndDate?: string | null;
    monthlyValue: number;
    paymentDay: number;
    invoiceRequired: true;
    serviceItems: PjServiceScopeItem[];
  };
  review?: {
    status?: 'pending' | 'approved' | 'correction_required';
    issues?: Array<{
      id: string;
      target: string;
      message: string;
      resolvedAt?: string | null;
    }>;
    reviewedAt?: string | null;
    reviewedBy?: string | null;
  };
  contract?: {
    status?: 'not_generated' | 'draft' | 'approved' | 'sent' | 'signed' | 'rejected' | 'failed';
    version?: number;
    storagePath?: string | null;
    signedStoragePath?: string | null;
    hashSha256?: string | null;
    generatedAt?: string | null;
    generatedBy?: string | null;
    approvedAt?: string | null;
    approvedBy?: string | null;
    signatureRequestId?: string | null;
    providerDocumentId?: string | null;
    providerSignatures?: unknown[];
    sentAt?: string | null;
    signedAt?: string | null;
    lastError?: string | null;
    contractorRepresentative?: {
      name?: string | null;
      email?: string | null;
      role?: string | null;
      qualification?: string | null;
      cpf?: string | null;
      professionalId?: string | null;
    };
    signatureCity?: string | null;
    forumCity?: string | null;
  };
  finance?: {
    status?: 'pending' | 'submitted' | 'correction_required' | 'approved';
    submittedAt?: string | null;
    submittedBy?: string | null;
    reviewedAt?: string | null;
    reviewedBy?: string | null;
    note?: string | null;
  };
  access?: {
    status?: 'pending' | 'configured' | 'invitation_sent' | 'completed';
    userName?: string | null;
    userCpf?: string | null;
    profileId?: string | null;
    profileName?: string | null;
    unitIds?: string[];
    unitNames?: string[];
    pdvRequired?: boolean;
    pdvUnitId?: string | null;
    pdvUnitName?: string | null;
    pdvFilialId?: string | null;
    pdvFilialName?: string | null;
    pdvProfileId?: string | null;
    pdvProfileName?: string | null;
    configuredAt?: string | null;
    configuredBy?: string | null;
  };
  activatedAt?: string | null;
  activatedBy?: string | null;
};

export type OnboardingPrivacyAcceptance = {
  noticeVersion: string;
  noticeHash: string;
  noticeTitle: string;
  noticeSummary?: string;
  noticeText: string;
  acknowledgementText: string;
  confirmationNote?: string;
  acknowledged: true;
  firstAcceptedAt: string;
  lastConfirmedAt: string;
  privacyNoticeSnapshotId?: string | null;
  allergyNoticeVersion?: string | null;
  allergyNoticeHash?: string | null;
  allergyNoticeSnapshotId?: string | null;
  allergyNoticeTitle?: string | null;
  allergyNoticeContext?: string | null;
  allergyAcknowledgementText?: string | null;
  allergyConfirmationNote?: string | null;
  allergyAcknowledged?: boolean;
  allergyAcknowledgedAt?: string | null;
  // Campos legados mantidos apenas para leitura de formalizações anteriores.
  sensitiveDataConsentText?: string | null;
  sensitiveDataTitle?: string | null;
  sensitiveDataContext?: string | null;
  sensitiveDataConsentAccepted?: boolean;
  sensitiveDataConsentAcceptedAt?: string | null;
  lastProtocol: string;
};

export type OnboardingProcess = {
  documentDiscard?: { status: "pending" | "completed"; removedFiles?: number; blockedFiles?: number; waitingForUploads?: boolean; waitingForOperation?: boolean; storageRecoverySeconds?: number; updatedAt?: string };
  personIdentity?: import("@/features/privacy/onboarding-person").OnboardingPersonIdentity;
  personOrigin?: { schemaVersion: 1; kind: "manual-natural" | "pj-company" };
  personProvisioning?: { schemaVersion: 1; operationId: string; uid: string; hrEmployeeId: string; origin: string; subjectRef: import("@/features/privacy/person-subject").SubjectRef | null; state: string };
  id: string;
  candidateId: string;
  candidateName?: string | null;
  candidateEmail?: string | null;
  applicationId?: string | null;
  jobOpeningId?: string | null;
  jobRoleId?: string | null;
  jobRoleName?: string | null;
  functionId?: string | null;
  functionName?: string | null;
  employmentRelationshipType?: 'clt' | 'apprenticeship' | 'pj' | 'internship' | null;
  unitId?: string | null;
  unitName?: string | null;
  employerUnitId?: string | null;
  employerUnitName?: string | null;
  employerCnpj?: string | null;
  employerAddress?: string | null;
  monthlySalary?: number | null;
  monthlySalaryConfigured?: boolean;
  accountantEmployeeCpfReady?: boolean;
  accountantDocumentMaritalStatusReady?: boolean;
  accountantGenerationBlockers?: string[];
  shiftDefinitionId?: string | null;
  shiftDefinitionName?: string | null;
  expectedAdmissionDate?: string | null;
  expectedAdmissionDateUpdatedAt?: string | null;
  expectedAdmissionDateUpdatedBy?: string | null;
  expectedAdmissionDateUpdatedByEmail?: string | null;
  generateSignatureDocuments?: boolean;
  collaboratorUserId?: string | null;
  employeeId?: string | null;
  publicToken?: string | null;
  publicTokenClosedAt?: string | null;
  publicTokenExpiresAt?: string | null;
  publicTokenExtensionUsed?: boolean;
  /** O link de pessoa física não é entregue ao RH; este campo só diz se ele existe. */
  hasPublicLink?: boolean;
  /** Calculado pelo servidor antes de ocultar dados sensíveis. */
  ctpsMissing?: boolean;
  publicLinkEmail?: { status: 'accepted' | 'failed'; at: string; communicationId?: string | null; recipient?: string } | null;
  documentResubmissionEmail?: { status: 'accepted' | 'failed'; at: string; communicationId?: string | null } | null;
  publicDraftProgress?: { saved: number; total: number | null; at: string } | null;
  documentResubmissionIds?: string[] | null;
  /** Calculado na resposta: o perfil não vê dados sensíveis. */
  sensitiveHidden?: boolean;
  /** Campos do formulário marcados pelo RH para a pessoa corrigir. */
  fieldCorrections?: import("@/lib/hr/onboarding-field-corrections").FieldCorrection[];
  publicTokenExtendedAt?: string | null;
  publicTokenExtendedBy?: string | null;
  publicFormAnswers?: Record<string, unknown>;
  publicFormSubmittedAt?: string | null;
  publicFormLastSubmittedAt?: string | null;
  publicFormRevision?: number | null;
  identityCorrection?: {
    status?: 'authorized' | 'consumed';
    allowedFields?: Array<'fullName' | 'cpf'>;
    version?: number | null;
    reason?: string | null;
    authorizedAt?: string | null;
    authorizedBy?: string | null;
    authorizedByEmail?: string | null;
    consumedAt?: string | null;
    submissionProtocol?: string | null;
    changedFields?: Array<'fullName' | 'cpf'>;
    clinicRevalidationRequired?: boolean | null;
  } | null;
  publicPrivacyAcceptance?: OnboardingPrivacyAcceptance | null;
  consentimento_imagem_voz?: {
    autorizado?: boolean;
    status?: 'granted' | 'denied' | null;
    decisionAt?: string | null;
    respondido_em?: string | null;
    termVersion?: string | null;
  } | null;
  asoWorkflow?: {
    status?: 'pending' | 'request_validated' | 'process_started' | 'guide_generated' | 'guide_validated' | 'email_sent' | 'clinic_response_received' | 'appointment_pending_review' | 'appointment_confirmed' | 'candidate_notified' | 'awaiting_exam' | 'aso_received' | 'aso_under_review' | 'completed';
    latestGuideId?: string | null;
    latestGuideHashSha256?: string | null;
    latestGuideGeneratedAt?: string | null;
    latestGuideTemplateVersion?: string | null;
    latestGuidePublicFormRevision?: number | null;
    latestGuideRequiresRegeneration?: boolean | null;
    clinicEntityId?: string | null;
    paymentRequestId?: string | null;
    paymentStatus?: 'draft' | 'awaiting_financial_authorization' | 'ready_to_submit' | 'submitting' | 'awaiting_bank_approval' | 'processing' | 'paid' | 'rejected' | 'approval_expired' | 'failed' | 'cancelled' | null;
    paymentProofStoragePath?: string | null;
    paymentConfirmedAt?: string | null;
    startedAt?: string | null;
    startedBy?: string | null;
    startedByEmail?: string | null;
    appointmentStatus?: 'not_requested' | 'awaiting_clinic' | 'confirmed';
    appointmentAt?: string | null;
    guideValidation?: {
      documentId?: string | null;
      validatedAt?: string | null;
      validatedBy?: string | null;
      validatedByEmail?: string | null;
    } | null;
    requestValidation?: {
      id?: string | null;
      fingerprint?: string | null;
      candidateName?: string | null;
      candidateEmail?: string | null;
      candidateCpf?: string | null;
      jobFunction?: string | null;
      expectedAdmissionDate?: string | null;
      examType?: 'admission' | 'dismissal';
      companyName?: string | null;
      companyCnpj?: string | null;
      companyAddress?: string | null;
      companyContacts?: string | null;
      clinicEntityId?: string | null;
      clinicName?: string | null;
      clinicEmail?: string | null;
      clinicPrice?: number | null;
      clinicLocation?: import('@/features/hr/aso/clinic-location').AsoClinicLocation | null;
      validatedAt?: string | null;
      validatedBy?: string | null;
      validatedByEmail?: string | null;
    } | null;
    formDataValidation?: {
      submissionAt?: string | null;
      revision?: number | null;
      validatedAt?: string | null;
      validatedBy?: string | null;
      validatedByEmail?: string | null;
    } | null;
    clinic?: {
      email?: string | null;
      name?: string | null;
      location?: import('@/features/hr/aso/clinic-location').AsoClinicLocation | null;
      communicationId?: string | null;
      providerId?: string | null;
      emailStatus?: 'pending' | 'accepted' | 'delivered' | 'delayed' | 'bounced' | 'failed' | 'complained' | 'suppressed' | null;
      sentAt?: string | null;
      deliveredAt?: string | null;
      openedAt?: string | null;
      clickedAt?: string | null;
      repliedAt?: string | null;
      lastError?: string | null;
    } | null;
    appointment?: {
      date?: string | null;
      time?: string | null;
      location?: string | null;
      instructions?: string | null;
      source?: 'clinic_form' | 'inbound_email' | 'manual' | null;
      responseText?: string | null;
      confidence?: number | null;
      proposedAt?: string | null;
      confirmedAt?: string | null;
      confirmedBy?: string | null;
    } | null;
    candidateNotification?: {
      providerId?: string | null;
      emailStatus?: string | null;
      sentAt?: string | null;
      deliveredAt?: string | null;
      openedAt?: string | null;
      clickedAt?: string | null;
      uploadExpiresAt?: string | null;
      lastError?: string | null;
    } | null;
    candidateStartNotification?: {
      communicationId?: string | null;
      providerId?: string | null;
      emailStatus?: string | null;
      sentAt?: string | null;
      deliveredAt?: string | null;
      openedAt?: string | null;
      clickedAt?: string | null;
      lastError?: string | null;
    } | null;
    asoDocument?: {
      fileName?: string | null;
      storagePath?: string | null;
      hashSha256?: string | null;
      mimeType?: string | null;
      uploadedAt?: string | null;
      status?: 'received' | 'approved' | 'rejected' | null;
      reviewedAt?: string | null;
      reviewedBy?: string | null;
      rejectionReason?: string | null;
    } | null;
    updatedAt?: string | null;
  };
  accountantWorkflow?: {
    status?: 'pending' | 'form_generated' | 'form_validated' | 'email_sent' | 'registry_received' | 'completed';
    suggestedRecipientEmail?: string | null;
    suggestedRecipientDepartment?: string | null;
    suggestedRecipientCompanyId?: string | null;
    suggestedRecipientCompanyName?: string | null;
    latestFormId?: string | null;
    latestFormHashSha256?: string | null;
    latestFormGeneratedAt?: string | null;
    latestFormRequiresRegeneration?: boolean;
    latestFormStaleReasons?: Array<'monthly_salary_changed' | 'expected_admission_date_changed' | 'reviewed_form_data_changed'>;
    latestFormInvalidatedAt?: string | null;
    formData?: {
      monthlySalary?: number | null;
      companyName?: string;
      employerCnpj?: string;
      employeeName?: string;
      maritalStatus?: string;
      employeeCpf?: string;
      educationLevel?: string;
      jobFunction?: string;
      probationContract?: string;
      weeklyRest?: string;
      workSchedule?: string;
      [key: string]: unknown;
    } | null;
    remunerationUpdatedAt?: string | null;
    remunerationUpdatedBy?: string | null;
    formValidation?: {
      documentId?: string | null;
      validatedAt?: string | null;
      validatedBy?: string | null;
      validatedByEmail?: string | null;
    } | null;
    documentSelection?: {
      documentId?: string | null;
      selectedDocumentIds?: string[];
      confirmedAt?: string | null;
      confirmedBy?: string | null;
      confirmedByEmail?: string | null;
    } | null;
    selectedDocumentIds?: string[];
    email?: {
      recipient?: string | null;
      communicationId?: string | null;
      providerId?: string | null;
      status?: 'pending' | 'accepted' | 'delivered' | 'delayed' | 'bounced' | 'failed' | 'complained' | 'suppressed' | null;
      sentAt?: string | null;
      deliveredAt?: string | null;
      openedAt?: string | null;
      clickedAt?: string | null;
      lastError?: string | null;
    } | null;
    package?: {
      attachmentCount?: number;
      attachmentLabels?: string[];
      selectedDocumentIds?: string[];
      automaticDocumentIds?: string[];
      sentAt?: string | null;
    } | null;
    registryDocument?: {
      versionId?: string | null;
      fileName?: string | null;
      storagePath?: string | null;
      hashSha256?: string | null;
      mimeType?: string | null;
      size?: number | null;
      uploadedAt?: string | null;
      uploadSource?: 'accountant_public_link' | 'rh' | null;
      status?: 'received' | 'approved' | 'rejected' | null;
      reviewedAt?: string | null;
      reviewedBy?: string | null;
      rejectionReason?: string | null;
    } | null;
    updatedAt?: string | null;
  };
  finalizationSettings?: OnboardingFinalizationSettings;
  firstAccess?: OnboardingFirstAccessState;
  accessProvisioning?: OnboardingAccessProvisioningState;
  pdvAccess?: {
    required: boolean;
    profileId?: string | null;
    profileName?: string | null;
    filialId?: string | null;
    filialName?: string | null;
    status?: 'not_required' | 'pending_password' | 'completed' | 'failed';
    userId?: string | null;
    provisionedAt?: string | null;
    lastError?: string | null;
  };
  status: 'pending_setup' | 'collecting_documents' | 'reviewing_documents' | 'accountant_pending' | 'contract_pending' | 'ready_to_create_user' | 'awaiting_first_access' | 'active' | 'completed' | 'cancelled';
  currentStage?: OnboardingStageId;
  currentStageStartedAt?: string | null;
  stages?: OnboardingStage[];
  documents?: OnboardingDocument[];
  integrationAlerts?: Array<{
    id: string;
    label: string;
    status: 'pending' | 'resolved';
    message?: string;
    checkedAt?: string;
    externalId?: string;
    source?: string;
  }>;
  integrationV2?: {
    mode: 'import' | 'blank';
    templateId: string | null;
    templateVersion: number | null;
    snapshot: import('@/features/hr/integration/schemas').IntegrationTemplateVersion;
    answers: Record<string, unknown>;
    uploads: Record<string, unknown>;
    stageStatuses: Record<string, 'pending' | 'active' | 'completed' | 'skipped'>;
    currentStageId: string | null;
    currentStageStartedAt?: string | null;
    startedAt: string;
    updatedAt: string;
    assignees?: Record<string, { strategy: string; referenceId?: string; resolvedId?: string; resolvedType?: string }>;
    actionResults?: Record<string, { status: 'completed' | 'failed'; executedAt: string; output?: Record<string, unknown>; error?: string }>;
    optionFilters?: Record<string, unknown>;
    completionRequestedAt?: string | null;
  };
  probationV2?: import('@/features/hr/integration/probation-process').ProbationProcessState;
  pjWorkflow?: PjOnboardingWorkflow | null;
  trainingItems?: OnboardingTrainingItem[];
  formalizationCompletedAt?: string | null;
  approvedAt?: string | null;
  approvedBy?: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt?: string | null;
  cancelledAt?: string | null;
  cancelledAtStage?: OnboardingStageId | null;
  cancelledBy?: string | null;
  cancelledByEmail?: string | null;
  cancelReason?: string | null;
};

export type SoftSalesReview = {
  status: "pending" | "confirmed" | "unconfirmed";
  evidence: string;
  reviewedBy: string;
  reviewedAt: string;
};

export type Candidate = {
  bankDecisions?: Record<string, import("@/lib/recruitment-role-bank").BankDecision>;
  bankSubmissions?: Record<string, import("@/lib/recruitment-role-bank").BankSubmission>;
  id: string;
  name: string;
  email: string;
  phone?: string;
  resumeUrl?: string;
  resumePath?: string;
  jobRoleId: string;
  jobRoleName?: string;
  functionId?: string | null;
  functionName?: string | null;
  unitId?: string | null;
  unitName?: string | null;
  employerUnitId?: string | null;
  employerUnitName?: string | null;
  employerCnpj?: string | null;
  shiftDefinitionId?: string | null;
  shiftDefinitionName?: string | null;
  jobOpeningId?: string;
  latestApplicationId?: string;
  latestApplication?: {
    id: string;
    softSalesReview?: SoftSalesReview;
    stage?: CandidateStatus;
    status?: string;
    onboardingId?: string | null;
    stageHistory?: CandidateStageHistoryEntry[];
    formAnswers?: Record<string, unknown>;
    formQuestionSnapshot?: HrFormQuestion[];
    recruitmentScoring?: RecruitmentScoringSnapshot;
    recruitmentScore?: RecruitmentScoreResult;
    eligibilityStatus?: RecruitmentEligibilityStatus;
    rankingEligible?: boolean;
  };
  status: CandidateStatus;
  recruitmentHistory?: CandidateStageHistoryEntry[];
  notes?: string;
  formAnswers?: Record<string, unknown>;
  formQuestionSnapshot?: HrFormQuestion[];
  recruitmentScoring?: RecruitmentScoringSnapshot;
  recruitmentScore?: RecruitmentScoreResult;
  eligibilityStatus?: RecruitmentEligibilityStatus;
  rankingEligible?: boolean;
  talentPool?: {
    rolePreference?: string | null;
    unitPreference?: string | null;
    submittedAt?: string;
    formId?: string;
    formVersion?: number;
  };
  rating?: number; // 1-5
  source?: string;
  onboardingId?: string | null;
  hiredAt?: string | null;
  appliedAt: string;
  updatedAt: string;
  createdBy: string;
};

export type JobOpeningStatus = 'open' | 'paused' | 'closed';

export type JobOpening = {
  id: string;
  jobRoleId: string;
  jobRoleName?: string;
  functionId?: string | null;
  functionName?: string | null;
  unitId?: string | null;
  unitName?: string | null;
  shiftDefinitionId?: string | null;
  shiftDefinitionName?: string | null;
  title: string;
  slug: string;
  description?: string;
  requirements?: string[];
  benefits?: string[];
  publicSalaryRange?: JobRoleSalaryRange;
  applyButtonLabel?: string;
  applicationSuccessMessage?: string | null;
  lgpdContractText?: string | null;
  formQuestions?: HrFormQuestion[];
  recruitmentScoring?: RecruitmentScoringSnapshot;
  compositionPreset?: RecruitmentCompositionPreset;
  recruitmentScoringAlertAcknowledgement?: RecruitmentScoringAlertAcknowledgement | null;
  pipelineStages?: RecruitmentStage[];
  location?: string;
  workType?: 'presencial' | 'remoto' | 'hibrido';
  contractTypeLabel?: string | null;
  workSchedule?: string | null;
  slots: number;
  status: JobOpeningStatus;
  applicationStartAt?: string | null;
  applicationEndAt?: string | null;
  closesAt?: string;
  createdAt: string;
  updatedAt: string;
  createdBy: string;
};

export type JobDepartment = {
  id: string;
  name: string;
  slug: string;
  parentId?: string | null;
  order?: number;
  description?: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type JobRole = {
// ...
  id: string;
  name: string;
  cbo?: string;
  publicTitle: string;
  slug: string;
  departmentId?: string | null;
  departmentName?: string | null;
  parentId?: string | null;
  order?: number;
  reportsTo?: string | null;
  description?: string;
  publicDescription?: string;
  responsibilities?: string[];
  publicResponsibilities?: string[];
  requirements?: string[];
  publicRequirements?: string[];
  competencies?: string[];
  benefits?: string[];
  workSchedule?: string;
  salaryRange?: JobRoleSalaryRange;
  publicSalaryRange?: JobRoleSalaryRange;
  recruitmentDisplay?: RecruitmentDisplaySettings;
  applicationSuccessMessage?: string | null;
  lgpdContractText?: string | null;
  recruitmentModelSavedAt?: string | null;
  defaultProfileId?: string;
  loginRestricted?: boolean;
  formQuestions?: HrFormQuestion[];
  compositionPreset?: RecruitmentCompositionPreset;
  pipelineStages?: RecruitmentStage[];
  onboardingStages?: OnboardingStage[];
  onboardingDocuments?: OnboardingDocumentTemplate[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type JobFunction = {
  id: string;
  name: string;
  publicTitle: string;
  slug: string;
  departmentId?: string | null;
  departmentName?: string | null;
  parentId?: string | null;
  order?: number;
  description?: string;
  publicDescription?: string;
  responsibilities?: string[];
  publicResponsibilities?: string[];
  requirements?: string[];
  publicRequirements?: string[];
  benefits?: string[];
  workSchedule?: string;
  salaryRange?: JobRoleSalaryRange;
  publicSalaryRange?: JobRoleSalaryRange;
  salaryCalculation?: JobFunctionSalaryCalculation;
  recruitmentDisplay?: RecruitmentDisplaySettings;
  applicationSuccessMessage?: string | null;
  lgpdContractText?: string | null;
  recruitmentModelSavedAt?: string | null;
  compatibleRoleIds?: string[];
  defaultProfileId?: string;
  formQuestions?: HrFormQuestion[];
  compositionPreset?: RecruitmentCompositionPreset;
  pipelineStages?: RecruitmentStage[];
  onboardingStages?: OnboardingStage[];
  onboardingDocuments?: OnboardingDocumentTemplate[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
};

export type SignageSlideType = 'image' | 'video' | 'text';

export type SignageSchedule = {
  startTime?: string;  // "HH:MM"
  endTime?: string;    // "HH:MM"
  startDate?: string;  // "YYYY-MM-DD"
  endDate?: string;    // "YYYY-MM-DD"
};

export type SignageSlide = {
  id: string;
  title: string;
  type: SignageSlideType;
  durationMs: number;
  order: number;
  /** Unidades donas das telas em `screenIds`; derivado no servidor para o filtro de acesso. */
  kioskIds: string[];
  /** Telas que exibem o slide. A primeira tela de uma unidade tem o mesmo id da unidade. */
  screenIds: string[];
  /** Posição por tela; sem entrada, vale `order`. */
  orderByScreen?: Record<string, number>;
  isActive: boolean;
  assetUrl?: string;
  assetPath?: string;
  assetKind?: 'image' | 'video';
  text?: string;
  background?: string;
  schedule?: SignageSchedule;
  createdAt: string;
  updatedAt: string;
  createdBy: {
    userId: string;
    username: string;
  };
  updatedBy: {
    userId: string;
    username: string;
  };
};

export type PublishedPlayerSlide = {
  id: string;
  title: string;
  type: SignageSlideType;
  durationMs: number;
  order: number;
  assetUrl?: string;
  assetKind?: 'image' | 'video';
  text?: string;
  background?: string;
  schedule?: SignageSchedule;
};

export type SignageScreen = {
  id: string;
  kioskId: string;
  kioskName: string;
  name: string;
  deviceToken?: string;
  /** Posição física da tela, informada ao cadastrá-la; orienta o formato das artes. Ausente em telas antigas. */
  orientation?: 'landscape' | 'portrait';
  /** Primeira tela da unidade: usa o id da unidade e guarda o código no cadastro dela. */
  isDefault: boolean;
};

export type SignageMediaItem = {
  id: string;
  fileName: string;
  kind: 'image' | 'video';
  contentType: string;
  sizeBytes: number;
  assetPath: string;
  assetUrl: string;
  folderId: string | null;
  createdAt: string;
};

export type SignageMediaFolder = {
  id: string;
  name: string;
};

export type PublishedPlayerDocument = {
  kioskId: string;
  kioskName?: string;
  screenId?: string;
  screenName?: string;
  updatedAt: string;
  generatedBy: {
    userId: string;
    username: string;
  };
  slides: PublishedPlayerSlide[];
};

export type PlayerHeartbeat = {
  kioskId: string;
  screenId?: string;
  kioskName?: string;
  lastSeenAt: string;
  /** `app`: app instalado no monitor, que toca do disco e consulta o Coala a cada minuto. */
  status: 'cache' | 'realtime' | 'app';
  currentSlideId?: string;
  updatedAt?: string;
  appVersion?: string;
};

export type NutritionalNutrient = {
  name: string;
  amount: string;
  unit: string;
  dailyValue?: string;
};

export type NutritionalData = {
  portionSize: string;
  portionDescription?: string;
  nutrients: NutritionalNutrient[];
  extractedAt: string;
};

export type Product = {
  id: string;
  baseName: string;
  brand?: string;
  aliases?: string[];
  barcode?: string;
  gtin?: string;
  imageUrl?: string;
  description?: string;
  externalCategory?: string;
  ingredients?: string;
  nutritionFacts?: Record<string, unknown>;
  ncm?: string;
  cest?: string;
  dataSource?: 'internal' | 'open_food_facts' | 'gs1' | 'brazilian_commercial' | 'manual' | string;
  confidence?: number;
  lastBarcodeLookupAt?: string;
  // Campos normalizados do cadastro inteligente por codigo de barras.
  codigo_barras?: string;
  nome?: string;
  marca?: string;
  descricao?: string;
  categoria_id?: string;
  quantidade?: number;
  unidade_medida?: string;
  imagem_url?: string;
  ingredientes?: string;
  informacoes_nutricionais?: Record<string, unknown>;
  origem_dados?: string;
  confianca?: number;
  data_consulta?: string;
  packageType?: PackageType;
  category: UnitCategory;
  packageSize: number;
  unit: string;
  notes?: string;
  countingInstruction?: string;
  countingInstructionImageUrl?: string;
  defaultCountingUnit?: 'package' | 'base' | 'content';
  multiplo_caixa?: number;
  rotulo_caixa?: string;
  pdfUnit?: string;
  alertThreshold?: number; // e.g., 30 days
  urgentThreshold?: number; // e.g., 7 days
  secondaryUnit?: string;
  secondaryUnitValue?: number;
  isArchived?: boolean;
  baseProductId?: string;
  operationalCategoryId?: string;
  operationalCategoryName?: string;
  operationalDestination?: OperationalItemDestination;
  apparelType?: string;
  apparelSize?: string;
  apparelColor?: string;
  apparelFit?: string;
  apparelMaterial?: string;
  apparelUsage?: string;
  uniformCareInstructions?: InstructionSection[];
  nutritionalTableImageUrl?: string;
  compositionImageUrl?: string;
  nutritionalData?: NutritionalData;
  compositionText?: string;
  detectedAllergens?: string[];
};

export type ProductDefinition = {
    baseName: string;
    brand?: string;
    packageSize: number;
    category: UnitCategory;
    unit: string;
}

export type BaseProduct = {
  id: string;
  name: string;
  barcode?: string;
  barcodes?: string[];
  classification?: string;
  category: UnitCategory;
  unit: string;
  initialCostPerUnit?: number;
  stockLevels: { [kioskId: string]: BaseProductStockLevel };
  replenishmentPreview?: { [kioskId: string]: BaseProductStockLevel };
  replenishmentPolicyVersion?: number;
  consumptionMonths?: number;
  minStockRecalcPeriod?: MinStockRecalcPeriod; // basis used to compute automatic "min": average biweekly or average monthly consumption. Defaults to 'monthly'.
  lastEffectivePrice?: PriceHistoryEntry;
  isArchived?: boolean;
};

export type PredefinedConversionItem = {
  id: string;
  productId: string;
  fromUnit: string;
  toUnit: string;
};

export type PredefinedList = {
  id: string;
  name: string;
  items: PredefinedConversionItem[];
};

export type StockAuditDivergence = {
    id: string;
    reason: MovementType;
    quantity?: number;
    notes?: string;
};

export type StockAuditAdjustment = {
    id: string;
    reason: 'ENTRADA_CORRECAO';
    quantity?: number;
    notes?: string;
    movementId?: string;
};

export type StockCountMeasurement = {
    version: 2;
    mode: 'package' | 'base' | 'content';
    category: UnitCategory;
    unit: string;
    /** Counting units per physical package. Never the logistic grouping. */
    factor: number;
    productId: string;
    baseProductId?: string;
    contentUnit?: string;
    packageSize?: number;
    baseUnit?: string;
};

export type StockCountEvidence = {
    unit: string;
    mode: StockCountMeasurement['mode'];
    finalQuantity: number;
    divergences: { id: string; quantity: number }[];
    adjustments: { id: string; quantity: number }[];
};

export type StockAuditItem = {
    productId: string;
    productName: string;
    lotId: string;
    lotNumber: string;
    expiryDate: string; // ISO String
    systemQuantity: number;
    displayUnit: string;
    finalQuantity: number;
    /** Version 2 quantities above and movements below are canonical physical packages. */
    measurement?: StockCountMeasurement;
    physicalLots?: { lotId: string; systemQuantity: number }[];
    countingEvidence?: StockCountEvidence;
    adjustment?: { // Kept for compatibility, but `divergences` array is the new source of truth.
        type: 'positive' | 'negative';
        quantity: number;
        notes?: string;
    } | null;
    divergences: StockAuditDivergence[];
    adjustments: StockAuditAdjustment[]; // New field for positive adjustments
};

export type StockAuditSession = {
    id: string;
    kioskId: string;
    kioskName: string;
    status: 'pending_review' | 'completed' | 'superseded';
    quantityContractVersion?: 2;
    supersedesSessionId?: string;
    supersededBySessionId?: string;
    auditedBy: {
        userId: string;
        username: string;
    };
    startedAt: string; // ISO String
    /** Civil day fixed when the session starts in the unit's business timezone. */
    operationalDate?: string;
    completedAt?: string; // ISO String
    items: StockAuditItem[];
    taskId?: string;
    workspaceId?: string;
};

export type ReturnRequestStatus = 'em_andamento' | 'finalizado_sucesso' | 'finalizado_erro';

export const returnRequestStatuses: { [key in ReturnRequestStatus]: { label: string; color: string } } = {
    em_andamento: { label: 'Em andamento', color: 'bg-orange-500' },
    finalizado_sucesso: { label: 'Finalizado (sucesso)', color: 'bg-green-600' },
    finalizado_erro: { label: 'Finalizado (erro)', color: 'bg-red-600' },
};

export type ReturnRequestHistoricoItem = {
    statusAnterior: ReturnRequestStatus;
    statusNovo: ReturnRequestStatus;
    changedBy: {
        userId: string;
        username: string;
    };
    changedAt: string; // Data em formato ISO
    detalhes?: string;
};

export type ReturnRequestChecklistItem = {
    texto: string;
    feito: boolean;
};

export type ReturnRequest = {
    id: string; // ID do documento no Firestore
    numero: string; // Ex: "DEV-20250704-0001"
    insumoId: string; // Referência ao ID do insumo na coleção `products`
    insumoNome: string; // Para exibição rápida, ex: "Ovomaltine (400g)"
    lote: string;
    quantidade: number;
    tipo: 'devolucao' | 'bonificacao';
    motivo: string;
    status: ReturnRequestStatus;
    dataPrevisaoRetorno: string; // Data em formato ISO
    dataContatoRepresentante?: string; // Data em formato ISO
    dataConclusao?: string; // Data em formato ISO
    detalhesResultado?: string;
    anexos?: { url: string; nome: string }[];
    historico: ReturnRequestHistoricoItem[];
    checklist: { [key: string]: ReturnRequestChecklistItem[] };
    createdAt: string; // ISO String
    updatedAt: string; // ISO String
    isArchived?: boolean;
    createdBy: {
        userId: string;
        username: string;
    };
    taskId?: string;
};

export type Entity = {
  id: string;
  type: 'pessoa_fisica' | 'pessoa_juridica';
  name: string;
  fantasyName?: string;
  nickname?: string;
  document: string; // CPF ou CNPJ
  documentNormalized?: string;
  /** Optional commercial grouping; fiscal identity, address and payment data stay on this entity. */
  supplierGroupId?: string | null;
  establishmentLabel?: string | null;
  address: {
    street: string;
    number: string;
    complement?: string;
    neighborhood: string;
    city: string;
    state: string;
    zipCode: string;
  };
  contact?: {
    phone?: string;
    email?: string;
    emails?: Array<{
      id: string;
      department: string;
      email: string;
      purposes?: Array<'onboarding' | 'termination' | 'aso' | 'vacation' | 'payroll'>;
    }>;
  };
  departmentEmailPurposes?: Array<'onboarding' | 'termination' | 'aso' | 'vacation' | 'payroll'>;
  responsible?: string; // Only for pessoa_juridica
  documentSignatoryUserId?: string;
  documentSignatoryName?: string;
  documentSignatoryEmail?: string;
  documentSignatoryScope?: 'entity' | 'cnpj_root';
  cnpjRoot?: string;
  status?: 'active' | 'inactive';
  inactivatedAt?: string;
  inactivatedBy?: string;
  rg?: string; // Only for pessoa_fisica
  birthDate?: string; // Only for pessoa_fisica
  notes?: string;
  imageUrl?: string; // avatar
  cnpj?: string;
  razao_social?: string;
  nome_fantasia?: string;
  situacao_cadastral?: string;
  data_abertura?: string;
  natureza_juridica?: string;
  cnae_principal_codigo?: string;
  cnae_principal_descricao?: string;
  cnaes_secundarios_json?: Array<{ codigo: string; descricao: string }>;
  inscricao_estadual?: string;
  contribuinte_icms?: 'sim' | 'nao' | 'nao_informado';
  situacao_inscricao_estadual?: 'ativa' | 'inativa' | 'suspensa' | 'baixada' | 'nao_consultada' | 'nao_informado';
  cep?: string;
  logradouro?: string;
  numero?: string;
  complemento?: string;
  bairro?: string;
  cidade?: string;
  uf?: string;
  telefone?: string;
  email?: string;
  tipo_empresa?: string;
  origem_dados?: 'internal' | 'brasilapi' | 'viacep' | 'cache' | 'manual' | 'sintegra';
  data_ultima_consulta_cnpj?: string;
  observacoes?: string;
};

// Purchase Module Types (legacy — cotação v1)
export type PurchaseItem = {
  id: string;
  sessionId: string;
  productId: string;
  entityId?: string;
  price: number;
  isConfirmed: boolean;
  confirmedBy?: string; // userId
  confirmedAt?: string; // ISO String
  createdAt: string; // ISO String
};

export type PurchaseSession = {
  id: string;
  description: string;
  userId: string;
  entityId?: string;
  baseProductIds: string[];
  confirmedItemIds?: string[]; // Array of PurchaseItem IDs that were bought
  valor_total_estimado?: number;
  type: 'manual' | 'automatic';
  status: 'open' | 'closed';
  createdAt: string; // ISO String
  closedAt?: string; // ISO String
};

// ─── Purchasing v2 — Cotação ───────────────────────────────────────────────

export type QuotationMode = 'remote' | 'in_loco';

export type QuotationStatus =
  | 'draft'
  | 'quoted'
  | 'partially_converted'
  | 'converted'
  | 'archived'
  | 'expired'
  | 'cancelled';

export type Quotation = {
  id: string;
  workspaceId: string;
  supplierId: string; // ref → entities collection
  mode: QuotationMode;
  status: QuotationStatus;
  validUntil?: string; // ISO date
  notes?: string;
  createdAt: string;
  createdBy: string; // userId
  finalizedAt?: string;
  archivedAt?: string;
};

export type QuotationItemConversionStatus = 'pending' | 'selected' | 'converted' | 'discarded';
export type PurchaseUnitType = 'content' | 'logistic';

export type QuotationItem = {
  id: string;
  quotationId: string;
  baseItemId?: string; // ref → baseProducts; null = free item
  productId?: string; // ref → products; used when the purchased derivative is known
  itemName?: string;
  operationalCategoryId?: string;
  operationalCategoryName?: string;
  itemDestination?: OperationalItemDestination;
  freeText?: string;   // used when baseItemId is null
  barcode?: string;    // EAN scanned in in_loco mode
  unit: string;
  purchaseUnitType?: PurchaseUnitType;
  purchaseUnitLabel?: string;
  quantity: number;
  unitPrice: number;
  discount?: number;
  totalPrice: number;  // unitPrice * quantity
  deliveryEstimateDays?: number;
  observation?: string;
  conversionStatus: QuotationItemConversionStatus;
  convertedToPurchaseItemId?: string;
};

// ─── Purchasing v2 — Compra ────────────────────────────────────────────────

export type PurchaseOrigin = 'quotation' | 'direct';
export type PurchaseReceiptMode = 'future_delivery' | 'immediate_pickup';
export type PaymentMethod = 'pix' | 'card_credit' | 'card_debit' | 'cash' | 'boleto' | 'term';
export type PurchasePaymentCondition = 'cash' | 'installments';
export type PurchaseFreightPaymentMode = 'included_with_goods' | 'separate';

export type PurchaseOrderStatus = 'created' | 'confirmed' | 'cancelled';

export type PurchaseOrder = {
  id: string;
  workspaceId: string;
  origin: PurchaseOrigin;
  quotationId?: string;
  externalOrderNumber?: string | null;
  supplierId: string; // ref → entities collection
  supplierName?: string;
  destinationKioskId?: string; // operational destination; absent on legacy orders
  receiptMode: PurchaseReceiptMode;
  status: PurchaseOrderStatus;
  estimatedReceiptDate: string; // ISO date; equals createdAt for immediate_pickup
  paymentDueDate: string;
  paymentMethod: PaymentMethod;
  paymentAccountId?: string | null;
  paymentAccountName?: string | null;
  paymentMethodId?: string | null;
  paymentMethodLabel?: string | null;
  paymentCondition?: PurchasePaymentCondition;
  installmentsCount?: number;
  installmentDueDates?: string[];
  purchaseDate?: string;
  invoiceNumber?: string;
  invoiceAccessKey?: string;
  fiscal?: {
    operationNature?: string;
    operationType?: string;
    model?: string;
    series?: string;
    number?: string;
    issuedAt?: string;
    protocol?: string;
    authorizedAt?: string;
    issuerCnpj?: string;
    issuerIe?: string;
    issuerName?: string;
    issuerCity?: string;
    issuerUf?: string;
    recipientName?: string;
    recipientCity?: string;
    recipientUf?: string;
    digestValue?: string;
  };
  accountPlanId?: string;
  accountPlanName?: string;
  freightAccountPlanId?: string;
  freightAccountPlanName?: string;
  freightPaymentMode?: PurchaseFreightPaymentMode;
  freightSupplierId?: string | null;
  freightSupplierName?: string | null;
  serviceFee?: number;
  serviceFeeAccountPlanId?: string;
  serviceFeeAccountPlanName?: string;
  serviceFeePaymentMode?: PurchaseFreightPaymentMode;
  resultCenterId?: string;
  resultCenterName?: string;
  deliveryFee?: number;
  totalEstimated: number;
  totalConfirmed?: number; // filled after receipt
  trackingInfo?: string;
  notes?: string;
  linkedExpenseId?: string;
  linkedFreightExpenseId?: string;
  linkedServiceFeeExpenseId?: string;
  archivedLinkedExpenseId?: string;
  financialArchiveRunId?: string;
  financialExpenseArchivedAt?: string;
  financialSupersededByOrderId?: string;
  financialSupersededAt?: string;
  financialSupersededReason?: string;
  createdAt: string;
  createdBy: string; // userId
  confirmedAt?: string;
  confirmedBy?: string; // userId
  receivedAt?: string;
  cancelledAt?: string;
  cancelReason?: string;
  financialReversalStatus?: 'pending' | 'completed';
  financialReversalError?: string;
  lastStageReversion?: {
    from: 'confirmed';
    to: 'created';
    reason: string;
    at: string;
    by: string;
  };
  stageReversions?: Array<{
    from: 'confirmed';
    to: 'created';
    reason: string;
    at: string;
    by: string;
  }>;
};

export type PurchaseOrderItem = {
  id: string;
  purchaseOrderId: string;
  baseItemId: string; // required for stock/uniform items
  productId?: string; // ref → products; needed to confirm base-unit cost at purchase time
  itemName?: string;
  operationalCategoryId?: string;
  operationalCategoryName?: string;
  itemDestination?: OperationalItemDestination;
  quotationItemId?: string; // null in direct purchases
  unit: string;
  purchaseUnitType?: PurchaseUnitType;
  purchaseUnitLabel?: string;
  isMultipack?: boolean;
  unitsPerPackage?: number | null;
  stockRegistrationMode?: 'individual' | 'package' | null;
  quantityOrdered: number;
  unitPriceOrdered: number;
  discountOrdered?: number;
  totalOrdered: number;
  notes?: string;
  entryType?: PurchaseStockEntryType;
  itemTreatment?: PurchaseItemTreatment;
  linkedAssetId?: string | null;
  linkedAssetCode?: string | null;
  linkedAssetName?: string | null;
  componentAction?: PurchaseAssetComponentAction | null;
  // filled during receipt
  quantityReceived?: number;
  unitPriceConfirmed?: number;
  totalConfirmed?: number;
};

// ─── Purchasing v2 — Recebimento ──────────────────────────────────────────

export type PurchaseReceiptStatus =
  | 'awaiting_delivery'       // future_delivery only
  | 'in_conference'
  | 'awaiting_stock'
  | 'in_stock_entry'
  | 'partially_stocked'
  | 'stocked'
  | 'stocked_with_divergence'
  | 'cancelled';

export type PurchaseReceipt = {
  id: string;
  workspaceId: string;
  purchaseOrderId: string;
  destinationKioskId?: string; // present only when explicitly selected for this purchase
  supplierId: string; // ref → entities collection
  supplierName?: string;
  receiptMode: PurchaseReceiptMode;
  status: PurchaseReceiptStatus;
  expectedDate: string;
  totalEstimated?: number;
  totalConfirmed?: number;
  totalExpected?: number;
  conferenceStartedAt?: string;
  conferenceCompletedAt?: string;
  stockEntryStartedAt?: string;
  stockEnteredAt?: string;
  receivedAt?: string;
  receiptProofUrl?: string;
  receiptProofDescription?: string;
  notes?: string;
  createdAt: string;
  updatedAt: string;
};

export type PurchaseReceiptItemStatus = 'pending' | 'received' | 'partial' | 'divergent' | 'cancelled';
export type PurchaseDivergenceResolutionAction =
  | 'accept_charged'
  | 'bonus'
  | 'return_excess'
  | 'keep_pending'
  | 'close_shortage'
  | 'request_replacement'
  | 'credit_discount'
  | 'correct_entry';
export type PurchaseDivergenceExcessBillingMode = 'same_unit_price' | 'custom_unit_price';
export type PurchaseStockEntryType = 'stock' | 'uniform' | 'asset';
export type PurchaseItemTreatment =
  | 'stock'
  | 'uniform'
  | 'asset'
  | 'asset_component'
  | 'service'
  | 'expense';
export type PurchaseAssetComponentAction = 'replacement' | 'improvement' | 'repair' | 'installation' | 'other';

export type PurchaseReceiptItem = {
  id: string;
  purchaseReceiptId: string;
  purchaseOrderItemId: string;
  baseItemId: string;
  productId?: string;
  itemName?: string;
  operationalCategoryId?: string;
  operationalCategoryName?: string;
  itemDestination?: OperationalItemDestination;
  unit: string;
  purchaseUnitType?: PurchaseUnitType;
  purchaseUnitLabel?: string;
  isMultipack?: boolean;
  unitsPerPackage?: number | null;
  stockRegistrationMode?: 'individual' | 'package' | null;
  quantityOrdered: number;
  quantityReceived: number;
  quantityPendingStockEntry?: number;
  unitPriceOrdered: number;
  unitPriceConfirmed: number;
  totalConfirmed: number;
  status: PurchaseReceiptItemStatus;
  receiptDisposition?: 'pending' | 'receive' | 'receive_less' | 'receive_more' | 'exchange_pending' | 'returned';
  divergenceReason?: string;
  divergenceResolutionAction?: PurchaseDivergenceResolutionAction | null;
  divergenceExcessBillingMode?: PurchaseDivergenceExcessBillingMode | null;
  divergenceExcessUnitPrice?: number | null;
  divergenceResolvedAt?: string;
  divergenceResolvedBy?: string;
  resolutionNotes?: string;
  entryType?: PurchaseStockEntryType;
  itemTreatment?: PurchaseItemTreatment;
  linkedAssetId?: string | null;
  linkedAssetCode?: string | null;
  linkedAssetName?: string | null;
  componentAction?: PurchaseAssetComponentAction | null;
  // subcollection lots are fetched separately; this array is used in-memory only
  lots?: PurchaseReceiptLot[];
};

export type PurchaseReceiptLot = {
  id: string;
  purchaseReceiptItemId: string;
  baseItemId: string;
  lotCode: string; // e.g. MOR-2026-04-A
  expiryDate?: string;
  quantity: number; // quantidade recebida na unidade comprada
  stockQuantity?: number; // quantidade convertida para a unidade de estoque
  purchaseUnitType?: PurchaseUnitType;
  purchaseUnitLabel?: string;
  unitCost: number; // = unitPriceConfirmed
  occurredAt?: string;
};

// ─── Purchasing v2 — Financeiro ───────────────────────────────────────────

export type PurchaseFinancialStatus = 'forecasted' | 'confirmed' | 'divergent' | 'paid' | 'cancelled';

export type PurchaseFinancial = {
  id: string;
  workspaceId: string;
  purchaseOrderId: string;
  supplierId: string;
  receiptMode: PurchaseReceiptMode;
  status: PurchaseFinancialStatus;
  accountPlanId?: string;
  accountPlanName?: string;
  freightAccountPlanId?: string;
  freightAccountPlanName?: string;
  freightPaymentMode?: PurchaseFreightPaymentMode;
  serviceFeePaymentMode?: PurchaseFreightPaymentMode;
  serviceFeeAccountPlanId?: string;
  serviceFeeAccountPlanName?: string;
  freightSupplierId?: string | null;
  freightSupplierName?: string | null;
  resultCenterId?: string;
  resultCenterName?: string;
  deliveryFee?: number;
  amountEstimated: number;
  goodsAmountEstimated?: number;
  freightAmountEstimated?: number;
  serviceFeeAmountEstimated?: number;
  goodsAmountPaid?: number;
  freightAmountPaid?: number;
  amountConfirmed?: number;
  paymentMethod: PaymentMethod;
  paymentDueDate: string;
  paymentCondition?: PurchasePaymentCondition;
  installmentsCount?: number;
  linkedExpenseId?: string;
  linkedFreightExpenseId?: string;
  linkedServiceFeeExpenseId?: string;
  paidAt?: string;
  createdAt: string;
  updatedAt: string;
};

// ─── Purchasing v2 — Custo Efetivo ────────────────────────────────────────

export type EffectiveCostEntry = {
  id: string;
  workspaceId: string;
  baseItemId: string;   // ref → baseProducts
  supplierId: string;   // ref → entities
  unitCost: number; // custo por unidade base
  quantity: number; // quantidade em unidade base
  purchasePrice?: number; // preço pago na unidade comprada
  purchaseQuantity?: number; // quantidade recebida na unidade comprada
  purchaseUnitType?: PurchaseUnitType;
  purchaseUnitLabel?: string;
  stockProductId?: string;
  stockProductQuantity?: number;
  // full reverse traceability chain
  purchaseReceiptId: string;
  purchaseReceiptLotId: string;
  purchaseOrderId: string;
  quotationId?: string;
  quotationItemId?: string;
  occurredAt: string; // ISO date of receipt
};


export type ItemAdditionRequest = {
  id: string;
  kioskId: string;
  kioskName: string;
  requestedBy: {
    userId: string;
    username: string;
  };
  productName: string;
  brand?: string;
  lote?: string;
  barcode?: string;
  expiryDate?: string | null;
  notes?: string;
  status: 'pending' | 'completed' | 'rejected';
  createdAt: string; // ISO String
  reviewedBy?: {
    userId: string;
    username: string;
  };
  reviewedAt?: string; // ISO String
  taskId?: string;
};

export type RepositionSuggestedLot = {
  lotId: string;
  productId: string;
  productName: string;
  lotNumber: string;
  quantityToMove: number;
  receiptNotes?: string;
};

export type RepositionPartialFulfillmentReason =
  | "Falta de mercadoria"
  | "Substituição por item equivalente"
  | "Quantidade ajustada por embalagem"
  | "Solicitação acima da necessidade"
  | "Erro na solicitação"
  | "Item descontinuado"
  | "Item incluído pelo CD"
  | "Outro";

// Insumo derivado escolhido pelo solicitante (com a quantidade em embalagens e o equivalente na unidade base).
export type RepositionRequestedProduct = {
  productId: string;
  productName: string;
  packages: number;
  quantityBase: number;
};

export type RepositionItem = {
  baseProductId: string;
  productName: string;
  quantityNeeded: number;
  suggestedLots: RepositionSuggestedLot[];
  // Preenchido apenas durante a montagem da solicitação (não usado na atividade).
  requestedProducts?: RepositionRequestedProduct[];
  fulfillmentDivergence?: {
    requestedQuantity: number;
    fulfilledQuantity: number;
    unit: string;
    reason: RepositionPartialFulfillmentReason;
    notes?: string;
  };
  receivedLots?: (RepositionSuggestedLot & { receivedQuantity: number })[];
};

export type RepositionRequestStatus = "Pendente" | "Em separação" | "Atendida" | "Cancelada";

export type RepositionRequestItem = {
  baseProductId: string;
  productName: string;
  unit: string;
  currentStock: number;
  minimumStock: number;
  requestedQuantity: number;
  // Insumos derivados (tamanhos) escolhidos pelo solicitante para este insumo base.
  requestedProducts?: RepositionRequestedProduct[];
  notes?: string;
};

export type RepositionRequest = {
  id: string;
  status: RepositionRequestStatus;
  kioskId: string;
  kioskName: string;
  requestedBy: {
    userId: string;
    username: string;
  };
  reviewedBy?: {
    userId: string;
    username: string;
  };
  createdAt: string;
  updatedAt: string;
  reviewedAt?: string;
  activityId?: string;
  notes?: string;
  items: RepositionRequestItem[];
};

export type RepositionActivityStatus = 'Aguardando despacho' | 'Aguardando recebimento' | 'Recebido com divergência' | 'Recebido sem divergência' | 'Concluído' | 'Cancelada';

export type SignatureData = {
    dataUrl?: string;
    physicalCopyUrl?: string;
    signedBy?: string;
    signedAt?: string; // ISO String
};

export type RepositionActivity = {
  id: string;
  taskId?: string;
  requestId?: string;
  status: RepositionActivityStatus;
  kioskOriginId: string;
  kioskOriginName: string;
  kioskDestinationId: string;
  kioskDestinationName: string;
  requestedBy: {
    userId: string;
    username: string;
  };
  updatedBy?: {
    userId: string;
    username: string;
  };
  createdAt: string; // ISO String
  updatedAt: string; // ISO String
  items: RepositionItem[];
  transportDocumentUrl?: string;
  separationSignature?: Partial<SignatureData>;
  transportSignature?: Partial<SignatureData>;
  receiptNotes?: string;
  receiptSignature?: Partial<SignatureData>;
  isSeparated?: boolean;
  separationChecklist?: Record<string, boolean>;
};

export type ProfitRange = {
  id: string;
  from: number;
  to: number;
  color: string;
};

export type PricingParameters = {
  averageTaxPercentage: number;
  averageCardFeePercentage: number;
  profitGoals: number[];
  profitRanges: ProfitRange[];
};

export const defaultGuestPermissions: PermissionSet = {
    dashboard: { view: false, operational: false, pricing: false, audit: false, technicalSheets: false, collaborator: false },
    registration: { view: false, items: { add: false, edit: false, delete: false }, baseProducts: { add: false, edit: false, delete: false }, entities: { add: false, edit: false, delete: false } },
    stock: { 
      view: false, 
      inventoryControl: { view: false, addLot: false, editLot: false, writeDown: false, transfer: false, viewHistory: false }, 
      uniforms: { view: false, deliver: false, return: false, dispose: false, manageEvaluation: false },
      // `audit` permissions are now synced with `stockCount` for backward compatibility with Firestore rules, but UI uses `stockCount`.
      stockCount: { view: false, perform: false, approve: false, requestItem: false }, 
      audit: { view: false, start: false, approve: false }, 
      analysis: { view: false, restock: false, consumption: false, projection: false, valuation: false }, 
      purchasing: { view: false, suggest: false, approve: false, deleteHistory: false }, 
      returns: { view: false, add: false, updateStatus: false, delete: false }, 
      conversions: { view: false }, 
      predefinedLists: { view: true, manage: true }
    },
    assets: { view: false, create: false, edit: false, transfer: false, retire: false, printLabels: false, viewHistory: false },
    pricing: { view: false, simulate: false, manageParameters: false },
    commercial: {
      technicalSheets: { view: false, create: false, edit: false, delete: false, export: false },
    },
    settings: { view: false, manageUsers: false, manageKiosks: false, manageProfiles: false, manageLabels: false, managePublicBio: false, viewAiCosts: false, viewSystemNotices: false },
    tasks: { view: false, manage: false },
    goals: { view: false, manage: false },
    help: { view: true },
    reposition: { view: false, prepareDispatch: false, receive: false, finalize: false, cancel: false },
    // itemRequests is now managed under stock.stockCount
    itemRequests: { add: false, approve: false },
    signage: { view: false, manage: false },
    dp: {
      view: false,
      schedules: { view: false, create: false, edit: false, publish: false, delete: false, export: false, publishBizneo: false, assignExternal: false },
      diarists: { manage: false },
      vacation: { viewAll: false, request: false, approve: false, manageSettings: false },
      requests: { view: false, review: false },
      payslips: { respond: false },
      payroll: { view: false, manageContacts: false, sendToAccountant: false, bindIdentity: false, approveStatement: false, confirmRubrics: false, sendCorrections: false,
        releaseReceipts: false, reviewReceipts: false, handoffFinance: false },
      timeRecording: { view: false, readLocation: false },
      timeClosure: { close: false, reopen: false },
      responsibilities: { manage: false, receiveUnassignedAlerts: false },
      collaborators: { view: false, ownProfileOnly: false, add: false, edit: false, terminate: false, syncProfile: false },
      settings: { manageUnits: false, manageShifts: false, manageCalendars: false, manageTime: false, manageAbsences: false, manageFieldVisibility: false },
      rh_role: undefined,
      rh: { collaborators: { view: false, edit: false }, can_view_salary: false },
    },
    financial: {
      view: false,
      dashboard: false,
      cashFlow: { view: false, create: false },
      financialFlow: false,
      dre: false,
      expenses: { view: false, create: false, edit: false, pay: false, import: false, delete: false },
      inbox: { view: false, analyze: false, link: false, discard: false, deleteFiles: false },
      audits: { view: false, import: false, edit: false, ignore: false, effectuate: false, manage: false },
      reconciliation: { view: false, confirm: false, correct: false, classifyAdjustments: false, administer: false },
      cardStatements: { view: false, import: false, audit: false, close: false, reconcile: false },
      personnelCosts: { view: false, edit: false, export: false },
      beneficiaries: { view: false, viewMaskedPaymentData: false, managePaymentData: false },
      paymentRequests: { view: false, create: false, authorize: false, submit: false, refresh: false, viewProof: false },
      cashClosures: { view: false, edit: false, approve: false, adjustExpected: false, reopen: false, resync: false },
      monthClosings: { view: false, close: false, reopen: false },
      cashDeposits: { view: false, issue: false, cancel: false, adjust: false },
      interIntegration: { manage: false },
      settings: { view: false, manageAccountPlans: false, manageResultCenters: false, manageBankAccounts: false, manageImportAliases: false, manageExpenseDescriptions: false, manageBudgets: false },
    },
    purchasing: {
      view: false,
      createQuotation: false,
      finalizeQuotation: false,
      createPurchase: false,
      receivePurchase: false,
      cancelPurchase: false,
      revertPurchaseStage: false,
      manageFinancialLink: false,
      manageBaseItems: false,
    },
    app: { localPurchase: { register: false, stockEntry: false }, stockCount: { perform: false }, reposition: { receive: false }, goals: { view: false }, schedule: { view: false, viewAllUnits: false }, signage: { manage: false }, timeRecording: { mark: false }, requests: { create: false }, pepperReviews: { respond: false } },
    hr: {
      view: false,
      employees: { view: false, manage: false },
      org_chart: { view: false, manage: false },
      roles: { view: false, manage: false, propagate: false },
      functions: { view: false, manage: false },
      navigation: { view: false },
      formalization: {
        view: false,
        onboarding: { manage: false },
        aso: { view: false, manage: false },
        accountant: { view: false, manage: false },
        documents: { view: false, generate: false, review: false },
        companyDocuments: { view: false, manage: false },
        templates: { view: false, manage: false, publish: false },
        signatures: { view: false, send: false },
        consents: { view: false, manage: false },
        sensitiveData: { view: false },
      },
    },
    recruitment: {
      view: false,
      manage: false,
      pipeline: { view: false, manage: false },
      templates: { view: false, manage: false },
      talent_pool: { view: false, manage: false },
      hire: false,
    },
    forms: {
      global: {
        view_all_projects: false,
        create_projects: false,
        manage_templates: false,
        view_analytics: false,
      },
      analytics: {
        view: false,
        manage_taxonomy: false,
        configure_templates: false,
        view_occurrences: false,
        edit_occurrences_admin: false,
        export_occurrences: false,
        reprocess_occurrences: false,
        view_personal_targets: false,
        export_personal_targets: false,
        view_collaborator_rankings: false,
        manage_retention_policy: false,
        manage_task_rules: false,
        resolve_occurrences: false,
        validate_occurrence_resolution: false,
      },
      projects: {},
    },
};


export const defaultAdminPermissions: PermissionSet = {
    dashboard: { view: true, operational: true, pricing: true, audit: true, technicalSheets: true, collaborator: true },
    registration: { view: true, items: { add: true, edit: true, delete: true }, baseProducts: { add: true, edit: true, delete: true }, entities: { add: true, edit: true, delete: true } },
    stock: { view: true, inventoryControl: { view: true, addLot: true, editLot: true, writeDown: true, transfer: true, viewHistory: true }, uniforms: { view: true, deliver: true, return: true, dispose: true, manageEvaluation: true }, stockCount: { view: true, perform: true, approve: true, requestItem: true }, audit: { view: true, start: true, approve: true }, analysis: { view: true, restock: true, consumption: true, projection: true, valuation: true }, purchasing: { view: true, suggest: true, approve: true, deleteHistory: true }, returns: { view: true, add: true, updateStatus: true, delete: true }, conversions: { view: true }, predefinedLists: { view: true, manage: true } },
    assets: { view: true, create: true, edit: true, transfer: true, retire: true, printLabels: true, viewHistory: true },
    pricing: { view: true, simulate: true, manageParameters: true },
    commercial: {
      technicalSheets: { view: true, create: true, edit: true, delete: true, export: true },
    },
    settings: { view: true, manageUsers: true, manageKiosks: true, manageProfiles: true, manageLabels: true, managePublicBio: true, viewAiCosts: true, viewSystemNotices: true },
    tasks: { view: true, manage: true },
    goals: { view: true, manage: true },
    reposition: { view: true, prepareDispatch: true, receive: true, finalize: true, cancel: true },
    help: { view: true },
    itemRequests: { add: true, approve: true },
    signage: { view: true, manage: true },
    dp: {
      view: true,
      schedules: { view: true, create: true, edit: true, publish: true, delete: true, export: true, publishBizneo: true, assignExternal: true },
      diarists: { manage: true },
      vacation: { viewAll: true, request: true, approve: true, manageSettings: true },
      requests: { view: true, review: true },
      payslips: { respond: true },
      payroll: { view: true, manageContacts: true, sendToAccountant: true, bindIdentity: true, approveStatement: true, confirmRubrics: true, sendCorrections: true,
        releaseReceipts: true, reviewReceipts: true, handoffFinance: true },
      timeRecording: { view: true, readLocation: false },
      timeClosure: { close: true, reopen: true },
      responsibilities: { manage: true, receiveUnassignedAlerts: true },
      collaborators: { view: true, ownProfileOnly: false, add: true, edit: true, terminate: true, syncProfile: true },
      settings: { manageUnits: true, manageShifts: true, manageCalendars: true, manageTime: true, manageAbsences: true, manageFieldVisibility: true },
      rh_role: 'admin' as const,
      rh: { collaborators: { view: true, edit: true }, can_view_salary: true },
    },
    financial: {
      view: true,
      dashboard: true,
      cashFlow: { view: true, create: true },
      financialFlow: true,
      dre: true,
      expenses: { view: true, create: true, edit: true, pay: true, import: true, delete: true },
      inbox: { view: true, analyze: true, link: true, discard: true, deleteFiles: true },
      audits: { view: true, import: true, edit: true, ignore: true, effectuate: true, manage: true },
      reconciliation: { view: true, confirm: true, correct: true, classifyAdjustments: true, administer: true },
      cardStatements: { view: true, import: true, audit: true, close: true, reconcile: true },
      personnelCosts: { view: true, edit: true, export: true },
      beneficiaries: { view: true, viewMaskedPaymentData: true, managePaymentData: true },
      paymentRequests: { view: true, create: true, authorize: true, submit: true, refresh: true, viewProof: true },
      cashClosures: { view: true, edit: true, approve: true, adjustExpected: true, reopen: true, resync: true },
      monthClosings: { view: true, close: true, reopen: true },
      cashDeposits: { view: true, issue: true, cancel: true, adjust: true },
      interIntegration: { manage: true },
      settings: { view: true, manageAccountPlans: true, manageResultCenters: true, manageBankAccounts: true, manageImportAliases: true, manageExpenseDescriptions: true, manageBudgets: true },
    },
    purchasing: {
      view: true,
      createQuotation: true,
      finalizeQuotation: true,
      createPurchase: true,
      receivePurchase: true,
      cancelPurchase: true,
      revertPurchaseStage: true,
      manageFinancialLink: true,
      manageBaseItems: true,
    },
    app: { localPurchase: { register: true, stockEntry: true }, stockCount: { perform: true }, reposition: { receive: true }, goals: { view: true }, schedule: { view: true, viewAllUnits: true }, signage: { manage: true }, timeRecording: { mark: true }, requests: { create: true }, pepperReviews: { respond: true } },
    hr: {
      view: true,
      employees: { view: true, manage: true },
      org_chart: { view: true, manage: true },
      roles: { view: true, manage: true, propagate: true },
      functions: { view: true, manage: true },
      navigation: { view: true },
      formalization: {
        view: true,
        onboarding: { manage: true },
        aso: { view: true, manage: true },
        accountant: { view: true, manage: true },
        documents: { view: true, generate: true, review: true },
        companyDocuments: { view: true, manage: true },
        templates: { view: true, manage: true, publish: true },
        signatures: { view: true, send: true },
        consents: { view: true, manage: true },
        sensitiveData: { view: true },
      },
    },
    recruitment: {
      view: true,
      manage: true,
      pipeline: { view: true, manage: true },
      templates: { view: true, manage: true },
      talent_pool: { view: true, manage: true },
      hire: true,
    },
    forms: {
      global: {
        view_all_projects: true,
        create_projects: true,
        manage_templates: true,
        view_analytics: true,
      },
      analytics: {
        view: true,
        manage_taxonomy: true,
        configure_templates: true,
        view_occurrences: true,
        edit_occurrences_admin: true,
        export_occurrences: true,
        reprocess_occurrences: true,
        view_personal_targets: true,
        export_personal_targets: true,
        view_collaborator_rankings: true,
        manage_retention_policy: true,
        manage_task_rules: true,
        resolve_occurrences: true,
        validate_occurrence_resolution: true,
      },
      projects: {},
    },
};

export const defaultUserPermissions: PermissionSet = { ...defaultGuestPermissions };


export type LegacyTaskOriginType =
  | 'form'
  | 'return_request'
  | 'reposition_activity'
  | 'stock_count_approval'
  | 'author_board_diary'
  | 'consumption-projection'
  | 'item_addition_request'
  | 'asset_maintenance';

export type TaskOrigin =
  | {
      kind: 'manual';
      details?: any;
    }
  | {
      kind: 'form_trigger';
      execution_id: string;
      template_item_id: string;
      template_section_id: string;
      questionId?: string;
      details?: any;
    }
  | {
      kind: 'purchase_receipt';
      receipt_id: string;
      purchase_order_id: string;
      details?: any;
    }
  | {
      kind: 'legacy';
      type: LegacyTaskOriginType;
      id: string; // ID do documento de origem legado
      questionId?: string;
      details?: any;
    };

export type TaskHistoryItem = {
    timestamp: string; // ISO string
    author: {
        id: string;
        name: string;
    };
    action: 'created' | 'assigned' | 'status_changed' | 'commented' | 'completed' | 'reopened' | 'approved' | 'rejected';
    details?: string;
};

export type TaskAssigneeType = 'user' | 'profile' | 'role' | 'team' | 'unit';
export type TaskPriority = 'low' | 'normal' | 'high' | 'urgent';
export type TaskVisibilityScope =
  | 'assignee'
  | 'assignee_and_watchers'
  | 'unit'
  | 'project'
  | 'workspace';

export interface LegacyTask {
  id: string;
  type: string;
  title: string;
  description: string;
  link: string;
  icon: React.FC<any>;
}

export type Task = {
    id: string;
    workspaceId?: string;
    projectId?: string;
    subprojectId?: string;
    subprojectName?: string;
    statusId?: string;
    title: string;
    description?: string;
    status: 'pending' | 'in_progress' | 'awaiting_approval' | 'completed' | 'reopened' | 'rejected';
    lifecycleState?: TaskLifecycleState;
    completionResult?: TaskCompletionResult;
    version?: number;
    assigneeType: TaskAssigneeType;
    assigneeId: string; // userId or profileId
    requiresApproval: boolean;
    approverType?: TaskAssigneeType;
    approverId?: string;
    priority?: TaskPriority;
    unitId?: string;
    unitName?: string;
    createdByUserId?: string;
    createdByUsername?: string;
    watcherUserIds?: string[];
    watcherProfileIds?: string[];
    watcherRoleIds?: string[];
    visibilityScope?: TaskVisibilityScope;
    originLink?: string;
    origin: TaskOrigin;
    history: TaskHistoryItem[];
    createdAt: string; // ISO string
    updatedAt: string; // ISO string
    dueDate?: string; // ISO string
    completedAt?: string; // ISO string
    cancelledAt?: string; // ISO string
    sourceStatus?: string;
    requiresRelinkDecision?: boolean;
    // Properties for adapted legacy tasks
    legacyLink?: string;
    legacyIcon?: React.FC<any>;
};
    
// Competition Analysis Types
export type CompetitorGroup = {
    id: string;
    name: string;
};

export type Competitor = {
    id: string;
    name: string; // Name of the specific unit, e.g., "Shopping São Luís"
    competitorGroupId: string; // ID of the macro group, e.g., "McDonald's"
    address?: string;
    city?: string;
    state?: string;
    active: boolean;
};

export type CompetitorProduct = {
    id: string;
    competitorId: string;
    itemName: string;
    packageSize?: string;
    unit?: string;
    ksProductId?: string | null; // Correlates to our ProductSimulation id
    active: boolean;
};

export type CompetitorPrice = {
    id: string;
    competitorProductId: string;
    price: number;
    data_coleta: string; // ISO String
    fonte: string;
    promocional?: boolean;
};

export type PriceDecision = {
    id: string;
    productSimulationId: string;
    oldPrice: number;
    newPrice: number;
    oldCostData?: any;
    newCostData?: any;
    racional: string; // Rationale for the price change
    userId: string;
    username: string;
    changedAt: string; // ISO String
    origin: 'manual' | 'sugerido';
};

export type MoveLotParams = {
  lotId: string;
  toKioskId: string;
  quantityToMove: number;
  fromKioskId: string;
  fromKioskName: string;
  toKioskName: string;
  productName: string; 
  lotNumber: string;
  productId: string;
};

export interface RepositionContextType {
  activities: RepositionActivity[];
  loading: boolean;
  createRepositionActivity: (data: Omit<RepositionActivity, 'id' | 'status' | 'createdAt' | 'updatedAt' | 'requestedBy' | 'updatedBy'>) => Promise<string | null>;
  updateRepositionActivity: (activityId: string, updates: Partial<RepositionActivity>) => Promise<void>;
  cancelRepositionActivity: (activityId: string) => Promise<void>;
  finalizeRepositionActivity: (activity: RepositionActivity, resolution?: 'trust_receipt' | 'trust_dispatch') => Promise<void>;
  revertRepositionActivity: (activityId: string) => Promise<void>;
}

export interface RepositionRequestContextType {
  requests: RepositionRequest[];
  loading: boolean;
  createRepositionRequest: (data: Pick<RepositionRequest, "kioskId" | "items" | "notes">) => Promise<string | null>;
  updateRepositionRequest: (requestId: string, updates: { status: "Cancelada" }) => Promise<void>;
  refreshRepositionRequests: () => Promise<void>;
}

// ── METAS ──────────────────────────────────────────────────────────────────
export type GoalType = 'revenue' | 'ticket' | 'product_line' | 'product_specific'
export type GoalPeriod = 'daily' | 'weekly' | 'monthly'
export type GoalStatus = 'active' | 'closed' | 'cancelled'
export type GoalDistributionMode = 'calendar_days' | 'scheduled_days'
export type GoalMethod = 'manual' | 'tiered_unit_bonus' | 'historical_average' | 'growth_rate' | 'custom'
export type GoalParticipantSource = 'schedule' | 'manual'
export type GoalParticipantRole = 'fixed' | 'relief' | 'leader'
export type GoalBonusSplitMode = 'equal' | 'weighted_by_presence' | 'manual'
export type GoalReliefWorkerSplitMode = 'proportional_by_covered_shifts' | 'proportional_by_worked_days'
export type GoalIncentiveTone = 'info' | 'warning' | 'success'
export type GoalIncentiveTriggerType = 'distance_to_next_tier_percent' | 'distance_to_next_tier_amount' | 'tier_reached'

export interface GoalBonusTierConfig {
  id: string
  label: string
  fromAmount: number
  toAmount: number | null
  displayTargetAmount?: number
  fixedBonusAmount: number
  excessPercent: number
  description?: string
}

export interface GoalIncentiveMessageRule {
  id: string
  label: string
  triggerType: GoalIncentiveTriggerType
  thresholdPercent?: number
  thresholdAmount?: number
  tierId?: string
  message: string
  tone: GoalIncentiveTone
}

export interface GoalMethodConfig {
  id: string
  name: string
  type: GoalMethod
  active: boolean
  description?: string
  unitProfile?: string
  targetPeriod: GoalPeriod
  referenceRevenue: number
  tiers: GoalBonusTierConfig[]
  teamBonus: {
    enabled: boolean
    splitMode: GoalBonusSplitMode
    eligibleCollaboratorRule: 'all_goal_participants' | 'manual_eligible'
    prorateByAttendance: boolean
    reliefWorker?: {
      enabled: boolean
      splitMode: GoalReliefWorkerSplitMode
      turnsPerDay: number
      fixedCollaboratorRule: 'remaining_equal_split'
      description?: string
    }
  }
  leadershipBonus: {
    enabled: boolean
    factorNumerator: number
    factorDenominator: number
  }
  incentiveMessages: GoalIncentiveMessageRule[]
  createdAt?: Timestamp
  updatedAt?: Timestamp
}

export type GoalMethodSnapshot = Omit<GoalMethodConfig, 'createdAt' | 'updatedAt'>

export interface GoalClosureBonusTier {
  tierId: string
  label: string
  fixedBonusAmount: number
  excessAmount: number
  variableBonusAmount: number
  totalBonusAmount: number
}

export interface GoalClosureBonusParticipant {
  employeeId: string
  role: GoalParticipantRole
  scheduledTurns: number
  scheduledDays?: number
  bonusAmount: number
}

/** Premiação apurada no encerramento da meta (método por faixas). Fica congelada para auditoria. */
export interface GoalClosureBonusSnapshot {
  version: 1
  source: 'closure' | 'backfill'
  methodId: string
  methodName: string
  revenue: number
  highestTierId: string | null
  highestTierLabel: string | null
  tiers: GoalClosureBonusTier[]
  fixedTotal: number
  variableTotal: number
  totalTeamBonus: number
  leadershipBonus: number
  totalPrize: number
  totalPeriodTurns: number
  totalPeriodDays?: number
  reliefBasis?: 'turns' | 'days'
  participants: GoalClosureBonusParticipant[]
  capturedAt?: Timestamp
}

export interface GoalClosureSnapshot {
  bonus?: GoalClosureBonusSnapshot
  distributionMode: GoalDistributionMode
  periodDateKeys: string[]
  periodDayCount: number
  dailyTarget: number
  dailyUpTarget: number
  dailyTopTarget?: number
  employeeDateKeysByGoalId: Record<string, string[]>
  employeeDayCountsByGoalId: Record<string, number>
  employeeDailyTargetsByGoalId: Record<string, number>
  capturedAt?: Timestamp
}

export interface GoalShift {
  id: string
  label: string
  fraction: number
}

export type GoalLeadershipRecipientSource =
  | 'unit_group_responsible'
  | 'unit_organization_responsible'
  | 'responsible_unit_ids'

export interface GoalLeadershipRecipient {
  userId: string
  userName: string
  source: GoalLeadershipRecipientSource
  sourceLabel: string
}

export interface GoalTemplate {
  id: string
  kioskId: string
  type: GoalType
  period: GoalPeriod
  version?: number
  method?: GoalMethod
  goalMethodConfigId?: string
  goalMethodSnapshot?: GoalMethodSnapshot
  targetValue: number
  upValue: number
  topValue?: number        // metas criadas antes do 3º nível não têm TOP
  productRef?: string      // product_specific: ProductSimulation.id or name
  productLineRef?: string  // product_line: SimulationCategory.id
  productLineName?: string // product_line: display label
  productName?: string     // product_specific: display label
  createdAt: Timestamp
}

export interface GoalPeriodDoc {
  id: string
  templateId: string
  kioskId: string
  templateType?: GoalType
  version?: number
  method?: GoalMethod
  goalMethodConfigId?: string
  goalMethodSnapshot?: GoalMethodSnapshot
  startDate: Timestamp
  endDate: Timestamp
  targetValue: number
  upValue: number
  topValue?: number        // metas criadas antes do 3º nível não têm TOP
  currentValue: number
  dailyProgress?: { [date: string]: number }
  distributionMode?: GoalDistributionMode
  shifts?: GoalShift[]
  leadershipRecipients?: GoalLeadershipRecipient[]
  status: GoalStatus
  closedAt?: Timestamp
  closedBy?: string
  closureNote?: string
  closureSnapshot?: GoalClosureSnapshot
  createdAt: Timestamp
  updatedAt: Timestamp
}

export interface EmployeeGoal {
  id: string
  periodId: string
  employeeId: string
  kioskId: string
  shiftId?: string
  participantSource?: GoalParticipantSource
  participantRole?: GoalParticipantRole
  scheduledDays?: number
  scheduledTurnCount?: number
  fraction: number
  targetValue: number
  currentValue: number
  dailyProgress?: { [date: string]: number }
  distributionMode?: GoalDistributionMode
  updatedAt: Timestamp
  createdAt: Timestamp
}

// ─── Departamento Pessoal ─────────────────────────────────────────────────────
// Colaboradores = usuários do sistema (users/). Não há coleção separada.

/**
 * Função da unidade no estoque. Define como o estoque mínimo da unidade é calculado:
 * - commercial (padrão): vende e consome — mínimo pela média do próprio consumo;
 * - mixed: vende e também abastece — mínimo pela soma do consumo das unidades atendidas
 *   (inclui o próprio grupo);
 * - supply: só abastece (ex.: CD) — mínimo pela soma do consumo das unidades dos grupos atendidos.
 */
export type DPUnitStockRole = 'commercial' | 'mixed' | 'supply';

export type DPUnit = {
  id: string;
  name: string;
  isArchived?: boolean;
  mergedIntoUnitId?: string;
  mergedIntoUnitName?: string;
  archivedAt?: Timestamp;
  /** Identificação fiscal quando a unidade é usada como estabelecimento empregador; não é inferida da unidade de execução. */
  cnpj?: string;
  /** Endereço fiscal/operacional congelado na vigência do vínculo quando a unidade é escolhida como empregadora. */
  address?: string;
  /** Fuso IANA usado na batida de ponto nesta unidade; ausente = fuso do estabelecimento do empregador. */
  timeZone?: string;
  unitType?: string;
  organizationId?: string;
  groupId?: string;
  externalSource?: 'manual' | 'kiosk' | 'pdvlegal' | 'bizneo';
  externalId?: string;
  pdvFilialId?: string;
  bizneoTaxonId?: number; // ID do taxon (local) no Bizneo
  coverageMode?: DPCoverageMode;
  operatingHours?: DPOperatingHours;
  auditChecklistThreshold?: number;
  stockRole?: DPUnitStockRole; // ausente = 'commercial'
  createdAt: Timestamp;
};

export type DPOperatingHoursDay =
  | { isOpen: false }
  | { isOpen: true; startTime: string; endTime: string };

export type DPOperatingHours = Record<'0' | '1' | '2' | '3' | '4' | '5' | '6', DPOperatingHoursDay>;

export type DPCoverageMode = 'fixed_hours' | 'on_demand' | 'disabled';

export type DPCoverageDemandWindow = {
  startTime: string;
  endTime: string;
  minimumPeople: number;
  reason?: string;
};

export type DPCoverageDemands = Record<string, DPCoverageDemandWindow[]>;

export type DPUnitResponsibilitySource = 'job_role' | 'job_function';

export type DPUnitResponsibility = {
  responsibleSourceType?: DPUnitResponsibilitySource;
  responsibleSourceId?: string;
  responsibleSourceName?: string;
  responsibleUserId?: string;
  responsibleUserName?: string;
  responsibilityStatus?: 'assigned' | 'replacement_required';
  responsibilityVacatedAt?: string;
  responsibilityVacatedByTerminationUserId?: string;
};

export type DPUnitOrganization = {
  id: string;
  name: string;
  description?: string;
  isArchived?: boolean;
  archivedAt?: Timestamp;
  createdAt: Timestamp;
} & DPUnitResponsibility;

export type DPUnitGroup = {
  id: string;
  name: string;
  organizationId?: string;
  unitCount?: number;
  suppliedGroupIds?: string[]; // grupos cujas unidades este grupo abastece (usado pelo estoque mínimo do CD)
  createdAt: Timestamp;
} & DPUnitResponsibility;

export type DPTimeConfigStatus = 'draft' | 'published' | 'archived';

export type DPTimeApplicability = {
  scope:
    | { kind: 'company' }
    | { kind: 'unit_organization'; id: string }
    | { kind: 'unit_group'; id: string }
    | { kind: 'unit'; id: string };
  jobRoleIds?: string[];
  jobFunctionIds?: string[];
  collaboratorIds?: string[];
};

export type DPJourneyDay = {
  dayIndex: number;
  plannedMinutes: number;
  isRestDay: boolean;
};

export type DPJourneyRegime =
  | { mode: 'fixed' }
  | { mode: 'flexible'; windowStart?: string; windowEnd?: string };

export type DPWeeklyRestRule = {
  /** fixed_cycle usa a posição zerada do ciclo; schedule permite escolher a data na escala. */
  placement: 'fixed_cycle' | 'schedule';
  /** Proteção aplicada sobre datas corridas, inclusive entre competências e unidades. */
  maxConsecutiveWorkDays: number;
  /** Ausente em versões legadas; novas jornadas distinguem repouso semanal e compensação mensal coletiva. */
  distribution?: 'weekly' | 'monthly_collective';
  /** Regra opcional de CCT para coincidência do descanso com domingo. */
  sundayCadenceWeeks?: number;
};

export type DPJourneyScaleValidation =
  | { mode: 'consecutive_days' }
  | { mode: 'manual_review' };

export type DPCoveragePolicy = { jobRoleIds: string[]; jobFunctionIds: string[] };

export type DPJourney = {
  id: string;
  lineageId: string;
  version: number;
  status: DPTimeConfigStatus;
  name: string;
  description?: string;
  weeklyMinutes: number;
  cycleLengthDays: number;
  days: DPJourneyDay[];
  /** Ausente em jornadas anteriores à configuração; nesse caso equivale a fixed. */
  regime?: DPJourneyRegime;
  /** Ausente em jornadas anteriores; equivale a posição fixa e máximo de 6 dias. */
  weeklyRest?: DPWeeklyRestRule;
  /** Ausente em jornadas anteriores; equivale à validação automática por dias consecutivos. */
  scaleValidation?: DPJourneyScaleValidation;
  /** Intervalo usado apenas para projetar a saída esperada a partir da carga diária da jornada. */
  expectedBreakMinutes?: number;
  /** Quando ativo, um turno menor que a carga diária prevalece como expediente efetivo. */
  useDefinedShiftWhenShorter?: boolean;
  /**
   * Tolerância única da jornada, em minutos (art. 58 §1º da CLT: até 10 por dia): diferença do dia dentro dela não vira
   * débito nem crédito. Vale só no início e no fim da jornada, nunca no intervalo (25/11/2026). Ausente = sem tolerância.
   */
  toleranceMinutes?: number;
  /**
   * Tolerância do intervalo (01/12/2026), separada da tolerância do dia. Redução: minutos a menos aceitos no intervalo de
   * 1h ou mais (TST Tema 14, até 5 no total); intervalos de 15 e 30 min não têm tolerância na redução. Excesso: minutos a
   * mais no intervalo que contam como trabalhados; passou disso, todo o excesso desconta. Ausentes = 5 e 5.
   */
  breakReductionToleranceMinutes?: number;
  breakExcessToleranceMinutes?: number;
  /** Redução tolerada nos intervalos de 15 e 30 min (02/12/2026). Ausente = 2. */
  shortBreakReductionToleranceMinutes?: number;
  /**
   * Política de jornada de cobertura: para quem tem um destes cargos ou funções, um turno menor que a carga marca o
   * início e a cobertura mínima, e a pessoa pode estender até completar a carga. Só vale com
   * `useDefinedShiftWhenShorter` ligado. Ausente ou vazia = ninguém.
   */
  coveragePolicy?: DPCoveragePolicy;
  allowedShiftDefinitionIds?: string[];
  applicability: DPTimeApplicability;
  validFrom: string;
  validTo?: string;
  supersedesId?: string;
  createdAt: Timestamp;
  createdBy: string;
  updatedAt: Timestamp;
  updatedBy: string;
  publishedAt?: Timestamp;
  publishedBy?: string;
  archivedAt?: Timestamp;
  archivedBy?: string;
};

export type DPOvertimeCategory = {
  id: string;
  name: string;
  trigger: 'workday' | 'specific_weekdays' | 'rest_day' | 'sunday' | 'holiday' | 'unplanned_work';
  weekdays?: number[]; // 0=Dom, 1=Seg, ...; usado somente em specific_weekdays
  ratePercent: number;
  destination: 'payroll' | 'time_bank' | 'review';
  bankCreditFactor?: number;
  requiresApproval: boolean;
  /** As horas desta faixa têm de ser pagas: o dia em que ela vale não vai para o banco. */
  mandatoryPayroll?: boolean;
};

export type DPTimeBankCycle = {
  unit: 'month' | 'day';
  length: number;
  /** Marco inicial (AAAA-MM-DD); no ciclo em meses, o dia do marco abre cada período. */
  anchorDate: string;
  /** Saldo ao fim do ciclo: transportado ao próximo, pago/descontado na folha, para revisão do DP ou zerado. */
  residualDestination: 'carry' | 'payroll' | 'review' | 'forfeit';
};

/** De onde veio uma regra da política: lei, convenção coletiva, acordo individual ou regra interna. */
export type DPPolicyRuleSource = { origin: 'law' | 'cct' | 'individual_agreement' | 'internal'; reference?: string };

export type DPPolicyTolerances = {
  /** Entrada e saída: limite por marcação (CLT art. 58 §1º). */
  markingMinutes: number;
  /** Entrada e saída: limite somado no dia (CLT art. 58 §1º). */
  dailyMinutes: number;
  /** Intervalo: tolerância TOTAL (saída + volta) para intervalos de 15, 30 e 60 minutos. */
  breakMinutes: { upTo15: number; upTo30: number; upTo60: number };
  source: DPPolicyRuleSource;
};

/** Intervalo intrajornada suprimido (art. 71 §4º): paga todo o tempo suprimido, com natureza indenizatória. */
export type DPPolicyIntrajornada = { code: string; ratePercent: number; source: DPPolicyRuleSource };

export type DPOvertimePolicy = {
  /** Presente = a política manda nas tolerâncias do dia; ausente = vale a tolerância da jornada. */
  tolerances?: DPPolicyTolerances;
  /** Presente (com `tolerances`) = o intervalo suprimido é apurado. */
  intrajornada?: DPPolicyIntrajornada;
  id: string;
  lineageId: string;
  version: number;
  status: DPTimeConfigStatus;
  name: string;
  description?: string;
  collectiveAgreementReference?: string;
  applicability: DPTimeApplicability;
  validFrom: string;
  validTo?: string;
  dailyOvertimeLimitMinutes?: number;
  weeklyOvertimeLimitMinutes?: number;
  categories: DPOvertimeCategory[];
  timeBank: {
    enabled: boolean;
    allowNegativeBalance: boolean;
    positiveLimitMinutes?: number;
    negativeLimitMinutes?: number;
    expirationDays?: number;
    expiredBalanceDestination: 'payroll' | 'forfeit' | 'review';
    /** Ciclo do banco: períodos seguidos de `length` meses ou dias a partir do marco; o residual segue o destino no fim de cada ciclo. */
    cycle?: DPTimeBankCycle;
  };
  externalCoverageRule: 'origin' | 'execution_unit' | 'manual_review';
  supersedesId?: string;
  createdAt: Timestamp;
  createdBy: string;
  updatedAt: Timestamp;
  updatedBy: string;
  publishedAt?: Timestamp;
  publishedBy?: string;
  archivedAt?: Timestamp;
  archivedBy?: string;
};

export type DPAbsenceEmploymentRelationship = 'clt' | 'apprenticeship' | 'internship';
export type DPAbsenceRequestUnit = 'day' | 'hour';
export type DPAbsenceInitiator = 'collaborator' | 'manager' | 'dp' | 'system';
export type DPAbsenceColor = 'pink' | 'red' | 'orange' | 'amber' | 'yellow' | 'green' | 'teal' | 'cyan' | 'blue' | 'indigo' | 'violet' | 'slate';

export type DPAbsenceApprovalLevel =
  | { kind: 'people'; personIds: string[] }
  | { kind: 'function'; functionId: string; fallbackJobRoleId?: string }
  | { kind: 'role'; jobRoleId: string };

export type DPResponsibilityActivity = 'schedules' | 'vacations' | 'time' | 'payslips' | 'absences';
export type DPResponsibilityScope = { kind: 'unit_group' | 'unit'; id: string };
export type DPResponsibilityCoverage = {
  id: string;
  workspaceId: string;
  activity: DPResponsibilityActivity;
  scope: DPResponsibilityScope;
  levels: DPAbsenceApprovalLevel[];
  state: 'draft' | 'active';
  version: number;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
};

export type DPResponsibilityTask = {
  id: string;
  workspaceId: string;
  activity: DPResponsibilityActivity;
  kind: 'absence_schedule_recomposition' | 'absence_cancellation_review' | 'automatic_absence_restoration_review';
  scope: DPResponsibilityScope;
  unitId: string;
  requestId: string;
  beneficiaryUid: string;
  startDate: string;
  endDate: string;
  displacedShiftCount: number;
  status: 'unassigned' | 'pending' | 'claimed' | 'resolved';
  assignedUserIds: string[];
  assignedLevel: number | null;
  claimedByUid?: string;
  claimedAt?: string;
  resolvedByUid?: string;
  resolvedAt?: string;
  resolutionNote?: string;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type DPAbsencePolicy = {
  id: string;
  name: string;
  employmentRelationshipTypes: DPAbsenceEmploymentRelationship[];
  applicability: DPTimeApplicability;
  calculation: 'scheduled_workdays' | 'calendar_days' | 'calendar_days_until_return';
  maxUnitsPerRequest?: number;
  maxUnitsPerPeriod?: number;
  limitPeriod?: 'month' | 'year';
  minimumNoticeDays?: number;
  maximumRetroactiveDays?: number;
  attachment: 'not_required' | 'required';
  approvalFlow: 'automatic' | 'manager' | 'dp' | 'manager_then_dp';
  approvalAssignments?: { manager?: DPAbsenceApprovalLevel[]; dp?: DPAbsenceApprovalLevel[] };
  /** Exceção explícita: usa os níveis de DP deste tipo em vez da cobertura Ponto. */
  dpApprovalOverride?: boolean;
  rejectionReasonRequired: boolean;
  allowFutureEdit: boolean;
  allowFutureCancel: boolean;
  /** Dias corridos sem análise, contados desde a atribuição de cada etapa, para a etapa ser aprovada automaticamente. Ausente = nunca. */
  tacitApprovalDays?: number;
  instructions?: string;
};

export type DPAbsenceType = {
  id: string;
  lineageId: string;
  version: number;
  status: DPTimeConfigStatus;
  name: string;
  description?: string;
  color: DPAbsenceColor;
  requestUnits: DPAbsenceRequestUnit[];
  initiatedBy: DPAbsenceInitiator[];
  workdayEffect: 'excused_absence' | 'unexcused_absence' | 'worked_credit' | 'time_bank_debit' | 'manual_review';
  includeInAbsenteeism: boolean;
  blocksSchedule: boolean;
  policies: DPAbsencePolicy[];
  validFrom: string;
  validTo?: string;
  supersedesId?: string;
  createdAt: Timestamp;
  createdBy: string;
  updatedAt: Timestamp;
  updatedBy: string;
  publishedAt?: Timestamp;
  publishedBy?: string;
  archivedAt?: Timestamp;
  archivedBy?: string;
};

export type DPShiftBreakType = 'none' | 'fixed' | 'flexible' | 'staggered';

export type DPShiftDefinition = {
  id: string;
  code: string;
  name: string;
  startTime: string;   // HH:mm — início do primeiro range
  endTime: string;     // HH:mm — fim do último range
  breakStart?: string; // HH:mm — início do intervalo (opcional); gera dois time_ranges no Bizneo
  breakEnd?: string;   // HH:mm — fim do intervalo
  breakType?: DPShiftBreakType; // ausente em registros legados; inferido pelos horários fixos
  breakDurationMinutes?: number; // usado em intervalos livres ou intercalados
  breakWindowStart?: string; // HH:mm — início da janela do intervalo intercalado
  breakWindowEnd?: string; // HH:mm — fim da janela do intervalo intercalado
  /** Fixo intercalado: vários horários definidos (2 a 6), em ordem e sem sobreposição; substitui breakStart/breakEnd. */
  breakSegments?: { start: string; end: string }[];
  /** Livre ou janela: uma pausa (padrão) ou várias somando a duração. */
  breakSplit?: 'single' | 'multiple';
  /** Com várias pausas: quantidade definida (2 a 10); ausente = em aberto. */
  breakPauseCount?: number;
  /** Duração mínima de cada pausa nas modalidades com várias pausas (minutos). */
  breakMinPauseMinutes?: number;
  unitId?: string;     // legado: primeira unidade vinculada
  unitName?: string;   // legado: nome da primeira unidade vinculada
  unitIds?: string[];
  unitNames?: string[];
  daysOfWeek: number[]; // 0=Dom, 1=Seg, ...
  bizneoTemplateId?: string; // ID numérico do modelo no Bizneo (usado no shift_id do export)
  journeyIds?: string[]; // configuração interna do Coala; não participa da exportação Bizneo
  description?: string;
  configurationNotes?: string;
  overnight?: boolean;
  expectedPunches?: number;
  /** Local de trabalho: unidade definida na escala (padrão) ou atuação entre as unidades autorizadas. */
  executionUnitPolicy?: 'scheduled' | 'free';
  /** Coleta operacional separada do registro fiscal do ponto. */
  locationTrackingPolicy?: 'disabled' | 'punch_only' | 'workday';
  isArchived?: boolean;
  archivedAt?: Timestamp;
  archivedBy?: string;
  createdAt: Timestamp;
  updatedAt?: Timestamp;
  updatedBy?: string;
};

export type DPScheduleSnapshot = {
  users: Record<string, { username: string; color?: string; avatarUrl?: string; needsTransportVoucher?: boolean; transportVoucherValue?: number }>;
};

export type DPSchedule = {
  id: string;
  name: string;
  month: number; // 1–12
  year: number;
  shiftCount: number;
  /** Ausente em escalas legadas, que são consideradas publicadas. */
  publicationStatus?: 'draft' | 'published';
  /** Zero em escala nova ainda não publicada; ausente nas escalas legadas publicadas. */
  publicationVersion?: number;
  activeRevisionId?: string;
  publishedAt?: Timestamp;
  publishedBy?: string;
  unitId?: string;     // per-unit schedule; absent = legacy (all units)
  calendarId?: string; // optional: linked holiday calendar
  locked?: boolean;    // when true, snapshot is frozen
  snapshot?: DPScheduleSnapshot; // frozen user data at lock time
  /** Incrementada a cada alteração de turno/folga para impedir fechamento com validação obsoleta. */
  journeyValidationVersion?: number;
  journeyValidation?: {
    status: 'ok' | 'warning' | 'blocked';
    checkedAt: Timestamp;
    checkedBy: string;
    version: number;
    blockingIssueCount: number;
    restRecord?: DPScheduleRestRecord;
  };
  coverageDemands?: DPCoverageDemands; // YYYY-MM-DD → intervalos mínimos para unidades sob demanda
  draftCoverageDemands?: DPCoverageDemands;
  closedDates?: string[];
  draftClosedDates?: string[];
  createdAt: Timestamp;
};

/** Conferência congelada na publicação; datas pertencem somente à competência informada. */
export type DPScheduleRestRecord = {
  competence: string;
  publicationVersion: number;
  people: Record<string, {
    distribution: 'weekly' | 'monthly_collective';
    monthGranted: number;
    monthRestDates: string[];
    monthRequired: number | null;
    nextRestDueDate?: string;
  }>;
};

export type DPManualShiftDay =
  | { mode: 'fixed'; expectedBreakMinutes: number }
  | { mode: 'flexible'; expectedWorkMinutes: number; expectedBreakMinutes: number };

export type DPShift = {
  manualDay?: DPManualShiftDay | null;
  manualDayId?: string | null;
  manualOrder?: number | null;
  manualBreak?: { start: string; end: string } | null;
  travelFromPreviousMinutes?: number | null;
  id: string;
  scheduleId: string;
  unitId: string;
  userId: string;            // referência ao users/ (Firebase UID)
  userName?: string;         // snapshot mínimo para a escala não depender do diretório carregado
  shiftDefinitionId?: string;
  /** Ponteiro opaco para revisão privada da referência planejada; conteúdo é somente servidor. */
  referenceRevisionId?: string;
  overnight?: boolean;
  date: string; // YYYY-MM-DD
  startTime: string;
  endTime: string;
  type: 'work' | 'day_off';
  assignmentKind?: 'regular' | 'external_coverage';
  originUnitId?: string;
  exceptionReason?: string;
  countsTowardGoals?: boolean;
  dayOffDraft?: boolean;
  /** Ausente preserva o envio legado ao Bizneo; local nunca sincroniza na publicação. */
  dayOffSyncMode?: 'local' | 'bizneo';
  dayOffSource?: 'predicted' | 'manual';
  dayOffConfirmedAt?: Timestamp;
  dayOffConfirmedBy?: string;
  bizneoOperationId?: string;
  bizneoSyncStatus?: 'pending' | 'publishing' | 'published' | 'failed' | 'removing' | 'removal_failed';
  bizneoSyncUpdatedAt?: Timestamp;
  bizneoPublishedAt?: Timestamp;
  bizneoLastErrorCode?: string;
  hasConflict?: boolean;
  consecutiveDayCount?: number;
  journeyResolution?: {
    journeyId: string;
    lineageId: string;
    version: number;
    name: string;
    resolvedBy: 'collaborator' | 'function' | 'job_role' | 'unit' | 'unit_group' | 'unit_organization' | 'company';
    validationMode: 'consecutive_days' | 'manual_review';
    maxConsecutiveWorkDays: number;
    resolvedAt: Timestamp;
  };
  createdAt: Timestamp;
};

/** Projeção operacional mínima exibida na escala; não contém motivo, tipo ou documento. */
export type DPScheduleAbsence = {
  requestId: string;
  beneficiaryUid: string;
  unitId: string;
  startDate: string;
  endDate: string;
  intervals: Array<{ date: string; fromMinute: number; toMinute: number }>;
  state: 'active';
};

export type DPCalendar = {
  id: string;
  name: string;
  year: number;
  state?: string;
  city?: string;
  /** Organizações que usam este calendário no ano; no máximo um calendário por organização e ano. */
  organizationIds?: string[];
  holidayCount: number;
  createdAt: Timestamp;
};

export type DPHolidayType = 'national' | 'state' | 'municipal' | 'optional';

export type DPHoliday = {
  id: string;
  name: string;
  date: Timestamp;
  type: DPHolidayType;
  createdAt: Timestamp;
};

export type DPVacationStatus = 'PENDING' | 'APPROVED' | 'REJECTED' | 'PLANNED';
export type DPVacationRecordType = 'gozo' | 'venda';

export type DPVacationWorkflowStageId =
  | 'scheduling'
  | 'notice'
  | 'accountant'
  | 'receipt_review'
  | 'payment'
  | 'receipt_signature'
  | 'closure';

export type DPVacationWorkflowStepStatus =
  | 'pending'
  | 'in_progress'
  | 'waiting_external'
  | 'blocked'
  | 'completed'
  | 'cancelled';

export type DPVacationWorkflowOwner =
  | 'hr'
  | 'employee'
  | 'accountant'
  | 'finance'
  | 'system';

export type DPVacationWorkflowStep = {
  id: DPVacationWorkflowStageId;
  label: string;
  owner: DPVacationWorkflowOwner;
  status: DPVacationWorkflowStepStatus;
  dueAt?: string | null;
  startedAt?: string | null;
  completedAt?: string | null;
  completedBy?: string | null;
  note?: string | null;
};

export type DPVacationLegalCheck = {
  code:
    | 'date_range'
    | 'notice_lead_time'
    | 'calendar_review'
    | 'cycle_review'
    | 'concessive_period'
    | 'employee_agreement'
    | 'entitlement'
    | 'allowance_deadline';
  label: string;
  status: 'ok' | 'warning' | 'blocked' | 'manual_review';
  message: string;
  blocking: boolean;
};

export type DPVacationSignatureParticipant = {
  party: 'employee' | 'company';
  providerSignatureId: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
  status: 'sent' | 'viewed' | 'signed' | 'rejected' | 'delivery_failed';
  invitedAt?: string | null;
  emailSentAt?: string | null;
  emailDeliveredAt?: string | null;
  deliveryFailureReason?: string | null;
  emailOpenedAt?: string | null;
  viewedAt?: string | null;
  signedAt?: string | null;
  rejectedAt?: string | null;
  lastIp?: string | null;
  lastPort?: number | null;
};

export type DPVacationReceiptAnalysis = {
  provider: 'openai' | 'local_fallback';
  model: string;
  documentTypeCode: string;
  documentTypeConfidence: number;
  employeeMatchStatus: 'MATCH' | 'POSSIBLE_MATCH' | 'MISMATCH' | 'UNKNOWN';
  identifiedEmployeeName?: string | null;
  extractedFields: {
    employeeName?: string | null;
    employer?: string | null;
    cnpj?: string | null;
    acquisitionPeriodStart?: string | null;
    acquisitionPeriodEnd?: string | null;
    vacationStartDate?: string | null;
    vacationEndDate?: string | null;
    numberOfDays?: number | null;
    amountGross?: number | null;
    amountDiscounts?: number | null;
    amountNet?: number | null;
    paymentDate?: string | null;
    signatureDetected?: boolean | null;
  };
  fieldConfidences: Record<string, number>;
  issues: string[];
  warnings: string[];
  analyzedAt: string;
};

export type DPVacationReceiptDocument = {
  id: string;
  fileName: string;
  mimeType: 'application/pdf' | 'image/jpeg' | 'image/png';
  storagePath: string;
  hashSha256: string;
  size: number;
  uploadedAt: string;
  uploadedBy: string;
  correctionRound: number;
  status: 'processing' | 'review_pending' | 'analysis_failed' | 'selected' | 'superseded' | 'discarded';
  analysis?: DPVacationReceiptAnalysis | null;
  analyzedAt?: string | null;
  discardedAt?: string | null;
  discardedBy?: string | null;
  discardReason?: string | null;
  supersededAt?: string | null;
  supersededBy?: string | null;
  supersededReason?: string | null;
  approvedAt?: string | null;
  approvedBy?: string | null;
};

export type DPVacationWorkflow = {
  version: 1;
  status: 'active' | 'completed' | 'cancelled';
  currentStage: DPVacationWorkflowStageId;
  steps: DPVacationWorkflowStep[];
  legalAnalysis: {
    analyzedAt: string;
    asOfDate: string;
    noticeDeadline: string | null;
    paymentDeadline: string | null;
    noticeLeadDays: number | null;
    noticeReferenceAt?: string | null;
    noticeCompliance?: 'pending' | 'compliant' | 'exception';
    noticeExceptionReason?: string | null;
    noticeExceptionAt?: string | null;
    noticeExceptionBy?: string | null;
    noticeAcknowledgedAt?: string | null;
    checks: DPVacationLegalCheck[];
  };
  notice: {
    status: 'not_generated' | 'generating' | 'draft' | 'validated' | 'sending' | 'sent' | 'signed' | 'failed';
    documentId?: string | null;
    templateVersion?: string | null;
    fileName?: string | null;
    storagePath?: string | null;
    hashSha256?: string | null;
    sourceFingerprint?: string | null;
    generationOperationId?: string | null;
    generationRequestedAt?: string | null;
    generatedAt?: string | null;
    generatedBy?: string | null;
    generationErrorCode?: string | null;
    validatedAt?: string | null;
    validatedBy?: string | null;
    signatureRequestId?: string | null;
    providerDocumentId?: string | null;
    participants?: DPVacationSignatureParticipant[];
    sentAt?: string | null;
    sentBy?: string | null;
    sendErrorCode?: string | null;
    signedAt?: string | null;
    signedStoragePath?: string | null;
    signedHashSha256?: string | null;
  };
  accountant: {
    status: 'not_started' | 'ready_to_send' | 'sending' | 'sent' | 'receipt_received' | 'correction_requested' | 'completed' | 'failed';
    recipientEmail?: string | null;
    communicationId?: string | null;
    providerEmailId?: string | null;
    emailStatus?: 'pending' | 'accepted' | 'delivered' | 'delayed' | 'bounced' | 'failed' | 'complained' | 'suppressed' | null;
    sentAt?: string | null;
    deliveredAt?: string | null;
    openedAt?: string | null;
    lastError?: string | null;
    tokenHash?: string | null;
    tokenExpiresAt?: string | null;
    correctionRound?: number;
  };
  receipt: {
    status: 'not_received' | 'processing' | 'review_pending' | 'correction_requested' | 'approved';
    documents?: DPVacationReceiptDocument[];
    suggestedDocumentId?: string | null;
    selectedDocumentId?: string | null;
    selectedAt?: string | null;
    selectedBy?: string | null;
    originalDocumentId?: string | null;
    originalFileName?: string | null;
    originalMimeType?: DPVacationReceiptDocument['mimeType'] | null;
    originalStoragePath?: string | null;
    originalHashSha256?: string | null;
    originalSize?: number | null;
    originalUploadedAt?: string | null;
    originalUploadedBy?: string | null;
    analysis?: DPVacationReceiptAnalysis | null;
    reviewedValues?: {
      grossAmount: number;
      discountAmount: number;
      netAmount: number;
      paymentDate?: string | null;
    } | null;
    reviewNotes?: string | null;
    reviewOverrideReason?: string | null;
    identityMismatches?: string[];
    correctionReason?: string | null;
    approvedAt?: string | null;
    approvedBy?: string | null;
  };
  payment: {
    status: 'not_started' | 'preparing' | 'awaiting_financial_authorization' | 'ready_to_submit' | 'awaiting_bank_approval' | 'scheduled' | 'processing' | 'paid' | 'failed';
    dueAt?: string | null;
    scheduledFor?: string | null;
    amount?: number | null;
    expenseId?: string | null;
    paymentRequestId?: string | null;
    financialOrderObservedAt?: string | null;
    bankSettlementConfirmed?: boolean;
    paidAt?: string | null;
    proofStoragePath?: string | null;
    lastError?: string | null;
  };
  receiptSignature: {
    status: 'blocked_until_payment' | 'ready' | 'sending' | 'sent' | 'signed' | 'failed';
    signatureRequestId?: string | null;
    providerDocumentId?: string | null;
    participants?: DPVacationSignatureParticipant[];
    sentAt?: string | null;
    signedAt?: string | null;
    signedStoragePath?: string | null;
    signedHashSha256?: string | null;
    signedDocumentId?: string | null;
    lastError?: string | null;
  };
  closure: {
    status: 'pending' | 'ready' | 'completed';
    completedAt?: string | null;
    completedBy?: string | null;
  };
  createdAt: string;
  updatedAt: string;
};

export type DPVacationRecord = {
  id: string;
  userId: string;            // referência ao users/ (Firebase UID)
  cycleId: string; // e.g. "2023-2024"
  recordType: DPVacationRecordType;
  startDate?: string; // YYYY-MM-DD
  endDate?: string;
  days: number;
  /** Quantidade de faltas injustificadas no período aquisitivo. */
  unjustifiedAbsences?: number;
  /** Direito calculado no servidor conforme as faltas registradas. */
  entitledDays?: number;
  /** Calendário de feriados usado na validação legal. */
  calendarId?: string;
  /** Dia do repouso semanal: 0=domingo ... 6=sábado. */
  weeklyRestDay?: number;
  /** Concordância registrada quando o gozo é fracionado. */
  employeeAgreedToSplit?: boolean;
  /** Data em que o abono pecuniário foi solicitado. */
  allowanceRequestedAt?: string;
  thirteenthAdvanceRequested?: boolean;
  status: DPVacationStatus;
  paymentDate?: string;
  returnDate?: string;
  warnings: string[];
  workflow?: DPVacationWorkflow;
  cancellation?: {
    reason: string;
    cancelledAt: string;
    cancelledBy: string;
    source: 'hr' | 'termination';
  };
  createdAt: Timestamp;
  updatedAt?: Timestamp | string;
};

export type DPVacationEvent = {
  id: string;
  vacationId: string;
  type: string;
  message: string;
  at: string;
  actorId: string;
  actorEmail?: string | null;
  actorName: string;
  data?: Record<string, unknown>;
};

// ─── New task motor — Etapa 8 (task_projects / task_statuses / tasks) ──────────

export type TaskStatusCategory = 'not_started' | 'active' | 'done' | 'canceled';
export type TaskLifecycleState =
  | 'open'
  | 'in_progress'
  | 'waiting'
  | 'blocked'
  | 'completed'
  | 'cancelled';
export type TaskCompletionResult =
  | 'resolved'
  | 'not_resolved'
  | 'partially_resolved'
  | 'cancelled'
  | 'duplicate'
  | 'not_applicable';

export type TaskStatusDoc = {
  id: string;
  project_id: string;
  subproject_id?: string;
  name: string;
  slug: string;
  category: TaskStatusCategory;
  lifecycle_state?: TaskLifecycleState;
  is_initial: boolean;
  is_terminal: boolean;
  order: number;
  color?: string;
  requires_completion_note?: boolean;
  requires_evidence?: boolean;
};

export type TaskProject = {
  id: string;
  workspace_id: string;
  name: string;
  description?: string;
  members: { user_id: string; username: string; role: 'viewer' | 'operator' | 'manager' }[];
  created_at: string;
  updated_at: string;
  created_by: { user_id: string; username: string };
};

export type TaskSubproject = {
  id: string;
  workspace_id: string;
  project_id: string;
  name: string;
  description?: string;
  slug?: string;
  order?: number;
  created_at: string;
  updated_at: string;
  created_by: { user_id: string; username: string };
};

// Origin data for tasks generated from a FormExecution
export type FormOrigin = {
  execution_id: string;
  template_id: string;
  form_project_id: string;
  form_type_id: string;
  form_subtype_id?: string;
  // section_id: seção do FormExecution que originou a tarefa (rastreabilidade reversa)
  section_id: string;
  template_item_id: string;
  trigger_id: string;
};

// Task in the project-based motor; id is deterministic SHA-256 via buildDeterministicTaskId()
export type FormTask = {
  id: string;
  workspace_id: string;
  project_id: string;
  subproject_id?: string;
  status_id: string;
  title: string;
  description?: string;
  assignee_type: 'user' | 'role' | 'team' | 'unit';
  assignee_id: string;
  assignee_name?: string;
  requires_approval: boolean;
  approver_id?: string;
  approver_name?: string;
  form_origin: FormOrigin;
  dedupe_key: string;
  // section_id mirrors form_origin.section_id — kept at top level for Firestore indexing
  section_id: string;
  order: number;
  due_date?: string;
  completed_at?: string;
  created_at: string;
  updated_at: string;
};
