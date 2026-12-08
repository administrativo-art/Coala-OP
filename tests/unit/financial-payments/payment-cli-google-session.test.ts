import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const cli = fileURLToPath(new URL("../../../scripts/financial/coala-authenticated-payment.mts", import.meta.url));
const memoryHelper = fileURLToPath(new URL("../../../scripts/financial/payment-cli-memory-session.ts", import.meta.url));

function runGoogleFixture(command: "session" | "inspect") {
  const source = `
    import assert from "node:assert/strict";
    import childProcess from "node:child_process";
    import { syncBuiltinESMExports } from "node:module";
    import { pathToFileURL } from "node:url";
    const localFetch = globalThis.fetch;
    let logins = 0;
    childProcess.spawnSync = (command, args) => {
      assert.ok(command === "open" || command === "xdg-open");
      logins++;
      const url = new URL(args[0]);
      queueMicrotask(async () => {
        const response = await localFetch(url.origin + "/complete", {
          method: "POST",
          headers: { Origin: url.origin, "Content-Type": "application/json", "x-coala-cli-state": url.hash.slice(1) },
          body: JSON.stringify({ token: "ID_TOKEN_GOOGLE_FICTICIO" }),
        });
        assert.equal(response.status, 200);
      });
      return { status: 0 };
    };
    syncBuiltinESMExports();
    globalThis.fetch = async (url, init) => {
      const target = new URL(url);
      if (target.hostname === "identitytoolkit.googleapis.com") {
        assert.ok(target.pathname.endsWith("/accounts:lookup"));
        return Response.json({ users: [{ email: "demo@example.invalid", emailVerified: true }] });
      }
      assert.equal(target.hostname, "op.coalashakes.com");
      assert.equal(init.headers.Authorization, "Bearer ID_TOKEN_GOOGLE_FICTICIO");
      if (target.pathname === "/api/financial/payment-requests") return Response.json({ requests: [] });
      assert.equal(target.pathname, "/api/financial/inbox/inbox_google_fixture");
      return Response.json({ message: { id: "inbox_google_fixture" } });
    };
    const name = "google_fixture_" + process.pid;
    const command = ${JSON.stringify(command)};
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
    process.on("exit", () => assert.equal(logins, 1));
    process.argv = [process.execPath, ${JSON.stringify(cli)}, command, "--email", "demo@example.invalid", "--google",
      ...(command === "session" ? ["--memory-session", name, "--minutes", "1"] : ["--id", "inbox_google_fixture", "--temporary-session"])];
    await import(pathToFileURL(${JSON.stringify(cli)}).href);
  `;
  return spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], {
    encoding: "utf8", timeout: 15_000,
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
