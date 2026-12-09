import 'server-only';
import type { Firestore } from 'firebase-admin/firestore';
import { mergeAutentiqueStatus, mergeAutentiqueParticipantStatus, parseAutentiqueWebhook,
  participantPatchFromAutentiqueWebhook, verifyAutentiqueWebhookSignature } from '@/lib/autentique-core';
import { hrDbAdmin } from '@/lib/firebase-rh-admin';
import { projectPayrollSignatureEvent } from '@/features/dp/payroll-cycle/payroll-signature.server';
import { AppError } from '@/lib/observability/app-error';
import { reportSystemError } from '@/lib/observability/reporter';

type WebhookDependencies = { hrDb: Firestore; projectPayroll: typeof projectPayrollSignatureEvent };
const defaults: WebhookDependencies = { hrDb: hrDbAdmin, projectPayroll: projectPayrollSignatureEvent };

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export async function processAutentiqueWebhookRequest(request: Request, injected: Partial<WebhookDependencies> = {}) {
  const deps = { ...defaults, ...injected };
  const secret = process.env.AUTENTIQUE_WEBHOOK_SECRET?.trim();
  if (!secret) {
    reportSystemError({ error: new AppError({ code: 'AUTENTIQUE_WEBHOOK_UNAVAILABLE', kind: 'TRANSIENT_EXTERNAL',
      httpStatus: 503, safeMessage: 'Webhook indisponível.' }), source: 'autentique-webhook',
      operation: 'verify-configuration', routeOrJob: '/api/webhooks/autentique' });
    return Response.json({ error: "Webhook indisponível." }, { status: 503 });
  }

  const rawBody = await request.text();
  if (
    !verifyAutentiqueWebhookSignature({
      rawBody,
      signature: request.headers.get("x-autentique-signature"),
      secret,
    })
  ) {
    return Response.json({ error: "Assinatura inválida." }, { status: 401 });
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return Response.json({ error: "JSON inválido." }, { status: 400 });
  }
  const event = parseAutentiqueWebhook(payload);
  if (!event) {
    return Response.json({ error: "Evento inválido." }, { status: 400 });
  }

  const eventRef = deps.hrDb.collection("hrAutentiqueWebhookEvents").doc(event.id);
  const alreadyProcessed = await eventRef.get();
  if (alreadyProcessed.exists) return Response.json({ received: true, duplicate: true });

  let signatureRequestId: string | null = null;
  let eventSubjectKeys: string[] = [];
  if (event.providerDocumentId) {
    const matches = await deps.hrDb
      .collection("hrSignatureRequests")
      .where("providerDocumentId", "==", event.providerDocumentId)
      .limit(1)
      .get();
    const requestDoc = matches.docs[0];
    if (requestDoc) {
      signatureRequestId = requestDoc.id;
      const requestSubjectKeys = requestDoc.get('subjectKeys');
      eventSubjectKeys = Array.isArray(requestSubjectKeys)
        ? requestSubjectKeys.filter((key: unknown): key is string => typeof key === 'string' && key.length > 0)
        : [];
      const object = record(event.object);
      const files = record(object.files);
      if (requestDoc.get('purpose') === 'payroll_person_package') {
        let projected: Awaited<ReturnType<typeof projectPayrollSignatureEvent>>;
        try {
          projected = await deps.projectPayroll({ signatureRequestId: requestDoc.id,
            providerDocumentId: event.providerDocumentId, providerSignatureId: event.providerSignatureId,
            eventId: event.id, eventType: event.type, at: event.createdAt ?? new Date().toISOString(),
            signedUrl: typeof files.signed === 'string' ? files.signed : null });
        } catch {
          // No business status or event dedupe is committed: the provider may redeliver this exact event.
          if (event.type === 'document.finished')
            return Response.json({ received: false, retryable: true }, { status: 503 });
          throw new Error('Payroll signature event could not be projected.');
        }
        if (event.type === 'document.finished' && projected.status !== 'signed') {
          return Response.json({ received: false, retryable: true }, { status: 503 });
        }
        // Business status is changed only by the validated payroll projector. Provider facts are separate.
        await requestDoc.ref.set({ providerLastEvent: event.type, providerLastEventId: event.id,
          providerEventAt: event.createdAt, providerSignatureId: event.providerSignatureId,
          ...(event.type === 'signature.rejected' ? { status: 'rejected' } : {}),
          ...(event.type === 'signature.viewed' ? { viewedAt: event.createdAt } : {}),
          updatedAt: new Date().toISOString() }, { merge: true });
        await eventRef.create({ eventId: event.id, type: event.type,
          providerDocumentId: event.providerDocumentId, providerSignatureId: event.providerSignatureId,
          signatureRequestId, subjectKeys: eventSubjectKeys,
          eventCreatedAt: event.createdAt, receivedAt: new Date().toISOString() });
        return Response.json({ received: true });
      }
      // Legacy purposes retain their existing projector/archive path; load only for those requests.
      const [{ after }, { archiveAutentiqueSignedDocument },
        { markTerminationDocumentSigned, markTerminationIdentitySigned },
        { syncVacationNoticeSignatureRequest }, { syncVacationReceiptSignatureRequest },
        { reportSystemError }, { archiveAndProjectAssetCustodyTerm, projectAssetCustodyTermSignature }] = await Promise.all([
        import('next/server'), import('@/features/hr/documents/signature-workflow.server'),
        import('@/features/hr/termination/server'), import('@/features/hr/vacations/server'),
        import('@/features/hr/vacations/payment-completion.server'), import('@/lib/observability'),
        import('@/features/assets/custody-term.server')]);
      const mail = record(object.mail);
      const status = mergeAutentiqueStatus(requestDoc.get("status"), event.type);
      const participantEvent = participantPatchFromAutentiqueWebhook(event);
      const participants = record(requestDoc.get("participants"));
      const currentParticipant = event.providerSignatureId
        ? record(participants[event.providerSignatureId])
        : {};
      const participantPatch = event.providerSignatureId
        ? {
            participants: {
              [event.providerSignatureId]: {
                ...currentParticipant,
                ...(participantEvent.name ? { name: participantEvent.name } : {}),
                ...(participantEvent.email ? { email: participantEvent.email } : {}),
                status: mergeAutentiqueParticipantStatus(
                  currentParticipant.status,
                  event.type,
                ),
                ...(participantEvent.emailSentAt ? { emailSentAt: participantEvent.emailSentAt } : {}),
                ...(participantEvent.emailDeliveredAt ? { emailDeliveredAt: participantEvent.emailDeliveredAt } : {}),
                ...(participantEvent.emailOpenedAt ? { emailOpenedAt: participantEvent.emailOpenedAt } : {}),
                ...(participantEvent.viewedAt ? { viewedAt: participantEvent.viewedAt } : {}),
                ...(participantEvent.signedAt ? { signedAt: participantEvent.signedAt } : {}),
                ...(participantEvent.rejectedAt ? { rejectedAt: participantEvent.rejectedAt } : {}),
                ...(typeof mail.reason === "string"
                  ? { deliveryFailureReason: mail.reason.slice(0, 500) }
                  : {}),
                ...(participantEvent.lastIp ? { lastIp: participantEvent.lastIp } : {}),
                ...(participantEvent.lastPort ? { lastPort: participantEvent.lastPort } : {}),
                updatedAt: event.createdAt ?? new Date().toISOString(),
              },
            },
          }
        : {};
      const emailDeliveryStatus =
        event.type === "signature.delivery_failed" || typeof mail.refused === "string"
          ? "failed"
          : typeof mail.delivered === "string"
            ? "delivered"
            : typeof mail.sent === "string"
              ? "sent"
              : null;
      await requestDoc.ref.set(
        {
          status,
          providerLastEvent: event.type,
          providerLastEventId: event.id,
          providerEventAt: event.createdAt,
          providerSignatureId: event.providerSignatureId,
          ...participantPatch,
          ...(typeof files.signed === "string"
            ? { signedFileUrl: files.signed }
            : {}),
          ...(emailDeliveryStatus ? { emailDeliveryStatus } : {}),
          ...(typeof mail.sent === "string" ? { emailSentAt: mail.sent } : {}),
          ...(typeof mail.delivered === "string"
            ? { emailDeliveredAt: mail.delivered }
            : {}),
          ...(typeof mail.reason === "string"
            ? { emailDeliveryError: mail.reason }
            : {}),
          ...(event.type === "signature.viewed"
            ? { viewedAt: event.createdAt }
            : {}),
          ...(event.type === "document.finished"
            ? { signedAt: event.createdAt }
            : {}),
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      );
      const workflowDocumentId = requestDoc.get("workflowDocumentId");
      const workflowDocumentIds = Array.isArray(requestDoc.get("workflowDocumentIds"))
        ? requestDoc.get("workflowDocumentIds").filter((value: unknown): value is string => typeof value === "string" && !!value)
        : [];
      if (typeof workflowDocumentId === "string" && workflowDocumentId && !workflowDocumentIds.includes(workflowDocumentId)) {
        workflowDocumentIds.push(workflowDocumentId);
      }
      const terminationId = requestDoc.get("terminationId");
      const purpose = requestDoc.get("purpose");
      const vacationId = requestDoc.get("vacationId");
      if (workflowDocumentIds.length) {
        const workflowStatus = event.type === "document.finished" ? "signed" : status;
        const batch = deps.hrDb.batch();
        workflowDocumentIds.forEach((id: string) => batch.set(
          deps.hrDb.collection("hrSignatureDocuments").doc(id),
          {
            status: workflowStatus,
            providerLastEvent: event.type,
            providerLastEventId: event.id,
            providerEventAt: event.createdAt,
            ...(emailDeliveryStatus ? { emailStatus: emailDeliveryStatus } : {}),
            ...(typeof mail.sent === "string" ? { emailSentAt: mail.sent } : {}),
            ...(typeof mail.delivered === "string" ? { emailDeliveredAt: mail.delivered } : {}),
            ...(typeof mail.reason === "string" ? { emailDeliveryError: mail.reason } : {}),
            ...(event.type === "signature.viewed" ? { viewedAt: event.createdAt } : {}),
            ...(event.type === "document.finished" ? { signedAt: event.createdAt } : {}),
            updatedAt: new Date().toISOString(),
          },
          { merge: true },
        ));
        await batch.commit();
      }
      if (purpose !== "payroll_person_package" &&
        event.type === "document.finished" &&
        typeof files.signed === "string" &&
        files.signed
      ) {
        after(async () => {
          try {
            if (typeof terminationId === "string" && purpose === "termination_request_identity") {
              await markTerminationIdentitySigned({ terminationId, signedUrl: files.signed as string, signedAt: event.createdAt ?? new Date().toISOString() });
            } else if (typeof terminationId === "string" && purpose === "termination_final_document" && typeof requestDoc.get("terminationDocumentId") === "string") {
              await markTerminationDocumentSigned({ terminationId, documentId: requestDoc.get("terminationDocumentId"), signedUrl: files.signed as string, signedAt: event.createdAt ?? new Date().toISOString() });
            } else if (typeof vacationId === "string" && purpose === "vacation_notice") {
              await syncVacationNoticeSignatureRequest({ vacationId, signatureRequestId: requestDoc.id });
            } else if (typeof vacationId === "string" && purpose === "vacation_receipt") {
              await syncVacationReceiptSignatureRequest({ vacationId, signatureRequestId: requestDoc.id });
            } else if (purpose === "asset_custody_term") {
              await archiveAndProjectAssetCustodyTerm({ signatureRequestId: requestDoc.id, signedUrl: files.signed as string, signedAt: event.createdAt, eventId: event.id });
            } else {
              await archiveAutentiqueSignedDocument({
                signatureRequestId: requestDoc.id,
                signedUrl: files.signed as string,
                signedAt: event.createdAt,
                confirmedByEventId: event.id,
              });
            }
          } catch (error) {
            const reference = reportSystemError({
              error,
              source: "api",
              operation: "archive-autentique-signed-document",
              routeOrJob: "/api/webhooks/autentique",
              metadata: { vacationId, signatureRequestId: requestDoc.id, purpose },
            });
            await requestDoc.ref.set({
              archiveStatus: "failed",
              archiveError: "Não foi possível arquivar o documento assinado.",
              archiveEventId: reference.eventId,
              updatedAt: new Date().toISOString(),
            }, { merge: true });
            if (purpose === "asset_custody_term") await projectAssetCustodyTermSignature(requestDoc.id).catch(() => undefined);
          }
        });
      } else if (purpose === "asset_custody_term") {
        after(async () => { await projectAssetCustodyTermSignature(requestDoc.id).catch(() => undefined); });
      } else if (typeof vacationId === "string" && (purpose === "vacation_notice" || purpose === "vacation_receipt")) {
        after(async () => {
          try {
            if (purpose === "vacation_notice") {
              await syncVacationNoticeSignatureRequest({ vacationId, signatureRequestId: requestDoc.id });
            } else {
              await syncVacationReceiptSignatureRequest({ vacationId, signatureRequestId: requestDoc.id });
            }
          } catch (error) {
            const reference = reportSystemError({
              error,
              source: "api",
              operation: purpose === "vacation_notice"
                ? "project-vacation-notice-signature"
                : "project-vacation-receipt-signature",
              routeOrJob: "/api/webhooks/autentique",
              metadata: { vacationId, signatureRequestId: requestDoc.id },
            });
            await requestDoc.ref.set({
              vacationProjectionStatus: "failed",
              vacationProjectionEventId: reference.eventId,
              updatedAt: new Date().toISOString(),
            }, { merge: true }).catch(() => undefined);
          }
        });
      }
    }
  }

  if (event.type === 'document.finished' && !signatureRequestId)
    return Response.json({ received: false, retryable: true }, { status: 503 });
  await eventRef.create({
    eventId: event.id,
    type: event.type,
    providerDocumentId: event.providerDocumentId,
    providerSignatureId: event.providerSignatureId,
    signatureRequestId,
    subjectKeys: eventSubjectKeys,
    eventCreatedAt: event.createdAt,
    receivedAt: new Date().toISOString(),
  });
  return Response.json({ received: true });
}
