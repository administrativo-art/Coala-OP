import type { z } from "zod";
import { createHash } from "node:crypto";
import { dbAdmin } from "@/lib/firebase-admin";
import { financialDbAdmin } from "@/lib/firebase-financial-admin";
import { hrDbAdmin } from "@/lib/firebase-rh-admin";
import { WORKSPACE_ID } from "@/lib/workspace";
import { matchesPersonWorkspace } from "@/features/privacy/person-workspace";
import {
  hasNoDeclaredEntityDocument,
  inferPixKeyType,
  maskBrazilianDocument,
  maskPaymentDestination,
  normalizeBrazilianDocument,
  normalizeValidatedPixKey,
  normalizeDeclaredPhonePixKey,
  normalizeDeclaredPixKey,
  validBrazilianTaxId,
  toIsoString,
} from "./normalization";
import { decryptPaymentDestination, encryptPaymentDestination } from "./security.server";
import { entityPixProfileInputSchema, supplierPaymentProfileInputSchema } from "./schemas";
import type {
  BeneficiaryListItem,
  ProtectedPaymentDestination,
  SupplierPaymentProfile,
  PixKeyType,
} from "./types";

const PROFILE_COLLECTION = "supplierPaymentProfiles";
const DESTINATION_CLAIMS = "supplierPaymentDestinationClaims";

type ProfileInput = z.infer<typeof supplierPaymentProfileInputSchema>;
type EntityPixProfileInput = z.infer<typeof entityPixProfileInputSchema>;
type Actor = { uid: string; name?: string | null; email?: string | null };

function destinationHash(type: PixKeyType, key: string) {
  return createHash("sha256").update(`${WORKSPACE_ID}:${type}:${key}`).digest("hex");
}

/** Claim every active phone, email and random-key profile, including documented profiles. */
async function writeClaimedProfile(entityId: string, data: SupplierPaymentProfile, type: PixKeyType, key: string) {
  const canonical = normalizeDeclaredPixKey(key, type);
  if (!canonical) throw new Error("A chave Pix é inválida para o tipo declarado.");
  const profileRef = financialDbAdmin.collection(PROFILE_COLLECTION).doc(entityId);
  const claimRef = financialDbAdmin.collection(DESTINATION_CLAIMS).doc(destinationHash(type, canonical));
  // Phone/random masks have a bounded suffix. Email masks preserve the first two
  // local-part characters and arbitrary domain case; four ASCII case variants
  // of that prefix cover legacy writers without reading the full collection.
  const localPrefix = canonical.split("@")[0].slice(0, 2);
  const emailPrefixes = [...new Set([
    localPrefix.toLowerCase(), localPrefix.toUpperCase(),
    `${localPrefix[0]?.toLowerCase() ?? ""}${localPrefix[1]?.toUpperCase() ?? ""}`,
    `${localPrefix[0]?.toUpperCase() ?? ""}${localPrefix[1]?.toLowerCase() ?? ""}`,
  ])].map(prefix => `${prefix}***@`);
  const legacyQueries = type === "email"
    ? emailPrefixes.map(prefix => financialDbAdmin.collection(PROFILE_COLLECTION)
      .where("maskedPaymentDestination", ">=", prefix)
      .where("maskedPaymentDestination", "<", `${prefix}\uf8ff`).limit(21))
    : Array.from({ length: 9 }, (_, index) => financialDbAdmin.collection(PROFILE_COLLECTION)
      .where("maskedPaymentDestination", "==", `${"*".repeat(index + 4)}${canonical.slice(-4)}`).limit(21));
  await financialDbAdmin.runTransaction(async tx => {
    const [claim, ...legacy] = await Promise.all([
      tx.get(claimRef), ...legacyQueries.map(query => tx.get(query)),
    ]);
    if (claim.exists && claim.get("entityId") !== entityId) {
      throw new Error("A chave Pix já está vinculada a outro cadastro; revisão necessária.");
    }
    if (legacy.some(rows => rows.size >= 21)) throw new Error("Há muitos perfis com destino semelhante; revisão necessária.");
    const candidates = new Map(legacy.flatMap(rows => rows.docs).map(row => [row.id, row]));
    for (const candidate of candidates.values()) {
      if (candidate.id === entityId || candidate.get("paymentMethod") !== "pix_key") continue;
      const protectedData = decryptPaymentDestination(String(candidate.get("encryptedPaymentData") ?? ""));
      const actualType = candidate.get("pixKeyType") ?? inferPixKeyType(protectedData.pixKey ?? "");
      if (actualType === type && protectedData.pixKey && (
        normalizeDeclaredPixKey(protectedData.pixKey, type)
        ?? normalizeValidatedPixKey(protectedData.pixKey, type, String(candidate.get("holderDocument") ?? ""))
      ) === canonical) {
        throw new Error("A chave Pix já está vinculada a outro cadastro; revisão necessária.");
      }
    }
    tx.set(profileRef, { ...data, destinationHash: claimRef.id });
    if (!claim.exists) tx.create(claimRef, {
      entityId, workspaceId: WORKSPACE_ID, createdAt: data.updatedAt, createdBy: data.updatedBy,
    });
  });
}

