import { NextResponse, type NextRequest } from "next/server";
import { Webhook } from "svix";

import { deliveryStatusFromResendEvent, engagementStatusFromResendEvent, isDeliveryFailure } from "@/lib/email/resend-events";
import { extractAppointmentProposal, hashAsoToken } from "@/features/hr/aso/workflow";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import { dbAdmin } from "@/lib/firebase-admin";
import { maybeAdvanceAfterFirstAccess } from "@/lib/hr/onboarding-access-provisioning";
import { ingestPayrollInbound, payrollInboundRecipient } from "@/features/dp/payroll-cycle/inbound.server";
import { AppError } from "@/lib/observability/app-error";
import { createStandardSecurityEnforcer } from "@/lib/security/enforcer";
import { defineSecurityContract } from "@/lib/security/route-contract";
import { secureRoute } from "@/lib/security/secure-route.server";
import {
  ingestFinancialEmail,
  isFinancialInboundRecipient,
  retrieveReceivedEmail,
} from "@/features/financial/inbox/ingest.server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type ResendWebhookEvent = {
  type?: string;
  created_at?: string;
  data?: {
    email_id?: string;
    created_at?: string;
    to?: string[];
    subject?: string;
    from?: string;
    bounce?: { message?: string };
  };
};

function eventErrorMessage(event: ResendWebhookEvent, status: string) {
  const bounceMessage = event.data?.bounce?.message?.trim();
  if (bounceMessage) {
    return bounceMessage
      .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[e-mail]')
      .replace(/\b\d{11,}\b/g, '[identificador]')
      .slice(0, 500);
  }
  if (status === "bounced") return "O servidor do destinatário recusou permanentemente o e-mail.";
  if (status === "complained") return "O destinatário marcou a mensagem como spam.";
  if (status === "failed") return "O Resend informou uma falha definitiva no envio.";
  if (status === "suppressed") return "O Resend suprimiu o envio para proteger a reputação do domínio.";
  return null;
}

