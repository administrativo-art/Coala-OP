import type { NextRequest } from "next/server";
import { z } from "zod";
import { cliReadPath, verifyCliReadProof } from "@/lib/cli-read-proof";
import { authAdmin, dbAdmin } from "@/lib/firebase-admin";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { AppError } from "@/lib/observability/app-error";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import { sessionVersionsMatch } from "@/lib/session-version";
import { WORKSPACE_ID } from "@/lib/workspace";
import { hasCurrentProfileCompliance } from "@/features/hr/profile-compliance-access.server";
import { paymentRequestRef } from "@/features/financial/payment-requests/repository.server";

export const runtime = "nodejs";

type RouteContext = { params: Promise<Record<string, never>> };
type Actor = { uid: string; profileId: string | null; tokenAdmin: boolean };

const uidSchema = z.string().min(1).max(128).regex(/^[^/\s]+$/);
const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((value) => {
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.valueOf()) && date.toISOString().slice(0, 10) === value;
});
const dateRangeSchema = z.object({ from: daySchema, to: daySchema }).strict().refine(({ from, to }) => {
  const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
  return days >= 0 && days < 31;
});
const expenseLimit = 100;

function unauthorized() {
  return new AppError({ code: "CLI_READ_AUTHORIZATION_INVALID", kind: "AUTHENTICATION", safeMessage: "Pareie ou reative o acesso de consulta da CLI." });
}

const contract = defineSecurityContract({
  schemaVersion: 1,
  id: "financial.cli-provisions.read",
  version: 1,
  surface: { method: "GET", path: cliReadPath },
  exposure: "authenticated",
  identity: { kind: "custom", strategy: "cli-read-key", guarantees: ["authenticated-user", "active-user"] },
  authorization: { kind: "permission", action: "financial.cli-provisions.read" },
  resourceScope: { kind: "workspace" },
  input: { kind: "schema", schema: "financial.cli-provisions.date-range", unknownFields: "reject" },
  effects: { mode: "read", audit: "server-authoritative" },
  errorExposure: "sanitized",
});

const enforcer = createStandardSecurityEnforcer<NextRequest, RouteContext, unknown, Actor, z.infer<typeof dateRangeSchema>, { workspace: string }>(contract, {
  async authenticate({ request }) {
    const uid = uidSchema.safeParse(request.headers.get("x-coala-cli-user"));
    const signature = request.headers.get("x-coala-cli-signature");
    const timestamp = request.headers.get("x-coala-cli-timestamp");
    if (!uid.success || !signature || !timestamp || signature.length !== 86) throw unauthorized();
    const user = await dbAdmin.collection("users").doc(uid.data).get();
    const grant = user.get("cliReadGrant");
    if (!user.exists || user.get("isActive") === false || !hasCurrentProfileCompliance(user.data() ?? {})
      || typeof grant?.publicKey !== "string"
      || typeof grant.pairedAt !== "string" || !Number.isFinite(Date.parse(grant.pairedAt))
      || !sessionVersionsMatch(grant.sessionVersion, user.get("sessionVersion"))
      || !verifyCliReadProof({ uid: uid.data, signature, timestamp, publicKey: grant.publicKey, query: request.nextUrl.search, now: Date.now() })) {
      throw unauthorized();
    }
    const account = await authAdmin.getUser(uid.data).catch((error: unknown) => {
      if ((error as { code?: string })?.code === "auth/user-not-found") throw unauthorized();
      throw error;
    });
    if (account.disabled || Date.parse(account.tokensValidAfterTime ?? "") > Date.parse(grant.pairedAt)) throw unauthorized();
    const rawProfile = user.get("profileId");
    const profileId = typeof rawProfile === "string" && rawProfile ? rawProfile : null;
    return { uid: uid.data, profileId, tokenAdmin: !account.customClaims?.profileId && account.customClaims?.isDefaultAdmin === true };
  },
  parseInput({ request }) {
    const entries = [...request.nextUrl.searchParams];
    const parsed = dateRangeSchema.safeParse(Object.fromEntries(entries));
    if (entries.length !== 2 || !parsed.success) throw new AppError({ code: "CLI_READ_INVALID_RANGE", kind: "VALIDATION" });
    return parsed.data;
  },
  loadResource: () => ({ workspace: WORKSPACE_ID }),
  assertScope: ({ resource }) => {
    if (resource.workspace !== WORKSPACE_ID) throw new AppError({ code: "CLI_READ_WORKSPACE_FORBIDDEN", kind: "AUTHORIZATION" });
  },
  async authorize({ actor }) {
    const admin = actor.profileId
      ? (await dbAdmin.collection("profiles").doc(actor.profileId).get()).get("isDefaultAdmin") === true
      : actor.tokenAdmin;
    if (!admin) throw new AppError({ code: "CLI_READ_ADMIN_REQUIRED", kind: "AUTHORIZATION" });
  },
});

function workspaceRecord(data: FirebaseFirestore.DocumentData | undefined, workspace: string) {
  return data && (data.workspaceId == null || data.workspaceId === workspace);
}

