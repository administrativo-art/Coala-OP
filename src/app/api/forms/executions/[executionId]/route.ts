import { secureRoute } from "@/lib/security/secure-route.server";
import { projectRoute } from "@/lib/security/project-route.server";
import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";

import { buildFormExecutionPayload } from "@/features/forms/lib/service";
import { formExecutionUpdateSchema } from "@/features/forms/lib/schemas";
import { assertFormExecutionAccess } from "@/features/forms/lib/server-access";
import {
  loadGenerationLookups,
  mapExecutionToAnalyticsView,
  mapTemplateToAnalyticsViews,
} from "@/features/forms/analytics/execution-adapter";
import {
  cancelOccurrencesForExecution,
  generateOccurrencesForExecution,
  supersedeOccurrencesForExecution,
} from "@/features/forms/analytics/generator";
import {
  ensureTasksForOccurrences,
  orphanLinksForExecution,
  relinkTasksForExecution,
  type OccurrenceTaskSeed,
} from "@/features/forms/analytics/task-integration";
import { getWorkspaceAnalyticsSettings } from "@/features/forms/analytics/workspace-settings";
import { resolveRetentionForSubject } from "@/features/forms/analytics/retention-policy-service";
import { hasEnabledAnalyticsConfig } from "@/features/forms/analytics/template-publication";
import { ensureTaskFromOrigin } from "@/features/tasks/lib/server";
import { dbAdmin } from "@/lib/firebase-admin";
import { checklistDbAdmin } from "@/lib/firebase-checklist-admin";
import { logAction } from "@/lib/log-action";
import {
  type FormConditionalRule,
  type FormExecution,
  type FormExecutionItem,
  type FormExecutionSection,
  type FormTaskTrigger,
  type FormTemplate,
  type FormTemplateItem,
} from "@/types/forms";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const GET = secureRoute(projectRoute<{ params: Promise<{ executionId: string }> }>(
  "GET", "/api/forms/executions/[executionId]", "forms.execution",
), async ({ security, routeContext: context }) => {
  try {
    const user = security.actor;
    const { executionId } = await context.params;
    const payload = await buildFormExecutionPayload({
      executionId,
      workspaceId: user.workspace_id,
      permissions: user.permissions,
      isDefaultAdmin: user.isDefaultAdmin,
    });

    assertFormExecutionAccess({
      permissions: user.permissions,
      isDefaultAdmin: user.isDefaultAdmin,
      userId: user.userDoc.id,
      userDoc: user.userDoc as unknown as Record<string, unknown>,
      workspaceId: user.workspace_id,
      execution: payload.execution,
      level: "view",
    });

    return NextResponse.json(payload);
  } catch (error) {
    return NextResponse.json(
      {
        error:
          "Falha ao carregar execução.",
      },
      { status: 403 }
    );
  }
});

function isItemCompleted(item: Record<string, unknown>) {
  const type = item.type;
  if (type === "checkbox") return typeof item.checked === "boolean";
  if (type === "yes_no") return typeof item.yes_no_value === "boolean";
  if (type === "text" || type === "select") {
    return typeof item.text_value === "string" && item.text_value.trim().length > 0;
  }
  if (type === "number" || type === "temperature") {
    return typeof item.number_value === "number";
  }
  if (type === "photo") return Array.isArray(item.photo_urls) && item.photo_urls.length > 0;
  if (type === "signature") {
    return typeof item.signature_url === "string" && item.signature_url.length > 0;
  }
  if (type === "multi_select") {
    return Array.isArray(item.multi_values) && item.multi_values.length > 0;
  }
  if (type === "date") return typeof item.date_value === "string" && item.date_value.length > 0;
  if (type === "file_upload") return Array.isArray(item.file_urls) && item.file_urls.length > 0;
  if (type === "location") return !!item.location;
  return false;
}

function isOutOfRange(item: Record<string, unknown>) {
  const numberValue = item.number_value;
  if (typeof numberValue !== "number") return false;
  const reference = item.reference_value;
  const tolerance = item.tolerance_percent;
  if (typeof reference !== "number" || typeof tolerance !== "number") return false;
  const delta = Math.abs(numberValue - reference);
  const maxDelta = Math.abs(reference) * (tolerance / 100);
  return delta > maxDelta;
}

