import { localWorkspaceRecord } from "@/lib/security/workspace-membership.server";
import { secureRoute } from "@/lib/security/secure-route.server";
import { employeeRoute } from "@/lib/security/employee-route.server";
import { NextResponse } from "next/server";

import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import { authAdmin, dbAdmin } from "@/lib/firebase-admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = secureRoute(employeeRoute<{ params: Promise<{ roleId: string }> }>(
  "POST", "/api/hr/roles/[roleId]/sync-profile", "hr.profiles.sync", actor => actor.isDefaultAdmin === true,
), async ({ routeContext: { params } }) => {
  try {
    const { roleId } = await params;

    const roleSnap = await hrDbAdmin.collection("jobRoles").doc(roleId).get();
    if (!localWorkspaceRecord(roleSnap.data())) {
      return NextResponse.json({ error: "Cargo não encontrado." }, { status: 404 });
    }

    const roleData = roleSnap.data() ?? {};
    const roleDefaultProfileId =
      typeof roleData.defaultProfileId === "string" && roleData.defaultProfileId
        ? roleData.defaultProfileId
        : null;

    const functionsSnap = await hrDbAdmin.collection("jobFunctions").get();
    const functionById = new Map(
      functionsSnap.docs.filter(doc => localWorkspaceRecord(doc.data())).map((doc) => [doc.id, doc.data() ?? {}])
    );

    if (!roleDefaultProfileId) {
      return NextResponse.json(
        { error: "Este cargo não possui perfil padrão configurado." },
        { status: 400 }
      );
    }

    const profileSnap = await dbAdmin.collection("profiles").doc(roleDefaultProfileId).get();
    if (!localWorkspaceRecord(profileSnap.data())) {
      return NextResponse.json(
        { error: "O perfil padrão configurado para este cargo não foi encontrado." },
        { status: 404 }
      );
    }

    const isDefaultAdmin = profileSnap.data()?.isDefaultAdmin === true;
    const profileAdminById = new Map<string, boolean>([
      [roleDefaultProfileId, isDefaultAdmin],
    ]);
    const usersSnap = await dbAdmin
      .collection("users")
      .where("jobRoleId", "==", roleId)
      .get();

    const activeUsers = usersSnap.docs.filter(
      (doc) => localWorkspaceRecord(doc.data()) && (doc.data()?.isActive as boolean | undefined) !== false
    );

    const changedUsers: Array<{ id: string; username: string; previousProfileId?: string }> = [];
    const skippedUsers: Array<{ id: string; username: string; reason: string }> = [];

    for (const userDoc of activeUsers) {
      const userData = userDoc.data() ?? {};
      const username =
        typeof userData.username === "string" && userData.username
          ? userData.username
          : userDoc.id;
      const currentProfileId =
        typeof userData.profileId === "string" ? userData.profileId : undefined;
      const isProtectedUser =
        username === "Tiago Brasil" ||
        userData.email === "administrativo@coalas.com";

      if (isProtectedUser) {
        skippedUsers.push({
          id: userDoc.id,
          username,
          reason: "protected_user",
        });
        continue;
      }

      const functionProfileId = Array.isArray(userData.jobFunctionIds)
        ? userData.jobFunctionIds
            .map((functionId: unknown) =>
              typeof functionId === "string"
                ? functionById.get(functionId)?.defaultProfileId
                : null
            )
            .find((profileId: unknown): profileId is string =>
              typeof profileId === "string" && profileId.length > 0
            )
        : null;
      const defaultProfileId = functionProfileId ?? roleDefaultProfileId;
      let effectiveIsDefaultAdmin = profileAdminById.get(defaultProfileId);
      if (effectiveIsDefaultAdmin === undefined) {
        const effectiveProfileSnap = await dbAdmin.collection("profiles").doc(defaultProfileId).get();
        if (!localWorkspaceRecord(effectiveProfileSnap.data())) {
          skippedUsers.push({ id: userDoc.id, username, reason: "profile_unavailable" });
          continue;
        }
        effectiveIsDefaultAdmin = effectiveProfileSnap.data()?.isDefaultAdmin === true;
        profileAdminById.set(defaultProfileId, effectiveIsDefaultAdmin);
      }

      if (currentProfileId === defaultProfileId) {
        skippedUsers.push({
          id: userDoc.id,
          username,
          reason: "already_synced",
        });
        continue;
      }

      const { customClaims } = await authAdmin.getUser(userDoc.id);
      if (!localWorkspaceRecord(customClaims ?? {})) {
        skippedUsers.push({ id: userDoc.id, username, reason: "profile_unavailable" });
        continue;
      }
      await userDoc.ref.update({ profileId: defaultProfileId }, { lastUpdateTime: userDoc.updateTime });
      await authAdmin.setCustomUserClaims(userDoc.id, {
        ...customClaims,
        profileId: defaultProfileId,
        isDefaultAdmin: effectiveIsDefaultAdmin,
      });

      changedUsers.push({
        id: userDoc.id,
        username,
        previousProfileId: currentProfileId,
      });
    }

    return NextResponse.json({
      roleId,
      targetProfileId: roleDefaultProfileId,
      targetProfileName: profileSnap.data()?.name ?? null,
      matchedActiveUsers: activeUsers.length,
      updatedUsers: changedUsers,
      skippedUsers,
    });
  } catch (error) {
    return NextResponse.json(
      {
        error:
          error instanceof Error
            ? error.message
            : "Erro ao sincronizar perfil padrão do cargo.",
      },
      { status: 400 }
    );
  }
});