function valueText(data: FirebaseFirestore.DocumentData | undefined) {
  return typeof data?.value_text === "string" ? data.value_text.trim() : "";
}

function profileForList(
  id: string,
  entity: FirebaseFirestore.DocumentData,
  profile?: FirebaseFirestore.DocumentData,
): BeneficiaryListItem {
  const active = entity.status !== "inactive" && profile?.active !== false;
  return {
    reference: { sourceType: "entity", sourceId: id },
    name: String(entity.name ?? entity.razao_social ?? entity.fantasyName ?? "Pessoa/empresa sem nome"),
    documentMasked: maskBrazilianDocument(entity.document ?? entity.cnpj),
    identityKind: profile?.identityKind === "operator_declared_person" ? "operator_declared_person" : "documented",
    active,
    paymentMethod: profile?.paymentMethod,
    pixKeyType: profile?.pixKeyType,
    maskedPaymentDestination: profile?.maskedPaymentDestination,
    configured: Boolean(profile?.encryptedPaymentData),
    validated: Boolean(profile?.validatedAt),
    sourceUpdatedAt: toIsoString(profile?.updatedAt ?? entity.updatedAt ?? entity.createdAt),
  };
}

async function employeeBeneficiaries(): Promise<BeneficiaryListItem[]> {
  const [employees, users] = await Promise.all([
    hrDbAdmin.collection("employees").get(),
    dbAdmin.collection("users").get(),
  ]);
  const coalaUserIds = new Set(users.docs.map((document) => document.id));
  const coalaNameByEmployeeId = new Map<string, string>();
  const linkedEmployeeIds = new Set(
    users.docs.flatMap((document) => {
      const data = document.data();
      const employeeIds = [document.id, data.hrEmployeeId, data.registrationIdBizneo]
        .filter((value): value is string => typeof value === "string" && Boolean(value.trim()))
        .map((value) => value.trim());
      const userName = String(data.username ?? data.name ?? "").trim();
      if (userName) employeeIds.forEach((employeeId) => coalaNameByEmployeeId.set(employeeId, userName));
      return employeeIds;
    }),
  );
  const linkedEmployees = employees.docs.filter((employee) => {
    const data = employee.data();
    if (data.merged_into) return false;
    const authUid = typeof data.auth_uid === "string" ? data.auth_uid.trim() : "";
    const sourceUserId = typeof data.source_user_id === "string" ? data.source_user_id.trim() : "";
    return linkedEmployeeIds.has(employee.id)
      || coalaUserIds.has(employee.id)
      || Boolean(authUid && coalaUserIds.has(authUid))
      || Boolean(sourceUserId && coalaUserIds.has(sourceUserId));
  });
  const result: BeneficiaryListItem[] = [];

  for (let offset = 0; offset < linkedEmployees.length; offset += 150) {
    const group = linkedEmployees.slice(offset, offset + 150);
    const references = group.flatMap((employee) => [
      employee.ref.collection("field_values").doc("employee.cpf"),
      employee.ref.collection("field_values").doc("employee.pix_key"),
    ]);
    const values = references.length ? await hrDbAdmin.getAll(...references) : [];

    group.forEach((employee, index) => {
      const data = employee.data();
      const authUid = typeof data.auth_uid === "string" ? data.auth_uid.trim() : "";
      const sourceUserId = typeof data.source_user_id === "string" ? data.source_user_id.trim() : "";
      const cpf = valueText(values[index * 2]?.data());
      const pixKey = valueText(values[index * 2 + 1]?.data());
      const status = String(data.status ?? "active");
      result.push({
        reference: { sourceType: "employee", sourceId: employee.id },
        name: coalaNameByEmployeeId.get(employee.id)
          ?? coalaNameByEmployeeId.get(authUid)
          ?? coalaNameByEmployeeId.get(sourceUserId)
          ?? String(data.name ?? data.email ?? "Colaborador sem nome"),
        documentMasked: maskBrazilianDocument(cpf),
        active: status === "active",
        paymentMethod: pixKey ? "pix_key" : undefined,
        pixKeyType: pixKey ? inferPixKeyType(pixKey) : undefined,
        maskedPaymentDestination: pixKey ? maskPaymentDestination(pixKey) : undefined,
        configured: Boolean(pixKey),
        validated: Boolean(pixKey && normalizeBrazilianDocument(cpf).length === 11),
        sourceUpdatedAt: toIsoString(values[index * 2 + 1]?.data()?.updated_at ?? data.synced_at),
      });
    });
  }

  return result;
}