function applyExecutionItemUpdate(
  item: Record<string, unknown>,
  update: Record<string, unknown>,
  nowIso: string,
  userId: string
) {
  const next = { ...item };

  if ("checked" in update) next.checked = update.checked ?? null;
  if ("yes_no_value" in update) next.yes_no_value = update.yes_no_value ?? null;
  if ("text_value" in update) next.text_value = update.text_value ?? "";
  if ("number_value" in update) next.number_value = update.number_value;
  if ("multi_values" in update) next.multi_values = update.multi_values ?? [];
  if ("date_value" in update) next.date_value = update.date_value ?? "";
  if ("photo_urls" in update) next.photo_urls = update.photo_urls ?? [];
  if ("file_urls" in update) next.file_urls = update.file_urls ?? [];
  if ("signature_url" in update) next.signature_url = update.signature_url ?? "";
  if ("location" in update) next.location = update.location ?? null;

  next.is_out_of_range = isOutOfRange(next);

  const completed = isItemCompleted(next);
  if (completed) {
    next.completed_at = nowIso;
    next.completed_by_user_id = userId;
  } else {
    next.completed_at = null;
    next.completed_by_user_id = null;
  }

  return next;
}

function applyExecutionSectionUpdate(
  section: Record<string, unknown>,
  update: Record<string, unknown>
) {
  const next = { ...section };

  if ("photo_url" in update) next.photo_url = update.photo_url ?? "";
  if ("signature_url" in update) next.signature_url = update.signature_url ?? "";

  return next;
}

function buildSectionsSummary(items: Record<string, unknown>[]) {
  const summary: Record<string, { total_items: number; completed_items: number; score?: number }> = {};
  items.forEach((item) => {
    const sectionId = typeof item.section_id === "string" ? item.section_id : "unknown";
    summary[sectionId] ??= { total_items: 0, completed_items: 0, score: 0 };
    summary[sectionId].total_items += 1;
    if (isItemCompleted(item)) summary[sectionId].completed_items += 1;
  });
  return summary;
}

function buildExecutionScore(items: Record<string, unknown>[]) {
  const weighted = items.reduce<{ total: number; done: number }>(
    (acc, item) => {
      const weight = typeof item.weight === "number" ? item.weight : 1;
      acc.total += weight;
      if (isItemCompleted(item) && !item.is_out_of_range) {
        acc.done += weight;
      }
      return acc;
    },
    { total: 0, done: 0 }
  );

  if (weighted.total === 0) return 0;
  return Math.round((weighted.done / weighted.total) * 100);
}

function buildItemsByTemplateId(items: Record<string, unknown>[]) {
  return new Map(items.map((item) => [String(item.template_item_id), item]));
}

function normalizeComparableValue(value: unknown) {
  if (typeof value === "string") return value.trim();
  return value;
}

function getExecutionItemAnswer(item: Record<string, unknown>) {
  if (typeof item.checked === "boolean") return item.checked;
  if (typeof item.yes_no_value === "boolean") return item.yes_no_value;
  if (typeof item.text_value === "string" && item.text_value.trim()) return item.text_value.trim();
  if (typeof item.number_value === "number") return item.number_value;
  if (Array.isArray(item.multi_values) && item.multi_values.length > 0) return item.multi_values;
  if (typeof item.date_value === "string" && item.date_value.trim()) return item.date_value.trim();
  return null;
}

function evaluateCondition(
  rule: FormConditionalRule | undefined,
  itemsByTemplateId: Map<string, Record<string, unknown>>
): boolean {
  if (!rule) return true;
  const item = itemsByTemplateId.get(rule.item_id);
  if (!item) return false;
  const answer = getExecutionItemAnswer(item);
  const expected = normalizeComparableValue(rule.value);

  switch (rule.operator) {
    case "equals":
      return normalizeComparableValue(answer) === expected;
    case "not_equals":
      return normalizeComparableValue(answer) !== expected;
    case "gt":
      return typeof answer === "number" && typeof expected === "number" && answer > expected;
    case "lt":
      return typeof answer === "number" && typeof expected === "number" && answer < expected;
    case "gte":
      return typeof answer === "number" && typeof expected === "number" && answer >= expected;
    case "lte":
      return typeof answer === "number" && typeof expected === "number" && answer <= expected;
    case "contains":
      if (Array.isArray(answer)) return answer.includes(expected as never);
      if (typeof answer === "string" && typeof expected === "string") {
        return answer.includes(expected);
      }
      return false;
    case "is_empty":
      return (
        answer === null ||
        answer === undefined ||
        answer === "" ||
        (Array.isArray(answer) && answer.length === 0)
      );
    case "is_not_empty":
      return !evaluateCondition({ ...rule, operator: "is_empty" }, itemsByTemplateId);
    default:
      return false;
  }
}