function documentId(value: unknown): value is string {
  return typeof value === "string" && /^[A-Za-z0-9_-]{1,180}$/.test(value);
}

function attachedBoleto(data: FirebaseFirestore.DocumentData | undefined) {
  return Boolean(data?.boletoAttachment || (Array.isArray(data?.installments)
    && data.installments.some((entry: FirebaseFirestore.DocumentData) => entry?.boletoAttachment)));
}

export const GET = secureRoute({ contract, enforcer }, async ({ security }) => {
  const { actor, input, resource } = security;
  const from = new Date(input.from + "T03:00:00Z");
  const end = new Date(Date.parse(input.to + "T03:00:00Z") + 86_400_000);
  const expenses = financialDbAdmin.collection("expenses");
  const result = await expenses.where("dueDate", ">=", from).where("dueDate", "<", end).limit(expenseLimit + 1).get();
  if (result.size > expenseLimit) {
    throw new AppError({ code: "CLI_READ_RANGE_TOO_LARGE", kind: "VALIDATION", safeMessage: "Mais de 100 despesas no intervalo. Consulte um período menor." });
  }

  const rows = result.docs.filter((doc) => workspaceRecord(doc.data(), resource.workspace));
  const relatedIds = [...new Set(rows.flatMap((doc) => [doc.get("reconciledExpenseId"), doc.get("replacedByExpenseId")]).filter(documentId))];
  const related = relatedIds.length ? await financialDbAdmin.getAll(...relatedIds.map((id) => expenses.doc(id))) : [];
  const relatedById = new Map(related.filter((doc) => workspaceRecord(doc.data(), resource.workspace)).map((doc) => [doc.id, doc.data()]));
  const expenseIds = [...new Set([...rows.map((doc) => doc.id), ...relatedById.keys()])];
  const requestIds = [...new Set([...rows, ...related].filter((doc) => workspaceRecord(doc.data(), resource.workspace))
    .flatMap((doc) => {
      const installments: unknown = doc.get("installments");
      return [doc.get("paymentRequestId"), ...(Array.isArray(installments) ? installments.map((item) => item?.paymentRequestId) : [])];
    }).filter(documentId))];
  if (requestIds.length > 200) throw new AppError({ code: "CLI_READ_TOO_MANY_LINKS", kind: "VALIDATION" });

  const batches = Array.from({ length: Math.ceil(expenseIds.length / 30) }, (_, index) => expenseIds.slice(index * 30, index * 30 + 30));
  const [searches, direct] = await Promise.all([
    Promise.all(batches.map((ids) => paymentRequestRef(ids[0]).parent.where("expenseId", "in", ids).limit(201).get())),
    requestIds.length ? financialDbAdmin.getAll(...requestIds.map(paymentRequestRef)) : [],
  ]);
  const paymentSearchTruncated = searches.some((search) => search.size > 200);
  const payments = new Map([...searches.flatMap((search) => search.docs.slice(0, 200)), ...direct]
    .filter((doc) => workspaceRecord(doc.data(), resource.workspace)).map((doc) => [doc.id, doc.data()!]));

  const items = rows.map((doc) => {
    const expense = doc.data();
    const ids = [doc.id, expense.replacedByExpenseId, expense.reconciledExpenseId].filter(documentId);
    const records = [expense, ...ids.filter((id) => id !== doc.id).map((id) => relatedById.get(id)).filter((record) => record !== undefined)];
    const exactIds = new Set(records.flatMap((record) => [record.paymentRequestId,
      ...(Array.isArray(record.installments) ? record.installments.map((item) => item?.paymentRequestId) : [])]).filter(documentId));
    const linked = [...payments].filter(([id, data]) => ids.includes(data.expenseId)
      || (exactIds.has(id) && data.expenseId == null));
    const matchedIds = new Set(linked.map(([id]) => id));
    return {
      id: doc.id,
      description: expense.description ?? null,
      dueDate: typeof expense.dueDate?.toDate === "function" ? expense.dueDate.toDate().toISOString() : null,
      amount: expense.totalValue ?? null,
      status: expense.status ?? null,
      provisionType: expense.provisionType ?? null,
      isForecast: expense.isForecast === true,
      boletoAttached: records.some(attachedBoleto),
      unresolvedPaymentLink: [...exactIds].some((id) => !matchedIds.has(id)),
      payments: linked.map(([id, data]) => ({
        id, status: data.status ?? null, bankStatus: data.bankStatus ?? null,
        interReferencePresent: Boolean(data.interRequestId),
        scheduledFor: data.bankScheduledFor ?? data.scheduledFor ?? null,
        schedulingObservedAt: data.bankSchedulingObservedAt ?? null,
        liquidationObservedAt: data.bankLiquidationObservedAt ?? null,
        amount: data.amount ?? null,
      })),
    };
  });
  console.info("coala.cli-provisions.read", { userId: actor.uid, workspace: resource.workspace, from: input.from, to: input.to, count: items.length });
  return Response.json({ items, paymentSearchTruncated, bankSource: "last-recorded-in-coala" }, {
    headers: { "Cache-Control": "private, no-store" },
  });
});
