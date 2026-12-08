import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage } from "node:http";
import { stdout } from "node:process";

import { firebaseClientConfig } from "../../src/lib/firebase-client-config";
import { PaymentCliError, paymentCliFetch } from "./payment-cli-transport";

const maxBodyBytes = 16 * 1024;

async function googleAccountEmail(token: string) {
  const response = await paymentCliFetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=" + encodeURIComponent(firebaseClientConfig.apiKey),
    { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ idToken: token }) },
  );
  if (!response.ok) throw new PaymentCliError("O Firebase não confirmou o login Google.");
  const data = await response.json() as { users?: Array<{ email?: string; emailVerified?: boolean }> };
  const account = data.users?.[0];
  if (!account?.email || account.emailVerified !== true) {
    throw new PaymentCliError("O Google precisa confirmar o e-mail desta conta.");
  }
  return account.email.toLowerCase();
}

function loginPage(email: string, googleCredential: boolean) {
  const config = JSON.stringify(firebaseClientConfig).replace(/</g, "\\u003c");
  const account = JSON.stringify(email).replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Acesso da CLI do Coala</title>
<style>body{font-family:Inter,system-ui,sans-serif;max-width:32rem;margin:12vh auto;padding:1.5rem;color:#19392d}button{font:inherit;padding:.8rem 1.2rem;cursor:pointer}p{line-height:1.5}</style></head>
<body><h1>Acesso da CLI do Coala</h1><p>Autorize o acesso com a conta <strong id="account"></strong>.</p>
<button id="login" disabled>Entrar com Google</button><p id="status" role="status">Preparando o login…</p>
<script type="module">
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import { getAuth, GoogleAuthProvider, inMemoryPersistence, setPersistence, signInWithPopup, signOut } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
const email = ${account};
const state = location.hash.slice(1);
history.replaceState(null, "", "/");
document.getElementById("account").textContent = email;
const button = document.getElementById("login");
const status = document.getElementById("status");
const auth = getAuth(initializeApp(${config}));
await setPersistence(auth, inMemoryPersistence);
status.textContent = state
  ? "Escolha a conta para continuar."
  : "Esta tentativa perdeu o endereço de autorização. Encerre o comando e inicie o pareamento novamente.";
button.disabled = !state;
button.onclick = async () => {
  button.disabled = true;
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ login_hint: email, prompt: "select_account" });
    const credential = await signInWithPopup(auth, provider);
    if (credential.user.email?.toLowerCase() !== email) throw new Error("wrong-account");
    const token = ${googleCredential}
      ? GoogleAuthProvider.credentialFromResult(credential)?.idToken
      : await credential.user.getIdToken();
    if (!token) throw new Error("confirmation-failed");
    const response = await fetch("/complete", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-coala-cli-state": state },
      body: JSON.stringify({ token }),
    });
    if (!response.ok) throw new Error("confirmation-failed");
    status.textContent = "Login confirmado. Acompanhe a conclusão no terminal.";
  } catch (error) {
    const messages = {
      "auth/popup-blocked": "Permita a janela de autorização do Google e tente novamente.",
      "auth/popup-closed-by-user": "A autorização foi fechada. Você pode tentar novamente.",
      "auth/unauthorized-domain": "Este endereço local precisa estar autorizado no Firebase.",
      "wrong-account": "Escolha a conta indicada acima.",
    };
    status.textContent = messages[error?.code || error?.message] || "O login não foi confirmado. Confira o terminal ou tente novamente.";
    button.disabled = false;
  } finally {
    await signOut(auth);
  }
};
</script></body></html>`;
}

async function readToken(request: IncomingMessage) {
  const size = Number(request.headers["content-length"]);
  if (!Number.isSafeInteger(size) || size < 1 || size > maxBodyBytes) {
    throw new PaymentCliError("Resposta de autenticação inválida.");
  }
  let body = "";
  for await (const chunk of request) body += chunk.toString("utf8");
  const data = JSON.parse(body) as { token?: unknown };
  if (typeof data.token !== "string" || data.token.length < 20 || data.token.length > maxBodyBytes) {
    throw new PaymentCliError("Resposta de autenticação inválida.");
  }
  return data.token;
}

type GoogleLoginInput = {
  email: string;
  timeoutMs?: number;
  accountEmail?: (token: string) => Promise<string>;
  googleCredential?: boolean;
};

export async function startGoogleCliLogin(input: GoogleLoginInput) {
  const state = randomBytes(32).toString("base64url");
  let origin = "";
  let completing = false;
  let resolveToken!: (token: string) => void;
  let rejectToken!: (error: Error) => void;
  const token = new Promise<string>((resolve, reject) => { resolveToken = resolve; rejectToken = reject; });
  // Browser startup can fail before the caller begins awaiting this promise.
  void token.catch(() => undefined);
  const server = createServer(async (request, response) => {
    response.setHeader("Cache-Control", "no-store");
    response.setHeader("Referrer-Policy", "no-referrer");
    response.setHeader("Content-Security-Policy", "frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    if (request.headers.host !== new URL(origin).host) {
      response.writeHead(403).end();
      return;
    }
    if (request.method === "GET" && request.url === "/") {
      response.setHeader("Content-Type", "text/html; charset=utf-8");
      response.end(loginPage(input.email, input.googleCredential === true));
      return;
    }
    if (request.method !== "POST" || request.url !== "/complete") {
      response.writeHead(404).end();
      return;
    }
    if (request.headers.origin !== origin || request.headers["x-coala-cli-state"] !== state
      || request.headers["content-type"] !== "application/json") {
      response.writeHead(403).end();
      return;
    }
    if (completing) {
      response.writeHead(409).end();
      return;
    }
    completing = true;
    try {
      const value = await readToken(request);
      const email = await (input.accountEmail ?? googleAccountEmail)(value);
      if (email !== input.email.toLowerCase()) throw new PaymentCliError("A conta escolhida é diferente da solicitada.");
      response.once("finish", () => resolveToken(value));
      response.writeHead(200).end();
    } catch {
      completing = false;
      response.writeHead(400).end();
    }
  });
  server.requestTimeout = 10_000;
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  const address = server.address();
  if (!address || typeof address === "string") throw new PaymentCliError("Não foi possível iniciar o login local.");
  origin = "http://localhost:" + address.port;
  const timer = setTimeout(() => rejectToken(new PaymentCliError("O login Google expirou. Inicie o comando novamente.")), input.timeoutMs ?? 300_000);
  return {
    url: origin + "/#" + state,
    token,
    cancel() {
      rejectToken(new PaymentCliError("O login Google foi cancelado."));
    },
    async close() {
      clearTimeout(timer);
      rejectToken(new PaymentCliError("O login Google foi encerrado."));
      await new Promise<void>((resolve) => { server.close(() => resolve()); server.closeAllConnections(); });
    },
  };
}

async function runGoogleLogin(input: GoogleLoginInput) {
  const login = await startGoogleCliLogin(input);
  const cancel = () => login.cancel();
  process.once("SIGINT", cancel);
  process.once("SIGTERM", cancel);
  process.once("SIGHUP", cancel);
  try {
    stdout.write("Autorize o acesso do Coala com o Google na página aberta pelo comando.\n" + login.url + "\n");
    const command = process.platform === "darwin" ? "open" : "xdg-open";
    const opened = spawnSync(command, [login.url], { stdio: "ignore", timeout: 10_000 });
    if (opened.status !== 0) stdout.write("Abra o endereço acima para autorizar o acesso.\n");
    return await login.token;
  } finally {
    process.off("SIGINT", cancel);
    process.off("SIGTERM", cancel);
    process.off("SIGHUP", cancel);
    await login.close();
  }
}

export function authenticateWithGoogle(email: string) {
  return runGoogleLogin({ email });
}

type GoogleSession = { email: string; idToken: string; refreshToken: string };

async function exchangeGoogleCredential(token: string): Promise<GoogleSession> {
  const response = await paymentCliFetch(
    "https://identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=" + encodeURIComponent(firebaseClientConfig.apiKey),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        postBody: new URLSearchParams({ id_token: token, providerId: "google.com" }).toString(),
        requestUri: "http://localhost",
        returnSecureToken: true,
        returnIdpCredential: false,
        autoCreate: false,
      }),
    },
  );
  if (!response.ok) throw new PaymentCliError("O Firebase não confirmou a sessão Google renovável.");
  const data = await response.json() as Record<string, unknown>;
  if (data.needConfirmation || data.mfaPendingCredential || data.providerId !== "google.com"
    || data.emailVerified !== true || typeof data.email !== "string"
    || typeof data.localId !== "string" || !data.localId
    || typeof data.idToken !== "string" || !data.idToken
    || typeof data.refreshToken !== "string" || !data.refreshToken || data.refreshToken.length > 8192) {
    throw new PaymentCliError("A conta Google precisa de confirmação adicional antes de guardar a sessão.");
  }
  return { email: data.email.toLowerCase(), idToken: data.idToken, refreshToken: data.refreshToken };
}

export async function authenticateGoogleSession(email: string): Promise<GoogleSession> {
  let session: GoogleSession | undefined;
  await runGoogleLogin({
    email,
    googleCredential: true,
    accountEmail: async (token) => {
      session = await exchangeGoogleCredential(token);
      return session.email;
    },
  });
  if (!session) throw new PaymentCliError("A sessão Google não foi confirmada.");
  return session;
}