export async function listPaymentBeneficiaries(params: { workspaceId: string; includeEmployees?: boolean }) {
  const [entities, profiles, employees] = await Promise.all([
    dbAdmin.collection("entities").get(),
    financialDbAdmin.collection(PROFILE_COLLECTION).get(),
    params?.includeEmployees === false ? Promise.resolve([]) : employeeBeneficiaries(),
  ]);
  const profilesById = new Map(profiles.docs.map((document) => [document.id, document.data()]));
  const entityItems = entities.docs.flatMap((document) => {
    const profile = profilesById.get(document.id);
    if (profile?.identityKind === "operator_declared_person"
      && (!matchesPersonWorkspace(document.data(), params.workspaceId)
        || !matchesPersonWorkspace(profile, params.workspaceId))) return [];
    return [profileForList(document.id, document.data(), profile)];
  });
  return [...employees, ...entityItems].sort((left, right) =>
    left.name.localeCompare(right.name, "pt-BR"),
  );
}

async function readEntityPaymentProfile(entityId: string) {
  const [entity, profile] = await Promise.all([
    dbAdmin.collection("entities").doc(entityId).get(),
    financialDbAdmin.collection(PROFILE_COLLECTION).doc(entityId).get(),
  ]);
  if (!entity.exists) throw new Error("Pessoa ou empresa não encontrada.");
  const document = normalizeBrazilianDocument(entity.get("document") ?? entity.get("cnpj"));
  const isPerson = document.length === 11;
  if (!matchesPersonWorkspace(entity.data(), WORKSPACE_ID, !isPerson)
    || (isPerson && entity.get("type") !== "pessoa_fisica")
    || !matchesPersonWorkspace(profile.data(), WORKSPACE_ID, true)
    || (profile.exists && (isPerson ? profile.get("entityId") !== entityId
      : profile.get("entityId") != null && profile.get("entityId") !== entityId))) {
    throw new Error("Cadastro ou perfil Pix fora do workspace ou com entidade divergente.");
  }
  return { entity, profile };
}

