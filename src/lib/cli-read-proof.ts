import { createPublicKey, verify } from "node:crypto";

export const cliReadPath = "/api/financial/cli-provisions";
export const cliPublicKeyPattern = /^[A-Za-z0-9_-]{59}$/;
const signaturePattern = /^[A-Za-z0-9_-]{86}$/;
const maxProofAgeMs = 60_000;

export function cliReadMessage(uid: string, timestamp: string, query: string) {
  return JSON.stringify(["coala-cli-read-v1", uid, "GET", cliReadPath, query, timestamp]);
}

export function parseCliPublicKey(encoded: string) {
  if (!cliPublicKeyPattern.test(encoded)) throw new TypeError("Invalid public key");
  const key = createPublicKey({ key: Buffer.from(encoded, "base64url"), type: "spki", format: "der" });
  if (key.asymmetricKeyType !== "ed25519" || key.export({ type: "spki", format: "der" }).toString("base64url") !== encoded) {
    throw new TypeError("Invalid public key");
  }
  return key;
}

export function verifyCliReadProof(input: {
  publicKey: string;
  uid: string;
  timestamp: string;
  query: string;
  signature: string;
  now: number;
}) {
  if (!/^\d{13}$/.test(input.timestamp) || !signaturePattern.test(input.signature)) return false;
  const age = input.now - Number(input.timestamp);
  if (age < -5_000 || age > maxProofAgeMs) return false;
  try {
    return verify(null, Buffer.from(cliReadMessage(input.uid, input.timestamp, input.query)),
      parseCliPublicKey(input.publicKey), Buffer.from(input.signature, "base64url"));
  } catch {
    return false;
  }
}
