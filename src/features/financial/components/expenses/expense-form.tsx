"use client";

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { addMonths, addWeeks, format, startOfMonth } from "date-fns";
import { ptBR } from "date-fns/locale";
import { addDoc, doc, getDoc, getDocs, query, setDoc, Timestamp, updateDoc, where, writeBatch } from "firebase/firestore";
import { useFieldArray, useForm } from "react-hook-form";
import type { FieldErrors } from "react-hook-form";
import { zodResolver } from "@/lib/zod-resolver";
import { Building2, CalendarIcon, Check, ChevronLeft, ChevronRight, ChevronsUpDown, CircleHelp, CreditCard, FileText, Loader2, Plus, PlusCircle, Trash2, UserRound, X } from "lucide-react";
import { useSearchParams, useRouter } from "next/navigation";
import { useAuth } from "@/hooks/use-auth";
import { useEntities } from "@/hooks/use-entities";
import { useKiosks } from "@/hooks/use-kiosks";
import { useToast } from "@/hooks/use-toast";
import {
  expenseDescriptionFormSchema,
  expenseFormSchema,
  type ExpenseFormValues,
} from "@/features/financial/lib/schemas";
import { FINANCIAL_ROUTES } from "@/features/financial/lib/constants";
import {
  PLANNED_PAYMENT_METHOD_LABELS,
  type PlannedPaymentMethodType,
} from "@/features/financial/lib/card-invoices";
import {
  expenseSeriesPosition,
  selectExpenseSeriesEntries,
  type ExpenseSeriesEntry,
  type ExpenseSeriesUpdateScope,
} from "@/features/financial/lib/expense-series";
import { financialCollection, financialDoc } from "@/features/financial/lib/repositories";
import { formatCurrency } from "@/features/financial/lib/utils";
import {
  buildEqualRateio,
  distributeRateioPercentages,
  resolveResultCenterName,
  resolveRateioForCompetence,
  type ExpenseRateioPolicy,
  type RateioCriterion,
  type ResultCenterNameMap,
} from "@/features/financial/lib/expense-rateio";
import {
  accountAllocationDifference,
  accountAllocationTotal,
} from "@/features/financial/lib/expense-account-allocations";
import {
  personAllocationAccountTotals,
  personAllocationDifference,
  personAllocationsAreValid,
} from "@/features/financial/lib/expense-person-allocations";
import { expenseProvisionIdentity } from "@/features/financial/lib/expense-provisions";
import { financialExpenseAccountingFields } from "@/features/financial/lib/expense-accounting-contract";
import type { SourceSettlement } from "../../lib/source-settlement";
import { SourceSettlementNotice } from "./source-settlement-notice";
import {
  ADMIN_REFERENCE_RESULT_CENTER,
  expenseReferenceCenterFields,
  resolveExpenseReferenceCenter,
} from "@/features/financial/lib/expense-reference-center";
import { useFinancialCollection } from "@/features/financial/hooks/use-financial-collection";
import { fetchWithTimeout } from "@/lib/fetch-utils";
import { resolveSafeReturnPath } from "@/lib/safe-return-path";
import type { FinancialInboxBillingIdentity } from "@/features/financial/inbox/types";
import { Badge } from "@/components/ui/badge";
import { WizardModal, type WizardStep } from "@/components/patterns/wizard-modal";
import { StatusPill } from "@/components/ui/status-pill";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { CurrencyInput } from "@/components/ui/currency-input";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage } from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { financialDb } from "@/lib/firebase-financial";
import { WORKSPACE_ID } from "@/lib/workspace";
import { expenseBillingIdentity, expenseHasProtectedSupplierSource, expenseSupplierFields, expenseSupplierIdentity } from "@/features/financial/lib/expense-supplier-identity";
import { maskBrazilianDocument, validBrazilianTaxId } from "@/features/financial/beneficiaries/normalization";
import type { Entity } from "@/types";

type InstallmentPreview = {
  number: number;
  dueDate: Date;
  value: number;
};

type RecurringPreview = InstallmentPreview & {
  competenceDate: Date;
};


function toOptionalDate(value: any): Date | undefined {
  if (!value) return undefined;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? undefined : value;
  if (typeof value?.toDate === "function") {
    const parsed = value.toDate();
    return Number.isNaN(parsed?.getTime?.()) ? undefined : parsed;
  }
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? undefined : parsed;
}

function normalizeExpenseDescriptionLabel(value: string) {
  return value.trim().replace(/\s+/g, " ").toLocaleLowerCase("pt-BR");
}

function toRateioDateString(value: Date) {
  return format(value, "yyyy-MM-dd");
}

function buildRecurringOccurrences(
  firstDueDate: Date | undefined,
  endDate: Date | undefined,
  value: number
): RecurringPreview[] {
  if (!firstDueDate || !endDate || !value || endDate < firstDueDate) {
    return [];
  }

  const occurrences: RecurringPreview[] = [];
  let cursor = new Date(firstDueDate);
  let index = 0;

  while (cursor <= endDate && index < 120) {
    occurrences.push({
      number: index + 1,
      dueDate: new Date(cursor),
      competenceDate: new Date(cursor.getFullYear(), cursor.getMonth(), 1),
      value,
    });
    cursor = addMonths(firstDueDate, index + 1);
    index += 1;
  }

  return occurrences;
}

const ACCOUNT_GROUP_LABELS: Record<string, string> = {
  receita: "Receita",
  fiscal: "Impostos e Deduções",
  insumos: "Custos Variáveis Complementares",
  estoque: "Estoque / Compras de Insumos",
  rh: "Recursos Humanos",
  administrativo: "Administrativo",
  marketing: "Marketing",
  tecnologia: "Tecnologia",
  ocupacao: "Ocupação",
  financeiro: "Financeiro",
  nao_operacional: "Não Operacional",
  ir_csll: "IR / CSLL",
  patrimonial: "Ativo Imobilizado | Bens Duráveis",
  investimentos: "Aplicações | Investimentos",
  outros: "Outros",
};

const ACCOUNT_GROUP_ORDER = ["fiscal", "insumos", "estoque", "rh", "administrativo", "marketing", "tecnologia", "ocupacao", "financeiro", "patrimonial", "investimentos", "nao_operacional", "ir_csll", "receita", "outros"];

const STEP_DESCRIPTIONS: Record<string, string> = {
  identification: "Quem cobra, do que se trata e quanto.",
  classification: "Plano de contas, centro de resultado e rateio.",
  individualization: "Vincule cada parte do título ao colaborador, contrato e centro responsáveis pelo valor.",
  schedule: "Quando pagar e como dividir.",
  review: "Confira antes de salvar.",
};

function SectionHeading({
  icon,
  iconClassName,
  title,
  description,
}: {
  icon: ReactNode;
  iconClassName: string;
  title: string;
  description: string;
}) {
  return (
    <div className="flex items-start gap-3 border-b pb-4">
      <div className={cn("flex h-8 w-8 shrink-0 items-center justify-center rounded-lg", iconClassName)}>
        {icon}
      </div>
      <div>
        <h3 className="text-sm font-semibold text-foreground">{title}</h3>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
    </div>
  );
}

function flattenFormErrors(errors: FieldErrors<ExpenseFormValues>, prefix = ""): Array<{ path: string; message: string }> {
  return Object.entries(errors).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key;
    if (!value) return [];

    if (typeof value === "object" && "message" in value && typeof value.message === "string") {
      return [{ path, message: value.message }];
    }

    if (typeof value === "object") {
      return flattenFormErrors(value as FieldErrors<ExpenseFormValues>, path);
    }

    return [];
  });
}

async function parseFinancialApiError(response: Response) {
  try {
    const payload = await response.json();
    return payload?.error || "Erro ao carregar despesa.";
  } catch {
    return "Erro ao carregar despesa.";
  }
}

