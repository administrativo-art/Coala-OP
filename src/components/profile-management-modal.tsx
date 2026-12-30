"use client"

import { useState, useEffect, useMemo, useRef } from 'react';
import type { User as FirebaseUser } from 'firebase/auth';
import { useForm, type FieldPath, type FieldValues, ControllerRenderProps } from 'react-hook-form';
import { zodResolver } from '@/lib/zod-resolver';
import * as z from 'zod';
import { useProfiles } from '@/hooks/use-profiles';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Form, FormControl, FormField, FormItem, FormLabel, FormMessage, FormDescription } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Separator } from '@/components/ui/separator';
import { Switch } from '@/components/ui/switch';
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Segmented } from '@/components/patterns/segmented';
import { PlusCircle, Edit, Trash2, ShieldCheck, Package, Box, Warehouse, UserCog, BarChart3, TrendingUp, History, Truck, Users, UserCheck, ShoppingCart, ListOrdered, DollarSign, AreaChart, BookOpen, ShieldCheck as AuditIcon, ListTodo, FileText, Repeat, ClipboardCheck, Settings, LayoutDashboard, Ticket, Copy, PackagePlus, Target, CalendarDays, Umbrella, UserCircle, LayoutGrid, MonitorPlay, Wallet, Receipt, Shirt, Inbox, Clock } from 'lucide-react';
import { type Profile, type PermissionSet, defaultGuestPermissions } from '@/types';
import { DeleteConfirmationDialog } from './delete-confirmation-dialog';
import { useAuth } from '@/hooks/use-auth';
import { createAuditLog } from '@/features/audit/client';
import { applyLegacyFormalizationFallbacks } from '@/lib/hr-formalization-permissions';

const permissionsSchema = z.object({}).passthrough(); 

const profileSchema = z.object({
  name: z.string().min(3, 'O nome do perfil deve ter pelo menos 3 caracteres.'),
  permissions: permissionsSchema,
});

type ProfileFormValues = z.infer<typeof profileSchema>;

type ProfileManagementModalProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canEdit: boolean;
  initialAction?: 'manage' | 'create' | 'edit' | 'duplicate';
  initialProfile?: Profile | null;
};

export async function logProfileAudit(
  firebaseUser: FirebaseUser | null,
  action: string,
  target: Pick<Profile, 'id' | 'name'> | null,
  metadata: Record<string, unknown> = {},
) {
  if (!firebaseUser) return;
  try {
    await createAuditLog(firebaseUser, {
      module: 'settings.profiles',
      action,
      targetType: 'profile',
      targetId: target?.id,
      targetName: target?.name,
      metadata,
    });
  } catch (error) {
    console.warn('[ProfileManagementModal] Falha ao registrar auditoria.', error);
  }
}

function flattenPermissions(value: unknown, prefix = ""): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return prefix ? { [prefix]: value ?? null } : {};
  }
  return Object.entries(value as Record<string, unknown>).reduce<Record<string, unknown>>((acc, [key, entry]) => {
    const nextPrefix = prefix ? `${prefix}.${key}` : key;
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      Object.assign(acc, flattenPermissions(entry, nextPrefix));
    } else {
      acc[nextPrefix] = entry ?? null;
    }
    return acc;
  }, {});
}

function permissionDiff(before: unknown, after: unknown) {
  const beforeFlat = flattenPermissions(before);
  const afterFlat = flattenPermissions(after);
  const keys = Array.from(new Set([...Object.keys(beforeFlat), ...Object.keys(afterFlat)])).sort();
  return keys.reduce<Record<string, { before: unknown; after: unknown }>>((acc, key) => {
    if (JSON.stringify(beforeFlat[key] ?? null) !== JSON.stringify(afterFlat[key] ?? null)) {
      acc[key] = { before: beforeFlat[key] ?? null, after: afterFlat[key] ?? null };
    }
    return acc;
  }, {});
}

function applyCommercialPermissionFallbacks(permissions: PermissionSet) {
  const legacyCanViewSheets = permissions.dashboard?.technicalSheets === true;
  const legacyCanSimulate = permissions.pricing?.simulate === true;

  permissions.commercial.technicalSheets.view ||= legacyCanViewSheets;
  permissions.commercial.technicalSheets.export ||= legacyCanViewSheets || legacyCanSimulate;
}