function shouldCreateTaskForItem(item: Record<string, unknown>) {
  if (item.action_required !== true) return false;

  if (item.type === "number" || item.type === "temperature") {
    return item.is_out_of_range === true;
  }

  if (item.type === "checkbox") {
    return item.checked === false;
  }

  if (item.type === "yes_no") {
    return item.yes_no_value === false;
  }

  return false;
}

async function createTaskForOccurrenceSeed(params: {
  seed: OccurrenceTaskSeed;
  executionId: string;
  execution: Record<string, unknown>;
  template: FormTemplate | undefined;
  defaultTrigger?: FormTaskTrigger;
  actor: { user_id: string; username: string };
  workspaceId: string;
}): Promise<{ id: string } | null> {
  const { seed } = params;
  const templateItem = flattenTemplateItems(params.template).find(
    (item) => item.id === seed.template_item_id
  );
  const triggers = Array.isArray(templateItem?.task_triggers)
    ? (templateItem?.task_triggers as FormTaskTrigger[])
    : [];
  const trigger =
    (seed.task_trigger_id
      ? triggers.find((entry) => entry.id === seed.task_trigger_id)
      : undefined) ??
    triggers[0] ??
    params.defaultTrigger;
  if (!trigger) return null;

  const items = Array.isArray(params.execution.items)
    ? (params.execution.items as Record<string, unknown>[])
    : [];
  const executionItem = items.find(
    (item) => String(item.template_item_id) === seed.template_item_id
  );
  const sectionId = String(
    executionItem?.template_section_id ?? executionItem?.section_id ?? "analytics"
  );
  const dueDate =
    typeof trigger.sla_hours === "number"
      ? new Date(Date.now() + trigger.sla_hours * 3600000).toISOString()
      : undefined;
  const answerLabel = seed.option_label_snapshot ?? seed.answer_label ?? "";

  const ensured = await ensureTaskFromOrigin({
    workspaceId: params.workspaceId,
    actor: params.actor,
    trigger,
    origin: {
      kind: "form_trigger",
      execution_id: params.executionId,
      template_item_id: seed.template_item_id,
      template_section_id: sectionId,
      details: {
        template_id: String(params.execution.template_id ?? ""),
        template_name: String(params.execution.template_name ?? ""),
        form_project_id: String(params.execution.form_project_id ?? ""),
        unit_id: seed.unit_id ?? String(params.execution.unit_id ?? ""),
        unit_name:
          seed.unit_name_snapshot ?? String(params.execution.unit_name ?? ""),
        occurred_at: new Date().toISOString(),
        item_title: seed.item_title_snapshot,
        occurrence_id: seed.occurrence_id,
        answer: answerLabel || null,
      },
    },
    title: `${seed.result_name_snapshot}: ${seed.target_name_snapshot}`,
    description: [
      `Formulário: ${String(params.execution.template_name ?? "")}`,
      `Unidade: ${seed.unit_name_snapshot ?? String(params.execution.unit_name ?? seed.unit_id ?? "")}`,
      `Domínio: ${seed.domain_name_snapshot}`,
      `Pergunta: ${seed.item_title_snapshot}`,
      ...(answerLabel ? [`Resposta: ${answerLabel}`] : []),
      ...(seed.severity ? [`Gravidade: ${seed.severity}`] : []),
      ...(seed.description ? [`Descrição: ${seed.description}`] : []),
      `Execução: /dashboard/forms/${params.executionId}/view`,
    ].join("\n"),
    dueDate,
  });

  return { id: ensured.task.id };
}

function flattenTemplateItems(template: FormTemplate | undefined) {
  const items: FormTemplateItem[] = [];
  if (!template?.sections) return items;

  const visitItems = (templateItems: FormTemplateItem[]) => {
    templateItems.forEach((item) => {
      items.push(item);
      item.conditional_branches?.forEach((branch) => visitItems(branch.items));
    });
  };

  template.sections.forEach((section) => visitItems(section.items));
  return items;
}

