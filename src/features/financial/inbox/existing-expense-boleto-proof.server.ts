import "server-only";

import { createHash } from "node:crypto";
import { getStorage } from "firebase-admin/storage";
import { adminApp } from "@/lib/firebase-admin";
import { firebaseClientConfig } from "@/lib/firebase-client-config";

const MAX_BOLETO_PROOF_BYTES = 10 * 1024 * 1024;
const STORAGE_PROOF_TIMEOUT_MS = 8_000;

function proofBucket() {
  return getStorage(adminApp).bucket(firebaseClientConfig.storageBucket);
}

function withinProofDeadline<T>(operation: Promise<T>) {
  let timeout: ReturnType<typeof setTimeout>;
  return Promise.race([
    operation,
    new Promise<never>((_, reject) => {
      timeout = setTimeout(() => reject(new Error("Prazo de leitura do PDF excedido.")), STORAGE_PROOF_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timeout));
}

export async function verifyArchivedBoletoPdf(path: string, sha256: string) {
  try {
    const bucket = proofBucket();
    const [metadata] = await withinProofDeadline(bucket.file(path).getMetadata());
    const generation = String(metadata.generation ?? "");
    const size = Number(metadata.size);
    if (!/^\d+$/.test(generation) || !Number.isSafeInteger(size) || size < 5 || size > MAX_BOLETO_PROOF_BYTES) return null;
    const stream = bucket.file(path, { generation }).createReadStream({ decompress: false });
    const timer = setTimeout(() => stream.destroy(new Error("Prazo de leitura do PDF excedido.")), STORAGE_PROOF_TIMEOUT_MS);
    try {
      const chunks: Buffer[] = [];
      let bytes = 0;
      for await (const value of stream) {
        const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
        bytes += chunk.length;
        if (bytes > size) return null;
        chunks.push(chunk);
      }
      if (bytes !== size) return null;
      const buffer = Buffer.concat(chunks, bytes);
      if (buffer.subarray(0, 5).toString("ascii") !== "%PDF-"
        || createHash("sha256").update(buffer).digest("hex") !== sha256) return null;
      return { path, generation, buffer };
    } finally {
      clearTimeout(timer);
      stream.destroy();
    }
  } catch {
    return null;
  }
}

export async function archivedBoletoGenerationIsCurrent(proof: { path: string; generation: string }) {
  try {
    const [metadata] = await withinProofDeadline(proofBucket().file(proof.path).getMetadata());
    return String(metadata.generation ?? "") === proof.generation;
  } catch {
    return false;
  }
}