function entityPaymentProfileResult(entityId: string, entity: FirebaseFirestore.DocumentSnapshot, profile: FirebaseFirestore.DocumentSnapshot) {
  return {
    beneficiary: profileForList(entityId, entity.data() ?? {}, profile.data()),
    profile: profile.exists
      ? {
          entityId,
          active: profile.get("active") !== false,
          paymentMethod: profile.get("paymentMethod"),
          pixKeyType: profile.get("pixKeyType") ?? null,
          maskedPaymentDestination: profile.get("maskedPaymentDestination") ?? null,
          holderName: profile.get("holderName") ?? "",
          identityKind: profile.get("identityKind") ?? "documented",
          declarationFingerprint: profile.get("identityKind") === "operator_declared_person" ? profile.get("declarationFingerprint") : null,
          destinationHash: profile.get("identityKind") === "operator_declared_person" ? profile.get("destinationHash") : null,
          holderDocumentMasked: maskBrazilianDocument(profile.get("holderDocument")),
          validated: Boolean(profile.get("validatedAt")),
          validatedAt: profile.get("validatedAt") ?? null,
          updatedAt: profile.get("updatedAt") ?? null,
          updatedBy: profile.get("updatedBy") ?? null,
        }
      : null,
  };
}

export async function getEntityPaymentProfile(entityId: string) {
  const { entity, profile } = await readEntityPaymentProfile(entityId);
  return entityPaymentProfileResult(entityId, entity, profile);
}

export async function getEntityPixProfile(entityId: string) {
  const { entity, profile } = await readEntityPaymentProfile(entityId);
  const result = entityPaymentProfileResult(entityId, entity, profile);
  if (!profile.exists) return { ...result, pixKey: "" };
  if (profile.get("identityKind") === "operator_declared_person") return result;
  const destination = decryptPaymentDestination(String(profile.get("encryptedPaymentData") ?? ""));
  return { ...result, pixKey: destination.pixKey ?? "" };
}