function isSectionVisible(
  section: Record<string, unknown>,
  itemsByTemplateId: Map<string, Record<string, unknown>>
) {
  const rule = section.show_if ?? section.section_show_if;
  return evaluateCondition(rule as FormConditionalRule | undefined, itemsByTemplateId);
}

function isExecutionItemVisible(
  item: Record<string, unknown>,
  visibleSections: Set<string>,
  itemsByTemplateId: Map<string, Record<string, unknown>>
) {
  const sectionId = String(item.section_id ?? "");
  if (!visibleSections.has(sectionId)) return false;
  return evaluateCondition(item.show_if as FormConditionalRule | undefined, itemsByTemplateId);
}

function validateExecutionCompletion(params: {
  items: Record<string, unknown>[];
  sections: FormExecutionSection[];
}) {
  const itemsByTemplateId = buildItemsByTemplateId(params.items);
  const visibleSections = new Set(
    params.sections
      .filter((section) => isSectionVisible(section as unknown as Record<string, unknown>, itemsByTemplateId))
      .map((section) => section.id)
  );

  const visibleItems = params.items.filter((item) =>
    isExecutionItemVisible(item, visibleSections, itemsByTemplateId)
  );

  const missingRequired = visibleItems.some(
    (item) => item.required === true && !isItemCompleted(item)
  );

  const sectionMap = new Map(params.sections.map((section) => [section.id, section]));
  const sectionEvidenceMissing = Array.from(visibleSections).some((sectionId) => {
    const section = sectionMap.get(sectionId);
    if (!section) return false;
    const requiresPhoto = section.require_photo === true;
    const requiresSignature = section.require_signature === true;
    const missingPhoto = requiresPhoto && !(typeof section.photo_url === "string" && section.photo_url.trim());
    const missingSignature =
      requiresSignature &&
      !(typeof section.signature_url === "string" && section.signature_url.trim());
    return missingPhoto || missingSignature;
  });

  const itemsBySection = new Map<string, Record<string, unknown>[]>();
  visibleItems.forEach((item) => {
    const sectionId = String(item.section_id ?? "");
    const sectionItems = itemsBySection.get(sectionId) ?? [];
    sectionItems.push(item);
    itemsBySection.set(sectionId, sectionItems);
  });

  const blocked = Array.from(itemsBySection.values()).some((sectionItems) => {
    const orderedItems = [...sectionItems].sort(
      (left, right) => Number(left.order ?? 0) - Number(right.order ?? 0)
    );
    let foundIncompleteBlock = false;
    for (const item of orderedItems) {
      if (foundIncompleteBlock && isItemCompleted(item)) {
        return true;
      }
      if (item.block_next === true && !isItemCompleted(item)) {
        foundIncompleteBlock = true;
      }
    }
    return false;
  });

  if (missingRequired || blocked || sectionEvidenceMissing) {
    throw new Error(
      sectionEvidenceMissing
        ? "Existem seções visíveis sem foto ou assinatura obrigatória."
        : "Existem itens obrigatórios pendentes na execução."
    );
  }

  return { visibleItems, visibleSections };
}

function renderTemplateString(
  value: string,
  params: {
    executionId: string;
    execution: Record<string, unknown>;
    item: Record<string, unknown>;
    templateItem: FormTemplateItem;
  }
) {
  const replacements: Record<string, string> = {
    execution_id: params.executionId,
    item_title: params.templateItem.title,
    section_title:
      typeof params.item.section_title === "string" ? params.item.section_title : "",
    unit_name:
      typeof params.execution.unit_name === "string"
        ? params.execution.unit_name
        : typeof params.execution.unitName === "string"
          ? params.execution.unitName
          : "",
    template_name:
      typeof params.execution.template_name === "string"
        ? params.execution.template_name
        : typeof params.execution.templateName === "string"
          ? params.execution.templateName
          : "",
    answer: String(getExecutionItemAnswer(params.item) ?? ""),
  };

  return value.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key) => {
    return replacements[key] ?? "";
  });
}

