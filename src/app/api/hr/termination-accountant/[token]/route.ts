import { secureRoute } from "@/lib/security/secure-route.server";
import { portalRoute } from "@/lib/security/portal-route.server";
import { NextResponse } from "next/server";
import { getTerminationByAccountantToken, uploadAccountantDocuments } from "@/features/hr/termination/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function error(error: unknown) { return NextResponse.json({ error: "Falha no portal." }, { status: 400 }); }

export const GET = secureRoute(portalRoute("GET", "/api/hr/termination-accountant/[token]", getTerminationByAccountantToken), async ({ routeContext: { params }, security }) => {
  try {
    const process = security.actor;
    return NextResponse.json({
      process: {
        employeeName: process.employeeName,
        protocol: process.request.protocol,
        unitName: process.unitName,
        employer: process.employer ? {
          legalName: process.employer.legalName,
          tradeName: process.employer.tradeName,
          cnpj: process.employer.cnpj,
        } : null,
        jobRoleName: process.jobRoleName,
        notice: process.notice,
        status: process.accountant?.status ?? "not_started",
        correctionMessage: process.accountant?.correctionMessage ?? null,
        grossAmount: process.accountant?.grossAmount ?? null,
        discountAmount: process.accountant?.discountAmount ?? null,
        netAmount: process.accountant?.netAmount ?? null,
        noPaymentDue: process.accountant?.noPaymentDue ?? false,
        paymentDueDate: process.accountant?.paymentDueDate ?? process.notice?.legalPaymentDueDate ?? null,
        documents: process.documents
          .filter((document) => document.type === "accountant_document" && document.isCurrent !== false)
          .map((document) => ({ id: document.id, label: document.label, kind: document.documentKind, version: document.version ?? 1, auditStatus: document.auditStatus, correctionReason: document.correctionReason ?? null })),
      },
    });
  } catch (cause) { return error(cause); }
});

export const POST = secureRoute(portalRoute("POST", "/api/hr/termination-accountant/[token]", getTerminationByAccountantToken), async ({ request, routeContext: { params } }) => {
  try {
    const data = await request.formData();
    const files = [
      ...data.getAll("trct").filter((value): value is File => value instanceof File && value.size > 0).map((file) => ({ file, kind: "trct" as const })),
      ...data.getAll("calculationStatement").filter((value): value is File => value instanceof File && value.size > 0).map((file) => ({ file, kind: "calculation_statement" as const })),
      ...data.getAll("other").filter((value): value is File => value instanceof File && value.size > 0).map((file) => ({ file, kind: "other" as const })),
    ];
    const numeric = (name: string) => {
      const value = String(data.get(name) ?? "").replace(",", ".").trim();
      return value ? Number(value) : null;
    };
    await uploadAccountantDocuments({
      token: (await params).token,
      files,
      grossAmount: numeric("grossAmount"),
      discountAmount: numeric("discountAmount"),
      netAmount: numeric("netAmount"),
      noPaymentDue: data.get("noPaymentDue") === "true",
      paymentDueDate: String(data.get("paymentDueDate") ?? "").trim() || null,
    });
    return NextResponse.json({ ok: true });
  } catch (cause) { return error(cause); }
});
