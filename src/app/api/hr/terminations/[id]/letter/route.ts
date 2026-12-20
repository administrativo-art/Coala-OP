import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";

import { replaceTerminationLetter, terminationContext } from "@/features/hr/termination/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = secureRoute(employeeRoute<{ params: Promise<{ id: string }> }>("POST", "/api/hr/terminations/[id]/letter", "hr-terminations-id-letter-post", a => Boolean(a.decoded.uid && a.userDoc.id)), async ({ request, routeContext: { params } }) => {
  try {
    const context = await terminationContext(request);
    const data = await request.formData();
    const letter = data.get("letter");
    if (!(letter instanceof File)) throw new Error("Anexe a nova carta manuscrita.");
    const process = await replaceTerminationLetter({
      context,
      id: (await params).id,
      file: letter,
      handwrittenLetterConfirmed: data.get("handwrittenConfirmed") === "true",
    });
    return NextResponse.json({ process });
  } catch (error) {
    const message = "Falha ao substituir a carta.";
    return NextResponse.json({ error: message }, { status: error instanceof Error && /permissão|autenticad/i.test(error.message) ? 403 : 400 });
  }
});