export const PATCH = secureRoute(projectRoute<{ params: Promise<{ executionId: string }> }>(
  "PATCH", "/api/forms/executions/[executionId]", "forms.execution",
), async ({ security, request, routeContext: context }) => {
  try {
    const user = security.actor;
    const { executionId } = await context.params;
    const parsed = formExecutionUpdateSchema.parse(await request.json());
    const ref = checklistDbAdmin.collection("form_executions").doc(executionId);
    const now = new Date();
    const nowIso = now.toISOString();

    const result = (await checklistDbAdmin.runTransaction(async (tx) => {
      const snap = await tx.get(ref);
      if (!snap.exists) {
        throw new Error("Execução não encontrada.");
      }

      const data = (snap.data() ?? {}) as Record<string, unknown>;
      const executionForAccess = { id: snap.id, ...data } as unknown as FormExecution;
      assertFormExecutionAccess({
        permissions: user.permissions,
        isDefaultAdmin: user.isDefaultAdmin,
        userId: user.userDoc.id,
        userDoc: user.userDoc as unknown as Record<string, unknown>,
        workspaceId: user.workspace_id,
        execution: executionForAccess,
        level: parsed.action === "reopen" || parsed.action === "cancel" ? "manage" : "operate",
      });

      const currentItems = Array.isArray(data.items)
        ? (data.items as Record<string, unknown>[])
        : [];

      if (currentItems.length === 0) {
        throw new Error("Execução sem itens para atualização.");
      }

      if (
        parsed.action !== "reopen" &&
        parsed.action !== "cancel" &&
        typeof data.claimed_by_user_id === "string" &&
        data.claimed_by_user_id !== user.userDoc.id
      ) {
        throw new Error("Essa execução está sob responsabilidade de outro colaborador.");
      }

      const updateMap = new Map(
        parsed.items.map((item) => [
          `${item.template_item_id}::${item.section_id}`,
          item as Record<string, unknown>,
        ])
      );

      const nextItems = currentItems.map((item) => {
        const key = `${String(item.template_item_id)}::${String(item.section_id)}`;
        const update = updateMap.get(key);
        if (!update) return item;
        return applyExecutionItemUpdate(item, update, nowIso, user.userDoc.id);
      });

      const currentSections = Array.isArray(data.sections)
        ? (data.sections as Record<string, unknown>[])
        : [];
      const sectionUpdateMap = new Map(
        parsed.sections.map((section) => [
          String(section.section_id),
          section as Record<string, unknown>,
        ])
      );
      const sections = currentSections.map((section) => {
        const update = sectionUpdateMap.get(String(section.id));
        if (!update) return section;
        return applyExecutionSectionUpdate(section, update);
      }) as FormExecutionSection[];

      const visibleContext =
        parsed.action === "complete"
          ? validateExecutionCompletion({ items: nextItems, sections })
          : {
              visibleItems: nextItems,
              visibleSections: new Set(
                sections.map((section) => section.id)
              ),
            };

      const nextStatus =
        parsed.action === "complete"
          ? "completed"
          : parsed.action === "reopen"
            ? "in_progress"
            : parsed.action === "cancel"
              ? "canceled"
              : data.status === "pending"
                ? "in_progress"
                : (typeof data.status === "string" && data.status) || "in_progress";
      const shouldAutoClaim =
        (parsed.action === "save" || parsed.action === "complete") &&
        !(typeof data.claimed_by_user_id === "string" && data.claimed_by_user_id);

      const next = {
        ...data,
        sections,
        items: nextItems,
        status: nextStatus,
        claimed_by_user_id: shouldAutoClaim ? user.userDoc.id : data.claimed_by_user_id ?? null,
        claimed_by_username: shouldAutoClaim ? user.userDoc.username : data.claimed_by_username ?? null,
        claimed_at: shouldAutoClaim ? nowIso : data.claimed_at ?? null,
        sections_summary: buildSectionsSummary(visibleContext.visibleItems),
        score: buildExecutionScore(visibleContext.visibleItems),
        updated_at: now,
        completed_by_user_id:
          parsed.action === "complete" ? user.userDoc.id : data.completed_by_user_id ?? null,
        completed_by_username:
          parsed.action === "complete"
            ? user.userDoc.username
            : data.completed_by_username ?? null,
        completed_at: parsed.action === "complete" ? nowIso : data.completed_at ?? null,
        canceled_by_user_id:
          parsed.action === "cancel" ? user.userDoc.id : data.canceled_by_user_id ?? null,
        canceled_at: parsed.action === "cancel" ? nowIso : data.canceled_at ?? null,
      };

      tx.set(ref, next, { merge: true });
      tx.set(ref.collection("events").doc(), {
        type:
          parsed.action === "save"
            ? "item_updated"
            : parsed.action === "complete"
              ? "completed"
              : parsed.action === "reopen"
                ? "reopened"
                : "canceled",
        user_id: user.userDoc.id,
        username: user.userDoc.username,
        timestamp: now,
        metadata: {
          item_count: parsed.items.length,
          section_count: parsed.sections.length,
        },
      });

      return next;
    })) as Record<string, unknown>;

    let createdTaskIds: string[] = [];
    if (parsed.action === "complete") {
      const templateSnapshot = result.template_snapshot as FormTemplate | undefined;
      const templateItems = flattenTemplateItems(templateSnapshot);
      const templateItemsById = new Map(templateItems.map((item) => [item.id, item]));
      const items = Array.isArray(result.items) ? (result.items as Record<string, unknown>[]) : [];
      const itemsByTemplateId = new Map(
        items.map((item) => [String(item.template_item_id), item])
      );
      const taskEvents: Array<Record<string, unknown>> = [];

      const nextItems = [...items];
      for (let index = 0; index < nextItems.length; index += 1) {
        const item = nextItems[index];
        const templateItem = templateItemsById.get(String(item.template_item_id));
        if (!templateItem) continue;

        const triggers = Array.isArray(templateItem.task_triggers)
          ? (templateItem.task_triggers as FormTaskTrigger[])
          : [];
        if (triggers.length === 0) continue;

        const defaultItemTriggerMatched = shouldCreateTaskForItem(item);

        for (const trigger of triggers) {
          const triggerMatched = trigger.condition
            ? evaluateCondition(trigger.condition, itemsByTemplateId)
            : defaultItemTriggerMatched;
          if (!triggerMatched) continue;

          const dueDate =
            typeof trigger.sla_hours === "number"
              ? new Date(now.getTime() + trigger.sla_hours * 3600000).toISOString()
              : undefined;

          const ensured = await ensureTaskFromOrigin({
            workspaceId: user.workspace_id,
            actor: {
              user_id: user.userDoc.id,
              username: user.userDoc.username,
            },
            trigger,
            origin: {
              kind: "form_trigger",
              execution_id: executionId,
              template_item_id: String(item.template_item_id),
              template_section_id: String(item.template_section_id ?? item.section_id),
              details: {
                template_id: String(result.template_id ?? ""),
                template_name: String(result.template_name ?? ""),
                form_project_id: String(result.form_project_id ?? ""),
                unit_id: String(result.unit_id ?? ""),
                unit_name: String(result.unit_name ?? ""),
                occurred_at: now.toISOString(),
                answered_by_user_id: user.userDoc.id,
                answered_by_username: user.userDoc.username,
                item_title: templateItem.title,
                section_title:
                  typeof item.section_title === "string" ? item.section_title : "",
                answer: getExecutionItemAnswer(item),
              },
            },
            title: renderTemplateString(trigger.title_template, {
              executionId,
              execution: result,
              item,
              templateItem,
            }),
            description: trigger.description_template
              ? renderTemplateString(trigger.description_template, {
                  executionId,
                  execution: result,
                  item,
                  templateItem,
                })
              : [
                  `Formulário: ${String(result.template_name ?? "")}`,
                  `Unidade: ${String(result.unit_name ?? result.unit_id ?? "")}`,
                  `Pergunta: ${templateItem.title}`,
                  `Resposta: ${String(getExecutionItemAnswer(item) ?? "")}`,
                  `Respondido por: ${user.userDoc.username}`,
                  `Execução: /dashboard/forms/${executionId}/view`,
                ].join("\n"),
            dueDate,
          });

          createdTaskIds.push(ensured.task.id);
          taskEvents.push({
            type: "task_created",
            user_id: user.userDoc.id,
            username: user.userDoc.username,
            timestamp: now,
            metadata: {
              execution_id: executionId,
              task_id: ensured.task.id,
              template_item_id: item.template_item_id,
              template_section_id: item.template_section_id ?? item.section_id,
              trigger_id: trigger.id,
              created: ensured.created,
            },
          });

          nextItems[index] = {
            ...nextItems[index],
            linked_project_task_id: ensured.task.id,
            linked_project_task_status: ensured.task.status,
          };
        }
      }

      if (taskEvents.length > 0) {
        const batch = checklistDbAdmin.batch();
        batch.set(ref, { items: nextItems }, { merge: true });
        taskEvents.forEach((event) => {
          batch.set(ref.collection("events").doc(), event);
        });
        await batch.commit();
        result.items = nextItems as FormExecutionItem[];
      }
    }

    let analyticsReport: Record<string, unknown> | null = null;
    const executionForAnalytics = { id: executionId, ...result } as FormExecution;
    const templateForAnalytics =
      executionForAnalytics.template_snapshot as FormTemplate | undefined;

    if (
      parsed.action === "complete" &&
      templateForAnalytics &&
      hasEnabledAnalyticsConfig(templateForAnalytics.sections)
    ) {
      const [lookups, analyticsSettings, retention] = await Promise.all([
        loadGenerationLookups({
          db: checklistDbAdmin,
          workspaceId: user.workspace_id,
        }),
        getWorkspaceAnalyticsSettings(checklistDbAdmin, user.workspace_id),
        resolveRetentionForSubject(
          { db: checklistDbAdmin, workspaceId: user.workspace_id },
          "collaborator"
        ),
      ]);
      const report = await generateOccurrencesForExecution(
        { db: checklistDbAdmin, executionsCollection: "form_executions" },
        {
          execution: mapExecutionToAnalyticsView(executionForAnalytics),
          items: mapTemplateToAnalyticsViews(templateForAnalytics),
          lookups,
          workspaceTimezone: analyticsSettings.timezone,
          userId: user.userDoc.id,
          requestId: randomUUID(),
          mode: "complete",
          retention,
        }
      );
      const taskIntegrationDeps = {
        db: checklistDbAdmin,
        taskDb: dbAdmin,
        tasksCollection: "tasks",
      };
      const relinkReport = await relinkTasksForExecution(
        taskIntegrationDeps,
        user.workspace_id,
        executionId,
        user.userDoc.id
      );
      const occurrenceTasksReport = await ensureTasksForOccurrences(
        taskIntegrationDeps,
        {
          workspaceId: user.workspace_id,
          executionId,
          createdBy: user.userDoc.id,
          createTask: (seed) =>
            createTaskForOccurrenceSeed({
              seed,
              executionId,
              execution: result,
              template: templateForAnalytics,
              defaultTrigger: analyticsSettings.default_task_trigger,
              actor: {
                user_id: user.userDoc.id,
                username: user.userDoc.username,
              },
              workspaceId: user.workspace_id,
            }),
        }
      );
      analyticsReport = {
        ...report,
        relink: relinkReport,
        occurrence_tasks: occurrenceTasksReport,
      };
    } else if (parsed.action === "reopen") {
      const superseded = await supersedeOccurrencesForExecution(
        { db: checklistDbAdmin, executionsCollection: "form_executions" },
        user.workspace_id,
        executionId
      );
      const orphaned_links = await orphanLinksForExecution(
        {
          db: checklistDbAdmin,
          taskDb: dbAdmin,
          tasksCollection: "tasks",
        },
        user.workspace_id,
        executionId
      );
      analyticsReport = { superseded, orphaned_links };
    } else if (parsed.action === "cancel") {
      const cancelled = await cancelOccurrencesForExecution(
        { db: checklistDbAdmin, executionsCollection: "form_executions" },
        user.workspace_id,
        executionId
      );
      analyticsReport = { cancelled };
    }

    await logAction({
      workspace_id: user.workspace_id,
      user_id: user.userDoc.id,
      username: user.userDoc.username,
      module: "forms",
      action: `execution_${parsed.action}`,
      metadata: {
        execution_id: executionId,
        item_count: parsed.items.length,
        section_count: parsed.sections.length,
        created_task_ids: createdTaskIds,
        analytics: analyticsReport,
      },
    });

    return NextResponse.json({
      execution: {
        id: executionId,
        ...result,
      },
    });
  } catch (error) {
    return NextResponse.json(
      { error: "Falha ao atualizar execução." },
      { status: 400 }
    );
  }
});