function DatePickerField({
  label,
  value,
  onChange,
  disabled,
}: {
  label: string;
  value: Date | undefined;
  onChange: (value: Date | undefined) => void;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"day" | "month" | "year">("day");
  const [displayMonth, setDisplayMonth] = useState<Date>(value ?? new Date());

  useEffect(() => {
    if (open) {
      setView("day");
      setDisplayMonth(value ?? new Date());
    }
  }, [open, value]);

  const monthOptions = useMemo(
    () =>
      Array.from({ length: 12 }, (_, index) => {
        const date = new Date(displayMonth.getFullYear(), index, 1);
        return {
          index,
          label: format(date, "MMMM", { locale: ptBR }).replace(/^\w/, (char) => char.toUpperCase()),
        };
      }),
    [displayMonth]
  );

  const yearRangeStart = Math.floor(displayMonth.getFullYear() / 12) * 12;
  const yearOptions = useMemo(
    () => Array.from({ length: 12 }, (_, index) => yearRangeStart + index),
    [yearRangeStart]
  );

  return (
    <div className="space-y-2">
      <FormLabel>{label}</FormLabel>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            variant="outline"
            className={cn("w-full justify-start pl-3 text-left font-normal", !value && "text-muted-foreground")}
            disabled={disabled}
          >
            {value ? format(value, "PPP", { locale: ptBR }) : "Selecione a data"}
            <CalendarIcon className="ml-auto h-4 w-4 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <div className="w-[320px]">
            <div className="flex items-center justify-between border-b px-3 py-2">
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={() => {
                  if (view === "year") {
                    setDisplayMonth(new Date(displayMonth.getFullYear() - 12, displayMonth.getMonth(), 1));
                    return;
                  }
                  setDisplayMonth(new Date(displayMonth.getFullYear(), displayMonth.getMonth() - 1, 1));
                }}
              >
                <ChevronLeft className="h-4 w-4" />
              </Button>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  className="h-8 px-2 text-sm font-medium"
                  onClick={() => setView("month")}
                >
                  {format(displayMonth, "MMMM", { locale: ptBR }).replace(/^\w/, (char) => char.toUpperCase())}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  className="h-8 px-2 text-sm font-medium"
                  onClick={() => setView("year")}
                >
                  {format(displayMonth, "yyyy")}
                </Button>
              </div>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-8 w-8"
                onClick={() => {
                  if (view === "year") {
                    setDisplayMonth(new Date(displayMonth.getFullYear() + 12, displayMonth.getMonth(), 1));
                    return;
                  }
                  setDisplayMonth(new Date(displayMonth.getFullYear(), displayMonth.getMonth() + 1, 1));
                }}
              >
                <ChevronRight className="h-4 w-4" />
              </Button>
            </div>

            {view === "day" ? (
              <Calendar
                mode="single"
                selected={value}
                onSelect={(nextValue) => {
                  onChange(nextValue);
                  setOpen(false);
                }}
                month={displayMonth}
                onMonthChange={setDisplayMonth}
                initialFocus
              />
            ) : view === "month" ? (
              <div className="grid grid-cols-3 gap-2 p-3">
                {monthOptions.map((monthOption) => (
                  <Button
                    key={monthOption.index}
                    type="button"
                    variant={displayMonth.getMonth() === monthOption.index ? "default" : "outline"}
                    className="justify-center"
                    onClick={() => {
                      setDisplayMonth(new Date(displayMonth.getFullYear(), monthOption.index, 1));
                      setView("day");
                    }}
                  >
                    {monthOption.label.slice(0, 3)}
                  </Button>
                ))}
              </div>
            ) : (
              <div className="grid grid-cols-3 gap-2 p-3">
                {yearOptions.map((year) => (
                  <Button
                    key={year}
                    type="button"
                    variant={displayMonth.getFullYear() === year ? "default" : "outline"}
                    className="justify-center"
                    onClick={() => {
                      setDisplayMonth(new Date(year, displayMonth.getMonth(), 1));
                      setView("month");
                    }}
                  >
                    {year}
                  </Button>
                ))}
              </div>
            )}
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

function QuickAddEntityDialog({
  open,
  onClose,
  onCreated,
}: {
  open: boolean;
  onClose: () => void;
  onCreated: (entity: Pick<Entity, "id" | "name" | "type" | "document">) => void;
}) {
  const { addEntity } = useEntities();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [name, setName] = useState("");
  const [document, setDocument] = useState("");
  const [type, setType] = useState<"pessoa_fisica" | "pessoa_juridica">("pessoa_juridica");

  async function handleSave() {
    if (!name.trim() || !validBrazilianTaxId(document) || (type === "pessoa_fisica" ? document.replace(/\D/g, "").length !== 11 : document.replace(/\D/g, "").length !== 14)) return;
    setSaving(true);
    try {
      const id = await addEntity({
        name: name.trim(),
        type,
        document: document.trim(),
        address: { street: "", number: "", neighborhood: "", city: "", state: "", zipCode: "" },
      });
      onCreated({ id, name: name.trim(), type, document: document.trim() });
      setName("");
      setDocument("");
      setType("pessoa_juridica");
      onClose();
    } catch {
      toast({ variant: "destructive", title: "Erro ao criar entidade." });
    } finally {
      setSaving(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(v) => { if (!v) onClose(); }}>
      <DialogContent className="max-w-sm rounded-ds-modal">
        <DialogHeader>
          <DialogTitle>Adicionar fornecedor</DialogTitle>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <div className="space-y-1.5">
            <FormLabel>Nome</FormLabel>
            <Input
              autoFocus
              placeholder="Razão social ou nome"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void handleSave(); } }}
            />
          </div>
          <div className="space-y-1.5">
            <FormLabel>Tipo</FormLabel>
            <Select value={type} onValueChange={(v) => setType(v as typeof type)}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="pessoa_juridica">Pessoa jurídica</SelectItem>
                <SelectItem value="pessoa_fisica">Pessoa física</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <FormLabel>{type === "pessoa_fisica" ? "CPF" : "CNPJ"}</FormLabel>
            <Input value={document} onChange={(event) => setDocument(event.target.value)} inputMode="numeric" autoComplete="off" placeholder="Documento do cadastro" />
            {document && !validBrazilianTaxId(document) ? <p className="text-xs text-ds-danger">Informe um documento válido.</p> : null}
          </div>
          {type === "pessoa_juridica" ? <p className="text-xs text-muted-foreground">Empresas exigem endereço completo no cadastro. Use o cadastro de entidades para incluir uma nova empresa.</p> : null}
        </div>
        <DialogFooter>
          <Button variant="ds-ghost" size="md" type="button" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button variant="primary-modal" size="md" type="button" onClick={() => void handleSave()} disabled={saving || !name.trim() || !validBrazilianTaxId(document)}>
            {saving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            Salvar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type ExpenseFormProps = {
  presentation?: "page" | "modal";
};

export function ExpenseForm({ presentation = "page" }: ExpenseFormProps) {
  const { firebaseUser, users, permissions } = useAuth({ directory: true });
  const { entities } = useEntities();
  const { kiosks, loading: unitsLoading } = useKiosks();
  const { toast } = useToast();
  const router = useRouter();
  const searchParams = useSearchParams();
  const editId = searchParams.get("edit");
  const inboxMessageId = searchParams.get("inbox");
  const returnTo = searchParams.get("returnTo");
  const importTransactionId = searchParams.get("importTransaction");
  const [isSaving, setIsSaving] = useState(false);
  const [isLoadingExpense, setIsLoadingExpense] = useState(false);
  const [loadedStatus, setLoadedStatus] = useState<string | null>(null);
  const [loadedObligationId, setLoadedObligationId] = useState<string | null>(null);
  const [loadedRecurrenceGroupId, setLoadedRecurrenceGroupId] = useState<string | null>(null);
  const [loadedSeriesEntry, setLoadedSeriesEntry] = useState<ExpenseSeriesEntry | null>(null);
  const [loadedSeriesTotal, setLoadedSeriesTotal] = useState<number | null>(null);
  const [loadedProvisionIdentity, setLoadedProvisionIdentity] = useState<{
    provisionSeriesKey: string;
    provisionType: string;
    provisionCompetence: string | null;
  } | null>(null);
  const [seriesUpdateDialogOpen, setSeriesUpdateDialogOpen] = useState(false);
  const [seriesUpdateScope, setSeriesUpdateScope] = useState<ExpenseSeriesUpdateScope>("single");
  const [pendingSeriesValues, setPendingSeriesValues] = useState<ExpenseFormValues | null>(null);
  const [importTransactionData, setImportTransactionData] = useState<any | null>(null);
  const [sourceSettlement, setSourceSettlement] = useState<SourceSettlement | null>(null);
  const [inboxBillingIdentity, setInboxBillingIdentity] = useState<FinancialInboxBillingIdentity | null>(null);
  const [loadedBillingIdentity, setLoadedBillingIdentity] = useState<Record<string, unknown> | null>(null);
  const [loadedProtectedSource, setLoadedProtectedSource] = useState(false);
  const [loadedSupplierId, setLoadedSupplierId] = useState<string | null>(null);
  const [supplierEntityId, setSupplierEntityId] = useState<string | null>(null);
  const [newSupplierEntity, setNewSupplierEntity] = useState<Pick<Entity, "id" | "name" | "type" | "document"> | null>(null);
  const [loadedSupplierEntity, setLoadedSupplierEntity] = useState<Pick<Entity, "id" | "name" | "type" | "document"> | null>(null);
  const [expenseUnitId, setExpenseUnitId] = useState("");
  const [accountPlanOpen, setAccountPlanOpen] = useState(false);
  const [accountPlanSearch, setAccountPlanSearch] = useState("");
  const [descriptionFocused, setDescriptionFocused] = useState(false);
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [supplierSearch, setSupplierSearch] = useState("");
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const submissionInFlightRef = useRef(false);
  const [currentStep, setCurrentStep] = useState<"identification" | "classification" | "individualization" | "schedule" | "review">(
    "identification"
  );

  const { data: accounts, loading: accountPlansLoading } = useFinancialCollection<any>(
    financialCollection("accounts")
  );
  const { data: expenseDescriptions, refresh: refreshExpenseDescriptions } = useFinancialCollection<any>(
    financialCollection("expenseDescriptions")
  );
  const { data: resultCenters } = useFinancialCollection<any>(financialCollection("resultCenters"));
  const { data: bankAccounts } = useFinancialCollection<any>(financialCollection("bankAccounts"));
  const form = useForm<ExpenseFormValues>({
    resolver: zodResolver(expenseFormSchema),
    defaultValues: {
      isApportioned: false,
      paymentMethod: "single",
      plannedPaymentMethodType: undefined,
      plannedBankAccountId: "",
      plannedBankAccountName: "",
      plannedPaymentMethodId: "",
      plannedPaymentMethodLabel: "",
      apportionments: [{ resultCenter: "", percentage: 100 }],
      rateioCriterion: "equal",
      rateioEffectiveFrom: startOfMonth(addMonths(new Date(), 1)),
      rateioFirstMonthMode: "full",
      hasAccountAllocations: false,
      accountAllocations: [],
      hasPersonAllocations: false,
      personAllocations: [],
      variedInstallments: [],
      accountPlan: "",
      description: "",
      aliases: [],
      supplier: "",
      notes: "",
      referenceResultCenterId: "",
      resultCenter: "",
      totalValue: 0,
      installments: 2,
      installmentType: "equal",
      installmentPeriodicity: "monthly",
      recurrenceFirstDueDate: undefined,
      recurrenceEndDate: undefined,
    },
    mode: "onChange",
  });
  const inboxPrefillLoadedRef = useRef<string | null>(null);

  useEffect(() => {
    if (!firebaseUser || !inboxMessageId || editId || importTransactionId || inboxPrefillLoadedRef.current === inboxMessageId) return;
    inboxPrefillLoadedRef.current = inboxMessageId;
    let cancelled = false;
    void firebaseUser.getIdToken()
      .then((token) => fetch(`/api/financial/inbox/${encodeURIComponent(inboxMessageId)}/case`, {
        headers: { Authorization: `Bearer ${token}` },
      }))
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload.error || "Falha ao carregar a cobrança.");
        if (cancelled) return;
        const message = payload.message;
        const accounting = payload.expense?.accounting as Record<string, any> | null | undefined;
        const classification = message?.classification || {};
        const creationSuggestion = message?.creationSuggestion || {};
        const billingIdentity = classification.billingIdentity as FinancialInboxBillingIdentity | null | undefined;
        setInboxBillingIdentity(billingIdentity ?? null);
        setLoadedSupplierId(null);
        form.setValue("description", String(creationSuggestion.description || message?.subject || "Cobrança recebida"), { shouldValidate: true });
        form.setValue("aliases", [String(message?.subject || "").trim()].filter(Boolean), { shouldValidate: true });
        setSupplierEntityId(null);
        form.setValue("supplier", String(classification.supplierName || message?.from || ""), { shouldValidate: true });
        const identityNotes = [
          billingIdentity?.customerAccount ? `Conta do cliente: ${billingIdentity.customerAccount}` : null,
          billingIdentity?.contractNumber ? `Contrato: ${billingIdentity.contractNumber}` : null,
          billingIdentity?.serviceNumbers?.length ? `Linha(s): ${billingIdentity.serviceNumbers.join(", ")}` : null,
        ].filter(Boolean);
        form.setValue("notes", [
          `Cobrança recebida por e-mail (${message?.id || inboxMessageId}).`,
          ...identityNotes,
        ].join("\n"), { shouldValidate: true });
        if (Number.isInteger(classification.amountCents) && classification.amountCents > 0) {
          form.setValue("totalValue", classification.amountCents / 100, { shouldValidate: true });
        }
        if (/^\d{4}-\d{2}-\d{2}$/.test(classification.dueDate || "")) {
          form.setValue("dueDate", new Date(`${classification.dueDate}T12:00:00-03:00`), { shouldValidate: true });
        }
        if (/^\d{4}-\d{2}$/.test(classification.competence || "")) {
          form.setValue("competenceDate", new Date(`${classification.competence}-01T12:00:00-03:00`), { shouldValidate: true });
        }
        if (accounting) {
          if (accounting.accountPlanId) form.setValue("accountPlan", String(accounting.accountPlanId), { shouldValidate: true });
          const accountAllocations = Array.isArray(accounting.accountAllocations)
            ? accounting.accountAllocations.map((allocation: any) => ({
                accountPlanId: String(allocation.accountPlanId ?? ""),
                amount: Number(allocation.amount) || 0,
              })).filter((allocation: any) => allocation.accountPlanId)
            : [];
          form.setValue("hasAccountAllocations", accounting.hasAccountAllocations === true && accountAllocations.length > 0, { shouldValidate: true });
          form.setValue("accountAllocations", accountAllocations, { shouldValidate: true });
          form.setValue("referenceResultCenterId", String(accounting.referenceResultCenterId ?? ""), { shouldValidate: true });
          form.setValue("resultCenter", String(accounting.referenceResultCenterName ?? ""), { shouldValidate: true });
          const loadedApportionments = Array.isArray(accounting.apportionments)
            ? accounting.apportionments.map((allocation: any) => ({
                resultCenter: String(allocation.resultCenter ?? ""),
                percentage: Number(allocation.percentage) || 0,
                ...(Number.isFinite(Number(allocation.basisValue)) ? { basisValue: Number(allocation.basisValue) } : {}),
                ...(allocation.participationStartDate ? { participationStartDate: toOptionalDate(`${String(allocation.participationStartDate).slice(0, 10)}T12:00:00`) } : {}),
              })).filter((allocation: any) => allocation.resultCenter)
            : [];
          const hasRateio = accounting.isApportioned === true && loadedApportionments.length > 0;
          form.setValue("isApportioned", hasRateio, { shouldValidate: true });
          form.setValue("apportionments", hasRateio ? loadedApportionments : [{ resultCenter: "", percentage: 100 }], { shouldValidate: true });
          if (["equal", "fixed", "revenue", "headcount"].includes(accounting.rateioCriterion)) {
            form.setValue("rateioCriterion", accounting.rateioCriterion, { shouldValidate: true });
          }
          if (accounting.rateioEffectiveFrom) {
            form.setValue("rateioEffectiveFrom", toOptionalDate(`${String(accounting.rateioEffectiveFrom).slice(0, 10)}T12:00:00`), { shouldValidate: true });
          }
          if (["full", "prorated"].includes(accounting.rateioFirstMonthMode)) {
            form.setValue("rateioFirstMonthMode", accounting.rateioFirstMonthMode, { shouldValidate: true });
          }
        }
      })
      .catch((error) => {
        if (!cancelled) toast({ variant: "destructive", title: error instanceof Error ? error.message : "Falha ao carregar a cobrança." });
      });
    return () => { cancelled = true; };
  }, [editId, firebaseUser, form, importTransactionId, inboxMessageId, toast]);
  const resultCenterNameById = useMemo(() => {
    const map: ResultCenterNameMap = {};
    (resultCenters || []).forEach((center) => {
      if (typeof center.id === "string" && typeof center.name === "string" && center.name.trim()) {
        map[center.id] = center.name.trim();
      }
    });
    return map;
  }, [resultCenters]);
  const units = useMemo(
    () => [...kiosks].sort((left, right) => left.name.localeCompare(right.name, "pt-BR")),
    [kiosks]
  );
  const personResultCenterOptions = useMemo(() => {
    const byName = new Map<string, { id: string; name: string }>();
    (resultCenters || []).forEach((center: any) => {
      if (typeof center?.name === "string" && center.name.trim()) {
        byName.set(center.name.trim(), { id: String(center.id), name: center.name.trim() });
      }
    });
    units.forEach((unit) => {
      if (!byName.has(unit.name)) byName.set(unit.name, { id: unit.id, name: unit.name });
    });
    return Array.from(byName.values()).sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));
  }, [resultCenters, units]);
  const referenceResultCenterById = useMemo(
    () => new Map(personResultCenterOptions.map((center) => [center.id, center])),
    [personResultCenterOptions]
  );
  const referenceResultCenterIdByName = useMemo(
    () => new Map(personResultCenterOptions.map((center) => [center.name.trim().toLocaleLowerCase("pt-BR"), center.id])),
    [personResultCenterOptions]
  );

  const hasAccountAllocations = form.watch("hasAccountAllocations");

  const postingAccounts = useMemo(() => {
    const all = accounts || [];
    // Contas com filhas são nós de grupo: a DRE lê a posição da própria conta,
    // então o lançamento precisa ir em uma folha.
    const parentIds = new Set(all.map((a: any) => a.parentId).filter(Boolean));
    return all.filter((a: any) => a.active !== false && !parentIds.has(a.id));
  }, [accounts]);

  const allocationHeaderAccounts = useMemo(() => {
    const all = accounts || [];
    const parentIds = new Set(all.map((account: any) => account.parentId).filter(Boolean));
    return all.filter((account: any) => account.active !== false && parentIds.has(account.id));
  }, [accounts]);

  const activeAccounts = hasAccountAllocations ? allocationHeaderAccounts : postingAccounts;

  const plannedPaymentInstruments = useMemo(
    () =>
      (bankAccounts || [])
        .filter((account: any) => account.active !== false)
        .flatMap((account: any) =>
          (account.paymentMethods || []).map((method: any) => ({
            key: `${account.id}:${method.id}`,
            accountId: account.id as string,
            accountName: account.name as string,
            methodId: method.id as string,
            methodLabel: method.label as string,
            type: method.type as PlannedPaymentMethodType,
            lastDigits: method.lastDigits as string | undefined,
            closingDay: method.closingDay as number | undefined,
            dueDay: method.dueDay as number | undefined,
          }))
        )
        .sort((left: any, right: any) =>
          `${left.accountName} ${left.methodLabel}`.localeCompare(
            `${right.accountName} ${right.methodLabel}`,
            "pt-BR",
            { sensitivity: "base" }
          )
        ),
    [bankAccounts]
  );

  const groupedAccounts = useMemo(() => {
    const groups: Record<string, any[]> = {};
    activeAccounts.forEach((a: any) => {
      const g = a.group || "outros";
      if (!groups[g]) groups[g] = [];
      groups[g].push(a);
    });
    return ACCOUNT_GROUP_ORDER.filter((g) => groups[g]?.length).map((g) => ({
      group: g,
      label: ACCOUNT_GROUP_LABELS[g] ?? g,
      accounts: groups[g],
    }));
  }, [activeAccounts]);

  const filteredGroupedAccounts = useMemo(() => {
    const q = accountPlanSearch.trim().toLowerCase();
    if (!q) return groupedAccounts;
    return groupedAccounts
      .map((g) => ({
        ...g,
        accounts: g.accounts.filter((a: any) =>
          a.name.toLowerCase().includes(q) ||
          (ACCOUNT_GROUP_LABELS[a.group] || "").toLowerCase().includes(q) ||
          (typeof a.description === "string" && a.description.toLowerCase().includes(q)) ||
          // Palavras-chave cadastradas no plano de contas.
          (Array.isArray(a.searchTerms) && a.searchTerms.some((term: string) => term.toLowerCase().includes(q)))
        ),
      }))
      .filter((g) => g.accounts.length > 0);
  }, [groupedAccounts, accountPlanSearch]);

  const paymentMethod = form.watch("paymentMethod");
  const plannedBankAccountId = form.watch("plannedBankAccountId");
  const plannedPaymentMethodId = form.watch("plannedPaymentMethodId");
  const plannedPaymentMethodType = form.watch("plannedPaymentMethodType");
  const plannedPaymentMethodLabel = form.watch("plannedPaymentMethodLabel");
  const accountPlanValue = form.watch("accountPlan");
  const accountAllocations = form.watch("accountAllocations");
  const hasPersonAllocations = form.watch("hasPersonAllocations");
  const personAllocations = form.watch("personAllocations");
  const installmentType = form.watch("installmentType");
  const installmentsQty = form.watch("installments");
  const totalValue = form.watch("totalValue");
  const descriptionValue = form.watch("description");
  const supplierValue = form.watch("supplier");
  const referenceResultCenterId = form.watch("referenceResultCenterId");
  const resultCenterValue = form.watch("resultCenter");
  const referenceResultCenterName =
    referenceResultCenterById.get(referenceResultCenterId || "")?.name || resultCenterValue || "";
  const dueDateValue = form.watch("dueDate");
  const notesValue = form.watch("notes");
  const competenceDateValue = form.watch("competenceDate");
  const firstInstallmentDueDate = form.watch("firstInstallmentDueDate");
  const installmentPeriodicity = form.watch("installmentPeriodicity");
  const recurrenceFirstDueDate = form.watch("recurrenceFirstDueDate");
  const recurrenceEndDate = form.watch("recurrenceEndDate");
  const variedInstallments = form.watch("variedInstallments");
  const isApportioned = form.watch("isApportioned");
  const apportionments = form.watch("apportionments");
  const rateioCriterion = form.watch("rateioCriterion");
  const rateioEffectiveFrom = form.watch("rateioEffectiveFrom");
  const rateioFirstMonthMode = form.watch("rateioFirstMonthMode");
  const selectedAccountPlan = useMemo(
    // Busca na lista completa: despesas antigas podem apontar para conta-grupo ou inativa.
    () => (accounts || []).find((a: any) => a.id === accountPlanValue),
    [accountPlanValue, accounts]
  );
  const accountAllocationOptions = useMemo(() => {
    if (!hasAccountAllocations || !accountPlanValue) return [];
    return [...postingAccounts].sort((left, right) => {
      const groupComparison = String(ACCOUNT_GROUP_LABELS[left.group] ?? left.group ?? "")
        .localeCompare(String(ACCOUNT_GROUP_LABELS[right.group] ?? right.group ?? ""), "pt-BR");
      return groupComparison || String(left.name).localeCompare(String(right.name), "pt-BR");
    });
  }, [accountPlanValue, hasAccountAllocations, postingAccounts]);
  const {
    fields: accountAllocationFields,
    replace: replaceAccountAllocations,
    append: appendAccountAllocation,
    remove: removeAccountAllocation,
  } = useFieldArray({ control: form.control, name: "accountAllocations" });
  const {
    fields: personAllocationFields,
    replace: replacePersonAllocations,
    append: appendPersonAllocation,
    remove: removePersonAllocation,
  } = useFieldArray({ control: form.control, name: "personAllocations" });
  const allocatedAccountTotal = accountAllocationTotal(accountAllocations);
  const accountAllocationRemaining = accountAllocationDifference(accountAllocations, totalValue || 0);
  const allocatedPersonTotal = (personAllocations || []).reduce(
    (total, allocation) => total + (Number(allocation.amount) || 0),
    0,
  );
  const personAllocationRemaining = personAllocationDifference(personAllocations, totalValue || 0);
  const personAccountTotals = personAllocationAccountTotals(personAllocations);
  const personAllocationAccountOptions = useMemo(() => {
    if (hasAccountAllocations) {
      return (accountAllocations || [])
        .filter((allocation) => allocation.accountPlanId && Number(allocation.amount) > 0)
        .map((allocation) => {
          const account = (accounts || []).find((item: any) => item.id === allocation.accountPlanId);
          return {
            id: allocation.accountPlanId,
            name: account?.name || allocation.accountPlanId,
            amount: Number(allocation.amount) || 0,
            isDreAccount: account?.is_dre_account !== false,
          };
        });
    }
    if (!accountPlanValue || !selectedAccountPlan) return [];
    return [{
      id: accountPlanValue,
      name: selectedAccountPlan.name || accountPlanValue,
      amount: Number(totalValue) || 0,
      isDreAccount: selectedAccountPlan.is_dre_account !== false,
    }];
  }, [accountAllocations, accountPlanValue, accounts, hasAccountAllocations, selectedAccountPlan, totalValue]);
  const financialEmployees = useMemo(
    () => [...(users || [])].sort((left, right) => (
      (left.username || left.email).localeCompare(right.username || right.email, "pt-BR")
    )),
    [users],
  );
  const plannedPaymentSelection =
    plannedBankAccountId && plannedPaymentMethodId
      ? `${plannedBankAccountId}:${plannedPaymentMethodId}`
      : "none";
  const selectedPlannedInstrument = useMemo(
    () => plannedPaymentInstruments.find((instrument: any) => instrument.key === plannedPaymentSelection) ?? null,
    [plannedPaymentInstruments, plannedPaymentSelection]
  );

  function handlePlannedPaymentChange(value: string) {
    const instrument = plannedPaymentInstruments.find((item: any) => item.key === value);
    form.setValue("plannedPaymentMethodType", instrument?.type, { shouldDirty: true });
    form.setValue("plannedBankAccountId", instrument?.accountId || "", { shouldDirty: true });
    form.setValue("plannedBankAccountName", instrument?.accountName || "", { shouldDirty: true });
    form.setValue("plannedPaymentMethodId", instrument?.methodId || "", { shouldDirty: true });
    form.setValue("plannedPaymentMethodLabel", instrument?.methodLabel || "", { shouldDirty: true });
  }

  function allocationRowsForParent(parentId: string) {
    const all = (accounts || []).filter((account: any) => account.active !== false);
    const childrenByParent = new Map<string, any[]>();
    all.forEach((account: any) => {
      if (!account.parentId) return;
      const children = childrenByParent.get(account.parentId) || [];
      children.push(account);
      childrenByParent.set(account.parentId, children);
    });
    const leaves: any[] = [];
    const visit = (id: string) => {
      (childrenByParent.get(id) || []).forEach((child) => {
        if ((childrenByParent.get(child.id) || []).length > 0) visit(child.id);
        else leaves.push(child);
      });
    };
    visit(parentId);
    return leaves
      .sort((left, right) => (left.order ?? 0) - (right.order ?? 0))
      .map((account) => ({ accountPlanId: account.id, amount: 0 }));
  }

  function handleAccountAllocationMode(checked: boolean) {
    form.setValue("hasAccountAllocations", checked, { shouldDirty: true, shouldValidate: true });
    form.setValue("accountPlan", "", { shouldDirty: true, shouldValidate: true });
    replaceAccountAllocations([]);
    form.setValue("hasPersonAllocations", false, { shouldDirty: true, shouldValidate: true });
    replacePersonAllocations([]);
    setAccountPlanSearch("");
  }

  function handleAccountPlanSelection(accountId: string) {
    form.setValue("accountPlan", accountId, { shouldDirty: true, shouldValidate: true });
    if (hasAccountAllocations) replaceAccountAllocations(allocationRowsForParent(accountId));
    if (hasPersonAllocations) replacePersonAllocations([]);
    setAccountPlanOpen(false);
  }

  function handlePersonAllocationMode(checked: boolean) {
    form.setValue("hasPersonAllocations", checked, { shouldDirty: true, shouldValidate: true });
    if (!checked) {
      replacePersonAllocations([]);
      return;
    }
    const firstAccount = personAllocationAccountOptions[0];
    if (!firstAccount || personAllocationFields.length > 0) return;
    appendPersonAllocation({
      id: crypto.randomUUID(),
      accountPlanId: firstAccount.id,
      employeeId: "",
      employeeName: "",
      analysisType: firstAccount.isDreAccount ? "employer_cost" : "employee_deduction",
      amount: firstAccount.amount,
      resultCenter: !isApportioned ? resultCenterValue || "" : "",
      payrollDocumentId: "",
      contractReference: "",
      creditorName: "",
    });
  }

  function handleAddPersonAllocation() {
    const firstAccount = personAllocationAccountOptions[0];
    appendPersonAllocation({
      id: crypto.randomUUID(),
      accountPlanId: firstAccount?.id || "",
      employeeId: "",
      employeeName: "",
      analysisType: firstAccount?.isDreAccount === false ? "employee_deduction" : "employer_cost",
      amount: 0,
      resultCenter: !isApportioned ? resultCenterValue || "" : "",
      payrollDocumentId: "",
      contractReference: "",
      creditorName: "",
    });
  }

  function fillPersonAllocationRemaining(index: number) {
    const otherCents = (personAllocations || [])
      .filter((_, currentIndex) => currentIndex !== index)
      .reduce((total, allocation) => total + Math.round((Number(allocation.amount) || 0) * 100), 0);
    const remainingCents = Math.max(0, Math.round((Number(totalValue) || 0) * 100) - otherCents);
    form.setValue(`personAllocations.${index}.amount`, remainingCents / 100, {
      shouldDirty: true,
      shouldValidate: true,
    });
  }

  function fillAccountAllocationRemaining(index: number) {
    const otherCents = (accountAllocations || [])
      .filter((_, currentIndex) => currentIndex !== index)
      .reduce((total, allocation) => total + Math.round((Number(allocation.amount) || 0) * 100), 0);
    const remainingCents = Math.max(0, Math.round((Number(totalValue) || 0) * 100) - otherCents);
    form.setValue(`accountAllocations.${index}.amount`, remainingCents / 100, {
      shouldDirty: true,
      shouldValidate: true,
    });
  }
  const activeExpenseDescriptions = useMemo(
    () =>
      [...(expenseDescriptions || [])]
        .filter((item) => item.active !== false && typeof item.label === "string" && item.label.trim().length > 0)
        .sort((left, right) => left.label.localeCompare(right.label, "pt-BR", { sensitivity: "base" })),
    [expenseDescriptions]
  );
  const canManageExpenseDescriptions = !!permissions.financial?.settings?.manageExpenseDescriptions;
  const canViewPersonnelCosts = permissions.financial?.personnelCosts?.view === true;
  const canEditPersonnelCosts = canViewPersonnelCosts && permissions.financial?.personnelCosts?.edit === true;
  const canQuickAddExpenseDescriptions =
    !!permissions.financial?.expenses?.create ||
    !!permissions.financial?.expenses?.edit ||
    canManageExpenseDescriptions;
  const normalizedDescriptionValue = useMemo(
    () => normalizeExpenseDescriptionLabel(descriptionValue || ""),
    [descriptionValue]
  );
  const hasMatchingExpenseDescription = useMemo(
    () =>
      activeExpenseDescriptions.some(
        (item) => normalizeExpenseDescriptionLabel(item.label) === normalizedDescriptionValue
      ),
    [activeExpenseDescriptions, normalizedDescriptionValue]
  );
  const filteredExpenseDescriptions = useMemo(() => {
    const normalizedSearch = descriptionValue.trim().toLowerCase();
    if (!normalizedSearch) return activeExpenseDescriptions;

    return activeExpenseDescriptions.filter((item) =>
      item.label.toLowerCase().includes(normalizedSearch)
    );
  }, [activeExpenseDescriptions, descriptionValue]);
  const visibleExpenseDescriptions = useMemo(
    () =>
      filteredExpenseDescriptions
        .filter((item) => normalizeExpenseDescriptionLabel(item.label) !== normalizedDescriptionValue)
        .slice(0, 6),
    [filteredExpenseDescriptions, normalizedDescriptionValue]
  );

  useEffect(() => {
    if (!accountPlanOpen) setAccountPlanSearch("");
  }, [accountPlanOpen]);

  async function handleQuickAddExpenseDescription() {
    if (!firebaseUser) return;

    if (!canQuickAddExpenseDescriptions) {
      toast({
        variant: "destructive",
        title: "Sem permissão para cadastrar sugestões.",
        description: "Seu perfil precisa poder lançar ou editar despesas para usar esse atalho.",
      });
      return;
    }

    const rawLabel = descriptionValue || "";
    const parsed = expenseDescriptionFormSchema.safeParse({
      label: rawLabel,
      active: true,
    });

    if (!parsed.success) {
      toast({
        variant: "destructive",
        title: "Descrição inválida.",
        description: parsed.error.issues[0]?.message || "Revise o texto antes de adicionar a sugestão.",
      });
      return;
    }

    if (hasMatchingExpenseDescription) {
      toast({
        title: "Sugestão já cadastrada.",
        description: "Essa descrição já está disponível na lista de sugestões.",
      });
      return;
    }

    try {
      const trimmedLabel = parsed.data.label.trim();
      await addDoc(financialCollection("expenseDescriptions"), {
        label: trimmedLabel,
        active: true,
        createdAt: Timestamp.now(),
        createdBy: firebaseUser.uid,
        updatedAt: Timestamp.now(),
        updatedBy: firebaseUser.uid,
      });
      await refreshExpenseDescriptions();
      toast({
        title: "Sugestão adicionada.",
        description: "A descrição foi salva e já pode ser reutilizada nos próximos lançamentos.",
      });
    } catch {
      toast({
        variant: "destructive",
        title: "Erro ao adicionar sugestão.",
        description: "Não foi possível salvar a descrição no catálogo. Se a regra já deveria permitir isso, publique as regras financeiras atualizadas.",
      });
    }
  }

  const filteredEntities = useMemo(() => {
    const normalizedSearch = supplierSearch.trim().toLowerCase();
    if (!normalizedSearch) return entities;
    return entities.filter((entity) => {
      const label = entity.fantasyName || entity.name;
      return label.toLowerCase().includes(normalizedSearch);
    });
  }, [entities, supplierSearch]);

  const filteredUsers = useMemo(() => {
    const normalizedSearch = supplierSearch.trim().toLowerCase();
    if (!normalizedSearch) return users || [];
    return (users || []).filter((user) => {
      const label = user.username || user.email;
      return label.toLowerCase().includes(normalizedSearch);
    });
  }, [supplierSearch, users]);

  const {
    fields: apportionmentFields,
    replace: replaceApportionments,
  } = useFieldArray({
    control: form.control,
    name: "apportionments",
  });

  function rebalanceRateio(
    rows: NonNullable<ExpenseFormValues["apportionments"]>,
    criterion: RateioCriterion
  ) {
    if (rows.length === 0 || criterion === "fixed") return rows;
    const weights = rows.map((row) =>
      criterion === "equal" ? 1 : Math.max(0, Number(row.basisValue) || 0)
    );
    const percentages = distributeRateioPercentages(weights);
    return rows.map((row, index) => ({ ...row, percentage: percentages[index] }));
  }

  function handleRateioToggle(checked: boolean) {
    form.setValue("isApportioned", checked, { shouldDirty: true, shouldValidate: true });
    if (!checked) return;

    if (!form.getValues("referenceResultCenterId")) {
      form.setValue("referenceResultCenterId", ADMIN_REFERENCE_RESULT_CENTER.id, {
        shouldDirty: true,
        shouldValidate: true,
      });
      form.setValue("resultCenter", ADMIN_REFERENCE_RESULT_CENTER.name, { shouldDirty: true });
    }

    const participationStartDate =
      paymentMethod === "recurring"
        ? rateioEffectiveFrom || recurrenceFirstDueDate || startOfMonth(addMonths(new Date(), 1))
        : undefined;
    replaceApportionments(
      buildEqualRateio(
        units.map((unit) => unit.name),
        participationStartDate ? format(participationStartDate, "yyyy-MM-dd") : undefined
      ).map((item) => ({
        ...item,
        participationStartDate,
      }))
    );
    form.setValue("rateioCriterion", "equal", { shouldDirty: true, shouldValidate: true });
  }

  function handleRateioCriterionChange(criterion: RateioCriterion) {
    const currentRows = form.getValues("apportionments") || [];
    const preparedRows = currentRows.map((row) => ({
      ...row,
      basisValue:
        criterion === "revenue" || criterion === "headcount"
          ? Number(row.basisValue) || 1
          : row.basisValue,
    }));
    replaceApportionments(rebalanceRateio(preparedRows, criterion));
    form.setValue("rateioCriterion", criterion, { shouldDirty: true, shouldValidate: true });
  }

  function handleAddRateioUnit() {
    const currentRows = form.getValues("apportionments") || [];
    const selectedCenters = new Set(currentRows.map((row) => row.resultCenter));
    const nextUnit = units.find((unit) => !selectedCenters.has(unit.name));
    if (!nextUnit) return;

    const nextRows = [
      ...currentRows,
      {
        resultCenter: nextUnit.name,
        percentage: 0,
        basisValue: rateioCriterion === "revenue" || rateioCriterion === "headcount" ? 1 : undefined,
        participationStartDate:
          paymentMethod === "recurring"
            ? rateioEffectiveFrom || startOfMonth(addMonths(new Date(), 1))
            : undefined,
      },
    ];
    replaceApportionments(rebalanceRateio(nextRows, rateioCriterion));
  }

  function handleRemoveRateioUnit(index: number) {
    const nextRows = (form.getValues("apportionments") || []).filter((_, rowIndex) => rowIndex !== index);
    replaceApportionments(rebalanceRateio(nextRows, rateioCriterion));
  }

  function handleRateioBasisChange(index: number, value: number) {
    const nextRows = (form.getValues("apportionments") || []).map((row, rowIndex) =>
      rowIndex === index ? { ...row, basisValue: value } : row
    );
    replaceApportionments(rebalanceRateio(nextRows, rateioCriterion));
  }

  const {
    fields: variedFields,
    append: appendVariedInstallment,
    remove: removeVariedInstallment,
    replace: replaceVariedInstallments,
  } = useFieldArray({
    control: form.control,
    name: "variedInstallments",
  });

  useEffect(() => {
    if (paymentMethod !== "installments" || installmentType !== "varied" || !installmentsQty) {
      return;
    }

    const current = variedInstallments || [];
    if (current.length === installmentsQty) return;

    const next = Array.from({ length: installmentsQty }, (_, index) => ({
      dueDate:
        current[index]?.dueDate ||
        (firstInstallmentDueDate
          ? installmentPeriodicity === "weekly"
            ? addWeeks(firstInstallmentDueDate, index)
            : installmentPeriodicity === "biweekly"
            ? addWeeks(firstInstallmentDueDate, index * 2)
            : addMonths(firstInstallmentDueDate, index)
          : undefined),
      value: current[index]?.value || Number.parseFloat(((totalValue || 0) / installmentsQty).toFixed(2)),
    }));
    replaceVariedInstallments(next as any);
  }, [
    firstInstallmentDueDate,
    installmentPeriodicity,
    installmentType,
    installmentsQty,
    paymentMethod,
    replaceVariedInstallments,
    totalValue,
    variedInstallments,
  ]);

  useEffect(() => {
    if (paymentMethod === "recurring") {
      form.clearErrors("competenceDate");
    }
  }, [form, paymentMethod]);

  useEffect(() => {
    if (
      paymentMethod !== "recurring" ||
      !recurrenceFirstDueDate ||
      editId ||
      form.formState.dirtyFields.rateioEffectiveFrom
    ) {
      return;
    }
    form.setValue("rateioEffectiveFrom", startOfMonth(recurrenceFirstDueDate), {
      shouldDirty: false,
      shouldValidate: true,
    });
  }, [editId, form, paymentMethod, recurrenceFirstDueDate]);

  useEffect(() => {
    if (editId || !importTransactionId) return;

    let active = true;
    const transactionId = importTransactionId;

    async function loadImportTransaction() {
      try {
        const snapshot = await getDoc(financialDoc("transactions", transactionId));
        if (!snapshot.exists() || !active) return;
        const data = snapshot.data();
        const transactionDate = toOptionalDate(data.date);
        const competenceDate =
          transactionDate ? new Date(transactionDate.getFullYear(), transactionDate.getMonth(), 1) : undefined;

        form.reset({
          ...form.getValues(),
          paymentMethod: "single",
          accountPlan: data.accountPlanId || "",
          hasAccountAllocations: false,
          accountAllocations: [],
          hasPersonAllocations: false,
          personAllocations: [],
          description: data.description || "",
          supplier: data.supplier || "",
          referenceResultCenterId:
            data.referenceResultCenterId ||
            data.resultCenterId ||
            referenceResultCenterIdByName.get(String(data.resultCenterName || "").trim().toLocaleLowerCase("pt-BR")) ||
            "",
          resultCenter: data.referenceResultCenterName || data.resultCenterName || "",
          notes: data.rawBankDescription || "",
          totalValue: Number(data.amount) || 0,
          competenceDate,
          dueDate: transactionDate,
          isApportioned: false,
          apportionments: [{ resultCenter: "", percentage: 100 }],
          rateioCriterion: "equal",
          rateioEffectiveFrom: startOfMonth(transactionDate || new Date()),
          rateioFirstMonthMode: "full",
        });
        setSupplierEntityId(null);
        setExpenseUnitId("");
        setImportTransactionData({ id: snapshot.id, ...data });
      } catch (error) {
        console.error(error);
        toast({ variant: "destructive", title: "Erro ao carregar a transação importada." });
      }
    }

    void loadImportTransaction();

    return () => {
      active = false;
    };
  }, [editId, form, importTransactionId, referenceResultCenterIdByName, toast]);

  useEffect(() => {
    if (!editId || resultCenters === null) return;

    let active = true;

    async function loadExpense() {
      if (!editId) return;
      setIsLoadingExpense(true);
      try {
        let data: any = null;

        try {
          const snapshot = await getDoc(financialDoc("expenses", editId));
          if (!snapshot.exists() || !active) return;
          data = snapshot.data();
        } catch (clientReadError) {
          if (!firebaseUser) throw clientReadError;

          const token = await firebaseUser.getIdToken();
          const response = await fetchWithTimeout(
            `/api/financial/data?path=${encodeURIComponent(`expenses/${editId}`)}`,
            {
              headers: {
                Authorization: `Bearer ${token}`,
              },
              cache: "no-store",
            },
            20000
          );

          if (!response.ok) {
            throw new Error(await parseFinancialApiError(response));
          }

          const payload = await response.json();
          data = payload?.doc ?? null;
          if (!data || !active) return;
        }

        setSourceSettlement(data.sourceSettlement ?? null);
        setLoadedProtectedSource(expenseHasProtectedSupplierSource(data));
        setLoadedSupplierId(typeof data.supplierId === "string" ? data.supplierId : null);
        setSupplierEntityId(typeof data.supplierId === "string" ? data.supplierId : null);
        const storedDocument = String(data.billingIdentity?.supplierTaxId ?? "");
        setLoadedSupplierEntity(typeof data.supplierId === "string" && validBrazilianTaxId(storedDocument) ? {
          id: data.supplierId, name: String(data.supplier ?? ""),
          type: storedDocument.replace(/\D/g, "").length === 11 ? "pessoa_fisica" : "pessoa_juridica",
          document: storedDocument,
        } : null);
        setExpenseUnitId(typeof data.unitId === "string" ? data.unitId : "");
        setLoadedBillingIdentity(data.billingIdentity && typeof data.billingIdentity === "object" ? data.billingIdentity : null);
        const nextOpenCompetence = startOfMonth(addMonths(new Date(), 1));
        const storedPolicy = data.rateioPolicy as ExpenseRateioPolicy | undefined;
        const loadedApportionments = (storedPolicy?.participants || data.apportionments || [
          { resultCenter: "", percentage: 100 },
        ]).map((item: any) => ({
          resultCenter: resolveResultCenterName(item.resultCenter, resultCenterNameById),
          percentage: Number(item.percentage) || 0,
          basisValue: item.basisValue == null ? undefined : Number(item.basisValue),
          participationStartDate: item.participationStartDate
            ? toOptionalDate(`${String(item.participationStartDate).slice(0, 10)}T12:00:00`)
            : undefined,
        }));
        const storedReferenceCenter = resolveExpenseReferenceCenter(data, resultCenterNameById)
          || (data.isApportioned ? ADMIN_REFERENCE_RESULT_CENTER : null);
        const storedReferenceName = storedReferenceCenter?.name || "";
        const storedReferenceId = storedReferenceCenter?.id
          || referenceResultCenterIdByName.get(storedReferenceName.trim().toLocaleLowerCase("pt-BR"))
          || "";
        const resetData: any = {
          accountPlan: data.accountPlan,
          hasAccountAllocations:
            data.hasAccountAllocations === true && Array.isArray(data.accountAllocations) && data.accountAllocations.length > 0,
          accountAllocations: Array.isArray(data.accountAllocations)
            ? data.accountAllocations.map((allocation: any) => ({
                accountPlanId: String(allocation.accountPlanId ?? ""),
                amount: Number(allocation.amount) || 0,
              }))
            : [],
          hasPersonAllocations:
            data.hasPersonAllocations === true && Array.isArray(data.personAllocations) && data.personAllocations.length > 0,
          personAllocations: Array.isArray(data.personAllocations)
            ? data.personAllocations.map((allocation: any) => ({
                id: String(allocation.id ?? crypto.randomUUID()),
                accountPlanId: String(allocation.accountPlanId ?? ""),
                employeeId: String(allocation.employeeId ?? ""),
                employeeName: String(allocation.employeeName ?? ""),
                analysisType:
                  allocation.analysisType === "employee_deduction" || allocation.analysisType === "informational"
                    ? allocation.analysisType
                    : "employer_cost",
                amount: Number(allocation.amount) || 0,
                resultCenter: resolveResultCenterName(allocation.resultCenter, resultCenterNameById),
                payrollDocumentId: String(allocation.payrollDocumentId ?? ""),
                contractReference: String(allocation.contractReference ?? ""),
                creditorName: String(allocation.creditorName ?? ""),
              }))
            : [],
          description: data.description,
          aliases: Array.isArray(data.aliases) ? data.aliases.map(String).filter(Boolean) : [],
          supplier: data.supplier,
          notes: data.notes,
          totalValue: data.totalValue,
          competenceDate: toOptionalDate(data.competenceDate),
          paymentMethod: data.paymentMethod || "single",
          plannedPaymentMethodType: data.plannedPaymentMethodType || undefined,
          plannedBankAccountId: data.plannedBankAccountId || "",
          plannedBankAccountName: data.plannedBankAccountName || "",
          plannedPaymentMethodId: data.plannedPaymentMethodId || "",
          plannedPaymentMethodLabel: data.plannedPaymentMethodLabel || "",
          isApportioned: data.isApportioned,
          referenceResultCenterId: storedReferenceId,
          resultCenter: storedReferenceName,
          apportionments: loadedApportionments,
          rateioCriterion:
            data.rateioCriterion || storedPolicy?.criterion || (data.isApportioned ? "fixed" : "equal"),
          rateioEffectiveFrom: data.recurrenceGroupId
            ? nextOpenCompetence
            : toOptionalDate(data.rateioEffectiveFrom) ||
              (storedPolicy?.effectiveFrom
                ? toOptionalDate(`${storedPolicy.effectiveFrom}T12:00:00`)
                : toOptionalDate(data.competenceDate)),
          rateioFirstMonthMode: data.rateioFirstMonthMode || storedPolicy?.firstMonthMode || "full",
          installments: data.installments?.length || 2,
        };

        if (data.paymentMethod === "single") {
          resetData.dueDate = toOptionalDate(data.dueDate);
        } else if (data.paymentMethod === "recurring") {
          resetData.recurrenceFirstDueDate = toOptionalDate(data.recurrenceFirstDueDate) ?? toOptionalDate(data.dueDate);
          resetData.recurrenceEndDate = toOptionalDate(data.recurrenceEndDate) ?? toOptionalDate(data.dueDate);
        } else {
          const installments = data.installments || [];
          const equalValues = installments.every((installment: any) => installment.value === installments[0]?.value);
          resetData.installmentType = data.installmentType || (equalValues ? "equal" : "varied");
          if (resetData.installmentType === "equal" && installments[0]) {
            resetData.firstInstallmentDueDate = toOptionalDate(installments[0].dueDate);
          } else {
            resetData.variedInstallments = installments.map((installment: any) => ({
              dueDate: toOptionalDate(installment.dueDate),
              value: installment.value,
            }));
          }
        }

        form.reset(resetData);
        setLoadedStatus(data.status ?? null);
        setLoadedObligationId(data.obligationId ?? `obl_${editId}`);
        setLoadedProvisionIdentity(data.provisionSeriesKey ? {
          provisionSeriesKey: String(data.provisionSeriesKey),
          provisionType: String(data.provisionType || "actual"),
          provisionCompetence: typeof data.provisionCompetence === "string" ? data.provisionCompetence : null,
        } : null);
        setLoadedRecurrenceGroupId(data.recurrenceGroupId ?? null);
        setLoadedSeriesEntry({
          id: editId,
          recurrenceIndex: data.recurrenceIndex,
          installmentNumber: data.installmentNumber,
          dueDate: data.dueDate,
          installments: data.installments,
        });
        const seriesTotal = Number(data.recurrenceTotal ?? data.installmentTotal);
        setLoadedSeriesTotal(Number.isFinite(seriesTotal) && seriesTotal > 0 ? seriesTotal : null);
      } catch (error) {
        console.error(error);
        toast({ variant: "destructive", title: "Erro ao carregar despesa." });
      } finally {
        if (active) setIsLoadingExpense(false);
      }
    }

    void loadExpense();

    return () => {
      active = false;
    };
  }, [editId, firebaseUser, form, referenceResultCenterIdByName, resultCenterNameById, resultCenters, toast]);

  const equalInstallments = useMemo<InstallmentPreview[]>(() => {
    if (
      paymentMethod !== "installments" ||
      installmentType !== "equal" ||
      !installmentsQty ||
      !firstInstallmentDueDate ||
      !totalValue
    ) {
      return [];
    }

    const baseValue = Number.parseFloat((totalValue / installmentsQty).toFixed(2));
    const diff = Number.parseFloat((totalValue - baseValue * installmentsQty).toFixed(2));

    return Array.from({ length: installmentsQty }, (_, index) => {
      const dueDate =
        installmentPeriodicity === "weekly"
          ? addWeeks(firstInstallmentDueDate, index)
          : installmentPeriodicity === "biweekly"
          ? addWeeks(firstInstallmentDueDate, index * 2)
          : addMonths(firstInstallmentDueDate, index);

      return {
        number: index + 1,
        dueDate,
        value: index === installmentsQty - 1 ? Number.parseFloat((baseValue + diff).toFixed(2)) : baseValue,
      };
    });
  }, [
    firstInstallmentDueDate,
    installmentPeriodicity,
    installmentType,
    installmentsQty,
    paymentMethod,
    totalValue,
  ]);

  const recurringPreview = useMemo(
    () =>
      paymentMethod === "recurring"
        ? buildRecurringOccurrences(
            recurrenceFirstDueDate,
            recurrenceEndDate,
            totalValue || 0
          )
        : [],
    [paymentMethod, recurrenceEndDate, recurrenceFirstDueDate, totalValue]
  );
  const recurringPreviewTotal = useMemo(
    () => recurringPreview.reduce((sum, occurrence) => sum + (occurrence.value || 0), 0),
    [recurringPreview]
  );

  const rateioTotal = useMemo(
    () => (apportionments || []).reduce((sum, item) => sum + (Number(item.percentage) || 0), 0),
    [apportionments]
  );

  const installmentsSummary = useMemo(() => {
    if (paymentMethod === "single" || paymentMethod === "recurring") return null;
    if (installmentType === "equal") return equalInstallments;
    return (variedInstallments || [])
      .filter((installment) => installment?.dueDate)
      .map((installment, index) => ({
        number: index + 1,
        dueDate: installment.dueDate,
        value: installment.value || 0,
      }));
  }, [equalInstallments, installmentType, paymentMethod, variedInstallments]);
  const installmentsPreviewTotal = useMemo(
    () => (installmentsSummary || []).reduce((sum, installment) => sum + (installment.value || 0), 0),
    [installmentsSummary]
  );
  const steps = useMemo(
    () => [
      { id: "identification", label: "Identificação" },
      { id: "classification", label: "Classificação" },
      ...(canEditPersonnelCosts ? [{ id: "individualization", label: "Individualização" } as const] : []),
      { id: "schedule", label: "Vencimento e parcelas" },
      { id: "review", label: "Revisão" },
    ] as const,
    [canEditPersonnelCosts]
  );
  const activeStepIndex = steps.findIndex((step) => step.id === currentStep);
  const previewDueDate =
    paymentMethod === "single"
      ? dueDateValue
      : paymentMethod === "installments"
      ? installmentsSummary?.[0]?.dueDate
      : recurringPreview[0]?.dueDate;
  const previewCompetence =
    paymentMethod === "recurring" ? recurringPreview[0]?.competenceDate : competenceDateValue;
  const validationItems = [
    { label: "Descrição", ok: (descriptionValue || "").trim().length >= 3 },
    { label: "Fornecedor", ok: (supplierValue || "").trim().length >= 3 },
    { label: "Plano de contas", ok: !!accountPlanValue },
    {
      label: "Apropriações contábeis",
      ok: !hasAccountAllocations || Math.abs(accountAllocationRemaining) < 0.001,
    },
    {
      label: "Individualização",
      ok: !hasPersonAllocations || personAllocationsAreValid({
        accountPlan: accountPlanValue,
        totalValue,
        hasAccountAllocations,
        accountAllocations,
        hasPersonAllocations,
        personAllocations,
      }),
    },
    { label: "Centro de referência", ok: !!referenceResultCenterId },
    { label: "Rateio", ok: !isApportioned || rateioTotal === 100 },
    { label: "Valor", ok: Number(totalValue || 0) > 0 },
    { label: "Vencimento", ok: !!previewDueDate },
  ];

  function buildInstallmentsFromValues(values: ExpenseFormValues) {
    if (values.paymentMethod === "installments" && values.installmentType === "equal") {
      return equalInstallments.map((installment) => ({
        number: installment.number,
        dueDate: Timestamp.fromDate(installment.dueDate),
        value: installment.value,
        status: "pending",
      }));
    }

    if (values.paymentMethod === "installments" && values.installmentType === "varied") {
      return (values.variedInstallments || [])
        .filter((installment) => installment?.dueDate && installment?.value)
        .map((installment, index) => ({
          number: index + 1,
          dueDate: Timestamp.fromDate(installment.dueDate),
          value: installment.value,
          status: "pending",
        }));
    }

    if (values.paymentMethod === "single" && values.dueDate) {
      return [
        {
          number: 1,
          dueDate: Timestamp.fromDate(values.dueDate),
          value: values.totalValue,
          status: "pending",
        },
      ];
    }

    if (values.paymentMethod === "recurring" && values.recurrenceFirstDueDate) {
      return [
        {
          number: 1,
          dueDate: Timestamp.fromDate(values.recurrenceFirstDueDate),
          value: values.totalValue,
          status: "pending",
        },
      ];
    }

    return [];
  }

  function buildExpensePayload(values: ExpenseFormValues) {
    const protectedSource = Boolean(inboxMessageId || loadedProtectedSource);
    const supplierIdentity = expenseSupplierIdentity(
      [...entities, ...(newSupplierEntity ? [newSupplierEntity] : []), ...(loadedSupplierEntity ? [loadedSupplierEntity] : [])],
      supplierEntityId,
    );
    if (!protectedSource && supplierEntityId && !supplierIdentity.supplierId) {
      throw new Error("O cadastro selecionado precisa de CPF/CNPJ válido. Corrija-o ou volte ao texto livre.");
    }
    const supplierFields = expenseSupplierFields(supplierIdentity, loadedSupplierId,
      loadedBillingIdentity, inboxBillingIdentity, protectedSource);
    const account = (accounts || []).find((item: any) => item.id === values.accountPlan);
    const installmentsToSave = buildInstallmentsFromValues(values);
    const competenceDate = values.competenceDate ? Timestamp.fromDate(values.competenceDate) : null;
    const inferredProvisionIdentity = expenseProvisionIdentity({
      description: values.description,
      accountPlanName: account?.name,
      competenceDate: values.competenceDate,
      provisionType: "actual",
      personAllocations: values.hasPersonAllocations ? values.personAllocations : null,
    });
    const provisionIdentity = loadedProvisionIdentity?.provisionType === "forecast"
      ? {
          ...loadedProvisionIdentity,
          provisionCompetence: values.competenceDate ? format(values.competenceDate, "yyyy-MM") : loadedProvisionIdentity.provisionCompetence,
        }
      : inferredProvisionIdentity || (loadedProvisionIdentity ? {
          ...loadedProvisionIdentity,
          provisionCompetence: values.competenceDate ? format(values.competenceDate, "yyyy-MM") : loadedProvisionIdentity.provisionCompetence,
        } : null);
    const storedAccountAllocations = values.hasAccountAllocations
      ? (values.accountAllocations || []).map((allocation) => {
          const allocationAccount = (accounts || []).find((item: any) => item.id === allocation.accountPlanId);
          return {
            accountPlanId: allocation.accountPlanId,
            accountPlanName: allocationAccount?.name || allocation.accountPlanId,
            amount: Number((Number(allocation.amount) || 0).toFixed(2)),
          };
        })
      : null;
    const storedPersonAllocations = values.hasPersonAllocations
      ? (values.personAllocations || []).map((allocation) => {
          const allocationAccount = (accounts || []).find((item: any) => item.id === allocation.accountPlanId);
          const employee = (users || []).find((item) => item.id === allocation.employeeId);
          return {
            id: allocation.id || crypto.randomUUID(),
            accountPlanId: allocation.accountPlanId,
            accountPlanName: allocationAccount?.name || allocation.accountPlanId,
            employeeId: allocation.employeeId,
            employeeName: employee?.username || allocation.employeeName,
            analysisType: allocation.analysisType,
            amount: Number((Number(allocation.amount) || 0).toFixed(2)),
            resultCenter: allocation.resultCenter,
            payrollDocumentId: allocation.payrollDocumentId?.trim() || null,
            contractReference: allocation.contractReference?.trim() || null,
            creditorName: allocation.creditorName?.trim() || null,
          };
        })
      : null;
    const referenceCenter = referenceResultCenterById.get(values.referenceResultCenterId || "") || {
      id: values.referenceResultCenterId || "",
      name: values.resultCenter || "",
    };
    const referenceFields = expenseReferenceCenterFields(referenceCenter);

    return {
      accountPlan: values.accountPlan || "",
      accountId: values.accountPlan || "",
      accountPlanName: account?.name || values.accountPlan || "",
      provisionSeriesKey: provisionIdentity?.provisionSeriesKey ?? null,
      provisionType: provisionIdentity?.provisionType ?? null,
      provisionCompetence: provisionIdentity?.provisionCompetence ?? null,
      hasAccountAllocations: values.hasAccountAllocations,
      accountAllocations: storedAccountAllocations,
      hasPersonAllocations: values.hasPersonAllocations,
      personAllocations: storedPersonAllocations,
      description: values.description || "",
      aliases: [...new Set((values.aliases || []).map((alias) => alias.trim()).filter(Boolean))],
      supplier: values.supplier ?? "",
      supplierId: supplierFields.supplierId,
      unitId: expenseUnitId || null,
      workspaceId: WORKSPACE_ID,
      billingIdentity: supplierFields.billingIdentity,
      notes: values.notes ?? "",
      totalValue: values.totalValue || 0,
      competenceDate,
      dueDate:
        values.paymentMethod === "installments"
          ? values.installmentType === "equal"
            ? values.firstInstallmentDueDate
              ? Timestamp.fromDate(values.firstInstallmentDueDate)
              : null
            : values.variedInstallments?.[0]?.dueDate
            ? Timestamp.fromDate(values.variedInstallments[0].dueDate)
            : null
          : values.paymentMethod === "recurring"
          ? values.recurrenceFirstDueDate
            ? Timestamp.fromDate(values.recurrenceFirstDueDate)
            : null
          : values.dueDate
          ? Timestamp.fromDate(values.dueDate)
          : null,
      paymentMethod: values.paymentMethod,
      plannedPaymentMethodType: values.plannedPaymentMethodType ?? null,
      plannedBankAccountId: values.plannedBankAccountId || null,
      plannedBankAccountName: values.plannedBankAccountName || null,
      plannedPaymentMethodId: values.plannedPaymentMethodId || null,
      plannedPaymentMethodLabel: values.plannedPaymentMethodLabel || null,
      installmentType: values.paymentMethod === "installments" ? values.installmentType ?? null : null,
      installmentPeriodicity:
        values.paymentMethod === "installments" ? values.installmentPeriodicity ?? null : null,
      isApportioned: values.isApportioned,
      ...referenceFields,
      resultCenter: values.isApportioned ? null : referenceCenter.name || null,
      resultCenterId: values.isApportioned ? null : referenceCenter.id || null,
      resultCenterName: values.isApportioned ? null : referenceCenter.name || null,
      apportionments: values.isApportioned
        ? (values.apportionments || []).map((item) => ({
            resultCenter: item.resultCenter,
            percentage: Number(item.percentage) || 0,
          }))
        : null,
      rateioCriterion: values.isApportioned ? values.rateioCriterion : null,
      rateioEffectiveFrom:
        values.isApportioned && values.rateioEffectiveFrom
          ? Timestamp.fromDate(startOfMonth(values.rateioEffectiveFrom))
          : null,
      rateioFirstMonthMode: values.isApportioned ? values.rateioFirstMonthMode : null,
      installments: installmentsToSave,
      ...(inboxMessageId ? {
        originModule: "financial_inbox",
        financialInboxMessageId: inboxMessageId,
      } : {}),
      recurrenceFirstDueDate:
        values.paymentMethod === "recurring" && values.recurrenceFirstDueDate
          ? Timestamp.fromDate(values.recurrenceFirstDueDate)
          : null,
      recurrenceEndDate:
        values.paymentMethod === "recurring" && values.recurrenceEndDate
          ? Timestamp.fromDate(values.recurrenceEndDate)
          : null,
      ...financialExpenseAccountingFields({
        competenceDate,
        provisionCompetence: provisionIdentity?.provisionCompetence,
      }),
      updatedAt: Timestamp.now(),
    };
  }

  async function reconcileProvisionAfterSave(expenseId: string, payload: ReturnType<typeof buildExpensePayload>) {
    if (!firebaseUser || payload.provisionType !== "actual" || !payload.provisionCompetence || !payload.provisionSeriesKey) return "not_applicable";
    const response = await fetch(`/api/financial/expenses/${encodeURIComponent(expenseId)}/reconcile-provision`, {
      method: "POST",
      headers: { Authorization: `Bearer ${await firebaseUser.getIdToken()}` },
    });
    const result = await response.json().catch(() => ({})) as {
      status?: string;
      error?: string | { message?: string };
    };
    if (!response.ok) {
      const message = typeof result.error === "string" ? result.error : result.error?.message;
      throw new Error(message || "A despesa foi salva, mas a provisão não pôde ser conciliada.");
    }
    return String(result.status || "not_applicable");
  }

  function buildRateioPolicy(values: ExpenseFormValues, versionId: string): ExpenseRateioPolicy | null {
    if (!values.isApportioned) return null;
    const effectiveDate = startOfMonth(
      values.rateioEffectiveFrom ||
        values.recurrenceFirstDueDate ||
        values.competenceDate ||
        values.dueDate ||
        new Date()
    );

    return {
      versionId,
      criterion: values.rateioCriterion,
      effectiveFrom: toRateioDateString(effectiveDate),
      firstMonthMode: values.rateioFirstMonthMode,
      participants: (values.apportionments || []).map((item) => ({
        resultCenter: item.resultCenter,
        percentage: Number(item.percentage) || 0,
        ...(item.basisValue == null ? {} : { basisValue: Number(item.basisValue) || 0 }),
        participationStartDate: toRateioDateString(
          item.participationStartDate || effectiveDate
        ),
      })),
    };
  }

  function leaveExpenseForm(destination = returnTo || FINANCIAL_ROUTES.expenses) {
    const safeDestination = resolveSafeReturnPath(destination, FINANCIAL_ROUTES.expenses);
    if (presentation === "modal") {
      window.location.assign(safeDestination);
      return;
    }

    router.push(safeDestination);
    router.refresh();
  }

  async function handleSaveDraft() {
    if (!firebaseUser) return;
    if (submissionInFlightRef.current) return;
    submissionInFlightRef.current = true;
    setIsSaving(true);

    try {
      const values = form.getValues();
      const draftRateioVersionId = values.isApportioned ? crypto.randomUUID() : null;
      const payload = {
        ...buildExpensePayload(values),
        rateioVersionId: draftRateioVersionId,
        rateioPolicy: draftRateioVersionId
          ? buildRateioPolicy(values, draftRateioVersionId)
          : null,
        status: "draft",
        createdBy: firebaseUser.uid,
        draftSavedAt: Timestamp.now(),
      };

      if (editId) {
        await updateDoc(financialDoc("expenses", editId), {
          ...payload,
          obligationId: loadedObligationId || `obl_${editId}`,
        });
      } else {
        const expenseRef = doc(financialCollection("expenses"));
        await setDoc(expenseRef, {
          ...payload,
          obligationId: `obl_${expenseRef.id}`,
          createdAt: Timestamp.now(),
        });
      }

      toast({ title: "Rascunho salvo." });
      leaveExpenseForm(`${FINANCIAL_ROUTES.expenses}?status=draft`);
    } catch (error) {
      console.error(error);
      toast({
        variant: "destructive",
        title: "Erro ao salvar rascunho",
        description: "Não foi possível guardar o preenchimento atual.",
      });
    } finally {
      submissionInFlightRef.current = false;
      setIsSaving(false);
    }
  }

  async function onSubmit(
    values: ExpenseFormValues,
    updateScope: ExpenseSeriesUpdateScope = "single"
  ) {
    if (!firebaseUser) return;
    if (submissionInFlightRef.current) return;
    submissionInFlightRef.current = true;
    setIsSaving(true);

    try {
      const recurringOccurrences =
        values.paymentMethod === "recurring"
          ? buildRecurringOccurrences(
              values.recurrenceFirstDueDate,
              values.recurrenceEndDate,
              values.totalValue
            )
          : [];

      const importPaymentMetadata =
        importTransactionId && importTransactionData
          ? {
              status: "paid",
              paidAt: importTransactionData.date,
              paidByImport: true,
              linkedBankTransactionId: importTransactionId,
              importedFrom: "bank_statement",
              rawBankDescription: importTransactionData.rawBankDescription || importTransactionData.description || "",
            }
          : {
              status: "pending",
            };

      const payload = {
        ...buildExpensePayload(values),
        ...importPaymentMetadata,
      };
      const editPayload = editId
        ? {
            ...payload,
            obligationId: loadedObligationId || `obl_${editId}`,
            ...(!importTransactionId ? { status: loadedStatus || "pending" } : {}),
          }
        : payload;
      const rateioVersionId = values.isApportioned ? crypto.randomUUID() : null;
      const rateioPolicy = rateioVersionId ? buildRateioPolicy(values, rateioVersionId) : null;

      let savedExpenseId = editId || "";
      const dirtyKeys = Object.entries(form.formState.dirtyFields)
        .filter(([, changed]) => Boolean(changed))
        .map(([field]) => field);
      const referenceOnlyEdit = dirtyKeys.length > 0
        && dirtyKeys.every((field) => field === "referenceResultCenterId" || field === "resultCenter");
      const referenceOnlyPatch = {
        referenceResultCenterId: editPayload.referenceResultCenterId,
        referenceResultCenterName: editPayload.referenceResultCenterName,
        ...(!values.isApportioned ? {
          resultCenter: editPayload.resultCenter,
          resultCenterId: editPayload.resultCenterId,
          resultCenterName: editPayload.resultCenterName,
        } : {}),
        updatedAt: Timestamp.now(),
        updatedBy: firebaseUser.uid,
      };

      if (editId && loadedRecurrenceGroupId && updateScope !== "single") {
        const groupSnapshot = await getDocs(
          query(
            financialCollection("expenses"),
            where("recurrenceGroupId", "==", loadedRecurrenceGroupId)
          )
        );
        const currentEntry = loadedSeriesEntry || { id: editId };
        const groupEntries = groupSnapshot.docs.map((expenseDoc) => ({
          id: expenseDoc.id,
          ...(expenseDoc.data() as Omit<ExpenseSeriesEntry, "id">),
        }));
        const selectedIds = new Set(
          selectExpenseSeriesEntries(groupEntries, currentEntry, updateScope).map((entry) => entry.id)
        );
        const selectedExpenses = groupSnapshot.docs.filter((expenseDoc) => selectedIds.has(expenseDoc.id));

        if (selectedExpenses.length === 0) throw new Error("Nenhuma parcela relacionada foi encontrada.");

        const batch = writeBatch(financialDb);
        const dirtyFields = form.formState.dirtyFields;

        selectedExpenses.forEach((expenseDoc) => {
          const existing = expenseDoc.data() as any;

          if (expenseDoc.id === editId) {
            batch.update(expenseDoc.ref, {
              ...(referenceOnlyEdit
                ? referenceOnlyPatch
                : { ...editPayload, rateioVersionId, rateioPolicy, updatedBy: firebaseUser.uid }),
            });
            return;
          }

          const sharedPatch: Record<string, unknown> = {};
          if (dirtyFields.accountPlan) {
            sharedPatch.accountPlan = editPayload.accountPlan;
            sharedPatch.accountId = editPayload.accountId;
            sharedPatch.accountPlanName = editPayload.accountPlanName;
          }
          if (dirtyFields.hasAccountAllocations || dirtyFields.accountAllocations) {
            sharedPatch.hasAccountAllocations = editPayload.hasAccountAllocations;
            sharedPatch.accountAllocations = editPayload.accountAllocations;
          }
          if (dirtyFields.hasPersonAllocations || dirtyFields.personAllocations) {
            sharedPatch.hasPersonAllocations = editPayload.hasPersonAllocations;
            sharedPatch.personAllocations = editPayload.personAllocations;
          }
          if (dirtyFields.description) sharedPatch.description = editPayload.description;
          if (dirtyFields.supplier && !expenseHasProtectedSupplierSource(existing)) {
            sharedPatch.supplier = editPayload.supplier;
            sharedPatch.supplierId = editPayload.supplierId;
            sharedPatch.billingIdentity = expenseBillingIdentity(existing.billingIdentity ?? null, null,
              editPayload.billingIdentity.supplierTaxId, false);
          }
          if (dirtyFields.notes) sharedPatch.notes = editPayload.notes;
          const plannedPaymentChanged =
            !!dirtyFields.plannedPaymentMethodType ||
            !!dirtyFields.plannedBankAccountId ||
            !!dirtyFields.plannedBankAccountName ||
            !!dirtyFields.plannedPaymentMethodId ||
            !!dirtyFields.plannedPaymentMethodLabel;
          if (plannedPaymentChanged) {
            sharedPatch.plannedPaymentMethodType = editPayload.plannedPaymentMethodType;
            sharedPatch.plannedBankAccountId = editPayload.plannedBankAccountId;
            sharedPatch.plannedBankAccountName = editPayload.plannedBankAccountName;
            sharedPatch.plannedPaymentMethodId = editPayload.plannedPaymentMethodId;
            sharedPatch.plannedPaymentMethodLabel = editPayload.plannedPaymentMethodLabel;
          }

          const isSettledOrClosed =
            existing.status === "paid" ||
            existing.competenceClosed === true ||
            existing.periodStatus === "closed";
          if (dirtyFields.totalValue && !isSettledOrClosed) {
            sharedPatch.totalValue = editPayload.totalValue;
            if (Array.isArray(existing.installments) && existing.installments.length === 1) {
              sharedPatch.installments = existing.installments.map((installment: any) => ({
                ...installment,
                value: values.totalValue,
              }));
            }
          }

          const rateioChanged =
            !!dirtyFields.isApportioned ||
            !!dirtyFields.apportionments ||
            !!dirtyFields.rateioCriterion ||
            !!dirtyFields.rateioEffectiveFrom ||
            !!dirtyFields.rateioFirstMonthMode;
          const referenceCenterChanged =
            !!dirtyFields.referenceResultCenterId || !!dirtyFields.resultCenter;
          if (referenceCenterChanged) {
            sharedPatch.referenceResultCenterId = editPayload.referenceResultCenterId;
            sharedPatch.referenceResultCenterName = editPayload.referenceResultCenterName;
            if (!values.isApportioned) {
              sharedPatch.resultCenter = editPayload.resultCenter;
              sharedPatch.resultCenterId = editPayload.resultCenterId;
              sharedPatch.resultCenterName = editPayload.resultCenterName;
            }
          }
          const competence = toOptionalDate(existing.competenceDate) || toOptionalDate(existing.dueDate);
          const resolvedApportionments = rateioPolicy && competence
            ? resolveRateioForCompetence(rateioPolicy, competence)
            : null;

          if (rateioChanged && (!values.isApportioned || (resolvedApportionments && resolvedApportionments.length > 0))) {
            sharedPatch.isApportioned = values.isApportioned;
            sharedPatch.resultCenter = values.isApportioned ? null : values.resultCenter ?? null;
            sharedPatch.apportionments = values.isApportioned ? resolvedApportionments : null;
            sharedPatch.rateioCriterion = values.isApportioned ? values.rateioCriterion : null;
            sharedPatch.rateioEffectiveFrom =
              values.isApportioned && values.rateioEffectiveFrom
                ? Timestamp.fromDate(startOfMonth(values.rateioEffectiveFrom))
                : null;
            sharedPatch.rateioFirstMonthMode = values.isApportioned ? values.rateioFirstMonthMode : null;
            sharedPatch.rateioVersionId = rateioVersionId;
            sharedPatch.rateioPolicy = rateioPolicy;
          }

          batch.update(expenseDoc.ref, {
            ...sharedPatch,
            updatedAt: Timestamp.now(),
            updatedBy: firebaseUser.uid,
          });
        });
        await batch.commit();
        toast({
          title: "Parcelas relacionadas atualizadas.",
          description: `${selectedExpenses.length} parcela${selectedExpenses.length === 1 ? " foi atualizada" : "s foram atualizadas"}. Vencimentos, competências e pagamentos das demais foram preservados.`,
        });
      } else if (editId) {
        if (referenceOnlyEdit) {
          await updateDoc(financialDoc("expenses", editId), referenceOnlyPatch);
        } else {
          await updateDoc(financialDoc("expenses", editId), {
            ...editPayload,
            rateioVersionId,
            rateioPolicy,
          });
        }
        toast({ title: "Despesa atualizada." });
      } else if (values.paymentMethod === "recurring") {
        const recurrenceGroupId = crypto.randomUUID();
        const occurrenceDocuments = recurringOccurrences.map((occurrence) => {
            const resolvedApportionments = rateioPolicy
              ? resolveRateioForCompetence(rateioPolicy, occurrence.competenceDate)
              : null;
            if (values.isApportioned && (!resolvedApportionments || resolvedApportionments.length === 0)) {
              throw new Error("A vigência do rateio não pode começar depois da primeira competência da recorrência.");
            }

            return {
              ...payload,
              totalValue: occurrence.value,
              competenceDate: Timestamp.fromDate(occurrence.competenceDate),
              ...financialExpenseAccountingFields({ competenceDate: occurrence.competenceDate }),
              dueDate: Timestamp.fromDate(occurrence.dueDate),
              installments: [
                {
                  number: 1,
                  dueDate: Timestamp.fromDate(occurrence.dueDate),
                  value: occurrence.value,
                  status: "pending",
                },
              ],
              recurrenceGroupId,
              recurrenceIndex: occurrence.number,
              recurrenceTotal: recurringOccurrences.length,
              recurrenceFirstDueDate: Timestamp.fromDate(values.recurrenceFirstDueDate!),
              recurrenceEndDate: Timestamp.fromDate(values.recurrenceEndDate!),
              apportionments: values.isApportioned ? resolvedApportionments : null,
              rateioVersionId,
              rateioPolicy,
              status: "pending",
              createdBy: firebaseUser.uid,
              createdAt: Timestamp.now(),
            };
          });

        const occurrenceRefs = occurrenceDocuments.map(() => doc(financialCollection("expenses")));
        await Promise.all(occurrenceDocuments.map((occurrenceDocument, index) => setDoc(occurrenceRefs[index], {
          ...occurrenceDocument,
          obligationId: `obl_${occurrenceRefs[index].id}`,
        })));
        toast({ title: "Despesas recorrentes lançadas." });
      } else {
        const createdExpense = doc(financialCollection("expenses"));
        await setDoc(createdExpense, {
          ...payload,
          obligationId: `obl_${createdExpense.id}`,
          rateioVersionId,
          rateioPolicy,
          createdBy: firebaseUser.uid,
          createdAt: Timestamp.now(),
        });
        savedExpenseId = createdExpense.id;
        toast({ title: "Despesa lançada." });
      }

      if (savedExpenseId && payload.provisionType === "actual") {
        const reconciliation = await reconcileProvisionAfterSave(savedExpenseId, payload);
        if (reconciliation === "reconciled") {
          toast({
            title: "Provisão conciliada.",
            description: "A cobrança real foi vinculada à previsão da competência, sem duplicar a DRE.",
          });
        } else if (reconciliation === "ambiguous") {
          toast({
            variant: "destructive",
            title: "Há mais de uma provisão para esta competência.",
            description: "A despesa foi salva, mas a conciliação precisa de revisão.",
          });
        }
      }

      if (importTransactionId && savedExpenseId) {
        await updateDoc(financialDoc("transactions", importTransactionId), {
          auditStatus: "resolved",
          linkedExpenseId: savedExpenseId,
        });
      }

      if (inboxMessageId && savedExpenseId) {
        const token = await firebaseUser.getIdToken();
        const response = await fetch(`/api/financial/inbox/${encodeURIComponent(inboxMessageId)}/link`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: JSON.stringify({ expenseId: savedExpenseId }),
        });
        const result = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(result.error || "A despesa foi salva, mas não foi possível vinculá-la à cobrança.");
        toast({ title: "Cobrança vinculada à despesa." });
      }

      leaveExpenseForm(inboxMessageId ? FINANCIAL_ROUTES.inbox : undefined);
    } catch (error) {
      console.error(error);
      toast({
        variant: "destructive",
        title: "Erro ao salvar despesa",
        description: error instanceof Error ? error.message : "Não foi possível concluir a operação.",
      });
    } finally {
      submissionInFlightRef.current = false;
      setIsSaving(false);
    }
  }

  function hasSeriesSharedChanges() {
    const dirtyFields = form.formState.dirtyFields;
    return !!(
      dirtyFields.accountPlan ||
      dirtyFields.hasAccountAllocations ||
      dirtyFields.accountAllocations ||
      dirtyFields.hasPersonAllocations ||
      dirtyFields.personAllocations ||
      dirtyFields.description ||
      dirtyFields.supplier ||
      dirtyFields.notes ||
      dirtyFields.plannedPaymentMethodType ||
      dirtyFields.plannedBankAccountId ||
      dirtyFields.plannedBankAccountName ||
      dirtyFields.plannedPaymentMethodId ||
      dirtyFields.plannedPaymentMethodLabel ||
      dirtyFields.totalValue ||
      dirtyFields.isApportioned ||
      dirtyFields.referenceResultCenterId ||
      dirtyFields.resultCenter ||
      dirtyFields.apportionments ||
      dirtyFields.rateioCriterion ||
      dirtyFields.rateioEffectiveFrom ||
      dirtyFields.rateioFirstMonthMode
    );
  }

  async function handleValidatedSubmit(values: ExpenseFormValues) {
    if (editId && sourceSettlement) return;
    if (editId && loadedRecurrenceGroupId && hasSeriesSharedChanges()) {
      setPendingSeriesValues(values);
      setSeriesUpdateScope("single");
      setSeriesUpdateDialogOpen(true);
      return;
    }

    await onSubmit(values, "single");
  }

  async function handleConfirmSeriesUpdate() {
    if (!pendingSeriesValues) return;
    const values = pendingSeriesValues;
    setSeriesUpdateDialogOpen(false);
    setPendingSeriesValues(null);
    await onSubmit(values, seriesUpdateScope);
  }

  async function handleFinalizeClick() {
    if (paymentMethod === "recurring") {
      form.clearErrors("competenceDate");
      form.setValue("competenceDate", undefined, { shouldDirty: false, shouldValidate: false });
    }

    await form.handleSubmit(
      handleValidatedSubmit,
      (errors: FieldErrors<ExpenseFormValues>) => {
        const flattenedErrors = flattenFormErrors(errors);
        console.error("Expense form validation errors:", flattenedErrors, errors);
        toast({
          variant: "destructive",
          title: "Revise os campos obrigatórios.",
          description: flattenedErrors[0]?.message || "Há campos pendentes no formulário.",
        });
      }
    )();
  }

  if (isLoadingExpense || accountPlansLoading || unitsLoading) {
    return (
      <div className="flex h-48 items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  const isDraftFlow = !editId || loadedStatus === "draft";
  if (editId && sourceSettlement) return <SourceSettlementNotice source={sourceSettlement} cancelled={loadedStatus === "cancelled"} />;
  const drawerTitle = editId ? "Editar despesa" : "Lançar nova despesa";
  const drawerSubtitle = "Provisione um compromisso financeiro do plano de contas.";

  const wizardSteps: WizardStep[] = steps.map((step) => ({
    id: step.id,
    label: step.label,
    description: STEP_DESCRIPTIONS[step.id],
  }));
  const previewStatusLabel = editId ? "Em aberto" : "Rascunho";

  return (
    <Form {...form}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void handleFinalizeClick();
        }}
      >
        <WizardModal
          open
          onOpenChange={(open) => { if (!open) leaveExpenseForm(); }}
          mode={editId ? "edit" : "new"}
          stepper="sidebar"
          saveMode="final"
          sidebarWidth={380}
          height={820}
          steps={wizardSteps}
          stepIndex={Math.max(activeStepIndex, 0)}
          highestStep={wizardSteps.length - 1}
          onStepChange={(index) => setCurrentStep(steps[index].id)}
          onSubmit={() => void handleFinalizeClick()}
          submitting={isSaving}
          submitLabel={editId ? "Atualizar despesa" : "Provisionar despesa"}
          dirty={form.formState.isDirty}
          title={drawerTitle}
          description={drawerSubtitle}
          headerActions={isDraftFlow ? (
            <Button type="button" variant="ds-secondary" size="xs" loading={isSaving} loadingLabel="Salvando…" onClick={() => void handleSaveDraft()}>
              Salvar rascunho
            </Button>
          ) : undefined}
          footerNote={
            paymentMethod === "recurring"
              ? "Essa despesa parece recorrente. Confira o período antes de finalizar."
              : "Se essa despesa se repete com frequência, considere salvar um rascunho modelo."
          }
          sidebar={
            <div className="space-y-5">
              <div>
                <p className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-accent-kicker">
                  Despesas / {editId ? "Editar" : "Lançar nova"}
                </p>
                <h2 className="mt-2 wrap-break-word text-[26px] font-extrabold leading-tight tracking-[-0.03em]">
                  {descriptionValue || "Descrição da despesa"}
                </h2>
                <p className="mt-1 text-[13px] text-ds-on-dark-sub">{supplierValue || "Sem fornecedor"}</p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <StatusPill variant="info">{previewStatusLabel}</StatusPill>
                  {isApportioned ? <StatusPill variant="neutral">Rateada</StatusPill> : null}
                </div>
              </div>

              <div className="rounded-ds-btn-lg bg-white/6 p-4">
                <p className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-on-dark-muted">Como aparecerá na fila</p>
                <p className="mt-1 font-mono text-[26px] font-extrabold">{formatCurrency(totalValue || 0)}</p>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-3 text-[12.5px]">
                  <div>
                    <dt className="text-ds-on-dark-muted">Vencimento</dt>
                    <dd className="mt-0.5 font-semibold">{previewDueDate ? format(previewDueDate, "dd/MM/yyyy") : "—"}</dd>
                  </div>
                  <div>
                    <dt className="text-ds-on-dark-muted">Competência</dt>
                    <dd className="mt-0.5 font-semibold">{previewCompetence ? format(previewCompetence, "MM/yyyy") : "—"}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-ds-on-dark-muted">Centro de referência</dt>
                    <dd className="mt-0.5 font-semibold">{referenceResultCenterName || "—"}{isApportioned ? " · Rateado" : ""}</dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-ds-on-dark-muted">Plano de contas</dt>
                    <dd className="mt-0.5 font-semibold">
                      {selectedAccountPlan?.name || "—"}
                      {hasAccountAllocations ? ` · ${(accountAllocations || []).length} apropriações` : ""}
                      {hasPersonAllocations ? ` · ${(personAllocations || []).length} vínculos` : ""}
                    </dd>
                  </div>
                  <div className="col-span-2">
                    <dt className="text-ds-on-dark-muted">Pagamento previsto</dt>
                    <dd className="mt-0.5 font-semibold">
                      {plannedPaymentMethodType
                        ? plannedPaymentMethodLabel || PLANNED_PAYMENT_METHOD_LABELS[plannedPaymentMethodType]
                        : "Não informado"}
                    </dd>
                  </div>
                </dl>
              </div>

              <div>
                <p className="text-[10.5px] font-extrabold uppercase tracking-[0.16em] text-ds-on-dark-muted">Validações</p>
                <ul className="mt-2 space-y-1.5">
                  {validationItems.map((item) => (
                    <li key={item.label} className={cn("flex items-center gap-2 text-[13px]", item.ok ? "text-ds-on-dark" : "text-ds-on-dark-muted")}>
                      <span className={cn("grid h-5 w-5 place-items-center rounded-full", item.ok ? "bg-ds-ok text-white" : "bg-white/10")}>
                        <Check aria-hidden="true" className="h-3 w-3" />
                      </span>
                      {item.label} {item.ok ? "informado" : "pendente"}
                    </li>
                  ))}
                </ul>
              </div>
            </div>
          }
        >
          <div className="space-y-6">
                  {currentStep === "identification" && (
                    <div className="space-y-4">

                      <FormField
                        control={form.control}
                        name="description"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Descrição da despesa</FormLabel>
                            <div className="flex gap-2">
                              <div className="relative flex-1">
                                <FormControl>
                                  <Input
                                    placeholder="Ex: aluguel — setembro/26"
                                    {...field}
                                    autoComplete="off"
                                    onFocus={() => setDescriptionFocused(true)}
                                    onBlur={() => window.setTimeout(() => setDescriptionFocused(false), 120)}
                                  />
                                </FormControl>
                                {descriptionFocused && visibleExpenseDescriptions.length > 0 ? (
                                  <div className="absolute z-20 mt-1 max-h-64 w-full overflow-hidden rounded-md border bg-popover shadow-md">
                                    <ScrollArea className="max-h-64">
                                      <div className="p-1">
                                        {visibleExpenseDescriptions.map((item) => (
                                          <button
                                            key={item.id}
                                            type="button"
                                            className="flex w-full items-center gap-2 rounded-sm px-3 py-2 text-left text-sm hover:bg-muted"
                                            onMouseDown={(event) => {
                                              event.preventDefault();
                                              field.onChange(item.label);
                                              setDescriptionFocused(false);
                                            }}
                                          >
                                            <Check className="h-4 w-4 opacity-40" />
                                            <span className="truncate">{item.label}</span>
                                          </button>
                                        ))}
                                      </div>
                                    </ScrollArea>
                                  </div>
                                ) : null}
                              </div>
                              <Button
                                type="button"
                                variant="outline"
                                size="icon"
                                className="shrink-0"
                                onClick={() => void handleQuickAddExpenseDescription()}
                                disabled={!descriptionValue?.trim() || hasMatchingExpenseDescription}
                              >
                                <Plus className="h-4 w-4" />
                              </Button>
                            </div>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="aliases"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Aliases de busca</FormLabel>
                            <FormControl>
                              <Input
                                value={(field.value || []).join(", ")}
                                onChange={(event) => field.onChange([
                                  ...new Set(event.target.value.split(",").map((alias) => alias.trim()).filter(Boolean)),
                                ])}
                                placeholder="Ex: consultoria de RH, assessoria Isabela"
                              />
                            </FormControl>
                            <p className="text-xs text-muted-foreground">Separe por vírgulas. Os aliases ajudam na busca, mas não determinam duplicidade ou pagamento.</p>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="supplier"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Fornecedor</FormLabel>
                            <div className="flex gap-2">
                              <Popover open={supplierOpen} onOpenChange={setSupplierOpen}>
                                <PopoverTrigger asChild>
                                  <FormControl>
                                    <Button
                                      variant="outline"
                                      role="combobox"
                                      disabled={Boolean(inboxMessageId || loadedProtectedSource)}
                                      aria-expanded={supplierOpen}
                                      className={cn("flex-1 justify-between font-normal", !field.value && "text-muted-foreground")}
                                    >
                                      {field.value || "Buscar fornecedor"}
                                      <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                                    </Button>
                                  </FormControl>
                                </PopoverTrigger>
                                <PopoverContent className="w-[340px] p-0" align="start">
                                  <div className="space-y-2 p-2">
                                    <Input
                                      placeholder="Buscar ou digitar..."
                                      value={supplierSearch || field.value || ""}
                                      onChange={(event) => {
                                        const nextValue = event.target.value;
                                        setSupplierSearch(nextValue);
                                        setSupplierEntityId(null);
                                        field.onChange(nextValue);
                                      }}
                                    />
                                    <ScrollArea className="h-64">
                                      <div className="space-y-3 pr-2">
                                        {filteredEntities.length === 0 && filteredUsers.length === 0 ? (
                                          <div className="rounded-md border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                                            Nenhum cadastro encontrado. Use o texto digitado ou adicione via +.
                                          </div>
                                        ) : (
                                          <>
                                            {filteredEntities.length > 0 && (
                                              <div className="space-y-1">
                                                <p className="px-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Entidades</p>
                                                {filteredEntities.map((entity) => {
                                                  const label = entity.fantasyName || entity.name;
                                                  const isSelected = supplierEntityId === entity.id;
                                                  return (
                                                    <button
                                                      key={entity.id}
                                                      type="button"
                                                      className={cn(
                                                        "flex w-full items-center gap-2 rounded-md border border-transparent px-2 py-2 text-left text-sm transition-colors hover:bg-muted/40",
                                                        isSelected && "border-border bg-muted/30"
                                                      )}
                                                      onClick={() => {
                                                        field.onChange(label);
                                                        setSupplierEntityId(entity.id);
                                                        setSupplierSearch(label);
                                                        setSupplierOpen(false);
                                                      }}
                                                    >
                                                      <span className="min-w-0"><span className="block truncate">{label}</span><span className="block text-xs text-muted-foreground">{maskBrazilianDocument(entity.document)} · {entity.id}</span></span>
                                                      {isSelected && <Check className="ml-auto h-4 w-4 shrink-0 text-primary" />}
                                                    </button>
                                                  );
                                                })}
                                              </div>
                                            )}
                                            {filteredUsers.length > 0 && (
                                              <div className="space-y-1">
                                                <p className="px-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Usuários</p>
                                                {filteredUsers.map((user) => {
                                                  const label = user.username || user.email;
                                                  const isSelected = field.value === label;
                                                  return (
                                                    <button
                                                      key={user.id}
                                                      type="button"
                                                      className={cn(
                                                        "flex w-full items-center gap-2 rounded-md border border-transparent px-2 py-2 text-left text-sm transition-colors hover:bg-muted/40",
                                                        isSelected && "border-border bg-muted/30"
                                                      )}
                                                      onClick={() => {
                                                        field.onChange(label);
                                                        setSupplierEntityId(null);
                                                        setSupplierSearch(label);
                                                        setSupplierOpen(false);
                                                      }}
                                                    >
                                                      <span className="truncate">{label}</span>
                                                      <Badge variant="secondary" className="ml-auto text-[10px] py-0">
                                                        <UserRound className="mr-1 h-2.5 w-2.5" />
                                                        Usuário
                                                      </Badge>
                                                      {isSelected && <Check className="h-4 w-4 shrink-0 text-primary" />}
                                                    </button>
                                                  );
                                                })}
                                              </div>
                                            )}
                                          </>
                                        )}
                                      </div>
                                    </ScrollArea>
                                  </div>
                                </PopoverContent>
                              </Popover>
                              <Button type="button" variant="outline" size="icon" className="shrink-0" disabled={Boolean(inboxMessageId || loadedProtectedSource)} onClick={() => setQuickAddOpen(true)}>
                                <Plus className="h-4 w-4" />
                              </Button>
                            </div>
                            {inboxMessageId || loadedProtectedSource ? <p className="text-xs text-muted-foreground">Fornecedor e documento fiscal mantidos conforme a origem desta despesa.</p> : supplierEntityId ? <p className="text-xs text-muted-foreground" data-supplier-id={supplierEntityId}>Cadastro selecionado: {field.value}. Documento: {maskBrazilianDocument((newSupplierEntity?.id === supplierEntityId ? newSupplierEntity : entities.find((entity) => entity.id === supplierEntityId) || loadedSupplierEntity)?.document)}.</p> : <p className="text-xs text-muted-foreground">Texto livre não vincula um cadastro e não habilita a solicitação Pix.</p>}
                            {!inboxMessageId && !loadedProtectedSource && supplierEntityId && !expenseSupplierIdentity([...entities, ...(newSupplierEntity ? [newSupplierEntity] : []), ...(loadedSupplierEntity ? [loadedSupplierEntity] : [])], supplierEntityId).supplierId ? <p className="text-xs text-ds-danger">O cadastro precisa ter CPF/CNPJ válido para vincular a despesa.</p> : null}
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <div className="space-y-2">
                        <FormLabel>Unidade ou quiosque da despesa</FormLabel>
                        <Select value={expenseUnitId || "_none"} onValueChange={(value) => setExpenseUnitId(value === "_none" ? "" : value)}>
                          <SelectTrigger><SelectValue placeholder="Selecione a unidade real" /></SelectTrigger>
                          <SelectContent>
                            <SelectItem value="_none">Sem unidade vinculada</SelectItem>
                            {units.map((unit) => <SelectItem key={unit.id} value={unit.id}>{unit.name}</SelectItem>)}
                          </SelectContent>
                        </Select>
                        <p className="text-xs text-muted-foreground">Para solicitar Pix a pessoa física, selecione o quiosque da obrigação.</p>
                      </div>

                      <div className="grid gap-4 md:grid-cols-2">
                        <FormField
                          control={form.control}
                          name="totalValue"
                          render={({ field }) => (
                            <FormItem>
                              <FormLabel>Valor total</FormLabel>
                              <FormControl>
                                <CurrencyInput value={field.value} onChange={field.onChange} />
                              </FormControl>
                              <FormMessage />
                            </FormItem>
                          )}
                        />

                        <div className="space-y-2">
                          <FormLabel>Tipo de lançamento</FormLabel>
                          <Input value="Despesa manual" disabled />
                        </div>
                      </div>

                      <FormField
                        control={form.control}
                        name="notes"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Observações (opcional)</FormLabel>
                            <FormControl>
                              <Textarea placeholder="Notas internas, número de boleto, contrato vinculado..." {...field} />
                            </FormControl>
                            <FormMessage />
                          </FormItem>
                        )}
                      />
                    </div>
                  )}

                  {currentStep === "classification" && (
                    <div className="space-y-4">

                      <FormField
                        control={form.control}
                        name="hasAccountAllocations"
                        render={({ field }) => (
                          <FormItem className="flex items-center justify-between rounded-xl border p-4">
                            <div>
                              <FormLabel>Compor em mais de uma conta</FormLabel>
                              <p className="text-sm text-muted-foreground">
                                Mantém um único título e distribui o valor entre contas contábeis, mesmo que estejam em grupos diferentes.
                              </p>
                            </div>
                            <FormControl>
                              <Switch checked={field.value} onCheckedChange={handleAccountAllocationMode} />
                            </FormControl>
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="accountPlan"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>{hasAccountAllocations ? "Conta de referência do título" : "Plano de contas"}</FormLabel>
                            <Popover open={accountPlanOpen} onOpenChange={setAccountPlanOpen}>
                              <PopoverTrigger asChild>
                                <FormControl>
                                  <Button
                                    variant="outline"
                                    role="combobox"
                                    aria-expanded={accountPlanOpen}
                                    className={cn("w-full justify-between font-normal", !field.value && "text-muted-foreground")}
                                  >
                                    {selectedAccountPlan ? (
                                      <span className="truncate">
                                        <span className="mr-1 text-xs text-muted-foreground">{ACCOUNT_GROUP_LABELS[selectedAccountPlan.group] ?? selectedAccountPlan.group} ·</span>
                                        {selectedAccountPlan.name}
                                      </span>
                                    ) : (
                                      hasAccountAllocations ? "Selecione a conta de referência" : "Selecione o plano de contas"
                                    )}
                                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                                  </Button>
                                </FormControl>
                              </PopoverTrigger>
                              <PopoverContent className="w-[440px] p-2" align="start">
                                <div className="space-y-2">
                                  <Input
                                    placeholder="Buscar plano de contas..."
                                    value={accountPlanSearch}
                                    onChange={(event) => setAccountPlanSearch(event.target.value)}
                                  />
                                  <ScrollArea className="h-80">
                                    <div className="space-y-1 pr-2">
                                      {filteredGroupedAccounts.length === 0 ? (
                                        <div className="rounded-md border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                                          Nenhum plano encontrado.
                                        </div>
                                      ) : filteredGroupedAccounts.map((group) => (
                                        <div key={group.group}>
                                          <div className="px-2 py-1.5 text-[10px] font-bold uppercase tracking-wider text-muted-foreground">
                                            {group.label}
                                          </div>
                                          {group.accounts.map((account: any) => (
                                            <button
                                              key={account.id}
                                              type="button"
                                              className={cn(
                                                "flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-sm transition-colors hover:bg-muted/40",
                                                field.value === account.id && "bg-muted/30 font-medium"
                                              )}
                                              onClick={() => handleAccountPlanSelection(account.id)}
                                            >
                                              <span className="min-w-0">
                                                <span className="block truncate">{account.name}</span>
                                                {account.description && (
                                                  <span className="block truncate text-xs text-muted-foreground">{account.description}</span>
                                                )}
                                              </span>
                                              {field.value === account.id && <Check className="ml-2 h-4 w-4 shrink-0 text-primary" />}
                                            </button>
                                          ))}
                                        </div>
                                      ))}
                                    </div>
                                  </ScrollArea>
                                </div>
                              </PopoverContent>
                            </Popover>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      {hasAccountAllocations && (
                        <div className="space-y-4 rounded-xl border p-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <p className="font-medium">Apropriações contábeis</p>
                              <p className="text-sm text-muted-foreground">
                                Cada linha alimentará sua posição própria na DRE, mas todas continuarão ligadas ao mesmo vencimento e pagamento.
                              </p>
                            </div>
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={
                                accountAllocationOptions.length === 0
                                || (accountAllocations || []).length >= accountAllocationOptions.length
                              }
                              onClick={() => {
                                const selected = new Set((accountAllocations || []).map((item) => item.accountPlanId));
                                const next = accountAllocationOptions.find((account: any) => !selected.has(account.id));
                                if (next) appendAccountAllocation({ accountPlanId: next.id, amount: 0 });
                              }}
                            >
                              <PlusCircle className="mr-2 h-4 w-4" /> Adicionar conta
                            </Button>
                          </div>

                          {accountAllocationFields.length === 0 ? (
                            <div className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">
                              Selecione uma conta de referência para iniciar a composição.
                            </div>
                          ) : accountAllocationFields.map((allocationField, index) => (
                            <div
                              key={allocationField.id}
                              className="grid gap-3 rounded-lg border bg-muted/15 p-3 md:grid-cols-[minmax(220px,1fr)_180px_auto_40px]"
                            >
                              <FormField
                                control={form.control}
                                name={`accountAllocations.${index}.accountPlanId`}
                                render={({ field }) => (
                                  <FormItem>
                                    <FormLabel>Conta</FormLabel>
                                    <Select value={field.value} onValueChange={field.onChange}>
                                      <FormControl>
                                        <SelectTrigger><SelectValue placeholder="Selecione a conta" /></SelectTrigger>
                                      </FormControl>
                                      <SelectContent>
                                        {accountAllocationOptions.map((account: any) => (
                                          <SelectItem
                                            key={account.id}
                                            value={account.id}
                                            disabled={(accountAllocations || []).some(
                                              (item, rowIndex) => rowIndex !== index && item.accountPlanId === account.id
                                            )}
                                          >
                                            {account.name}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                    <FormMessage />
                                  </FormItem>
                                )}
                              />
                              <FormField
                                control={form.control}
                                name={`accountAllocations.${index}.amount`}
                                render={({ field }) => (
                                  <FormItem>
                                    <FormLabel>Valor</FormLabel>
                                    <FormControl>
                                      <CurrencyInput value={field.value ?? 0} onChange={field.onChange} />
                                    </FormControl>
                                    <FormMessage />
                                  </FormItem>
                                )}
                              />
                              <Button
                                type="button"
                                variant="outline"
                                className="self-end"
                                onClick={() => fillAccountAllocationRemaining(index)}
                              >
                                Preencher restante
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="self-end"
                                disabled={accountAllocationFields.length <= 2}
                                onClick={() => removeAccountAllocation(index)}
                              >
                                <Trash2 className="h-4 w-4" />
                              </Button>
                            </div>
                          ))}

                          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/30 px-3 py-2 text-sm">
                            <span>Apropriado: <strong>{formatCurrency(allocatedAccountTotal)}</strong></span>
                            <span className={cn(
                              "font-medium",
                              Math.abs(accountAllocationRemaining) < 0.001 ? "text-emerald-600" : "text-amber-700"
                            )}>
                              {accountAllocationRemaining >= 0 ? "Restante" : "Excedente"}: {formatCurrency(Math.abs(accountAllocationRemaining))}
                            </span>
                          </div>
                          {(form.formState.errors.accountAllocations as any)?.message && (
                            <p className="text-sm font-medium text-destructive">
                              {(form.formState.errors.accountAllocations as any).message}
                            </p>
                          )}
                        </div>
                      )}

                      <FormField
                        control={form.control}
                        name="referenceResultCenterId"
                        render={({ field }) => (
                          <FormItem>
                            <FormLabel>Centro de referência</FormLabel>
                            <p className="text-sm text-muted-foreground">
                              Identifica de onde vem a despesa. O rateio abaixo define onde o valor entra na DRE.
                            </p>
                            <div className="grid gap-2 sm:grid-cols-2 xl:grid-cols-4">
                              {personResultCenterOptions.map((center) => (
                                <button
                                  key={center.id}
                                  type="button"
                                  onClick={() => {
                                    field.onChange(center.id);
                                    form.setValue("resultCenter", center.name, { shouldDirty: true });
                                  }}
                                  className={cn(
                                    "rounded-xl border px-3 py-3 text-left transition-colors hover:border-primary/40",
                                    field.value === center.id && "border-primary bg-primary/5"
                                  )}
                                >
                                  <p className="text-sm font-medium">{center.name}</p>
                                </button>
                              ))}
                            </div>
                            <FormMessage />
                          </FormItem>
                        )}
                      />

                      <FormField
                        control={form.control}
                        name="isApportioned"
                        render={({ field }) => (
                          <FormItem className="flex items-center justify-between rounded-xl border p-4">
                            <div>
                              <FormLabel>Ratear entre unidades</FormLabel>
                              <p className="text-sm text-muted-foreground">Distribua o valor proporcionalmente entre centros de resultado.</p>
                            </div>
                            <FormControl>
                              <Switch checked={field.value} onCheckedChange={handleRateioToggle} />
                            </FormControl>
                          </FormItem>
                        )}
                      />

                      {isApportioned && (
                        <div className="space-y-4 rounded-xl border p-4">
                          <div className="flex flex-wrap items-center justify-between gap-3">
                            <div>
                              <p className="font-medium">Rateio</p>
                              <p className="text-sm text-muted-foreground">
                                Ao ativar, todas as unidades entram com divisão igual. Você pode remover unidades ou mudar o critério.
                              </p>
                            </div>
                            <div className="flex flex-wrap gap-2">
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => handleRateioCriterionChange("equal")}
                              >
                                Dividir igualmente
                              </Button>
                              <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={handleAddRateioUnit}
                                disabled={units.length === 0 || (apportionments || []).length >= units.length}
                              >
                                <PlusCircle className="mr-2 h-4 w-4" /> Adicionar unidade
                              </Button>
                            </div>
                          </div>

                          <div className={cn("grid gap-4", paymentMethod === "recurring" ? "lg:grid-cols-3" : "lg:grid-cols-1")}>
                            <FormField
                              control={form.control}
                              name="rateioCriterion"
                              render={({ field }) => (
                                <FormItem>
                                  <FormLabel>Critério</FormLabel>
                                  <Select value={field.value} onValueChange={(value) => handleRateioCriterionChange(value as RateioCriterion)}>
                                    <FormControl>
                                      <SelectTrigger><SelectValue /></SelectTrigger>
                                    </FormControl>
                                    <SelectContent>
                                      <SelectItem value="equal">Igualitário</SelectItem>
                                      <SelectItem value="fixed">Percentual fixo</SelectItem>
                                      <SelectItem value="revenue">Por faturamento-base</SelectItem>
                                      <SelectItem value="headcount">Por número de funcionários</SelectItem>
                                    </SelectContent>
                                  </Select>
                                  <FormMessage />
                                </FormItem>
                              )}
                            />

                            {paymentMethod === "recurring" && (
                              <FormField
                                control={form.control}
                                name="rateioEffectiveFrom"
                                render={({ field }) => (
                                  <FormItem>
                                    <DatePickerField
                                      label={loadedRecurrenceGroupId ? "Nova vigência a partir de" : "Vigência a partir de"}
                                      value={field.value}
                                      onChange={(value) => field.onChange(value ? startOfMonth(value) : undefined)}
                                    />
                                    <FormMessage />
                                  </FormItem>
                                )}
                              />
                            )}

                            {paymentMethod === "recurring" && (
                              <FormField
                                control={form.control}
                                name="rateioFirstMonthMode"
                                render={({ field }) => (
                                  <FormItem>
                                    <FormLabel>Primeiro mês da unidade</FormLabel>
                                    <Select value={field.value} onValueChange={field.onChange}>
                                      <FormControl>
                                        <SelectTrigger><SelectValue /></SelectTrigger>
                                      </FormControl>
                                      <SelectContent>
                                        <SelectItem value="full">Integral</SelectItem>
                                        <SelectItem value="prorated">Proporcional aos dias</SelectItem>
                                      </SelectContent>
                                    </Select>
                                    <FormMessage />
                                  </FormItem>
                                )}
                              />
                            )}
                          </div>

                          {loadedRecurrenceGroupId && paymentMethod === "recurring" && (
                            <div className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-800">
                              A nova versão será aplicada somente às competências pendentes a partir da vigência. Pagamentos e competências anteriores não serão alterados.
                            </div>
                          )}

                          {apportionmentFields.map((field, index) => (
                            <div key={field.id} className="grid gap-4 rounded-lg border bg-muted/15 p-3 lg:grid-cols-[minmax(180px,1fr)_160px_160px_minmax(180px,220px)_48px]">
                              <FormField
                                control={form.control}
                                name={`apportionments.${index}.resultCenter`}
                                render={({ field }) => (
                                  <FormItem>
                                    <FormLabel>Unidade</FormLabel>
                                    <Select value={field.value} onValueChange={field.onChange}>
                                      <FormControl>
                                        <SelectTrigger>
                                          <SelectValue placeholder="Selecione a unidade" />
                                        </SelectTrigger>
                                      </FormControl>
                                      <SelectContent>
                                        {units.map((unit) => (
                                          <SelectItem
                                            key={unit.id}
                                            value={unit.name}
                                            disabled={(apportionments || []).some(
                                              (item, rowIndex) => rowIndex !== index && item.resultCenter === unit.name
                                            )}
                                          >
                                            {unit.name}
                                          </SelectItem>
                                        ))}
                                      </SelectContent>
                                    </Select>
                                    <FormMessage />
                                  </FormItem>
                                )}
                              />
                              <FormField
                                control={form.control}
                                name={`apportionments.${index}.percentage`}
                                render={({ field }) => (
                                  <FormItem>
                                    <FormLabel>Percentual</FormLabel>
                                    <FormControl>
                                      <Input
                                        type="number"
                                        min="0"
                                        max="100"
                                        step="0.01"
                                        value={field.value ?? 0}
                                        readOnly={rateioCriterion === "revenue" || rateioCriterion === "headcount"}
                                        onChange={(event) => {
                                          field.onChange(Number(event.target.value));
                                          if (rateioCriterion !== "fixed") {
                                            form.setValue("rateioCriterion", "fixed", { shouldDirty: true });
                                          }
                                        }}
                                      />
                                    </FormControl>
                                    <p className="text-xs text-muted-foreground">
                                      {formatCurrency(((totalValue || 0) * (Number(field.value) || 0)) / 100)}
                                    </p>
                                    <FormMessage />
                                  </FormItem>
                                )}
                              />

                              {(rateioCriterion === "revenue" || rateioCriterion === "headcount") ? (
                                <FormField
                                  control={form.control}
                                  name={`apportionments.${index}.basisValue`}
                                  render={({ field }) => (
                                    <FormItem>
                                      <FormLabel>{rateioCriterion === "revenue" ? "Faturamento-base" : "Funcionários"}</FormLabel>
                                      <FormControl>
                                        <Input
                                          type="number"
                                          min="0"
                                          step={rateioCriterion === "headcount" ? "1" : "0.01"}
                                          value={field.value ?? ""}
                                          onChange={(event) => handleRateioBasisChange(index, Number(event.target.value))}
                                        />
                                      </FormControl>
                                      <FormMessage />
                                    </FormItem>
                                  )}
                                />
                              ) : <div />}

                              {paymentMethod === "recurring" ? (
                                <FormField
                                  control={form.control}
                                  name={`apportionments.${index}.participationStartDate`}
                                  render={({ field }) => (
                                    <FormItem>
                                      <DatePickerField
                                        label="Início da participação"
                                        value={field.value}
                                        onChange={field.onChange}
                                      />
                                      <FormMessage />
                                    </FormItem>
                                  )}
                                />
                              ) : <div />}
                              <div className="flex items-end">
                                <Button type="button" variant="ghost" size="icon" onClick={() => handleRemoveRateioUnit(index)}>
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                          ))}

                          <p className={cn("text-sm font-medium", rateioTotal === 100 ? "text-emerald-600" : "text-amber-600")}>
                            Rateio atual: {rateioTotal.toFixed(2)}%
                          </p>
                          {paymentMethod === "recurring" && rateioFirstMonthMode === "full" && (
                            <p className="text-xs text-muted-foreground">
                              Por padrão, uma unidade inaugurada no meio do mês deve começar no mês seguinte. Para entrar no próprio mês, escolha proporcional aos dias.
                            </p>
                          )}
                        </div>
                      )}
                    </div>
                  )}

                  {currentStep === "individualization" && canEditPersonnelCosts && (
                    <div className="space-y-4">

                      <div className="rounded-xl border border-sky-200 bg-sky-50 p-4 text-sm text-sky-900">
                        <p className="font-medium">O favorecido bancário continua sendo único.</p>
                        <p className="mt-1 text-sky-800">
                          Aqui entram os vínculos analíticos. Em uma guia de FGTS, por exemplo, o recebedor é o órgão arrecadador e cada linha identifica o colaborador correspondente.
                        </p>
                      </div>

                      <FormField
                        control={form.control}
                        name="hasPersonAllocations"
                        render={({ field }) => (
                          <FormItem className="flex items-center justify-between rounded-xl border p-4">
                            <div>
                              <FormLabel>Individualizar por colaborador ou contrato</FormLabel>
                              <p className="text-sm text-muted-foreground">
                                A soma por pessoa deverá fechar cada conta contábil e o total do título.
                              </p>
                            </div>
                            <FormControl>
                              <Switch checked={field.value} onCheckedChange={handlePersonAllocationMode} />
                            </FormControl>
                          </FormItem>
                        )}
                      />

                      {hasPersonAllocations ? (
                        <div className="space-y-4 rounded-xl border p-4">
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <p className="font-medium">Vínculos analíticos</p>
                              <p className="text-sm text-muted-foreground">
                                Repita o colaborador quando houver mais de um contrato ou mais de um centro de resultado.
                              </p>
                            </div>
                            <Button type="button" variant="outline" size="sm" onClick={handleAddPersonAllocation}>
                              <PlusCircle className="mr-2 h-4 w-4" /> Adicionar vínculo
                            </Button>
                          </div>

                          {personAllocationFields.map((allocationField, index) => (
                            <div key={allocationField.id} className="space-y-3 rounded-xl border bg-muted/15 p-3">
                              <div className="grid gap-3 lg:grid-cols-4">
                                <FormField
                                  control={form.control}
                                  name={`personAllocations.${index}.accountPlanId`}
                                  render={({ field }) => (
                                    <FormItem>
                                      <FormLabel>Conta contábil</FormLabel>
                                      <Select
                                        value={field.value || "none"}
                                        onValueChange={(value) => {
                                          const nextValue = value === "none" ? "" : value;
                                          field.onChange(nextValue);
                                          const account = personAllocationAccountOptions.find((item) => item.id === nextValue);
                                          if (account) {
                                            form.setValue(
                                              `personAllocations.${index}.analysisType`,
                                              account.isDreAccount ? "employer_cost" : "employee_deduction",
                                              { shouldDirty: true, shouldValidate: true },
                                            );
                                          }
                                        }}
                                      >
                                        <FormControl><SelectTrigger><SelectValue placeholder="Selecione a conta" /></SelectTrigger></FormControl>
                                        <SelectContent>
                                          <SelectItem value="none">Selecione a conta</SelectItem>
                                          {personAllocationAccountOptions.map((account) => (
                                            <SelectItem key={account.id} value={account.id}>{account.name}</SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                      <FormMessage />
                                    </FormItem>
                                  )}
                                />

                                <FormField
                                  control={form.control}
                                  name={`personAllocations.${index}.employeeId`}
                                  render={({ field }) => (
                                    <FormItem>
                                      <FormLabel>Colaborador</FormLabel>
                                      <Select
                                        value={field.value || "none"}
                                        onValueChange={(value) => {
                                          const nextValue = value === "none" ? "" : value;
                                          field.onChange(nextValue);
                                          const employee = financialEmployees.find((item) => item.id === nextValue);
                                          form.setValue(
                                            `personAllocations.${index}.employeeName`,
                                            employee?.username || employee?.email || "",
                                            { shouldDirty: true, shouldValidate: true },
                                          );
                                        }}
                                      >
                                        <FormControl><SelectTrigger><SelectValue placeholder="Selecione o colaborador" /></SelectTrigger></FormControl>
                                        <SelectContent>
                                          <SelectItem value="none">Selecione o colaborador</SelectItem>
                                          {financialEmployees.map((employee) => (
                                            <SelectItem key={employee.id} value={employee.id}>
                                              {employee.username || employee.email}{employee.isActive === false ? " · inativo" : ""}
                                            </SelectItem>
                                          ))}
                                        </SelectContent>
                                      </Select>
                                      <FormMessage />
                                    </FormItem>
                                  )}
                                />

                                <FormField
                                  control={form.control}
                                  name={`personAllocations.${index}.analysisType`}
                                  render={({ field }) => (
                                    <FormItem>
                                      <FormLabel>Natureza na análise</FormLabel>
                                      <Select value={field.value} onValueChange={field.onChange}>
                                        <FormControl><SelectTrigger><SelectValue /></SelectTrigger></FormControl>
                                        <SelectContent>
                                          <SelectItem value="employer_cost">Custo da empresa</SelectItem>
                                          <SelectItem value="employee_deduction">Desconto do colaborador</SelectItem>
                                          <SelectItem value="informational">Somente informativo</SelectItem>
                                        </SelectContent>
                                      </Select>
                                      <FormMessage />
                                    </FormItem>
                                  )}
                                />

                                <FormField
                                  control={form.control}
                                  name={`personAllocations.${index}.amount`}
                                  render={({ field }) => (
                                    <FormItem>
                                      <FormLabel>Valor</FormLabel>
                                      <div className="flex gap-2">
                                        <FormControl><CurrencyInput value={field.value ?? 0} onChange={field.onChange} /></FormControl>
                                        <Button type="button" variant="outline" onClick={() => fillPersonAllocationRemaining(index)}>
                                          Restante
                                        </Button>
                                      </div>
                                      <FormMessage />
                                    </FormItem>
                                  )}
                                />
                              </div>

                              <div className="grid gap-3 lg:grid-cols-[minmax(180px,1fr)_minmax(180px,1fr)_minmax(180px,1fr)_minmax(180px,1fr)_40px]">
                                <FormField
                                  control={form.control}
                                  name={`personAllocations.${index}.resultCenter`}
                                  render={({ field }) => (
                                    <FormItem>
                                      <FormLabel>Centro de resultado</FormLabel>
                                      <Select value={field.value || "none"} onValueChange={(value) => field.onChange(value === "none" ? "" : value)}>
                                        <FormControl><SelectTrigger><SelectValue placeholder="Selecione o centro" /></SelectTrigger></FormControl>
                                        <SelectContent>
                                          <SelectItem value="none">Selecione o centro</SelectItem>
                                          {personResultCenterOptions.map((center) => <SelectItem key={center.id} value={center.name}>{center.name}</SelectItem>)}
                                        </SelectContent>
                                      </Select>
                                      <FormMessage />
                                    </FormItem>
                                  )}
                                />

                                <FormField
                                  control={form.control}
                                  name={`personAllocations.${index}.payrollDocumentId`}
                                  render={({ field }) => (
                                    <FormItem>
                                      <FormLabel>Documento de folha no RH</FormLabel>
                                      <FormControl><Input placeholder="ID do contracheque ou da rescisão" {...field} /></FormControl>
                                      <FormMessage />
                                    </FormItem>
                                  )}
                                />

                                <FormField
                                  control={form.control}
                                  name={`personAllocations.${index}.contractReference`}
                                  render={({ field }) => (
                                    <FormItem>
                                      <FormLabel>Contrato ou rubrica</FormLabel>
                                      <FormControl><Input placeholder="Ex.: Empréstimo 1" {...field} /></FormControl>
                                      <FormMessage />
                                    </FormItem>
                                  )}
                                />

                                <FormField
                                  control={form.control}
                                  name={`personAllocations.${index}.creditorName`}
                                  render={({ field }) => (
                                    <FormItem>
                                      <FormLabel>Credor relacionado</FormLabel>
                                      <FormControl><Input placeholder="Instituição, se conhecida" {...field} /></FormControl>
                                      <FormMessage />
                                    </FormItem>
                                  )}
                                />

                                <Button type="button" variant="ghost" size="icon" className="self-end" onClick={() => removePersonAllocation(index)}>
                                  <Trash2 className="h-4 w-4" />
                                </Button>
                              </div>
                            </div>
                          ))}

                          <div className="space-y-2 rounded-lg bg-muted/30 px-3 py-3 text-sm">
                            {personAllocationAccountOptions.map((account) => {
                              const actual = personAccountTotals.get(account.id) || 0;
                              const matches = Math.round(actual * 100) === Math.round(account.amount * 100);
                              return (
                                <div key={account.id} className="flex items-center justify-between gap-3">
                                  <span>{account.name}</span>
                                  <span className={cn("font-mono font-semibold", matches ? "text-emerald-600" : "text-amber-700")}>
                                    {formatCurrency(actual)} / {formatCurrency(account.amount)}
                                  </span>
                                </div>
                              );
                            })}
                            <div className="flex items-center justify-between gap-3 border-t pt-2">
                              <span>Total individualizado</span>
                              <span className={cn("font-mono font-semibold", Math.abs(personAllocationRemaining) < 0.001 ? "text-emerald-600" : "text-amber-700")}>
                                {formatCurrency(allocatedPersonTotal)} / {formatCurrency(totalValue || 0)}
                              </span>
                            </div>
                          </div>

                          {(form.formState.errors.personAllocations as any)?.message ? (
                            <p className="text-sm font-medium text-destructive">
                              {(form.formState.errors.personAllocations as any).message}
                            </p>
                          ) : null}
                        </div>
                      ) : (
                        <div className="rounded-xl border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                          Ative a individualização quando o título consolidar valores de mais de um colaborador ou contrato.
                        </div>
                      )}
                    </div>
                  )}

                  {currentStep === "schedule" && (
                    <div className="space-y-4">

                      <div className="rounded-xl border bg-muted/15 p-4">
                        <FormLabel>Forma de pagamento prevista</FormLabel>
                        <p className="mb-3 mt-1 text-xs text-muted-foreground">
                          Define onde a despesa será conferida. O meio efetivo continuará sendo registrado no pagamento.
                        </p>
                        <Select value={plannedPaymentSelection} onValueChange={handlePlannedPaymentChange}>
                          <SelectTrigger className="bg-background">
                            <SelectValue placeholder="Não informado" />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem value="none">Não informado</SelectItem>
                            {plannedPaymentInstruments.map((instrument: any) => (
                              <SelectItem key={instrument.key} value={instrument.key}>
                                {instrument.accountName} · {instrument.methodLabel}
                                {instrument.lastDigits ? ` · final ${instrument.lastDigits}` : ""}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>

                        {plannedPaymentMethodType === "credit_card" && selectedPlannedInstrument ? (
                          <div className="mt-3 flex items-start gap-2 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs leading-relaxed text-sky-800">
                            <CreditCard className="mt-0.5 h-4 w-4 shrink-0" />
                            <span>
                              Esta despesa aparecerá na fatura mensal de <strong>{selectedPlannedInstrument.methodLabel}</strong>.
                              {paymentMethod === "recurring"
                                ? " Cada ocorrência mensal será lançada no ciclo correspondente."
                                : " A fatura será conciliada separadamente com a saída bancária."}
                            </span>
                          </div>
                        ) : null}
                      </div>

                      <div className="grid gap-4 md:grid-cols-2">
                        {paymentMethod === "single" ? (
                          <FormField
                            control={form.control}
                            name="dueDate"
                            render={({ field }) => (
                              <FormItem>
                                <DatePickerField label="Vencimento" value={field.value} onChange={field.onChange} />
                                <FormMessage />
                              </FormItem>
                            )}
                          />
                        ) : (
                          <FormField
                            control={form.control}
                            name="firstInstallmentDueDate"
                            render={({ field }) => (
                              <FormItem>
                                <DatePickerField label="Vencimento" value={field.value} onChange={field.onChange} />
                                <FormMessage />
                              </FormItem>
                            )}
                          />
                        )}

                        <FormField
                          control={form.control}
                          name="competenceDate"
                          render={({ field }) => (
                            <FormItem>
                              <DatePickerField label="Competência" value={field.value} onChange={field.onChange} disabled={paymentMethod === "recurring"} />
                              <FormMessage />
                            </FormItem>
                          )}
                        />
                      </div>

                      <div className="space-y-2">
                        <FormLabel>Parcelamento</FormLabel>
                        <div className="flex flex-wrap gap-2">
                          {[1, 2, 3, 4, 6, 12].map((qty) => {
                            const active = qty === 1 ? paymentMethod === "single" : paymentMethod === "installments" && Number(installmentsQty) === qty;
                            return (
                              <Button
                                key={qty}
                                type="button"
                                variant={active ? "default" : "outline"}
                                size="sm"
                                onClick={() => {
                                  if (qty === 1) {
                                    form.setValue("paymentMethod", "single");
                                  } else {
                                    form.setValue("paymentMethod", "installments");
                                    form.setValue("installments", qty);
                                    form.setValue("installmentType", "equal");
                                  }
                                }}
                              >
                                {qty === 1 ? "à vista" : `${qty}x`}
                              </Button>
                            );
                          })}
                          <Button
                            type="button"
                            variant={paymentMethod === "recurring" ? "default" : "outline"}
                            size="sm"
                            onClick={() => form.setValue("paymentMethod", "recurring")}
                          >
                            recorrente
                          </Button>
                        </div>
                      </div>

                      {paymentMethod === "installments" && installmentsSummary && installmentsSummary.length > 0 && (
                        <div className="rounded-xl border">
                          <div className="border-b px-4 py-3">
                            <p className="text-sm font-medium">Pré-visualização das parcelas</p>
                          </div>
                          <div className="space-y-2 p-4">
                            {installmentsSummary.map((installment) => (
                              <div key={installment.number} className="flex items-center justify-between rounded-lg border px-3 py-2 text-sm">
                                <span>{installment.number}/{installmentsSummary.length}</span>
                                <span>{format(installment.dueDate, "dd/MM/yyyy")}</span>
                                <span className="font-mono font-semibold">{formatCurrency(installment.value)}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {paymentMethod === "recurring" && (
                        <div className="grid gap-4 md:grid-cols-2">
                          <FormField
                            control={form.control}
                            name="recurrenceFirstDueDate"
                            render={({ field }) => (
                              <FormItem>
                                <DatePickerField label="Primeira cobrança" value={field.value} onChange={field.onChange} />
                                <FormMessage />
                              </FormItem>
                            )}
                          />
                          <FormField
                            control={form.control}
                            name="recurrenceEndDate"
                            render={({ field }) => (
                              <FormItem>
                                <DatePickerField label="Cobrar até" value={field.value} onChange={field.onChange} />
                                <FormMessage />
                              </FormItem>
                            )}
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {currentStep === "review" && (
                    <div className="space-y-4">

                      <div className="rounded-xl border p-4">
                        <div className="flex items-start justify-between gap-4 border-b pb-4">
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Descrição</p>
                            <p className="text-lg font-semibold">{descriptionValue || "—"}</p>
                            <p className="text-sm text-muted-foreground">{supplierValue || "—"}</p>
                          </div>
                          <div className="text-right">
                            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Total</p>
                            <p className="font-mono text-2xl font-bold">{formatCurrency(totalValue || 0)}</p>
                          </div>
                        </div>

                        <div className="mt-4 grid gap-4 md:grid-cols-5">
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Plano de contas</p>
                            <p className="text-sm font-medium">{selectedAccountPlan?.name || "—"}</p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Centro de referência</p>
                            <p className="text-sm font-medium">
                              {referenceResultCenterName || "—"}{isApportioned ? " · Rateado" : ""}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Vencimento</p>
                            <p className="text-sm font-medium">{previewDueDate ? format(previewDueDate, "dd/MM/yyyy") : "—"}</p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Parcelamento</p>
                            <p className="text-sm font-medium">
                              {paymentMethod === "single"
                                ? "à vista"
                                : paymentMethod === "installments"
                                ? `${installmentsSummary?.length || installmentsQty}x`
                                : "recorrente"}
                            </p>
                          </div>
                          <div>
                            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">Pagamento previsto</p>
                            <p className="text-sm font-medium">
                              {plannedPaymentMethodType
                                ? plannedPaymentMethodLabel || PLANNED_PAYMENT_METHOD_LABELS[plannedPaymentMethodType]
                                : "Não informado"}
                            </p>
                          </div>
                        </div>

                        {hasAccountAllocations && accountAllocationFields.length > 0 ? (
                          <div className="mt-4 rounded-lg border bg-muted/20 p-3">
                            <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                              Composição contábil do título
                            </p>
                            <div className="mt-2 space-y-1.5">
                              {(accountAllocations || []).map((allocation) => {
                                const account = (accounts || []).find((item: any) => item.id === allocation.accountPlanId);
                                return (
                                  <div key={allocation.accountPlanId} className="flex items-center justify-between gap-3 text-sm">
                                    <span>{account?.name || allocation.accountPlanId || "Subconta pendente"}</span>
                                    <span className="font-mono font-semibold">{formatCurrency(Number(allocation.amount) || 0)}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ) : null}

                        {canViewPersonnelCosts && hasPersonAllocations && personAllocationFields.length > 0 ? (
                          <div className="mt-4 rounded-lg border bg-muted/20 p-3">
                            <div className="flex items-center justify-between gap-3">
                              <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-muted-foreground">
                                Individualização por colaborador
                              </p>
                              <span className="text-xs font-medium text-muted-foreground">
                                {personAllocationFields.length} vínculo{personAllocationFields.length === 1 ? "" : "s"}
                              </span>
                            </div>
                            <div className="mt-2 space-y-2">
                              {(personAllocations || []).map((allocation, index) => {
                                const account = (accounts || []).find((item: any) => item.id === allocation.accountPlanId);
                                const analysisLabel = allocation.analysisType === "employer_cost"
                                  ? "Custo da empresa"
                                  : allocation.analysisType === "employee_deduction"
                                  ? "Desconto do colaborador"
                                  : "Informativo";
                                return (
                                  <div key={allocation.id || `${allocation.employeeId}-${index}`} className="flex flex-wrap items-start justify-between gap-3 rounded-md border bg-background px-3 py-2 text-sm">
                                    <div>
                                      <p className="font-medium">{allocation.employeeName || "Colaborador pendente"}</p>
                                      <p className="text-xs text-muted-foreground">
                                        {account?.name || allocation.accountPlanId || "Conta pendente"} · {analysisLabel} · {allocation.resultCenter || "Centro pendente"}
                                        {allocation.payrollDocumentId ? ` · Documento RH ${allocation.payrollDocumentId}` : ""}
                                        {allocation.contractReference ? ` · ${allocation.contractReference}` : ""}
                                      </p>
                                    </div>
                                    <span className="font-mono font-semibold">{formatCurrency(Number(allocation.amount) || 0)}</span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ) : null}

                        {notesValue ? (
                          <div className="mt-4 rounded-lg bg-muted/40 px-3 py-2 text-sm text-muted-foreground">
                            <span className="font-medium text-foreground">Obs.:</span> {notesValue}
                          </div>
                        ) : null}
                      </div>

                      <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-700">
                        Tudo certo. Ao salvar, a despesa entrará na fila {editId ? "atualizada" : "em aberto"} e ficará disponível para pagamento.
                      </div>
                    </div>
                  )}
          </div>
        </WizardModal>

        <Dialog
          open={seriesUpdateDialogOpen}
          onOpenChange={(open) => {
            if (isSaving) return;
            setSeriesUpdateDialogOpen(open);
            if (!open) setPendingSeriesValues(null);
          }}
        >
          <DialogContent className="rounded-ds-modal sm:max-w-xl">
            <DialogHeader>
              <DialogTitle>Onde aplicar as alterações?</DialogTitle>
              <DialogDescription>
                Esta despesa pertence a um grupo de parcelas. Escolha o alcance antes de atualizar.
              </DialogDescription>
            </DialogHeader>

            <TooltipProvider delayDuration={150}>
              <RadioGroup
                value={seriesUpdateScope}
                onValueChange={(value) => setSeriesUpdateScope(value as ExpenseSeriesUpdateScope)}
                className="space-y-2"
              >
                <label
                  htmlFor="series-update-single"
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-ds-btn-lg border border-ds-border-input p-4 transition-colors hover:bg-ds-muted",
                    seriesUpdateScope === "single" && "border-ds-modal bg-ds-modal-soft"
                  )}
                >
                  <RadioGroupItem id="series-update-single" value="single" className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">Somente esta parcela</span>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button type="button" className="text-muted-foreground hover:text-foreground" aria-label="Explicação: somente esta parcela">
                            <CircleHelp className="h-4 w-4" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="max-w-xs">
                          Altera apenas o lançamento aberto nesta tela. Nenhuma outra parcela do grupo é modificada.
                        </TooltipContent>
                      </Tooltip>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">As demais parcelas permanecem exatamente como estão.</p>
                  </div>
                </label>

                <label
                  htmlFor="series-update-future"
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-ds-btn-lg border border-ds-border-input p-4 transition-colors hover:bg-ds-muted",
                    seriesUpdateScope === "current-and-future" && "border-ds-modal bg-ds-modal-soft"
                  )}
                >
                  <RadioGroupItem id="series-update-future" value="current-and-future" className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">Esta e as próximas</span>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button type="button" className="text-muted-foreground hover:text-foreground" aria-label="Explicação: esta e as próximas parcelas">
                            <CircleHelp className="h-4 w-4" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="max-w-xs">
                          Aplica os campos compartilhados à parcela atual e às posteriores. Parcelas anteriores ficam preservadas.
                        </TooltipContent>
                      </Tooltip>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {loadedSeriesEntry && expenseSeriesPosition(loadedSeriesEntry)
                        ? `Da parcela ${expenseSeriesPosition(loadedSeriesEntry)}/${loadedSeriesTotal || "—"} em diante.`
                        : "Da parcela selecionada em diante."}
                    </p>
                  </div>
                </label>

                <label
                  htmlFor="series-update-all"
                  className={cn(
                    "flex cursor-pointer items-start gap-3 rounded-ds-btn-lg border border-ds-border-input p-4 transition-colors hover:bg-ds-muted",
                    seriesUpdateScope === "all" && "border-ds-modal bg-ds-modal-soft"
                  )}
                >
                  <RadioGroupItem id="series-update-all" value="all" className="mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-medium">Todas as parcelas relacionadas</span>
                      <Tooltip>
                        <TooltipTrigger asChild>
                          <button type="button" className="text-muted-foreground hover:text-foreground" aria-label="Explicação: todas as parcelas relacionadas">
                            <CircleHelp className="h-4 w-4" />
                          </button>
                        </TooltipTrigger>
                        <TooltipContent side="top" className="max-w-xs">
                          Aplica os campos compartilhados a todo o grupo, inclusive às parcelas anteriores. Dados de pagamento permanecem intactos.
                        </TooltipContent>
                      </Tooltip>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">Inclui parcelas anteriores, atuais e futuras existentes.</p>
                  </div>
                </label>
              </RadioGroup>
            </TooltipProvider>

            <div className="rounded-ds-btn border border-ds-info-bg bg-ds-info-bg px-3 py-2 text-xs leading-relaxed text-ds-info">
              Nas demais parcelas, vencimento, competência, numeração, status e liquidação são preservados. O valor de parcelas pagas ou de competências fechadas também não é alterado.
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="ds-ghost"
                size="md"
                disabled={isSaving}
                onClick={() => {
                  setSeriesUpdateDialogOpen(false);
                  setPendingSeriesValues(null);
                }}
              >
                Cancelar
              </Button>
              <Button type="button" variant="primary-modal" size="md" disabled={isSaving} onClick={() => void handleConfirmSeriesUpdate()}>
                {isSaving && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Aplicar alterações
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <QuickAddEntityDialog open={quickAddOpen} onClose={() => setQuickAddOpen(false)} onCreated={(entity) => {
          setNewSupplierEntity(entity);
          setSupplierEntityId(entity.id);
          setSupplierSearch(entity.name);
          form.setValue("supplier", entity.name, { shouldDirty: true, shouldValidate: true });
        }} />
      </form>
    </Form>
  );
}
