import { generateKeyPairSync, sign } from "node:crypto";
import assert from "node:assert/strict";
import test from "node:test";

import { cliReadMessage, parseCliPublicKey, verifyCliReadProof } from "../../../src/lib/cli-read-proof";

test("a autorização durável assina cada consulta para o próprio titular e intervalo", () => {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const uid = "firebase-user";
  const now = Date.parse("2026-12-08T14:00:00Z");
  const timestamp = String(now);
  const query = "?from=2026-12-01&to=2026-12-10";
  const encoded = publicKey.export({ type: "spki", format: "der" }).toString("base64url");
  const signature = sign(null, Buffer.from(cliReadMessage(uid, timestamp, query)), privateKey).toString("base64url");
  const proof = { uid, now, timestamp, query, signature, publicKey: encoded };

  assert.equal(parseCliPublicKey(encoded).asymmetricKeyType, "ed25519");
  assert.equal(verifyCliReadProof(proof), true);
  assert.equal(verifyCliReadProof({ ...proof, uid: "another-user" }), false);
  assert.equal(verifyCliReadProof({ ...proof, query: query.replace("12-10", "12-11") }), false);
  assert.equal(verifyCliReadProof({ ...proof, now: now + 60_001 }), false);
  assert.equal(verifyCliReadProof({ ...proof, now: now - 5_001 }), false);

  const replacement = generateKeyPairSync("ed25519").publicKey.export({ type: "spki", format: "der" }).toString("base64url");
  assert.equal(verifyCliReadProof({ ...proof, publicKey: replacement }), false);
});