async function handlePost(request: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
  if (!secret) {
    console.error("[resend-webhook] RESEND_WEBHOOK_SECRET não configurado.");
    return NextResponse.json({ error: "Webhook não configurado." }, { status: 503 });
  }

  const rawBody = await request.text();
  let event: ResendWebhookEvent;
  try {
    event = new Webhook(secret).verify(rawBody, {
      "svix-id": request.headers.get("svix-id") ?? "",
      "svix-timestamp": request.headers.get("svix-timestamp") ?? "",
      "svix-signature": request.headers.get("svix-signature") ?? "",
    }) as ResendWebhookEvent;
  } catch {
    return NextResponse.json({ error: "Assinatura inválida." }, { status: 401 });
  }

  const eventId = request.headers.get("svix-id")?.trim() ?? "";
  const eventType = event.type ?? "";
  const deliveryStatus = deliveryStatusFromResendEvent(eventType);
  const engagementStatus = engagementStatusFromResendEvent(eventType);
  const emailId = event.data?.email_id?.trim() ?? "";
  const eventAt = event.created_at ?? event.data?.created_at ?? new Date().toISOString();
  if (!eventId || !emailId) {
    return NextResponse.json({ received: true, ignored: true });
  }

  if (eventType === "email.received") {
    const recipients = Array.isArray(event.data?.to) ? event.data.to : [];
    const token = recipients.map(value => value.match(/aso\+([^@]+)@/i)?.[1] ?? "").find(Boolean);
    const financialRecipient = isFinancialInboundRecipient(recipients);
    const payrollRecipient = payrollInboundRecipient(recipients);
    if (!token && !financialRecipient && !payrollRecipient) return NextResponse.json({ received: true, ignored: true });
    const apiKey = process.env.RESEND_API_KEY?.trim();
    if (!apiKey) return NextResponse.json({ error: "RESEND_API_KEY não configurada." }, { status: 503 });

    if (financialRecipient) {
      try {
        const received = await retrieveReceivedEmail(emailId, apiKey);
        const result = await ingestFinancialEmail({ eventId, eventAt, emailId, apiKey, received });
        return NextResponse.json({ received: true, matched: true, route: "financial_inbox", ...result });
      } catch (error) {
        console.error("[resend-webhook] Falha ao arquivar cobrança recebida.", error);
        return NextResponse.json({ error: "Falha ao arquivar a cobrança recebida." }, { status: 502 });
      }
    }

    if (payrollRecipient) {
      try {
        const received = await retrieveReceivedEmail(emailId, apiKey);
        const result = await ingestPayrollInbound({ eventId, eventAt, emailId, apiKey, recipient: payrollRecipient, received });
        return NextResponse.json({ received: true, route: "payroll", ...result });
      } catch (error) {
        throw new AppError({ code: 'PAYROLL_INBOUND_ARCHIVE_FAILED', kind: 'TRANSIENT_EXTERNAL',
          httpStatus: 502, safeMessage: 'Falha ao arquivar o extrato contábil.',
          metadata: { originCode: error instanceof AppError ? error.code : 'UNEXPECTED' } });
      }
    }

    const matches = await hrDbAdmin.collection("onboardingProcesses").where("asoClinicTokenHash", "==", hashAsoToken(token!)).limit(1).get();
    if (matches.empty) return NextResponse.json({ received: true, ignored: true });
    let received;
    try {
      received = await retrieveReceivedEmail(emailId, apiKey);
    } catch {
      return NextResponse.json({ error: "Falha ao obter o conteúdo do e-mail recebido." }, { status: 502 });
    }
    const sourceText = received.text?.trim() || received.html?.trim() || "";
    const proposal = extractAppointmentProposal(sourceText);
    const processDoc = matches.docs[0]; const processData = processDoc.data();
    const workflow = processData.asoWorkflow && typeof processData.asoWorkflow === "object" ? processData.asoWorkflow as Record<string, unknown> : {};
    const clinic = workflow.clinic && typeof workflow.clinic === "object" ? workflow.clinic as Record<string, unknown> : {};
    await Promise.all([
      processDoc.ref.set({ asoWorkflow: { ...workflow, status: "appointment_pending_review", clinic: { ...clinic, repliedAt: eventAt }, appointment: { ...proposal, instructions: null, source: "inbound_email", proposedAt: eventAt }, updatedAt: eventAt }, updatedAt: eventAt }, { merge: true }),
      processDoc.ref.collection("asoEvents").doc(eventId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 180)).set({ type: "CLINIC_EMAIL_REPLY_RECEIVED", at: eventAt, actorId: null, actorEmail: received.from ?? event.data?.from ?? null, providerEmailId: emailId, subject: received.subject ?? event.data?.subject ?? null, proposal }),
    ]);
    return NextResponse.json({ received: true, matched: true });
  }

  if (!deliveryStatus && !engagementStatus) return NextResponse.json({ received: true, ignored: true });

  const receiptRef = hrDbAdmin.collection("resendWebhookEvents").doc(eventId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 180));
  const priorReceipt = await receiptRef.get();
  if (priorReceipt.get("processedAt")) {
    return NextResponse.json({ received: true, duplicate: true });
  }

  await receiptRef.set({
    eventId,
    eventType,
    emailId,
    receivedAt: new Date().toISOString(),
    processedAt: null,
  }, { merge: true });

  const communications = await hrDbAdmin.collection("emailCommunications")
    .where("providerId", "==", emailId)
    .limit(5)
    .get();
  const affectedOnboardingIds = new Set<string>();

  for (const communication of communications.docs) {
    const data = communication.data();
    const previousWebhookAt = typeof data.webhookEventAt === "string" ? data.webhookEventAt : null;
    if (previousWebhookAt && new Date(previousWebhookAt).getTime() > new Date(eventAt).getTime()) continue;

    const onboardingId = typeof data.onboardingId === "string" ? data.onboardingId : "";
    const terminationId = typeof data.terminationId === "string" ? data.terminationId : "";
    const lastError = deliveryStatus ? eventErrorMessage(event, deliveryStatus) : null;
    await communication.ref.set({
      ...(deliveryStatus ? { status: deliveryStatus } : {}),
      webhookEventId: eventId,
      webhookEventAt: eventAt,
      updatedAt: new Date().toISOString(),
      ...(deliveryStatus === "delivered" ? { deliveredAt: eventAt } : {}),
      ...(engagementStatus === "opened" ? { openedAt: eventAt } : {}),
      ...(engagementStatus === "clicked" ? { clickedAt: eventAt } : {}),
      ...(deliveryStatus && isDeliveryFailure(deliveryStatus) ? { failedAt: eventAt, lastError } : {}),
    }, { merge: true });

    if (terminationId && ["termination_employee_completion", "termination_internal_reservations"].includes(String(data.category))) {
      const prefix = data.category === "termination_employee_completion"
        ? "employeeCompletion.communication"
        : "internalClosure.communication";
      const patch: Record<string, unknown> = {
        [`${prefix}.providerId`]: emailId,
      };
      if (deliveryStatus) patch[`${prefix}.status`] = deliveryStatus;
      if (deliveryStatus === "delivered") patch[`${prefix}.deliveredAt`] = eventAt;
      if (engagementStatus === "opened") patch[`${prefix}.openedAt`] = eventAt;
      if (engagementStatus === "clicked") patch[`${prefix}.clickedAt`] = eventAt;
      if (deliveryStatus && isDeliveryFailure(deliveryStatus)) patch[`${prefix}.lastError`] = lastError;
      await hrDbAdmin.collection("terminationProcesses").doc(terminationId).update({ ...patch, updatedAt: new Date().toISOString() });
    }

    if (onboardingId && ["aso_clinic_request", "aso_candidate_process_started", "aso_candidate_notice"].includes(String(data.category))) {
      const processRef = hrDbAdmin.collection("onboardingProcesses").doc(onboardingId);
      const processSnapshot = await processRef.get(); const process = processSnapshot.data() ?? {};
      const workflow = process.asoWorkflow && typeof process.asoWorkflow === "object" ? process.asoWorkflow as Record<string, unknown> : {};
      const key = data.category === "aso_clinic_request"
        ? "clinic"
        : data.category === "aso_candidate_process_started"
          ? "candidateStartNotification"
          : "candidateNotification";
      const current = workflow[key] && typeof workflow[key] === "object" ? workflow[key] as Record<string, unknown> : {};
      await processRef.set({ asoWorkflow: { ...workflow, [key]: { ...current, ...(deliveryStatus ? { emailStatus: deliveryStatus } : {}), ...(deliveryStatus === "delivered" ? { deliveredAt: eventAt } : {}), ...(engagementStatus === "opened" ? { openedAt: eventAt } : {}), ...(engagementStatus === "clicked" ? { clickedAt: eventAt } : {}), ...(deliveryStatus && isDeliveryFailure(deliveryStatus) ? { lastError } : {}) }, updatedAt: eventAt }, updatedAt: eventAt }, { merge: true });
    }

    if (onboardingId && data.category === "accountant_admission_request") {
      const processRef = hrDbAdmin.collection("onboardingProcesses").doc(onboardingId);
      const processSnapshot = await processRef.get(); const process = processSnapshot.data() ?? {};
      const workflow = process.accountantWorkflow && typeof process.accountantWorkflow === "object" ? process.accountantWorkflow as Record<string, unknown> : {};
      const currentEmail = workflow.email && typeof workflow.email === "object" ? workflow.email as Record<string, unknown> : {};
      await processRef.set({ accountantWorkflow: { ...workflow, email: { ...currentEmail, ...(deliveryStatus ? { status: deliveryStatus } : {}), ...(deliveryStatus === "delivered" ? { deliveredAt: eventAt } : {}), ...(engagementStatus === "opened" ? { openedAt: eventAt } : {}), ...(engagementStatus === "clicked" ? { clickedAt: eventAt } : {}), ...(deliveryStatus && isDeliveryFailure(deliveryStatus) ? { lastError } : {}) }, updatedAt: eventAt }, updatedAt: eventAt }, { merge: true });
    }

    const vacationId = typeof data.vacationId === "string" ? data.vacationId : "";
    if (vacationId && ["vacation_accountant_request", "vacation_receipt_correction"].includes(String(data.category))) {
      const vacationRef = dbAdmin.collection("dp_vacations").doc(vacationId);
      await dbAdmin.runTransaction(async (transaction) => {
        const vacation = await transaction.get(vacationRef);
        if (!vacation.exists) return;
        const workflow = vacation.get("workflow");
        if (!workflow || typeof workflow !== "object" || Array.isArray(workflow)) return;
        const currentWorkflow = workflow as Record<string, unknown>;
        const accountant = currentWorkflow.accountant && typeof currentWorkflow.accountant === "object" && !Array.isArray(currentWorkflow.accountant)
          ? currentWorkflow.accountant as Record<string, unknown>
          : {};
        const lastError = deliveryStatus ? eventErrorMessage(event, deliveryStatus)?.slice(0, 500) ?? null : null;
        transaction.update(vacationRef, {
          workflow: {
            ...currentWorkflow,
            accountant: {
              ...accountant,
              ...(deliveryStatus ? { emailStatus: deliveryStatus } : {}),
              ...(deliveryStatus === "delivered" ? { deliveredAt: eventAt } : {}),
              ...(engagementStatus === "opened" ? { openedAt: eventAt } : {}),
              ...(deliveryStatus && isDeliveryFailure(deliveryStatus) ? { status: "failed", lastError } : {}),
            },
            updatedAt: eventAt,
          },
          updatedAt: new Date(eventAt),
        });
      });
    }

    const linkEmailField = data.category === "onboarding_document_return" ? "documentResubmissionEmail"
      : data.category === "onboarding_public_link" ? "publicLinkEmail" : null;
    if (onboardingId && linkEmailField && deliveryStatus && isDeliveryFailure(deliveryStatus)) {
      const processRef = hrDbAdmin.collection("onboardingProcesses").doc(onboardingId);
      const current = await processRef.get();
      // Só o aviso mais recente muda a tela; um retorno antigo não desfaz um reenvio.
      if (current.get(`${linkEmailField}.communicationId`) === communication.id) {
        await processRef.update({ [`${linkEmailField}.status`]: "failed" });
      }
    }

    if (!deliveryStatus || !onboardingId || data.event !== "first_access") continue;
    affectedOnboardingIds.add(onboardingId);
    await hrDbAdmin.collection("onboardingProcesses").doc(onboardingId).set({
      accessProvisioning: {
        status: isDeliveryFailure(deliveryStatus)
          ? "failed"
          : deliveryStatus === "delivered"
            ? "awaiting_password"
            : "awaiting_delivery",
        email: {
          status: deliveryStatus,
          providerId: emailId,
          recipient: Array.isArray(event.data?.to) ? event.data?.to[0] ?? null : null,
          lastEventAt: eventAt,
          lastError,
          ...(deliveryStatus === "delivered" ? { deliveredAt: eventAt } : {}),
          ...(isDeliveryFailure(deliveryStatus) ? { failedAt: eventAt } : {}),
        },
      },
      updatedAt: new Date().toISOString(),
    }, { merge: true });

    if (isDeliveryFailure(deliveryStatus)) {
      await hrDbAdmin.collection("hrNotifications").doc(`email_delivery_${onboardingId}_first_access`).set({
        type: "email_delivery_failure",
        status: "pending",
        onboardingId,
        title: "O e-mail de primeiro acesso não foi entregue",
        message: lastError,
        channels: ["in_app"],
        recipient: { strategy: "hr_pool" },
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      }, { merge: true });
    }
  }

  for (const onboardingId of affectedOnboardingIds) {
    await maybeAdvanceAfterFirstAccess(onboardingId);
  }

  await receiptRef.set({
    processedAt: new Date().toISOString(),
    matchedCommunications: communications.size,
  }, { merge: true });
  return NextResponse.json({ received: true });
}

