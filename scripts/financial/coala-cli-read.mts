import { createPrivateKey, generateKeyPairSync, sign } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, rename, rm } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { stdin, stderr, stdout } from "node:process";
import { parseArgs } from "node:util";
import { z } from "zod";

import { cliReadMessage, cliReadPath } from "../../src/lib/cli-read-proof";
import { authenticateWithPassword } from "./coala-authenticated-payment.mts";
import { readHiddenPassword, setTerminalEcho } from "./payment-cli-password";
import { PaymentCliError, paymentCliFetch } from "./payment-cli-transport";
import { authenticateWithGoogle } from "./cli-google-login";

const origin = "https://op.coalashakes.com";
const directory = join(homedir(), ".coala-cli-read");
const keyPath = join(directory, "authorization.json");
const storedKey = z.object({ uid: z.string().min(1).max(128), privateKey: z.string().min(1).max(256) }).strict();
const accountSchema = z.object({ uid: z.string().min(1).max(128) });
const commandHelp = `Uso:
  node --import tsx scripts/financial/coala-cli-read.mts pair --email EMAIL [--google]
  node --import tsx scripts/financial/coala-cli-read.mts provisions --from AAAA-MM-DD --to AAAA-MM-DD
  node --import tsx scripts/financial/coala-cli-read.mts revoke --email EMAIL [--google]
`;

async function privateDirectory(create: boolean) {
  if (create) await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== "EEXIST") throw error;
  });
  const status = await lstat(directory);
  if (!status.isDirectory() || status.uid !== process.getuid?.() || (status.mode & 0o077) !== 0) {
    throw new PaymentCliError("O diretório da autorização precisa pertencer ao seu usuário e ter permissão 0700.");
  }
}

async function readKey() {
  try {
    await privateDirectory(false);
    const file = await open(keyPath, constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const status = await file.stat();
      if (!status.isFile() || status.uid !== process.getuid?.() || (status.mode & 0o077) !== 0 || status.size > 1024) {
        throw new PaymentCliError("A autorização local precisa pertencer ao seu usuário e ser privada.");
      }
      return storedKey.parse(JSON.parse(await file.readFile("utf8")));
    } finally {
      await file.close();
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === "ENOENT") {
      throw new PaymentCliError("O acesso de consulta ainda precisa ser pareado neste computador.");
    }
    throw error;
  }
}

async function passwordToken(email: string) {
  let password = await readHiddenPassword({ input: stdin, output: stderr, setEcho: setTerminalEcho });
  try {
    return await authenticateWithPassword(email, password);
  } finally {
    password = "";
  }
}

async function manageRequest(email: string, method: "POST" | "DELETE", google: boolean, publicKey?: string) {
  const token = await (google ? authenticateWithGoogle(email) : passwordToken(email));
  const response = await paymentCliFetch(origin + "/api/auth/cli-read", {
    method,
    headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
    body: method === "POST" ? JSON.stringify({ publicKey }) : undefined,
  });
  if (!response.ok) throw new PaymentCliError(`O Coala não confirmou a operação (HTTP ${response.status}).`);
  return accountSchema.parse(await response.json());
}

async function pair(email: string, google: boolean) {
  await privateDirectory(true);
  const { privateKey, publicKey } = generateKeyPairSync("ed25519", {
    privateKeyEncoding: { format: "der", type: "pkcs8" },
    publicKeyEncoding: { format: "der", type: "spki" },
  });
  const pendingPath = keyPath + ".pairing";
  const pending = await open(pendingPath, "wx", 0o600);
  try {
    const { uid } = await manageRequest(email, "POST", google, publicKey.toString("base64url"));
    await pending.writeFile(JSON.stringify({ uid, privateKey: privateKey.toString("base64url") }));
    await pending.sync();
    await pending.close();
    await rename(pendingPath, keyPath);
  } finally {
    await pending.close();
    await rm(pendingPath, { force: true });
  }
  stdout.write("Acesso de consulta pareado. Ele continua disponível até a revogação da autorização.\n");
}

async function provisions(from: string, to: string) {
  const credential = await readKey();
  const query = "?" + new URLSearchParams({ from, to });
  const timestamp = String(Date.now());
  const key = createPrivateKey({ key: Buffer.from(credential.privateKey, "base64url"), format: "der", type: "pkcs8" });
  const signature = sign(null, Buffer.from(cliReadMessage(credential.uid, timestamp, query)), key).toString("base64url");
  const response = await paymentCliFetch(origin + cliReadPath + query, {
    method: "GET",
    headers: { "x-coala-cli-user": credential.uid, "x-coala-cli-timestamp": timestamp, "x-coala-cli-signature": signature },
  });
  if (!response.ok) throw new PaymentCliError(`A consulta não foi concluída (HTTP ${response.status}).`);
  stdout.write(JSON.stringify(await response.json(), null, 2) + "\n");
}

async function main() {
  const command = process.argv[2];
  if (!command || command === "--help") {
    stdout.write(commandHelp);
    return;
  }
  const { values } = parseArgs({ args: process.argv.slice(3), options: {
    email: { type: "string" }, from: { type: "string" }, to: { type: "string" }, google: { type: "boolean", default: false },
  } });
  if (command === "provisions" && values.from && values.to && !values.email && !values.google) {
    await provisions(values.from, values.to);
    return;
  }
  if ((command === "pair" || command === "revoke") && values.email && !values.from && !values.to) {
    const email = z.string().email().parse(values.email).toLowerCase();
    if (command === "pair") await pair(email, values.google === true);
    else {
      await manageRequest(email, "DELETE", values.google === true);
      stdout.write("O Coala revogou a autorização de consulta.\n");
    }
    return;
  }
  throw new PaymentCliError(commandHelp);
}

main().catch((error: unknown) => {
  stderr.write((error instanceof PaymentCliError ? error.message : "Falha ao acessar a CLI de consulta.") + "\n");
  process.exitCode = 1;
});