export async function saveEntityPixProfile(
  entityId: string,
  input: EntityPixProfileInput,
  actor: Actor,
  options?: { requireCreator?: boolean },
) {
  const entityRef = dbAdmin.collection("entities").doc(entityId);
  const profileRef = financialDbAdmin.collection(PROFILE_COLLECTION).doc(entityId);
  const [entity, current] = await Promise.all([entityRef.get(), profileRef.get()]);
  if (!entity.exists) throw new Error("Pessoa ou empresa não encontrada.");
  if (!matchesPersonWorkspace(entity.data(), WORKSPACE_ID, true)
    || !matchesPersonWorkspace(current.data(), WORKSPACE_ID, true)
    || (current.exists && current.get("entityId") != null && current.get("entityId") !== entityId)) {
    throw new Error("Cadastro ou perfil Pix fora do workspace ou com entidade divergente.");
  }
  if (options?.requireCreator && entity.get("createdBy") !== actor.uid) {
    throw new Error("Sem permissão para alterar a chave Pix deste cadastro.");
  }

  const pixKey = input.pixKey.trim();
  const pixKeyType = input.pixKeyType;
  const holderDocument = normalizeBrazilianDocument(entity.get("document") ?? entity.get("cnpj"));
  const declared = input.identityKind === "operator_declared_person";
  if (declared && (!hasNoDeclaredEntityDocument(entity.data()) || entity.get("type") !== "pessoa_fisica"
    || entity.get("status") === "inactive" || !matchesPersonWorkspace(entity.data(), WORKSPACE_ID)
    || String(entity.get("name") ?? "").trim() !== input.expectedName
    || !pixKeyType || !normalizeDeclaredPixKey(pixKey, pixKeyType))) {
    throw new Error("A declaração exige pessoa física ativa, sem CPF, nome exato e chave Pix não documental válida no workspace.");
  }
  if (!declared && current.get("identityKind") === "operator_declared_person") {
    throw new Error("Atualize a declaração explicitamente para alterar este perfil Pix.");
  }
  const isPerson = holderDocument.length === 11;
  const isCompany = holderDocument.length === 14;
  if (pixKey && !declared && (!validBrazilianTaxId(holderDocument)
    || (isPerson && entity.get("type") !== "pessoa_fisica")
    || (isCompany && entity.get("type") != null && entity.get("type") !== "pessoa_juridica")
    || !matchesPersonWorkspace(entity.data(), WORKSPACE_ID, isCompany)
    || !pixKeyType || !normalizeValidatedPixKey(pixKey, pixKeyType, holderDocument))) {
    throw new Error("CPF/CNPJ ou tipo e valor da chave Pix incompatíveis com o cadastro.");
  }
  const now = new Date().toISOString();
  if (!pixKey) {
    if (current.exists) {
      await profileRef.collection("events").add({
        type: "pix_removed",
        at: now,
        actorId: actor.uid,
        actorName: actor.name ?? null,
        actorEmail: actor.email ?? null,
      });
      await profileRef.delete();
    }
    return getEntityPaymentProfile(entityId);
  }

  const declarationFingerprint = declared ? createHash("sha256").update(JSON.stringify({
    entityId, name: input.expectedName, purpose: input.purpose, pixKeyType,
    pixKey: normalizeDeclaredPixKey(pixKey, pixKeyType!),
    actorId: actor.uid, at: now,
  })).digest("hex") : undefined;
  const data: SupplierPaymentProfile = {
    entityId,
    ...((isPerson || declared) ? { workspaceId: WORKSPACE_ID } : {}),
    active: true,
    paymentMethod: "pix_key",
    pixKeyType: pixKeyType!,
    encryptedPaymentData: encryptPaymentDestination({ pixKey }),
    maskedPaymentDestination: maskPaymentDestination(pixKey),
    holderName: String(entity.get("name") ?? entity.get("razao_social") ?? ""),
    holderDocument,
    ...(declared ? { identityKind: "operator_declared_person", purpose: "occasional_work",
      declarationFingerprint, declarationAt: now, declarationBy: actor.uid } : { identityKind: "documented" }),
    validatedAt: now,
    validatedBy: actor.uid,
    createdAt: current.get("createdAt") ?? now,
    createdBy: current.get("createdBy") ?? actor.uid,
    updatedAt: now,
    updatedBy: actor.uid,
  };
  if (pixKeyType && ["phone", "email", "random"].includes(pixKeyType)) await writeClaimedProfile(entityId, data, pixKeyType,
    declared ? pixKey : normalizeValidatedPixKey(pixKey, pixKeyType, holderDocument)!);
  else await profileRef.set(data, { merge: false });
  await profileRef.collection("events").add({
    type: current.exists ? "pix_updated" : "pix_created",
    at: now,
    actorId: actor.uid,
    actorName: actor.name ?? null,
    actorEmail: actor.email ?? null,
  });
  return getEntityPaymentProfile(entityId);
}

function protectedDestination(input: ProfileInput): ProtectedPaymentDestination | null {
  if (input.paymentMethod === "pix_key" && input.pixKey) return { pixKey: input.pixKey.trim() };
  if (input.paymentMethod === "pix_copy_paste" && input.pixCopyPaste) {
    return { pixCopyPaste: input.pixCopyPaste.trim() };
  }
  if (input.paymentMethod === "bank_details" && input.bankDetails) return { bankDetails: input.bankDetails };
  return null;
}

function destinationMask(input: ProfileInput, destination: ProtectedPaymentDestination | null) {
  if (input.paymentMethod === "pix_key") return maskPaymentDestination(destination?.pixKey);
  if (input.paymentMethod === "pix_copy_paste") return maskPaymentDestination(destination?.pixCopyPaste);
  if (destination?.bankDetails) {
    return `Banco ${destination.bankDetails.bankCode} · ag. ${maskPaymentDestination(destination.bankDetails.agency)} · conta ${maskPaymentDestination(destination.bankDetails.account)}`;
  }
  return "Destino bancário preservado";
}