type StaticRouteContext = { params: Promise<Record<string, never>> };
const contract = defineSecurityContract({ schemaVersion: 1, id: 'webhooks.resend.receive', version: 1,
  surface: { method: 'POST', path: '/api/webhooks/resend' }, exposure: 'internal-service',
  identity: { kind: 'signed-webhook', provider: 'resend' }, authorization: { kind: 'none' }, resourceScope: { kind: 'none' },
  input: { kind: 'schema', schema: 'resend.webhook', unknownFields: 'strip' },
  effects: { mode: 'external', audit: 'server-authoritative' }, errorExposure: 'sanitized' });
const enforcer = createStandardSecurityEnforcer<NextRequest, StaticRouteContext, unknown, true, Record<string, unknown>, undefined>(contract, {
  async authenticate({ request }) {
    const secret = process.env.RESEND_WEBHOOK_SECRET?.trim();
    if (!secret) throw new AppError({ code: 'RESEND_WEBHOOK_UNAVAILABLE', kind: 'TRANSIENT_EXTERNAL', httpStatus: 503, safeMessage: 'Webhook indisponível.' });
    try {
      new Webhook(secret).verify(await request.clone().text(), {
        'svix-id': request.headers.get('svix-id') ?? '',
        'svix-timestamp': request.headers.get('svix-timestamp') ?? '',
        'svix-signature': request.headers.get('svix-signature') ?? '',
      });
    } catch { throw new AppError({ code: 'RESEND_WEBHOOK_SIGNATURE_INVALID', kind: 'AUTHENTICATION', safeMessage: 'Assinatura inválida.' }); }
    return true as const;
  },
  async parseInput({ request }) {
    const value = await request.clone().json().catch(() => null);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new AppError({ code: 'RESEND_WEBHOOK_INPUT_INVALID', kind: 'VALIDATION', safeMessage: 'Evento inválido.' });
    return value as Record<string, unknown>;
  },
});
export const POST = secureRoute({ contract, enforcer }, ({ request }) => handlePost(request));
