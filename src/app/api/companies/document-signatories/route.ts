import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";

import {
  canUpdateCompany,
} from "@/app/api/companies/_auth";
import { dbAdmin } from "@/lib/firebase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function text(...values: unknown[]) {
  for (const value of values) {
    if (typeof value === "string" && value.trim()) return value.trim();
  }
  return "";
}

export const GET = secureRoute(employeeRoute(
  "GET", "/api/companies/document-signatories", "companies.canUpdateCompany", canUpdateCompany,
), async ({ security }) => {
  const context = security.actor;
  if (!context) {
    return NextResponse.json({ error: "Não autorizado." }, { status: 401 });
  }
  if (!canUpdateCompany(context)) {
    return NextResponse.json(
      { error: "Sem permissão para definir o responsável pela assinatura." },
      { status: 403 },
    );
  }

  const users = await dbAdmin.collection("users").get();
  const options = users.docs
    .filter((user) => localWorkspaceRecord(user.data()) && user.get("isActive") !== false)
    .map((user) => ({
      id: user.id,
      name: text(
        user.get("documentSignatureName"),
        user.get("username"),
        user.get("name"),
        "Usuário sem nome",
      ),
      email: text(
        user.get("documentSignatureEmail"),
        user.get("email"),
      ).toLocaleLowerCase("pt-BR"),
    }))
    .filter((user) => user.email)
    .sort((left, right) => left.name.localeCompare(right.name, "pt-BR"));

  return NextResponse.json({ options });
});