export async function saveEntityPaymentProfile(entityId: string, input: ProfileInput, actor: Actor) {
  const normalizedHolderDocument = normalizeBrazilianDocument(input.holderDocument);
  if (![11, 14].includes(normalizedHolderDocument.length)) {
    throw new Error("CPF/CNPJ do titular inválido.");
  }

  const entityRef = dbAdmin.collection("entities").doc(entityId);
  const profileRef = financialDbAdmin.collection(PROFILE_COLLECTION).doc(entityId);
  const [entity, current] = await Promise.all([entityRef.get(), profileRef.get()]);
  if (!entity.exists) throw new Error("Pessoa ou empresa não encontrada.");
  if (entity.get("status") === "inactive") throw new Error("Não é possível configurar um cadastro inativo.");
  if (current.get("identityKind") === "operator_declared_person") {
    throw new Error("O perfil declarado só pode ser atualizado pelo fluxo Pix declarado.");
  }
  const entityDocument = normalizeBrazilianDocument(entity.get("document") ?? entity.get("cnpj"));
  if (entityDocument && entityDocument !== normalizedHolderDocument) {
    throw new Error("O CPF/CNPJ do titular deve corresponder ao cadastro da pessoa ou empresa.");
  }

  const destination = protectedDestination(input);
  if (!destination && (!input.keepExistingDestination || !current.exists)) {
    throw new Error("Informe o destino do pagamento.");
  }
  if (
    input.keepExistingDestination &&
    current.exists &&
    current.get("paymentMethod") !== input.paymentMethod
  ) {
    throw new Error("Informe novamente os dados ao alterar o meio de pagamento.");
  }

  const now = new Date().toISOString();
  const encryptedPaymentData = destination
    ? encryptPaymentDestination(destination)
    : String(current.get("encryptedPaymentData"));
  const maskedPaymentDestination = destination
    ? destinationMask(input, destination)
    : String(current.get("maskedPaymentDestination") ?? "Destino preservado");
  const validatedAt = input.validated ? now : null;
  const data: SupplierPaymentProfile = {
    entityId,
    active: input.active,
    paymentMethod: input.paymentMethod,
    ...(input.pixKeyType || current.get("pixKeyType") ? { pixKeyType: input.pixKeyType ?? current.get("pixKeyType") } : {}),
    encryptedPaymentData,
    maskedPaymentDestination,
    holderName: input.holderName,
    holderDocument: normalizedHolderDocument,
    validatedAt,
    validatedBy: input.validated ? actor.uid : null,
    createdAt: current.get("createdAt") ?? now,
    createdBy: current.get("createdBy") ?? actor.uid,
    updatedAt: now,
    updatedBy: actor.uid,
  };

  const effectiveDestination = destination ?? (current.exists
    ? decryptPaymentDestination(String(current.get("encryptedPaymentData") ?? "")) : null);
  if (data.active && data.paymentMethod === "pix_key" && data.pixKeyType
    && ["phone", "email", "random"].includes(data.pixKeyType) && effectiveDestination?.pixKey) {
    await writeClaimedProfile(entityId, data, data.pixKeyType,
      normalizeValidatedPixKey(effectiveDestination.pixKey, data.pixKeyType, normalizedHolderDocument)!);
  } else await profileRef.set(data, { merge: false });
  await profileRef.collection("events").add({
    type: current.exists ? "payment_profile_updated" : "payment_profile_created",
    at: now,
    actorId: actor.uid,
    actorName: actor.name ?? null,
    actorEmail: actor.email ?? null,
    before: current.exists
      ? {
          active: current.get("active") !== false,
          paymentMethod: current.get("paymentMethod"),
          maskedPaymentDestination: current.get("maskedPaymentDestination"),
          validated: Boolean(current.get("validatedAt")),
        }
      : null,
    after: {
      active: data.active,
      paymentMethod: data.paymentMethod,
      maskedPaymentDestination: data.maskedPaymentDestination,
      validated: Boolean(data.validatedAt),
    },
  });
  return getEntityPaymentProfile(entityId);
}
