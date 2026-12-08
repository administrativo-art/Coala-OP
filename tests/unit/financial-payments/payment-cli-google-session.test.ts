import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const cli = fileURLToPath(new URL("../../../scripts/financial/coala-authenticated-payment.mts", import.meta.url));
const memoryHelper = fileURLToPath(new URL("../../../scripts/financial/payment-cli-memory-session.ts", import.meta.url));

function runGoogleFixture(command: "session" | "inspect" | "login", outcome = "valid") {
  const source = `
    import assert from "node:assert/strict";
    import childProcess from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    import { pathToFileURL } from "node:url";
    const localFetch = globalThis.fetch;
    const command = ${JSON.stringify(command)};
    const outcome = ${JSON.stringify(outcome)};
    let logins = 0;
    let stored = 0;
    let coalaChecked = false;
    childProcess.spawnSync = (binary, args, options) => {
      if (binary === "/usr/bin/swift") {
        if (command === "session" && outcome === "saved") {
          assert.equal(args.at(-2), "read");
          return { status: 0, stdout: "REFRESH_GOOGLE_FICTICIO", stderr: "" };
        }
        assert.equal(command, "login");
        assert.equal(outcome, "valid");
        assert.equal(coalaChecked, true);
        assert.equal(args.at(-2), "write");
        assert.doesNotMatch(args.join(" "), /ID_TOKEN_GOOGLE_FICTICIO|REFRESH_GOOGLE_FICTICIO|GOOGLE_OIDC_FICTICIO_TOKEN/);
        assert.equal(options.input, "REFRESH_GOOGLE_FICTICIO");
        stored++;
        return { status: 0, stdout: "", stderr: "" };
      }
      assert.ok(binary === "open" || binary === "xdg-open");
      logins++;
      const url = new URL(args[0]);
      queueMicrotask(async () => {
        const response = await localFetch(url.origin + "/complete", {
          method: "POST",
          headers: { Origin: url.origin, "Content-Type": "application/json", "x-coala-cli-state": url.hash.slice(1) },
          body: JSON.stringify({ token: command === "login" ? "GOOGLE_OIDC_FICTICIO_TOKEN" : "ID_TOKEN_GOOGLE_FICTICIO" }),
        });
        if (outcome === "wrong-account" || outcome === "mfa") {
          assert.equal(response.status, 400);
          process.kill(process.pid, "SIGINT");
        } else {
          assert.equal(response.status, 200);
        }
      });
      return { status: 0 };
    };
    syncBuiltinESMExports();
    globalThis.fetch = async (url, init) => {
      const target = new URL(url);
      if (target.hostname === "securetoken.googleapis.com") {
        assert.equal(outcome, "saved");
        assert.equal(new URLSearchParams(init.body).get("refresh_token"), "REFRESH_GOOGLE_FICTICIO");
        return Response.json({ id_token: "ID_TOKEN_GOOGLE_FICTICIO", refresh_token: "REFRESH_GOOGLE_FICTICIO", user_id: "demo" });
      }
      if (target.hostname === "identitytoolkit.googleapis.com") {
        if (target.pathname.endsWith("/accounts:signInWithIdp")) {
          const body = JSON.parse(init.body);
          const assertion = new URLSearchParams(body.postBody);
          assert.equal(assertion.get("id_token"), "GOOGLE_OIDC_FICTICIO_TOKEN");
          assert.equal(assertion.get("providerId"), "google.com");
          assert.equal(body.autoCreate, false);
          assert.equal(body.returnIdpCredential, false);
          assert.equal(body.returnSecureToken, true);
          return Response.json({
            providerId: "google.com", localId: "demo", emailVerified: true,
            email: outcome === "wrong-account" ? "other@example.invalid" : "demo@example.invalid",
            idToken: "ID_TOKEN_GOOGLE_FICTICIO", refreshToken: "REFRESH_GOOGLE_FICTICIO",
            ...(outcome === "mfa" ? { mfaPendingCredential: "MFA_FICTICIO" } : {}),
          });
        }
        assert.ok(target.pathname.endsWith("/accounts:lookup"));
        return Response.json({ users: [{ email: "demo@example.invalid", emailVerified: true }] });
      }
      assert.equal(target.hostname, "op.coalashakes.com");
      assert.equal(init.headers.Authorization, "Bearer ID_TOKEN_GOOGLE_FICTICIO");
      if (target.pathname === "/api/financial/payment-requests") {
        coalaChecked = true;
        if (outcome === "coala-denied") return Response.json({ error: "forbidden" }, { status: 403 });
        return Response.json({ requests: [] });
      }
      assert.equal(target.pathname, "/api/financial/inbox/inbox_google_fixture");
      return Response.json({ message: { id: "inbox_google_fixture" } });
    };
    const name = "google_fixture_" + process.pid;
    const originalWrite = process.stdout.write.bind(process.stdout);
    process.stdout.write = (chunk, ...args) => {
      if (String(chunk).includes('"status":"ready"')) {
        queueMicrotask(async () => {
          const { tokenFromMemorySession } = await import(pathToFileURL(${JSON.stringify(memoryHelper)}).href);
          assert.equal(await tokenFromMemorySession(name, "demo@example.invalid"), "ID_TOKEN_GOOGLE_FICTICIO");
          process.kill(process.pid, "SIGTERM");
        });
      }
      return originalWrite(chunk, ...args);
    };
    process.on("exit", () => {
      assert.equal(logins, outcome === "saved" ? 0 : 1);
      assert.equal(stored, command === "login" && outcome === "valid" ? 1 : 0);
    });
    process.argv = [process.execPath, ${JSON.stringify(cli)}, command, "--email", "demo@example.invalid"];
    if (outcome !== "saved") process.argv.push("--google");
    if (command === "session") process.argv.push("--memory-session", name, "--minutes", "1");
    if (command === "inspect") process.argv.push("--id", "inbox_google_fixture", "--temporary-session");
    await import(pathToFileURL(${JSON.stringify(cli)}).href);
  `;
  return spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], {
    encoding: "utf8", timeout: 15_000,
  });
}