function DuplicateProfileModal({
  profileToDuplicate,
  onClose,
  onConfirm,
  error,
  saving,
}: {
  profileToDuplicate: Profile | null;
  onClose: () => void;
  onConfirm: (newName: string) => void;
  error: string | null;
  saving: boolean;
}) {
  const [newName, setNewName] = useState('');

  useEffect(() => {
    if (profileToDuplicate) {
      setNewName(`${profileToDuplicate.name} (cópia)`);
    }
  }, [profileToDuplicate]);

  if (!profileToDuplicate) return null;

  return (
    <Dialog open={true} onOpenChange={onClose}>
      <DialogContent flush className="overflow-hidden border-ds-border bg-ds-surface p-0 sm:max-w-[560px]" overlayClassName="bg-black/55 backdrop-blur-[2px]">
        <DialogHeader className="border-b border-ds-divider px-5 py-5 pr-14 text-left sm:px-6">
          <p className="text-[10.5px] font-black uppercase tracking-[.12em] text-ds-accent-kicker">Perfil de acesso</p>
          <DialogTitle className="mt-1.5 text-xl font-black text-ds-ink">Duplicar perfil</DialogTitle>
          <DialogDescription className="mt-1.5 text-xs font-medium leading-5 text-ds-ink-muted">
            Insira um nome para o novo perfil que terá as mesmas permissões.
          </DialogDescription>
        </DialogHeader>
        <div className="bg-ds-page px-5 py-5 sm:px-6">
          <p className="mb-3 rounded-ds-md border border-ds-border bg-ds-surface px-3 py-2 text-xs font-semibold text-ds-ink-muted">Origem: <span className="font-black text-ds-ink">{profileToDuplicate.name}</span></p>
          <Input
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nome do novo perfil"
          />
          {error ? <p role="alert" className="mt-2 text-xs text-ds-danger">{error}</p> : null}
        </div>
        <DialogFooter className="flex-row justify-end gap-2 border-t border-ds-divider px-5 py-4 sm:space-x-0 sm:px-6">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button onClick={() => onConfirm(newName)} disabled={!newName.trim() || saving} loading={saving}>
            Criar cópia
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ProfileManagementModal({ open, onOpenChange, canEdit, initialAction = 'manage', initialProfile = null }: ProfileManagementModalProps) {
  const { profiles, addProfile, updateProfile, deleteProfile, adminProfileId } = useProfiles();
  const { firebaseUser } = useAuth();
  const [editingProfile, setEditingProfile] = useState<Profile | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [profileToDelete, setProfileToDelete] = useState<Profile | null>(null);
  const [profileToDuplicate, setProfileToDuplicate] = useState<Profile | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const form = useForm<ProfileFormValues>({
    resolver: zodResolver(profileSchema),
    defaultValues: {
      name: '',
      permissions: defaultGuestPermissions
    },
  });

  useEffect(() => {
    if (open) {
      setShowForm(false);
      setEditingProfile(null);
      setActionError(null);
      if (!canEdit) return;
      if (initialAction === 'create') handleAddNew();
      if (initialAction === 'edit' && initialProfile) handleEdit(initialProfile);
      if (initialAction === 'duplicate' && initialProfile) setProfileToDuplicate(initialProfile);
    }
  // The opening action is captured once; profile updates from the listener must not reset a form in progress.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const handleAddNew = () => {
    setActionError(null);
    setEditingProfile(null);
    form.reset({ name: '', permissions: defaultGuestPermissions });
    setShowForm(true);
  };

  const handleEdit = (profile: Profile) => {
    setActionError(null);
    setEditingProfile(profile);
    
    const mergeRecursive = (target: Record<string, any>, source: Record<string, any>) => {
      if (!source || typeof source !== 'object' || Array.isArray(source)) return;
      if (!target || typeof target !== 'object' || Array.isArray(target)) return;

      Object.keys(source).forEach(key => {
        const sourceValue = source[key];
        const targetValue = target[key];

        if (
          sourceValue !== null &&
          sourceValue !== undefined &&
          typeof sourceValue === 'object' &&
          !Array.isArray(sourceValue) &&
          targetValue !== null &&
          targetValue !== undefined &&
          typeof targetValue === 'object' &&
          !Array.isArray(targetValue)
        ) {
          mergeRecursive(targetValue, sourceValue);
        } else if (sourceValue !== undefined && sourceValue !== null) {
          target[key] = sourceValue;
        }
      });
    };
    
    const initialPermissions = JSON.parse(JSON.stringify(defaultGuestPermissions));
    mergeRecursive(initialPermissions, profile.permissions || {});
    applyCommercialPermissionFallbacks(initialPermissions);
    applyLegacyFormalizationFallbacks(initialPermissions, profile.permissions);

    form.reset({
      name: profile.name,
      permissions: initialPermissions,
    });
    setShowForm(true);
  };
  
  const handleDeleteClick = (profile: Profile) => {
    setProfileToDelete(profile);
  };

  const handleDeleteConfirm = async () => {
    if (profileToDelete) {
      try {
        await deleteProfile(profileToDelete.id);
        await logProfileAudit(firebaseUser, 'profile_deleted', profileToDelete, {
          name: profileToDelete.name,
          is_default_admin: profileToDelete.isDefaultAdmin === true,
        });
      } catch {
        setActionError('Não foi possível excluir o perfil. Tente novamente.');
      }
      setProfileToDelete(null);
    }
  };

  const handleDuplicateClick = (profile: Profile) => {
    setActionError(null);
    setProfileToDuplicate(profile);
  };

  const handleDuplicateConfirm = async (newName: string) => {
    if (!profileToDuplicate || saving) return;
    setSaving(true);
    setActionError(null);
    try {
      await addProfile({
        name: newName,
        permissions: profileToDuplicate.permissions,
      });
      await logProfileAudit(firebaseUser, 'profile_duplicated', profileToDuplicate, {
        source_profile_id: profileToDuplicate.id,
        source_profile_name: profileToDuplicate.name,
        new_name: newName,
      });
      setProfileToDuplicate(null);
      if (initialAction === 'duplicate') onOpenChange(false);
    } catch {
      setActionError('Não foi possível copiar o perfil. Confira suas permissões e tente novamente.');
    } finally {
      setSaving(false);
    }
  };

  const onSubmit = async (values: ProfileFormValues) => {
    if (saving) return;
    setSaving(true);
    setActionError(null);
    try {
      if (editingProfile) {
        const changes = permissionDiff(editingProfile.permissions, values.permissions);
        await updateProfile({ ...editingProfile, permissions: values.permissions, name: values.name });
        await logProfileAudit(firebaseUser, 'profile_updated', editingProfile, {
          before_name: editingProfile.name,
          after_name: values.name,
          changed_permissions: Object.keys(changes),
          permission_changes: changes,
        });
      } else {
        await addProfile(values);
        await logProfileAudit(firebaseUser, 'profile_created', { id: '', name: values.name }, {
          name: values.name,
          permission_count: Object.keys(flattenPermissions(values.permissions)).length,
        });
      }
      setShowForm(false);
      setEditingProfile(null);
      if (initialAction !== 'manage') onOpenChange(false);
    } catch {
      setActionError('Não foi possível salvar o perfil. Confira suas permissões e tente novamente.');
    } finally {
      setSaving(false);
    }
  };

  const renderPermissionSwitch = (
    name: FieldPath<ProfileFormValues>, 
    label: string, 
    description: string, 
    disabled: boolean = false, 
    indented: boolean = false
  ) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem className={`flex flex-row items-center justify-between gap-4 rounded-ds-md border border-ds-border bg-ds-input p-3.5 ${indented ? 'ml-4 border-l-2 border-l-ds-accent sm:ml-6' : ''}`}>
          <div className="space-y-0.5">
            <FormLabel>{label}</FormLabel>
            <FormDescription className="text-xs">{description}</FormDescription>
          </div>
          <FormControl>
            <Switch checked={!!field.value} onCheckedChange={field.onChange} disabled={disabled} />
          </FormControl>
        </FormItem>
      )}
    />
  );
  
   const renderModuleToggle = (
     name: FieldPath<ProfileFormValues>,
     label: string,
     description?: string
   ) => (
    <FormField
      control={form.control}
      name={name}
      render={({ field }) => (
        <FormItem className="flex flex-row items-center justify-between gap-4 rounded-ds-md border border-ds-border bg-ds-modal-soft p-4">
          <div className="space-y-0.5">
            <FormLabel className="text-base">{label}</FormLabel>
            {description && <FormDescription>{description}</FormDescription>}
          </div>
          <FormControl>
            <Switch checked={!!field.value} onCheckedChange={field.onChange} />
          </FormControl>
        </FormItem>
      )}
    />
  );

  const createSyncedSwitch = (
    primaryPath: FieldPath<ProfileFormValues>,
    secondaryPath: FieldPath<ProfileFormValues>,
    label: string,
    description: string,
    disabled: boolean = false,
    indented: boolean = false
  ) => {
    return (
      <FormField
        control={form.control}
        name={primaryPath}
        render={({ field }) => (
          <FormItem className={`flex flex-row items-center justify-between gap-4 rounded-ds-md border border-ds-border bg-ds-input p-3.5 ${indented ? 'ml-4 border-l-2 border-l-ds-accent sm:ml-6' : ''}`}>
            <div className="space-y-0.5">
              <FormLabel>{label}</FormLabel>
              <FormDescription className="text-xs">{description}</FormDescription>
            </div>
            <FormControl>
              <Switch
                checked={!!field.value}
                onCheckedChange={(checked) => {
                  field.onChange(checked);
                  form.setValue(secondaryPath, checked);
                }}
                disabled={disabled}
              />
            </FormControl>
          </FormItem>
        )}
      />
    );
  };

  const dashboardViewWatch = form.watch('permissions.dashboard.view' as any);
  const dashboardCollaboratorWatch = form.watch('permissions.dashboard.collaborator' as any);
  const stockViewWatch = form.watch('permissions.stock.view' as any);
  const uniformsViewWatch = form.watch('permissions.stock.uniforms.view' as any);
  const stockCountViewWatch = form.watch('permissions.stock.stockCount.view' as any);
  const analysisViewWatch = form.watch('permissions.stock.analysis.view' as any);
  const purchasingViewWatch = form.watch('permissions.stock.purchasing.view' as any);
  const returnsViewWatch = form.watch('permissions.stock.returns.view' as any);
  const repositionViewWatch = form.watch('permissions.reposition.view' as any);
  const registrationViewWatch = form.watch('permissions.registration.view' as any);
  const pricingViewWatch = form.watch('permissions.pricing.view' as any);
  const technicalSheetsViewWatch = form.watch('permissions.commercial.technicalSheets.view' as any);
  const tasksViewWatch = form.watch('permissions.tasks.view' as any);
  const goalsViewWatch = form.watch('permissions.goals.view' as any);
  const settingsViewWatch = form.watch('permissions.settings.view' as any);
  const signageViewWatch = form.watch('permissions.signage.view' as any);
  const formsViewAllWatch = form.watch('permissions.forms.global.view_all_projects' as any);
  const formsCreateProjectsWatch = form.watch('permissions.forms.global.create_projects' as any);
  const formsAccessWatch = !!formsViewAllWatch || !!formsCreateProjectsWatch;
  const financialViewWatch = form.watch('permissions.financial.view' as any);
  const financialCashFlowViewWatch = form.watch('permissions.financial.cashFlow.view' as any);
  const financialExpensesViewWatch = form.watch('permissions.financial.expenses.view' as any);
  const financialInboxViewWatch = form.watch('permissions.financial.inbox.view' as any);
  const financialAuditsViewWatch = form.watch('permissions.financial.audits.view' as any);
  const financialReconciliationViewWatch = form.watch('permissions.financial.reconciliation.view' as any);
  const financialCardStatementsViewWatch = form.watch('permissions.financial.cardStatements.view' as any);
  const financialPersonnelCostsViewWatch = form.watch('permissions.financial.personnelCosts.view' as any);
  const financialPaymentRequestsViewWatch = form.watch('permissions.financial.paymentRequests.view' as any);
  const financialCashClosuresViewWatch = form.watch('permissions.financial.cashClosures.view' as any);
  const financialMonthClosingsViewWatch = form.watch('permissions.financial.monthClosings.view' as any);
  const financialCashDepositsViewWatch = form.watch('permissions.financial.cashDeposits.view' as any);
  const financialSettingsViewWatch = form.watch('permissions.financial.settings.view' as any);
  const dpViewWatch = form.watch('permissions.dp.view' as any);
  const appScheduleViewWatch = form.watch('permissions.app.schedule.view' as any);
  const dpSchedulesViewWatch = form.watch('permissions.dp.schedules.view' as any);
  const dpSchedulesEditWatch = form.watch('permissions.dp.schedules.edit' as any);
  const dpVacationViewWatch = form.watch('permissions.dp.vacation.viewAll' as any);
  const dpRequestsViewWatch = form.watch('permissions.dp.requests.view' as any);
  const dpPayrollViewWatch = form.watch('permissions.dp.payroll.view' as any);
  const dpCollaboratorsViewWatch = form.watch('permissions.dp.collaborators.view' as any);
  const dpCollaboratorsOwnOnlyWatch = form.watch('permissions.dp.collaborators.ownProfileOnly' as any);
  // Every profile carries two lists: what it may do in the web system and what it may do in the Android app.
  const [permissionScope, setPermissionScope] = useState<'system' | 'app'>('system');
  const appLocalPurchaseWatch = form.watch('permissions.app.localPurchase.register' as any);
  const purchasingModuleViewWatch = form.watch('permissions.purchasing.view' as any);
  const formalizationViewWatch = form.watch('permissions.hr.formalization.view' as any);
  const formalizationCompanyDocumentsViewWatch = form.watch('permissions.hr.formalization.companyDocuments.view' as any);
  const formalizationTemplatesViewWatch = form.watch('permissions.hr.formalization.templates.view' as any);
  const formalizationTemplatesManageWatch = form.watch('permissions.hr.formalization.templates.manage' as any);

  useEffect(() => {
    if (!dpSchedulesEditWatch) {
      form.setValue('permissions.dp.schedules.publish' as any, false);
    }
  }, [dpSchedulesEditWatch, form]);

  useEffect(() => {
    if (!dpCollaboratorsViewWatch) {
      form.setValue('permissions.dp.collaborators.ownProfileOnly' as any, false);
      return;
    }
    if (!dpCollaboratorsOwnOnlyWatch) return;
    form.setValue('permissions.dp.collaborators.add' as any, false);
    form.setValue('permissions.dp.collaborators.edit' as any, false);
    form.setValue('permissions.dp.collaborators.syncProfile' as any, false);
    form.setValue('permissions.dp.collaborators.terminate' as any, false);
  }, [dpCollaboratorsOwnOnlyWatch, dpCollaboratorsViewWatch, form]);

  useEffect(() => {
    const paths = [
      'onboarding.manage', 'aso.view', 'aso.manage', 'accountant.view', 'accountant.manage',
      'documents.view', 'documents.generate', 'documents.review', 'companyDocuments.view',
      'companyDocuments.manage', 'templates.view', 'templates.manage', 'templates.publish',
      'signatures.view', 'signatures.send', 'consents.view', 'consents.manage', 'sensitiveData.view',
    ];
    if (!formalizationViewWatch) {
      paths.forEach((path) => form.setValue(`permissions.hr.formalization.${path}` as any, false));
      return;
    }
    [
      'onboarding.manage', 'aso.view', 'aso.manage', 'accountant.view', 'accountant.manage',
      'documents.view', 'documents.generate', 'documents.review', 'signatures.view',
      'signatures.send', 'consents.view', 'sensitiveData.view',
    ].forEach((path) => form.setValue(`permissions.hr.formalization.${path}` as any, true));
    if (form.getValues('permissions.hr.formalization.companyDocuments.manage' as any)) form.setValue('permissions.hr.formalization.companyDocuments.view' as any, true);
    if (form.getValues('permissions.hr.formalization.templates.publish' as any)) form.setValue('permissions.hr.formalization.templates.manage' as any, true);
    if (form.getValues('permissions.hr.formalization.templates.manage' as any)) form.setValue('permissions.hr.formalization.templates.view' as any, true);
    if (form.getValues('permissions.hr.formalization.signatures.send' as any)) form.setValue('permissions.hr.formalization.signatures.view' as any, true);
    if (form.getValues('permissions.hr.formalization.consents.manage' as any)) form.setValue('permissions.hr.formalization.consents.view' as any, true);
  }, [formalizationViewWatch, form]);

  return (
    <>
      <Dialog open={open && initialAction !== 'duplicate'} onOpenChange={onOpenChange}>
        <DialogContent flush className="flex h-[92vh] max-h-[92vh] flex-col overflow-hidden border-ds-border bg-ds-surface p-0 sm:max-w-[min(1120px,calc(100vw-2rem))]" overlayClassName="bg-black/55 backdrop-blur-[2px]">
          <DialogHeader className="shrink-0 border-b border-ds-divider bg-ds-surface px-5 py-5 pr-14 text-left sm:px-6">
            <p className="text-[10.5px] font-black uppercase tracking-[.12em] text-ds-accent-kicker">Perfil de acesso</p>
            <DialogTitle className="mt-1.5 text-xl font-black tracking-[-.02em] text-ds-ink">{initialAction === 'create' ? 'Novo perfil' : initialAction === 'edit' ? `Editar perfil · ${initialProfile?.name ?? ''}` : 'Gerenciar perfis'}</DialogTitle>
            <DialogDescription className="mt-1.5 max-w-3xl text-xs font-medium leading-5 text-ds-ink-muted">Defina, em linguagem operacional, o que este perfil pode consultar e executar no Coala One e no Coala Go.</DialogDescription>
          </DialogHeader>
          
          <div className="min-h-0 flex-1 overflow-hidden bg-ds-page">
          {showForm ? (
            <Form {...form}>
              <form onSubmit={form.handleSubmit(onSubmit)} className="flex h-full min-h-0 flex-col">
                <div className="min-h-0 flex-1 overflow-hidden px-4 pt-4 sm:px-6 sm:pt-5">
                    <ScrollArea className="h-full pr-3">
                        <div className="mx-auto max-w-[980px] space-y-4 pb-5">
                          <section className="rounded-ds-btn-lg border border-ds-border bg-ds-surface p-4">
                            <FormField
                            control={form.control}
                            name="name"
                            render={({ field }) => (
                                <FormItem>
                                <FormLabel className="text-xs font-bold text-ds-ink-2">Nome do perfil</FormLabel>
                                <FormControl><Input placeholder="Ex.: Operador de quiosque" {...field} /></FormControl>
                                <FormMessage />
                                </FormItem>
                            )}
                            />
                            <div className="mt-4">
                              <Segmented
                              aria-label="Lista de permissões"
                              value={permissionScope}
                              onChange={setPermissionScope}
                              options={[{ value: 'system', label: 'Coala One · Sistema' }, { value: 'app', label: 'Coala Go · APP' }]}
                              />
                            </div>
                          </section>
                            {/* As duas listas ficam montadas para preservar alterações ao trocar de aba. */}
                            <div className={permissionScope === 'app' ? 'space-y-3' : 'hidden'}>
                              <p className="rounded-ds-md border border-ds-border bg-ds-surface px-4 py-3 text-sm leading-6 text-ds-ink-muted">
                                As permissões do aplicativo Android são independentes das permissões do sistema. Liberar uma função no Coala One não a libera automaticamente no Coala Go.
                              </p>
                              <Accordion
                                type="multiple"
                                defaultValue={['app-local-purchase']}
                                className="w-full rounded-ds-btn-lg border border-ds-border bg-ds-surface px-4"
                              >
                                <AccordionItem value="app-notifications">
                                  <AccordionTrigger className="flex items-center justify-between border-b py-4 text-lg font-semibold">
                                    Notificações
                                  </AccordionTrigger>
                                  <AccordionContent className="space-y-2 p-1 pt-4">
                                    {renderPermissionSwitch("permissions.notifications.pepperPending" as any, "Pendências da Caixa de cobranças", "Avisa quem pode responder à Pepper nas próprias unidades. A permissão para resolver a pendência é conferida separadamente.")}
                                  </AccordionContent>
                                </AccordionItem>
                                <AccordionItem value="app-local-purchase">
                                  <AccordionTrigger className="flex items-center justify-between border-b py-4 text-lg font-semibold">
                                    <div className="flex items-center"><ShoppingCart className="mr-2 h-5 w-5" /> Compra local</div>
                                  </AccordionTrigger>
                                  <AccordionContent className="space-y-2 p-1 pt-4">
                                    {renderPermissionSwitch("permissions.app.localPurchase.register" as any, "Registrar compra local", "Permite fotografar a nota e o comprovante, revisar e registrar uma compra recebida na unidade, e vinculá-la à sangria do caixa.")}
                                    {renderPermissionSwitch("permissions.app.localPurchase.stockEntry" as any, "Dar entrada em estoque", "Permite que a compra registrada dê entrada no estoque da própria unidade. Sem ela, a IA ainda classifica os itens, mas não vincula produto nem movimenta estoque.", !appLocalPurchaseWatch, true)}
                                  </AccordionContent>
                                </AccordionItem>

                                <AccordionItem value="app-stock">
                                  <AccordionTrigger className="flex items-center justify-between border-b py-4 text-lg font-semibold">
                                    <div className="flex items-center"><ClipboardCheck className="mr-2 h-5 w-5" /> Estoque</div>
                                  </AccordionTrigger>
                                  <AccordionContent className="space-y-2 p-1 pt-4">
                                    {renderPermissionSwitch("permissions.app.stockCount.perform" as any, "Contar estoque", "Permite iniciar, salvar e concluir a contagem de estoque das unidades do usuário pelo aplicativo.")}
                                    {renderPermissionSwitch("permissions.app.pepperReviews.respond" as any, "Resolver pendências da Caixa", "Libera o formulário de resposta no Coala Go para quem tem as permissões financeiras da Caixa.")}
                                    {renderPermissionSwitch("permissions.app.reposition.receive" as any, "Recebimento", "Permite conferir e registrar o recebimento das reposições enviadas para as unidades do usuário. As demais etapas da reposição continuam só no sistema.")}
                                  </AccordionContent>
                                </AccordionItem>

                                <AccordionItem value="app-goals">
                                  <AccordionTrigger className="flex items-center justify-between border-b py-4 text-lg font-semibold">
                                    <div className="flex items-center"><Target className="mr-2 h-5 w-5" /> Metas</div>
                                  </AccordionTrigger>
                                  <AccordionContent className="space-y-2 p-1 pt-4">
                                    {renderPermissionSwitch("permissions.app.goals.view" as any, "Ver metas", "Permite ver as metas em andamento das unidades do usuário, o resultado de cada colega da unidade e a previsão de prêmio por pessoa.")}
                                  </AccordionContent>
                                </AccordionItem>

                                <AccordionItem value="app-schedule">
                                  <AccordionTrigger className="flex items-center justify-between border-b py-4 text-lg font-semibold">
                                    <div className="flex items-center"><CalendarDays className="mr-2 h-5 w-5" /> Escala</div>
                                  </AccordionTrigger>
                                  <AccordionContent className="space-y-2 p-1 pt-4">
                                    {renderPermissionSwitch("permissions.app.schedule.view" as any, "Ver escala", "Permite consultar a escala publicada das unidades em que a pessoa está lotada, com os turnos de todos da equipe.")}
                                    {renderPermissionSwitch("permissions.app.schedule.viewAllUnits" as any, "Ver escala de todas as unidades", "Para gestores: mostra também a escala publicada das outras unidades do acesso da pessoa, mesmo sem ela estar escalada nelas.", !appScheduleViewWatch, true)}
                                  </AccordionContent>
                                </AccordionItem>

                                <AccordionItem value="app-requests">
                                  <AccordionTrigger className="flex items-center justify-between border-b py-4 text-lg font-semibold">
                                    <div className="flex items-center"><Inbox className="mr-2 h-5 w-5" /> Solicitações</div>
                                  </AccordionTrigger>
                                  <AccordionContent className="space-y-2 p-1 pt-4">
                                    {renderPermissionSwitch("permissions.app.requests.create" as any, "Solicitações", "Mostra Solicitações no app: pedir ausência (com atestado) e vale-transporte. Também exige a permissão de colaborador do sistema.")}
                                  </AccordionContent>
                                </AccordionItem>

                                <AccordionItem value="app-signage">
                                  <AccordionTrigger className="flex items-center justify-between border-b py-4 text-lg font-semibold">
                                    <div className="flex items-center"><MonitorPlay className="mr-2 h-5 w-5" /> Coala Signage</div>
                                  </AccordionTrigger>
                                  <AccordionContent className="space-y-2 p-1 pt-4">
                                    {renderPermissionSwitch("permissions.app.signage.manage" as any, "Adicionar telas", "Permite cadastrar telas do Coala Signage nas unidades do usuário, lendo com o celular o QR code que o monitor mostra. As mídias continuam sendo montadas no sistema.")}
                                  </AccordionContent>
                                </AccordionItem>
                              </Accordion>
                            </div>
                            <div className={permissionScope === 'system' ? '' : 'hidden'}>
                            <Accordion
                              type="multiple"
                              defaultValue={['dashboard']}
                              className="w-full rounded-ds-btn-lg border border-ds-border bg-ds-surface px-4"
                            >
                            
                            {/* ── DASHBOARD ── */}
                            <AccordionItem value="dashboard">
                                <AccordionTrigger className="text-lg font-semibold flex items-center justify-between py-4 border-b"><div className="flex items-center"><LayoutDashboard className="mr-2 h-5 w-5" /> Dashboard</div></AccordionTrigger>
                                <AccordionContent className="space-y-2 pt-4 p-1">
                                    {renderModuleToggle("permissions.dashboard.view" as any, "Acessar painéis principais", "Permite abrir a página inicial e os painéis departamentais.")}
                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                        <FormField control={form.control} name="permissions.dashboard.operational" render={({ field }) => ( <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3"><div className="space-y-0.5"><FormLabel>Painel de Operações</FormLabel></div><FormControl><Switch checked={!!field.value} onCheckedChange={field.onChange} disabled={!dashboardViewWatch} /></FormControl></FormItem> )} />
                                        <FormField control={form.control} name="permissions.dashboard.audit" render={({ field }) => ( <FormItem className="flex flex-row items-center justify-between rounded-lg border p-3"><div className="space-y-0.5"><FormLabel>Indicadores de Auditoria</FormLabel></div><FormControl><Switch checked={!!field.value} onCheckedChange={field.onChange} disabled={!dashboardViewWatch} /></FormControl></FormItem> )} />
                                    </div>
                                    {renderModuleToggle("permissions.dashboard.collaborator" as any, "Painel do Colaborador", "Permite acessar o Painel do Colaborador e as rotinas pessoais liberadas para o perfil.")}
                                    {renderPermissionSwitch(
                                      "permissions.app.timeRecording.mark" as any,
                                      "Registro de ponto",
                                      "Exibe o Registro de ponto no Painel do Colaborador e permite bater ponto com a hora oficial, consultar e compartilhar comprovantes e pedir ajustes. A marcação só é liberada para vínculo CLT ou de aprendiz elegível no dia.",
                                      !dashboardCollaboratorWatch,
                                      true,
                                    )}
                                </AccordionContent>
                            </AccordionItem>

                            {/* ── GESTÃO DE ESTOQUE ── */}
                            <AccordionItem value="stock">
                                <AccordionTrigger className="text-lg font-semibold flex items-center justify-between py-4 border-b"><div className="flex items-center"><ClipboardCheck className="mr-2 h-5 w-5" /> Gestão de Estoque</div></AccordionTrigger>
                                <AccordionContent className="space-y-4 p-1 pt-4">
                                    {renderModuleToggle("permissions.stock.view" as any, "Visualizar Módulo de Estoque", "Permissão geral para acessar a seção.")}
                                    
                                    {/* Controle de Estoque */}
                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                        <h4 className="font-semibold text-md mb-2">Controle de Estoque</h4>
                                        {renderPermissionSwitch("permissions.stock.inventoryControl.view" as any, "Visualizar Controle de Estoque", "Permite ver a tela principal de controle de estoque.", !stockViewWatch)}
                                        <div className="pl-6 space-y-2">
                                            {renderPermissionSwitch("permissions.stock.inventoryControl.addLot" as any, "Adicionar Lotes", "Permite adicionar novos lotes de produtos ao estoque.", !stockViewWatch, true)}
                                            {renderPermissionSwitch("permissions.stock.inventoryControl.editLot" as any, "Editar Lotes", "Permite editar informações de lotes existentes.", !stockViewWatch, true)}
                                            {renderPermissionSwitch("permissions.stock.inventoryControl.writeDown" as any, "Dar Baixa em Lotes", "Permite registrar saídas por consumo ou descarte.", !stockViewWatch, true)}
                                            {renderPermissionSwitch("permissions.stock.inventoryControl.transfer" as any, "Transferir Lotes", "Permite mover estoque entre quiosques.", !stockViewWatch, true)}
                                            {renderPermissionSwitch("permissions.stock.inventoryControl.viewHistory" as any, "Ver Histórico de Lotes", "Permite ver o histórico de movimentações de um lote.", !stockViewWatch, true)}
                                        </div>
                                    </div>

                                    {/* Contagem de Estoque */}
                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                        <h4 className="font-semibold text-md mb-2">Contagem de estoque</h4>
                                        {createSyncedSwitch("permissions.stock.stockCount.view" as any, "permissions.stock.audit.view" as any, "Visualizar Histórico", "Permite ver as sessões salvas.", !stockViewWatch)}
                                        <div className="pl-6 space-y-2">
                                            {createSyncedSwitch("permissions.stock.stockCount.perform" as any, "permissions.stock.audit.start" as any, "Realizar contagem", "Permite iniciar uma nova sessão de contagem.", !stockCountViewWatch, true)}
                                            {createSyncedSwitch("permissions.stock.stockCount.approve" as any, "permissions.stock.audit.approve" as any, "Concluir contagem", "Permite aprovar divergências, ajustando o estoque.", !stockCountViewWatch, true)}
                                            {renderPermissionSwitch("permissions.stock.stockCount.requestItem" as any, "Solicitar adição de insumo", "Permite solicitar a inclusão de um insumo não listado na contagem.", !stockCountViewWatch, true)}
                                        </div>
                                    </div>

                                    {/* Solicitações de Adição */}
                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                        <h4 className="font-semibold text-md mb-2">Solicitações de Adição de Insumo</h4>
                                        {renderPermissionSwitch("permissions.itemRequests.add" as any, "Criar Solicitações", "Permite abrir solicitações de adição de insumo.", !stockViewWatch)}
                                        {renderPermissionSwitch("permissions.itemRequests.approve" as any, "Aprovar Solicitações", "Permite aprovar ou rejeitar solicitações de adição de insumo.", !stockViewWatch, true)}
                                    </div>

                                    {/* Análise de Estoque */}
                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                        <h4 className="font-semibold text-md mb-2">Análise de Estoque</h4>
                                        {renderPermissionSwitch("permissions.stock.analysis.view" as any, "Visualizar Análises de Estoque", "Permite ver a tela de análises.", !stockViewWatch)}
                                         <div className="pl-6 space-y-2">
                                            {renderPermissionSwitch("permissions.stock.analysis.restock" as any, "Analisar Reposição", "Permite ver a tela de análise de reposição.", !analysisViewWatch, true)}
                                            {renderPermissionSwitch("permissions.stock.analysis.consumption" as any, "Analisar Consumo", "Permite ver a tela de consumo médio.", !analysisViewWatch, true)}
                                            {renderPermissionSwitch("permissions.stock.analysis.projection" as any, "Analisar Projeção", "Permite ver projeções futuras.", !analysisViewWatch, true)}
                                            {renderPermissionSwitch("permissions.stock.analysis.valuation" as any, "Analisar Avaliação Financeira", "Permite ver o valor financeiro do estoque.", !analysisViewWatch, true)}
                                         </div>
                                    </div>

                                    {/* Compras */}
                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                        <h4 className="font-semibold text-md mb-2">Compras legadas e histórico de preços</h4>
                                        {renderPermissionSwitch("permissions.stock.purchasing.view" as any, "Visualizar Compras no Estoque", "Permite ver a experiência legada de compras dentro do estoque.", !stockViewWatch)}
                                         <div className="pl-6 space-y-2">
                                            {renderPermissionSwitch("permissions.stock.purchasing.suggest" as any, "Criar Sessões e Cotações", "Permite criar sessões de compra e adicionar cotações.", !purchasingViewWatch, true)}
                                            {renderPermissionSwitch("permissions.stock.purchasing.approve" as any, "Efetivar Preços", "Permite confirmar um preço, atualizando o custo do insumo.", !purchasingViewWatch, true)}
                                            {renderPermissionSwitch("permissions.stock.purchasing.deleteHistory" as any, "Excluir Histórico de Preços", "Permite apagar registros de preços efetivados.", !purchasingViewWatch, true)}
                                         </div>
                                    </div>

                                    {/* Avarias */}
                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                        <h4 className="font-semibold text-md mb-2">Avarias</h4>
                                        {renderPermissionSwitch("permissions.stock.returns.view" as any, "Visualizar Módulo de Avarias", "Permite ver a tela de avarias.", !stockViewWatch)}
                                         <div className="pl-6 space-y-2">
                                            {renderPermissionSwitch("permissions.stock.returns.add" as any, "Abrir Chamados", "Permite criar novos chamados de avaria/devolução.", !returnsViewWatch, true)}
                                            {renderPermissionSwitch("permissions.stock.returns.updateStatus" as any, "Atualizar Status de Chamados", "Permite avançar o status de um chamado.", !returnsViewWatch, true)}
                                            {renderPermissionSwitch("permissions.stock.returns.delete" as any, "Excluir Chamados", "Permite apagar chamados de avaria.", !returnsViewWatch, true)}
                                         </div>
                                    </div>

                                    {/* Conversões */}
                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                        <h4 className="font-semibold text-md mb-2">Conversões</h4>
                                        {renderPermissionSwitch("permissions.stock.conversions.view" as any, "Visualizar Conversor de Medidas", "Permite acessar a ferramenta de conversão.", !stockViewWatch)}
                                    </div>
                                    
                                    {/* Reposição */}
                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                        <h4 className="font-semibold text-md mb-2">Reposição</h4>
                                        {renderPermissionSwitch("permissions.reposition.view" as any, "Visualizar Reposição", "Permite acessar a tela de solicitações e atividades de reposição.", !stockViewWatch)}
                                        <div className="pl-6 space-y-2">
                                            {renderPermissionSwitch("permissions.reposition.prepareDispatch" as any, "Preparar e despachar", "Permite revisar solicitações, criar separação e confirmar despacho.", !repositionViewWatch, true)}
                                            {renderPermissionSwitch("permissions.reposition.receive" as any, "Receber na unidade", "Permite auditar o recebimento das reposições destinadas às unidades vinculadas ao usuário.", !repositionViewWatch, true)}
                                            {renderPermissionSwitch("permissions.reposition.finalize" as any, "Efetivar movimentação", "Permite finalizar a reposição e aplicar a movimentação no estoque.", !repositionViewWatch, true)}
                                            {renderPermissionSwitch("permissions.reposition.cancel" as any, "Cancelar Atividade", "Permite cancelar uma atividade de reposição em andamento.", !repositionViewWatch, true)}
                                        </div>
                                    </div>

                                </AccordionContent>
                            </AccordionItem>

                            <AccordionItem value="assets">
                                <AccordionTrigger className="text-lg font-semibold flex items-center justify-between py-4 border-b"><div className="flex items-center"><Warehouse className="mr-2 h-5 w-5" /> Patrimônio</div></AccordionTrigger>
                                <AccordionContent className="space-y-4 p-1 pt-4">
                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                      {renderPermissionSwitch("permissions.assets.view" as any, "Visualizar Patrimônio", "Permite acessar máquinas e equipamentos patrimoniais.", false)}
                                      <div className="pl-6 space-y-2">
                                        {renderPermissionSwitch("permissions.assets.create" as any, "Cadastrar Patrimônio", "Permite cadastrar bens patrimoniais manualmente.", false, true)}
                                        {renderPermissionSwitch("permissions.assets.edit" as any, "Editar Patrimônio", "Permite editar dados e status de bens patrimoniais.", false, true)}
                                        {renderPermissionSwitch("permissions.assets.transfer" as any, "Transferir Patrimônio", "Permite transferir bens entre unidades.", false, true)}
                                        {renderPermissionSwitch("permissions.assets.retire" as any, "Baixar Patrimônio", "Permite marcar bens como baixados.", false, true)}
                                        {renderPermissionSwitch("permissions.assets.printLabels" as any, "Imprimir Etiquetas", "Permite gerar e reimprimir QR Code patrimonial.", false, true)}
                                        {renderPermissionSwitch("permissions.assets.viewHistory" as any, "Ver Histórico", "Permite consultar histórico de movimentações patrimoniais.", false, true)}
                                      </div>
                                    </div>
                                </AccordionContent>
                            </AccordionItem>

                            {/* ── COMERCIAL ── */}
                            <AccordionItem value="commercial">
                                <AccordionTrigger className="text-lg font-semibold flex items-center justify-between py-4 border-b"><div className="flex items-center"><TrendingUp className="mr-2 h-5 w-5" /> Comercial</div></AccordionTrigger>
                                <AccordionContent className="space-y-4 p-1 pt-4">
                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                      <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><FileText className="h-4 w-4" /> Ficha Técnica</h4>
                                      {renderPermissionSwitch("permissions.commercial.technicalSheets.view" as any, "Visualizar fichas técnicas", "Permite consultar fichas técnicas e instruções de montagem.", false)}
                                      <div className="pl-6 space-y-2">
                                        {renderPermissionSwitch("permissions.commercial.technicalSheets.create" as any, "Criar ficha técnica", "Permite criar novas fichas técnicas.", !technicalSheetsViewWatch, true)}
                                        {renderPermissionSwitch("permissions.commercial.technicalSheets.edit" as any, "Editar ficha técnica", "Permite alterar montagem, imagem, ingredientes e dados operacionais da ficha.", !technicalSheetsViewWatch, true)}
                                        {renderPermissionSwitch("permissions.commercial.technicalSheets.delete" as any, "Excluir ficha técnica", "Permite excluir mercadorias/fichas técnicas.", !technicalSheetsViewWatch, true)}
                                        {renderPermissionSwitch("permissions.commercial.technicalSheets.export" as any, "Exportar ficha técnica", "Permite baixar PDF e exportações da ficha técnica.", !technicalSheetsViewWatch, true)}
                                      </div>
                                    </div>

                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                      <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><DollarSign className="h-4 w-4" /> Ficha de Custo e Margem</h4>
                                      {renderModuleToggle("permissions.pricing.view" as any, "Acessar ficha de custo e margem", "Permite abrir composições, CMV, margem e preço de venda.")}
                                      <div className="pl-6 space-y-2">
                                        {renderPermissionSwitch("permissions.pricing.simulate" as any, "Criar/editar composição de custo", "Permite criar e editar composição, CMV e simulações de preço.", !pricingViewWatch, true)}
                                        {renderPermissionSwitch("permissions.pricing.manageParameters" as any, "Gerenciar parâmetros de margem/preço", "Permite editar parâmetros de precificação e faixas de margem.", !pricingViewWatch, true)}
                                      </div>
                                    </div>

                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                      <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><BarChart3 className="h-4 w-4" /> Estudo de Preço</h4>
                                      <div className="rounded-lg border bg-muted/30 p-3 text-sm text-muted-foreground">
                                        Usa a permissão de acesso à ficha de custo e margem para comparar preços de venda e concorrentes.
                                      </div>
                                    </div>

                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                      <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Target className="h-4 w-4" /> Metas</h4>
                                      {renderModuleToggle("permissions.goals.view" as any, "Visualizar metas", "Permite acompanhar metas por período, quiosque e colaborador.")}
                                      <div className="pl-6 space-y-2">
                                        {renderPermissionSwitch("permissions.goals.manage" as any, "Gerenciar metas", "Permite criar templates, instanciar períodos e encerrar metas.", !goalsViewWatch, true)}
                                      </div>
                                    </div>
                                </AccordionContent>
                            </AccordionItem>
                            
                            {/* ── CONFIGURAÇÕES ── */}
                            <AccordionItem value="settings">
                                <AccordionTrigger className="text-lg font-semibold flex items-center justify-between py-4 border-b"><div className="flex items-center"><Settings className="mr-2 h-5 w-5" /> Configurações</div></AccordionTrigger>
                                <AccordionContent className="space-y-4 p-1 pt-4">
                                    {renderModuleToggle("permissions.settings.view" as any, "Acessar Configurações", "Permite abrir a central de configurações por departamento.")}

                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                      <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Warehouse className="h-4 w-4" /> Operacional</h4>
                                      {renderPermissionSwitch("permissions.settings.manageKiosks" as any, "Gerenciar Unidades", "Permite criar, editar e excluir unidades operacionais.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.settings.managePublicBio" as any, "Gerenciar página da bio", "Permite editar e publicar os links exibidos na página pública do Instagram.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.registration.view" as any, "Acessar Cadastros Operacionais", "Permite abrir os cadastros de insumos, produtos base e pessoas/empresas dentro das configurações.", !settingsViewWatch)}
                                      {settingsViewWatch && registrationViewWatch && (
                                        <div className="ml-6 space-y-2 border-l-2 pl-4">
                                          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Permissões de cadastro</p>
                                          {renderPermissionSwitch("permissions.registration.items.add" as any, "Adicionar Insumos", "Permite cadastrar novos insumos (itens físicos).", false, true)}
                                          {renderPermissionSwitch("permissions.registration.items.edit" as any, "Editar Insumos", "Permite editar insumos existentes.", false, true)}
                                          {renderPermissionSwitch("permissions.registration.items.delete" as any, "Excluir Insumos", "Permite excluir insumos (ação perigosa).", false, true)}
                                          {renderPermissionSwitch("permissions.registration.baseProducts.add" as any, "Adicionar Produtos Base", "Permite criar novos produtos base.", false, true)}
                                          {renderPermissionSwitch("permissions.registration.baseProducts.edit" as any, "Editar Produtos Base", "Permite editar produtos base existentes.", false, true)}
                                          {renderPermissionSwitch("permissions.registration.baseProducts.delete" as any, "Excluir Produtos Base", "Permite excluir produtos base.", false, true)}
                                          {renderPermissionSwitch("permissions.registration.entities.add" as any, "Adicionar Pessoas/Empresas", "Permite cadastrar pessoas e empresas.", false, true)}
                                          {renderPermissionSwitch("permissions.registration.entities.edit" as any, "Editar Pessoas/Empresas", "Permite editar pessoas e empresas.", false, true)}
                                          {renderPermissionSwitch("permissions.registration.entities.delete" as any, "Excluir Pessoas/Empresas", "Permite excluir pessoas e empresas.", false, true)}
                                        </div>
                                      )}
                                      {renderPermissionSwitch("permissions.settings.manageLabels" as any, "Configurar Etiquetas de Estoque", "Permite alterar o tamanho padrão das etiquetas de lote.", !settingsViewWatch)}
                                    </div>

                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                      <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><TrendingUp className="h-4 w-4" /> Comercial</h4>
                                      {renderPermissionSwitch("permissions.purchasing.view" as any, "Configurar Compras", "Permite acessar classificações e parâmetros usados pelo módulo de compras.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.pricing.manageParameters" as any, "Gerenciar Parâmetros de Preço", "Permite editar parâmetros de precificação e margens.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.pricing.view" as any, "Consultar concorrentes", "Permite consultar concorrentes e mercadorias monitoradas. Alterações são restritas à administração.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.goals.manage" as any, "Gerenciar Configurações de Metas", "Permite criar templates e configurar períodos de metas.", !settingsViewWatch)}
                                    </div>

                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                      <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Users className="h-4 w-4" /> Pessoal</h4>
                                      {renderPermissionSwitch("permissions.settings.manageUsers" as any, "Gerenciar Usuários", "Permite criar, editar, desligar e excluir usuários.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.settings.manageProfiles" as any, "Gerenciar Perfis", "Permite criar, duplicar e editar perfis de permissão.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.settings.viewAiCosts" as any, "Visualizar custos de IA", "Permite consultar consumo e custos dos serviços de IA e infraestrutura.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.settings.viewSystemNotices" as any, "Ver avisos do sistema", "Permite abrir a central de avisos operacionais; cada aviso ainda exige a permissão do módulo que o resolve.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.dp.collaborators.edit" as any, "Gerenciar Cargos, Funções e Organograma", "Permite manter cadastros do DP usados em cargos, funções e estrutura organizacional.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.dp.collaborators.terminate" as any, "Gerenciar Acesso por Escala", "Permite acessar diagnósticos e auditorias ligados à política de acesso por escala.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.dp.settings.manageShifts" as any, "Gerenciar Turnos", "Permite criar e editar turnos reutilizáveis.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.dp.settings.manageTime" as any, "Gerenciar Tempo", "Permite configurar jornadas e políticas de hora extra.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.dp.settings.manageAbsences" as any, "Gerenciar Ausências", "Permite configurar tipos, regras e vigência de ausências.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.dp.settings.manageCalendars" as any, "Gerenciar Calendários", "Permite criar e editar calendários de trabalho e feriados.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.dp.settings.manageFieldVisibility" as any, "Configurar Visibilidade dos Campos", "Permite definir quem enxerga cada campo do perfil do colaborador, por campo ou por bloco.", !settingsViewWatch)}
                                    </div>

                                    <div className="pl-4 border-l-2 ml-2 space-y-2">
                                      <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Wallet className="h-4 w-4" /> Financeiro</h4>
                                      {renderPermissionSwitch("permissions.financial.settings.view" as any, "Acessar Configurações Financeiras", "Permite abrir cadastros contábeis, contas bancárias e regras de importação.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.financial.settings.manageAccountPlans" as any, "Gerenciar Plano de Contas", "Permite criar, editar e excluir planos de contas.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.financial.settings.manageResultCenters" as any, "Gerenciar Centros de Resultado", "Permite criar, editar e excluir centros de resultado.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.financial.settings.manageBankAccounts" as any, "Gerenciar Contas Bancárias", "Permite manter bancos, contas e métodos de pagamento.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.financial.settings.manageExpenseDescriptions" as any, "Gerenciar Descrições de Despesas", "Permite manter descrições reutilizáveis do financeiro.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.financial.settings.manageBudgets" as any, "Gerenciar Orçamentos", "Permite criar e revisar orçamentos mensais e regras automáticas.", !settingsViewWatch)}
                                      {renderPermissionSwitch("permissions.financial.settings.manageImportAliases" as any, "Gerenciar Aliases de Importação", "Permite manter regras automáticas de classificação de extratos.", !settingsViewWatch)}
                                    </div>
                                </AccordionContent>
                            </AccordionItem>

                            {/* ── TAREFAS ── */}
                            <AccordionItem value="tasks">
                                <AccordionTrigger className="text-lg font-semibold flex items-center justify-between py-4 border-b"><div className="flex items-center"><ListTodo className="mr-2 h-5 w-5" /> Tarefas</div></AccordionTrigger>
                                <AccordionContent className="space-y-2 pt-4 p-1">
                                    {renderModuleToggle("permissions.tasks.view" as any, "Visualizar Tarefas Gerais", "Permite acessar a área de tarefas gerais.")}
                                    {renderPermissionSwitch("permissions.tasks.manage" as any, "Gerenciar Tarefas", "Permite criar, atribuir, editar e excluir tarefas.", !tasksViewWatch)}
                                </AccordionContent>
                            </AccordionItem>

                            {/* ── FORMULÁRIOS ── */}
                            <AccordionItem value="forms">
                              <AccordionTrigger className="text-lg font-semibold flex items-center justify-between py-4 border-b">
                                <div className="flex items-center"><FileText className="mr-2 h-5 w-5" /> Formulários</div>
                              </AccordionTrigger>
                              <AccordionContent className="space-y-2 pt-4 p-1">
                                {renderPermissionSwitch("permissions.forms.global.view_all_projects" as any, "Visualizar Todos os Projetos", "Permite acessar o módulo de formulários e ver todos os projetos disponíveis.", false)}
                                {renderPermissionSwitch("permissions.forms.global.create_projects" as any, "Criar Projetos", "Permite criar e gerenciar projetos de formulários.", false)}
                                {renderPermissionSwitch("permissions.forms.global.manage_templates" as any, "Gerenciar Templates", "Permite criar e editar templates de formulários.", !formsAccessWatch)}
                                {renderPermissionSwitch("permissions.forms.global.view_analytics" as any, "Ver Análises", "Permite acessar indicadores e análises dos formulários.", !formsAccessWatch)}
                              </AccordionContent>
                            </AccordionItem>

                            {/* ── SIGNAGE ── */}
                            <AccordionItem value="signage">
                              <AccordionTrigger className="text-lg font-semibold flex items-center justify-between py-4 border-b">
                                <div className="flex items-center"><MonitorPlay className="mr-2 h-5 w-5" /> Signage</div>
                              </AccordionTrigger>
                              <AccordionContent className="space-y-2 pt-4 p-1">
                                {renderModuleToggle("permissions.signage.view" as any, "Visualizar Coala Signage", "Permite acessar o painel do signage e acompanhar o conteúdo publicado.")}
                                {renderPermissionSwitch("permissions.signage.manage" as any, "Gerenciar Coala Signage", "Permite criar slides, enviar mídia e publicar conteúdo por quiosque.", !signageViewWatch)}
                              </AccordionContent>
                            </AccordionItem>

                            {/* ── FINANCEIRO ── */}
                            <AccordionItem value="financial">
                              <AccordionTrigger className="text-lg font-semibold flex items-center justify-between py-4 border-b">
                                <div className="flex items-center"><DollarSign className="mr-2 h-5 w-5" /> Financeiro</div>
                              </AccordionTrigger>
                              <AccordionContent className="space-y-4 p-1 pt-4">
                                {renderModuleToggle("permissions.financial.view" as any, "Acessar módulo financeiro", "Permissão geral para acessar o dashboard financeiro, DRE, fluxo de caixa e despesas.")}
                                {renderPermissionSwitch("permissions.financial.dashboard" as any, "Visualizar painel financeiro", "Permite acessar o painel consolidado do módulo.", !financialViewWatch)}

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Wallet className="h-4 w-4" /> Fluxo de caixa</h4>
                                  {renderPermissionSwitch("permissions.financial.cashFlow.view" as any, "Visualizar fluxo de caixa", "Permite consultar contas, saldos e lançamentos financeiros.", !financialViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.financial.cashFlow.create" as any, "Criar lançamentos", "Permite registrar receitas, transferências e ajustes.", !financialCashFlowViewWatch, true)}
                                  </div>
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Wallet className="h-4 w-4" /> Fechamento do caixa</h4>
                                  {renderPermissionSwitch("permissions.financial.cashClosures.view" as any, "Abrir calendário e auditoria", "Permite abrir o calendário, consultar fechamentos diários e acessar a auditoria. Unidades e competências permanecem visíveis para perfis com acesso ao Financeiro.", !financialViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.financial.cashClosures.edit" as any, "Informar contagem do Caixa", "Permite registrar a quantidade física declarada pelo operador do caixa.", !financialCashClosuresViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.cashClosures.approve" as any, "Conferir e finalizar", "Permite abrir sessões, informar a conferência independente do Financeiro e finalizar operadores.", !financialCashClosuresViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.cashClosures.adjustExpected" as any, "Corrigir esperado do PDV", "Permite criar ou restaurar um ajuste manual justificado sem alterar a composição importada.", !financialCashClosuresViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.cashClosures.reopen" as any, "Reabrir fechamento", "Permite reabrir um fechamento já concluído para correção.", !financialCashClosuresViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.cashClosures.resync" as any, "Ressincronizar PDV", "Permite atualizar os valores registrados pelo PDV.", !financialCashClosuresViewWatch, true)}
                                  </div>
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Wallet className="h-4 w-4" /> Fechamento do mês</h4>
                                  {renderPermissionSwitch("permissions.financial.monthClosings.view" as any, "Ver fechamento do mês", "Permite abrir o fechamento financeiro mensal da empresa e conferir o que falta em cada fluxo. Os itens de despesa só aparecem para quem também visualiza despesas.", !financialViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.financial.monthClosings.close" as any, "Fechar o mês", "Permite fechar a competência quando todos os fluxos estiverem conferidos. Ainda não disponível nesta versão.", !financialMonthClosingsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.monthClosings.reopen" as any, "Reabrir o mês", "Permite reabrir uma competência fechada, com motivo. Ainda não disponível nesta versão.", !financialMonthClosingsViewWatch, true)}
                                  </div>
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Wallet className="h-4 w-4" /> Depósitos</h4>
                                  {renderPermissionSwitch("permissions.financial.cashDeposits.view" as any, "Visualizar depósitos", "Permite acompanhar lotes, boletos e liquidações de dinheiro.", !financialViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.financial.cashDeposits.issue" as any, "Preparar e emitir", "Permite informar denominações, preparar malotes e emitir cobranças bancárias da sessão.", !financialCashDepositsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.cashDeposits.cancel" as any, "Cancelar boleto", "Permite cancelar uma cobrança bancária ainda elegível.", !financialCashDepositsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.cashDeposits.adjust" as any, "Ajustar lotes", "Permite alocar ajustes e dividir lotes quando necessário.", !financialCashDepositsViewWatch, true)}
                                  </div>
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Receipt className="h-4 w-4" /> Despesas</h4>
                                  {renderPermissionSwitch("permissions.financial.expenses.view" as any, "Visualizar despesas", "Permite acessar despesas, contas a pagar e histórico.", !financialViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.financial.expenses.create" as any, "Criar despesas", "Permite lançar novas despesas e parcelas.", !financialExpensesViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.expenses.edit" as any, "Editar despesas", "Permite alterar despesas e classificações.", !financialExpensesViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.expenses.pay" as any, "Registrar pagamentos", "Permite liquidar despesas e gerar pagamentos.", !financialExpensesViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.expenses.delete" as any, "Excluir despesas", "Permite remover despesas e registros financeiros.", !financialExpensesViewWatch, true)}
                                  </div>
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Receipt className="h-4 w-4" /> Caixa de cobranças</h4>
                                  {renderPermissionSwitch("permissions.financial.inbox.view" as any, "Visualizar cobranças recebidas", "Permite consultar e abrir e-mails, boletos e documentos financeiros recebidos.", !financialViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.financial.inbox.analyze" as any, "Analisar provisionamentos", "Permite procurar e atualizar sugestões de vínculo com provisionamentos.", !financialInboxViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.inbox.link" as any, "Vincular cobranças", "Permite vincular cobranças a despesas e provisionamentos; também exige as permissões de criar e editar despesas.", !financialInboxViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.inbox.discard" as any, "Descartar cobranças", "Permite retirar da fila uma cobrança ainda não vinculada, preservando a auditoria.", !financialInboxViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.inbox.deleteFiles" as any, "Excluir arquivos fiscais recebidos", "Permite excluir arquivo de NF confirmado sem patrimônio após verificação de referências e recuperação temporária. Não inclui excluir cobranças nem e-mails inteiros.", !financialInboxViewWatch, true)}
                                  </div>
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><AuditIcon className="h-4 w-4" /> Auditoria de extratos</h4>
                                  {renderPermissionSwitch("permissions.financial.audits.view" as any, "Visualizar auditorias", "Permite consultar sessões e itens importados para conferência.", !financialViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.financial.audits.import" as any, "Importar extratos", "Permite enviar novos extratos para análise.", !financialAuditsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.audits.edit" as any, "Auditar e classificar", "Permite ajustar descrição, favorecido, plano de contas e centro de resultado.", !financialAuditsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.audits.ignore" as any, "Ignorar movimentos", "Permite retirar movimentos da conciliação mediante confirmação.", !financialAuditsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.audits.effectuate" as any, "Efetivar movimentos", "Permite transformar itens auditados em lançamentos financeiros.", !financialAuditsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.audits.manage" as any, "Gerenciar sessões", "Permite reabrir itens e fechar ou reabrir sessões de auditoria.", !financialAuditsViewWatch, true)}
                                  </div>
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><AuditIcon className="h-4 w-4" /> Conciliação de obrigações</h4>
                                  {renderPermissionSwitch("permissions.financial.reconciliation.view" as any, "Visualizar liquidações", "Permite consultar previsão, valor real, pagamentos, saldo, ajustes e histórico.", !financialViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.financial.reconciliation.confirm" as any, "Confirmar vínculos", "Permite confirmar que uma transação bancária liquida uma obrigação.", !financialReconciliationViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.reconciliation.correct" as any, "Corrigir conciliações", "Permite desfazer ou substituir vínculos preservando o histórico.", !financialReconciliationViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.reconciliation.classifyAdjustments" as any, "Classificar ajustes", "Permite classificar juros, multa, desconto, abatimento, motivo e responsabilidade.", !financialReconciliationViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.reconciliation.administer" as any, "Administrar exceções", "Permite executar correções excepcionais e consultar toda a trilha de auditoria.", !financialReconciliationViewWatch, true)}
                                  </div>
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Receipt className="h-4 w-4" /> Faturas de cartão</h4>
                                  {renderPermissionSwitch("permissions.financial.cardStatements.view" as any, "Visualizar faturas", "Permite consultar as compras e os totais das faturas corporativas.", !financialViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.financial.cardStatements.import" as any, "Importar faturas", "Permite enviar PDF ou CSV da fatura e criar despesas pendentes.", !financialCardStatementsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.cardStatements.audit" as any, "Auditar itens da fatura", "Permite classificar e conferir individualmente as compras do cartão.", !financialCardStatementsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.cardStatements.close" as any, "Fechar fatura", "Permite concluir a conferência após eliminar divergências.", !financialCardStatementsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.cardStatements.reconcile" as any, "Conciliar pagamento", "Permite vincular a saída bancária ao pagamento único da fatura.", !financialCardStatementsViewWatch, true)}
                                  </div>
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Wallet className="h-4 w-4" /> Autorizações bancárias</h4>
                                  {renderPermissionSwitch("permissions.financial.paymentRequests.view" as any, "Visualizar autorizações", "Permite acompanhar pagamentos Pix, boletos e cobranças e seus estados bancários.", !financialViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.financial.paymentRequests.create" as any, "Criar solicitações", "Permite preparar solicitações a partir de recibos, cobranças vinculadas e despesas autorizadas.", !financialPaymentRequestsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.paymentRequests.authorize" as any, "Autorizar no Financeiro", "Permite aprovar no Coala solicitações que poderão ser enviadas ao banco.", !financialPaymentRequestsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.paymentRequests.submit" as any, "Enviar ao Banco Inter", "Permite submeter solicitações já autorizadas ao banco.", !financialPaymentRequestsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.paymentRequests.refresh" as any, "Atualizar situação bancária", "Permite consultar ativamente o estado no Banco Inter.", !financialPaymentRequestsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.paymentRequests.viewProof" as any, "Visualizar comprovantes", "Permite abrir comprovantes confirmados e auditáveis.", !financialPaymentRequestsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.interIntegration.manage" as any, "Gerenciar integração Inter", "Permite administrar a configuração operacional da integração; segredos permanecem no servidor.", !financialViewWatch, true)}
                                  </div>
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><AreaChart className="h-4 w-4" /> Análises</h4>
                                  {renderPermissionSwitch("permissions.financial.dre" as any, "Visualizar DRE", "Permite acessar o demonstrativo de resultado.", !financialViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.financial.personnelCosts.view" as any, "Visualizar custos por colaborador", "Permite ver salário, FGTS, INSS, consignados e demais rateios individualizados.", !financialViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.personnelCosts.edit" as any, "Editar individualizações", "Permite cadastrar e alterar os valores atribuídos a cada colaborador.", !financialPersonnelCostsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.personnelCosts.export" as any, "Exportar custos por colaborador", "Permite exportar relatórios individualizados de pessoal.", !financialPersonnelCostsViewWatch, true)}
                                  </div>
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Settings className="h-4 w-4" /> Configurações financeiras</h4>
                                  {renderPermissionSwitch("permissions.financial.settings.view" as any, "Visualizar configurações financeiras", "Permite acessar cadastros e parâmetros do módulo financeiro.", !financialViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.financial.settings.manageAccountPlans" as any, "Gerenciar plano de contas", "Permite criar, editar e excluir planos de contas.", !financialSettingsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.settings.manageResultCenters" as any, "Gerenciar centros de resultado", "Permite criar, editar e excluir centros de resultado.", !financialSettingsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.settings.manageBankAccounts" as any, "Gerenciar contas bancárias", "Permite manter contas e métodos de pagamento.", !financialSettingsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.settings.manageExpenseDescriptions" as any, "Gerenciar descrições de despesas", "Permite manter o catálogo de descrições reutilizáveis do financeiro.", !financialSettingsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.settings.manageBudgets" as any, "Gerenciar orçamentos", "Permite criar e revisar orçamentos e regras automáticas.", !financialSettingsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.financial.settings.manageImportAliases" as any, "Gerenciar aliases de importação", "Permite manter regras automáticas de classificação de extratos.", !financialSettingsViewWatch, true)}
                                  </div>
                                </div>
                              </AccordionContent>
                            </AccordionItem>

                            {/* ── MÓDULO DE COMPRAS ── */}
                            <AccordionItem value="purchasing_v2">
                              <AccordionTrigger className="text-lg font-semibold flex items-center justify-between py-4 border-b">
                                <div className="flex items-center"><ShoppingCart className="mr-2 h-5 w-5" /> Módulo de Compras</div>
                              </AccordionTrigger>
                              <AccordionContent className="space-y-2 pt-4 p-1">
                                {renderModuleToggle("permissions.purchasing.view" as any, "Acessar Módulo de Compras", "Permite visualizar cotações, pedidos, recebimentos e financeiro de compras.")}
                                {renderPermissionSwitch("permissions.purchasing.createQuotation" as any, "Criar e Gerenciar Cotações", "Permite abrir cotações, adicionar e editar itens.", !purchasingModuleViewWatch)}
                                {renderPermissionSwitch("permissions.purchasing.finalizeQuotation" as any, "Finalizar Cotações", "Permite finalizar uma cotação e convertê-la em pedido.", !purchasingModuleViewWatch)}
                                {renderPermissionSwitch("permissions.purchasing.createPurchase" as any, "Criar Pedidos de Compra", "Permite converter cotações em pedidos e criar pedidos diretos.", !purchasingModuleViewWatch)}
                                {renderPermissionSwitch("permissions.purchasing.receivePurchase" as any, "Receber Compras", "Permite confirmar o recebimento, registrar lotes e dar entrada no estoque.", !purchasingModuleViewWatch)}
                                {renderPermissionSwitch("permissions.purchasing.cancelPurchase" as any, "Cancelar Pedidos", "Permite cancelar pedidos de compra em aberto.", !purchasingModuleViewWatch)}
                                {renderPermissionSwitch("permissions.purchasing.revertPurchaseStage" as any, "Retroceder Pedidos", "Permite devolver um pedido confirmado para a etapa de revisão, desfazendo os registros pendentes vinculados.", !purchasingModuleViewWatch, true)}
                                {renderPermissionSwitch("permissions.purchasing.manageFinancialLink" as any, "Financeiro de Compras", "Permite visualizar contas a pagar e marcar pagamentos de pedidos.", !purchasingModuleViewWatch)}
                                {renderPermissionSwitch("permissions.purchasing.manageBaseItems" as any, "Gerenciar Insumos (Compras)", "Permite criar e editar insumos base no contexto de compras.", !purchasingModuleViewWatch)}
                              </AccordionContent>
                            </AccordionItem>

                            {/* ── ADMISSÃO E FORMALIZAÇÃO ── */}
                            <AccordionItem value="formalization">
                              <AccordionTrigger className="text-lg font-semibold flex items-center justify-between py-4 border-b">
                                <div className="flex items-center"><ShieldCheck className="mr-2 h-5 w-5" /> Admissão e formalização</div>
                              </AccordionTrigger>
                              <AccordionContent className="space-y-4 p-1 pt-4">
                                {renderModuleToggle("permissions.hr.formalization.view" as any, "Acessar e conduzir a integração", "Libera o fluxo operacional completo: coleta e conferência, ASO, Contador, documentos admissionais, dados necessários e assinatura.")}

                                <div className="ml-2 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-medium leading-5 text-emerald-900">
                                  Esta permissão permite visualizar e avançar todas as etapas da integração. Não é necessário liberar ASO, Contador, documentos ou assinatura separadamente.
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md">Documentos da empresa</h4>
                                  {renderPermissionSwitch("permissions.hr.formalization.companyDocuments.view" as any, "Visualizar documentos da empresa", "Permite consultar contrato social e documentos institucionais.", !formalizationViewWatch)}
                                  {renderPermissionSwitch("permissions.hr.formalization.companyDocuments.manage" as any, "Administrar documentos da empresa", "Permite enviar, substituir, classificar e definir acessos.", !formalizationViewWatch || !formalizationCompanyDocumentsViewWatch, true)}
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md">Modelos</h4>
                                  {renderPermissionSwitch("permissions.hr.formalization.templates.view" as any, "Visualizar modelos", "Permite consultar modelos e seus campos.", !formalizationViewWatch)}
                                  {renderPermissionSwitch("permissions.hr.formalization.templates.manage" as any, "Editar modelos", "Permite enviar DOCX, marcar campos e executar testes.", !formalizationViewWatch || !formalizationTemplatesViewWatch, true)}
                                  {renderPermissionSwitch("permissions.hr.formalization.templates.publish" as any, "Publicar modelos", "Permite finalizar uma nova versão para uso operacional.", !formalizationViewWatch || !formalizationTemplatesManageWatch, true)}
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md">Administração de consentimentos</h4>
                                  {renderPermissionSwitch("permissions.hr.formalization.consents.manage" as any, "Administrar consentimentos", "Permite executar ações administrativas sobre revogações. A consulta durante a integração já está incluída no acesso ao fluxo.", !formalizationViewWatch)}
                                </div>
                              </AccordionContent>
                            </AccordionItem>

                            {/* ── DEPARTAMENTO PESSOAL ── */}
                            <AccordionItem value="dp">
                              <AccordionTrigger className="text-lg font-semibold flex items-center justify-between py-4 border-b">
                                <div className="flex items-center"><LayoutGrid className="mr-2 h-5 w-5" /> Departamento Pessoal</div>
                              </AccordionTrigger>
                              <AccordionContent className="space-y-4 p-1 pt-4">
                                {renderModuleToggle("permissions.dp.view" as any, "Acessar Módulo de DP", "Permissão geral para acessar a seção de Departamento Pessoal.")}

                                {/* Escalas */}
                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><CalendarDays className="h-4 w-4" /> Escalas</h4>
                                  {renderPermissionSwitch("permissions.dp.schedules.view" as any, "Visualizar Escalas", "Permite ver a lista e abrir escalas. Sem as permissões abaixo, o acesso é somente leitura.", !dpViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.dp.schedules.create" as any, "Criar Escalas", "Permite criar novas escalas mensais.", !dpSchedulesViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.schedules.edit" as any, "Editar Escalas", "Permite montar e alterar o rascunho da escala, sem afetar os demais módulos até a publicação.", !dpSchedulesViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.schedules.publish" as any, "Publicar Escalas", "Exige Editar Escalas. Disponibiliza o rascunho aos colaboradores e demais módulos.", !dpSchedulesViewWatch || !dpSchedulesEditWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.schedules.delete" as any, "Excluir Escalas", "Permite excluir escalas completas.", !dpSchedulesViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.schedules.export" as any, "Exportar para Bizneo", "Permite gerar o arquivo de exportação.", !dpSchedulesViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.schedules.publishBizneo" as any, "Publicar no Bizneo", "Permite confirmar folgas e alterar a escala publicada no Bizneo.", !dpSchedulesViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.schedules.assignExternal" as any, "Escalar outra unidade", "Permite trazer uma pessoa de outra unidade como cobertura excepcional.", !dpSchedulesViewWatch, true)}
                                  </div>
                                </div>

                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md">Diaristas</h4>
                                  {renderPermissionSwitch("permissions.dp.diarists.manage", "Administrar cadastro de diaristas", "Permite consultar dados do cadastro, editar, inativar e reativar diaristas. Exige acesso a todas as unidades.", !dpViewWatch)}
                                </div>

                                {/* Férias */}
                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Umbrella className="h-4 w-4" /> Férias</h4>
                                  {renderPermissionSwitch("permissions.dp.vacation.viewAll" as any, "Ver Todas as Férias", "Permite ver o painel de férias de todos os colaboradores.", !dpViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.dp.vacation.request" as any, "Solicitar Férias", "Permite registrar períodos de férias.", !dpVacationViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.vacation.approve" as any, "Aprovar Férias", "Permite aprovar ou rejeitar solicitações de férias.", !dpVacationViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.vacation.manageSettings" as any, "Configurar Políticas de Férias", "Permite editar regras e configurações do módulo de férias.", !dpVacationViewWatch, true)}
                                  </div>
                                </div>

                                {/* Perfil do colaborador */}
                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><UserCircle className="h-4 w-4" /> Perfil do colaborador</h4>
                                  {renderPermissionSwitch("permissions.dp.collaborators.view" as any, "Acessar perfil do colaborador", "Exibe o item Perfil do colaborador e permite consultar os perfis autorizados.", false)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.dp.collaborators.ownProfileOnly" as any, "Restringir ao próprio perfil", "Quando ativo, o usuário acessa somente o próprio perfil. Não vê o diretório nem os perfis de outras pessoas.", !dpCollaboratorsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.collaborators.add" as any, "Adicionar Colaboradores", "Permite cadastrar novos colaboradores.", !dpCollaboratorsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.collaborators.edit" as any, "Editar Colaboradores", "Permite editar dados de colaboradores existentes.", !dpCollaboratorsViewWatch || dpCollaboratorsOwnOnlyWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.collaborators.syncProfile" as any, "Sincronizar Perfil RH", "Permite atualizar manualmente o perfil complementar do colaborador a partir dos dados-base do DP.", !dpCollaboratorsViewWatch || dpCollaboratorsOwnOnlyWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.collaborators.terminate" as any, "Desligar Colaboradores", "Permite registrar o desligamento de um colaborador.", !dpCollaboratorsViewWatch || dpCollaboratorsOwnOnlyWatch, true)}
                                  </div>
                                </div>

                                {/* Solicitações dos colaboradores */}
                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Inbox className="h-4 w-4" /> Solicitações dos colaboradores</h4>
                                  {renderPermissionSwitch("permissions.dp.requests.view" as any, "Visualizar solicitações", "Permite consultar a central de solicitações das pessoas dentro do escopo de unidades.", !dpViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.dp.requests.review" as any, "Analisar solicitações", "Permite aprovar, rejeitar e gerar novamente os documentos resultantes.", !dpRequestsViewWatch, true)}
                                  </div>
                                </div>

                                {/* Fechamento do ponto */}
                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Clock className="h-4 w-4" /> Fechamento do ponto</h4>
                                  {renderPermissionSwitch("permissions.dp.timeRecording.view" as any, "Consultar ponto de colaboradores", "Permite abrir, em modo somente leitura e dentro do escopo de unidades, as batidas, escalas, ausências, alertas, ajustes e o banco de horas de cada pessoa. Não permite bater ponto por ela.", !dpViewWatch)}
                                  {renderPermissionSwitch("permissions.dp.timeRecording.readLocation" as any, "Consultar coordenadas com auditoria", "Autoriza consultar a localização de colaboradores nas unidades permitidas, com justificativa e registro de cada acesso. Não é concedida automaticamente a administradores.", !dpViewWatch)}
                                  {renderPermissionSwitch("permissions.dp.timeClosure.close" as any, "Fechar competência", "Congela o mês do ponto com a declaração de cada pessoa (ajustes e ausências). Só fecha sem pedido pendente; depois disso não se aceita pedido de ajuste no mês. O painel fica em Solicitações do DP.", !dpRequestsViewWatch)}
                                  {renderPermissionSwitch("permissions.dp.timeClosure.reopen" as any, "Reabrir competência", "Reabre um mês fechado, com motivo. A versão anterior fica guardada e o novo fechamento declara o que mudou.", !dpRequestsViewWatch)}
                                </div>

                                {/* Cobertura de responsabilidades */}
                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2">Folha regional</h4>
                                  {renderPermissionSwitch("permissions.dp.payroll.view" as any, "Consultar folha", "Consulta regionais e extratos das competências permitidas.", !dpViewWatch)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.dp.payroll.manageContacts" as any, "Configurar contador", "Seleciona o contato cadastrado para a regional.", !dpViewWatch || !dpPayrollViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.payroll.sendToAccountant" as any, "Enviar ao contador", "Prepara e envia o fechamento regional mediante confirmação.", !dpViewWatch || !dpPayrollViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.payroll.bindIdentity" as any, "Vincular identidade", "Confirma matrícula contábil e titular da equipe congelada.", !dpViewWatch || !dpPayrollViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.payroll.approveStatement" as any, "Revisar extrato", "Registra revisão humana; aprovação depende das regras do servidor.", !dpViewWatch || !dpPayrollViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.payroll.confirmRubrics" as any, "Confirmar rubricas", "Confirma códigos enviados pelo contador, sem validar automaticamente o cálculo.", !dpViewWatch || !dpPayrollViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.payroll.sendCorrections" as any, "Pedir ajustes", "Envia uma mensagem revisada na conversa do contador.", !dpViewWatch || !dpPayrollViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.payroll.releaseReceipts" as any, "Disponibilizar contracheques", "Libera individualmente a prévia pessoal após conferência do recibo e do mês completo.", !dpViewWatch || !dpPayrollViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.payroll.reviewReceipts" as any, "Revisar recibos", "Confere a página visual inteira, o titular e a competência impressa antes de isolar o recibo.", !dpViewWatch || !dpPayrollViewWatch, true)}
                                    {renderPermissionSwitch("permissions.dp.payroll.handoffFinance" as any, "Encaminhar ao Financeiro", "Cria ordem salarial pendente de autorização financeira, sem pagar ou agendar no banco.", !dpViewWatch || !dpPayrollViewWatch, true)}
                                  </div>
                                </div>
                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2">Contracheques</h4>
                                  {renderPermissionSwitch("permissions.dp.payslips.respond" as any, "Responder conversas sobre contracheques", "Exige acesso ao DP. A cobertura por regional escolhe as pessoas responsáveis; esta permissão sozinha não concede unidade nem atendimento.", !dpViewWatch, true)}
                                </div>
                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Users className="h-4 w-4" /> Cobertura de responsabilidades</h4>
                                  {renderPermissionSwitch("permissions.dp.responsibilities.manage" as any, "Administrar coberturas", "Permite configurar as pessoas responsáveis por Escalas, Férias, Ponto e Contracheques em cada grupo de unidades.", !dpViewWatch)}
                                  {renderPermissionSwitch("permissions.dp.responsibilities.receiveUnassignedAlerts" as any, "Receber alertas sem responsável", "Recebe no sino os avisos de tarefas que não encontraram nenhuma pessoa com permissão e abrangência válidas.", !dpViewWatch)}
                                </div>

                                {/* Uniformes */}
                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Shirt className="h-4 w-4" /> Controle de uniformes</h4>
                                  {renderPermissionSwitch("permissions.stock.uniforms.view" as any, "Visualizar Uniformes", "Permite consultar estoque, posse e histórico de uniformes.", false)}
                                  <div className="pl-6 space-y-2">
                                    {renderPermissionSwitch("permissions.stock.uniforms.deliver" as any, "Entregar Uniformes", "Permite retirar uma peça do estoque e vinculá-la a um colaborador.", !uniformsViewWatch, true)}
                                    {renderPermissionSwitch("permissions.stock.uniforms.return" as any, "Registrar Devoluções", "Permite avaliar a peça devolvida e decidir se retorna ao estoque ou será descartada.", !uniformsViewWatch, true)}
                                  </div>
                                </div>

                                {/* Configurações DP */}
                                <div className="pl-4 border-l-2 ml-2 space-y-2">
                                  <h4 className="font-semibold text-md mb-2 flex items-center gap-1.5"><Settings className="h-4 w-4" /> Configurações do DP</h4>
                                  {renderPermissionSwitch("permissions.dp.settings.manageUnits" as any, "Gerenciar Unidades", "Permite criar e editar unidades (quiosques) no DP.", !dpViewWatch)}
                                  {renderPermissionSwitch("permissions.dp.settings.manageShifts" as any, "Gerenciar Turnos", "Permite criar e editar definições de turnos.", !dpViewWatch)}
                                  {renderPermissionSwitch("permissions.dp.settings.manageTime" as any, "Gerenciar Tempo", "Permite configurar jornadas e políticas de hora extra.", !dpViewWatch)}
                                  {renderPermissionSwitch("permissions.dp.settings.manageAbsences" as any, "Gerenciar Ausências", "Permite configurar tipos, regras e vigência de ausências.", !dpViewWatch)}
                                  {renderPermissionSwitch("permissions.dp.settings.manageCalendars" as any, "Gerenciar Calendários", "Permite criar e editar calendários de feriados.", !dpViewWatch)}
                                  {renderPermissionSwitch("permissions.dp.settings.manageFieldVisibility" as any, "Configurar Visibilidade dos Campos", "Permite definir quem enxerga cada campo do perfil do colaborador, por campo ou por bloco.", !dpViewWatch)}
                                </div>
                              </AccordionContent>
                            </AccordionItem>

                            {/* ── AJUDA ── */}
                            <AccordionItem value="help">
                                <AccordionTrigger className="text-lg font-semibold flex items-center justify-between py-4 border-b"><div className="flex items-center"><BookOpen className="mr-2 h-5 w-5" /> Ajuda</div></AccordionTrigger>
                                <AccordionContent className="space-y-2 pt-4 p-1">
                                    {renderModuleToggle("permissions.help.view" as any, "Ver Central de Ajuda")}
                                </AccordionContent>
                            </AccordionItem>

                            </Accordion>
                            </div>
                        </div>
                    </ScrollArea>
                </div>
                <DialogFooter className="shrink-0 flex-row items-center gap-2 border-t border-ds-divider bg-ds-surface px-5 py-4 sm:space-x-0 sm:px-6">
                  {actionError ? <p role="alert" className="mr-auto text-xs font-semibold text-ds-danger">{actionError}</p> : <p className="mr-auto hidden text-xs font-medium text-ds-ink-muted sm:block">As permissões são aplicadas ao salvar o perfil.</p>}
                  <Button type="button" variant="outline" disabled={saving} onClick={() => initialAction === 'manage' ? setShowForm(false) : onOpenChange(false)}>Cancelar</Button>
                  <Button type="submit" loading={saving}>{editingProfile ? 'Salvar alterações' : 'Criar perfil'}</Button>
                </DialogFooter>
              </form>
            </Form>
          ) : (
            <>
              <div className="h-full overflow-y-auto p-5 sm:p-6">
              {actionError ? <p role="alert" className="text-sm text-ds-danger">{actionError}</p> : null}
              {canEdit && (
                <Button onClick={handleAddNew} className="w-full">
                  <PlusCircle className="mr-2 h-4 w-4" /> Adicionar novo perfil
                </Button>
              )}
              <Separator className="my-4" />
              <div className="mt-4">
                <ScrollArea className="h-full pr-4">
                  <div className="space-y-2">
                    {profiles.length > 0 ? profiles.map(profile => (
                      <div key={profile.id} className="flex items-center justify-between rounded-md border p-3">
                        <span className="font-medium">{profile.name}</span>
                        {canEdit && <div className="flex gap-1">
                          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => handleDuplicateClick(profile)}><Copy className="h-4 w-4" /></Button>
                          <Button variant="ghost" size="icon" className="h-8 w-8" onClick={() => handleEdit(profile)}><Edit className="h-4 w-4" /></Button>
                          <Button variant="ghost" size="icon" className="text-destructive hover:text-destructive h-8 w-8" onClick={() => handleDeleteClick(profile)} disabled={profile.isDefaultAdmin || profile.id === adminProfileId}>
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>}
                      </div>
                    )) : (
                      <p className="text-center text-muted-foreground py-8">Nenhum perfil cadastrado.</p>
                    )}
                  </div>
                </ScrollArea>
              </div>
              </div>
            </>
          )}
          </div>
        </DialogContent>
      </Dialog>
      
      {profileToDelete && (
          <DeleteConfirmationDialog
            open={!!profileToDelete}
            onOpenChange={() => setProfileToDelete(null)}
            onConfirm={handleDeleteConfirm}
            itemName={`o perfil "${profileToDelete?.name}"`}
        />
      )}

      <DuplicateProfileModal
        profileToDuplicate={profileToDuplicate}
        error={actionError}
        saving={saving}
        onClose={() => {
          setProfileToDuplicate(null);
          if (initialAction === 'duplicate') onOpenChange(false);
        }}
        onConfirm={handleDuplicateConfirm}
      />
    </>
  );
}