test("login Google guarda no Chaves somente a sessão emitida à CLI e validada no Coala", () => {
  const result = runGoogleFixture("login");
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /sessão guardada no Chaves/);
  assert.doesNotMatch(result.stdout + result.stderr, /ID_TOKEN_GOOGLE_FICTICIO|REFRESH_GOOGLE_FICTICIO|GOOGLE_OIDC_FICTICIO_TOKEN/);
});

test("session reutiliza login salvo sem abrir Google nem pedir senha", () => {
  const result = runGoogleFixture("session", "saved");
  assert.equal(result.error, undefined);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /"status":"ready"/);
  assert.match(result.stdout, /"status":"closed"/);
  assert.doesNotMatch(result.stdout + result.stderr, /ID_TOKEN_GOOGLE_FICTICIO|REFRESH_GOOGLE_FICTICIO/);
});

for (const outcome of ["wrong-account", "mfa", "coala-denied"]) {
  test(`login Google preserva o Chaves quando a confirmação falha em ${outcome}`, () => {
    const result = runGoogleFixture("login", outcome);
    assert.equal(result.error, undefined);
    assert.equal(result.status, 1, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /ID_TOKEN_GOOGLE_FICTICIO|REFRESH_GOOGLE_FICTICIO|GOOGLE_OIDC_FICTICIO_TOKEN/);
  });
}

for (const command of ["session", "inspect"] as const) {
  test(`Google autentica ${command} pela entrada normal sem acessar Chaves ou senha`, () => {
    const result = runGoogleFixture(command);
    assert.equal(result.error, undefined);
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /ID_TOKEN_GOOGLE_FICTICIO/);
    if (command === "session") {
      assert.match(result.stdout, /"status":"ready"/);
      assert.match(result.stdout, /"status":"closed"/);
    } else {
      assert.match(result.stdout, /inbox_google_fixture/);
    }
  });
}
