import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import test from "node:test";

const cli = fileURLToPath(new URL("../../../scripts/financial/coala-authenticated-payment.mts", import.meta.url));

for (const scenario of ["rotated", "raced-login", "revoked-old", "repeated-conflict", "revoked-unchanged"]) {
  test(`renovação protege a sessão armazenada antes da operação financeira em ${scenario}`, () => {
    const source = `
      import assert from "node:assert/strict";
      import childProcess from "node:child_process";
      import { syncBuiltinESMExports } from "node:module";
      import { pathToFileURL } from "node:url";
      const scenario = ${JSON.stringify(scenario)};
      let stored = "REFRESH_INITIAL_FICTICIO";
      let exchanges = 0;
      let operations = 0;
      childProcess.spawnSync = (binary, args, options) => {
        assert.equal(binary, "/usr/bin/swift");
        assert.equal(args.at(-1), "demo@example.invalid");
        assert.doesNotMatch(args.join(" "), /REFRESH_.*FICTICIO|ID_FICTICIO_/);
        const command = args.at(-2);
        if (command === "read") return { status: 0, stdout: stored, stderr: "" };
        assert.equal(command, "replace");
        const input = JSON.parse(options.input);
        if (input.expected !== stored) return { status: 0, stdout: "changed", stderr: "" };
        stored = input.replacement;
        return { status: 0, stdout: "updated", stderr: "" };
      };
      syncBuiltinESMExports();
      globalThis.fetch = async (url, init) => {
        const target = new URL(url);
        if (target.hostname === "securetoken.googleapis.com") {
          exchanges++;
          const input = new URLSearchParams(init.body);
          assert.equal(input.get("refresh_token"), stored);
          if (scenario === "revoked-unchanged") {
            return Response.json({ error: { message: "INVALID_REFRESH_TOKEN" } }, { status: 400 });
          }
          if (exchanges === 1 && scenario !== "rotated") stored = "REFRESH_NEW_LOGIN_1_FICTICIO";
          if (scenario === "revoked-old" && exchanges === 1) {
            return Response.json({ error: { message: "INVALID_REFRESH_TOKEN" } }, { status: 400 });
          }
          if (scenario === "repeated-conflict" && exchanges === 2) stored = "REFRESH_NEW_LOGIN_2_FICTICIO";
          let replacement = stored;
          if (exchanges === 1 || scenario === "repeated-conflict") replacement = "REFRESH_ROTATED_" + exchanges + "_FICTICIO";
          return Response.json({ id_token: "ID_FICTICIO_" + exchanges, refresh_token: replacement, user_id: "demo" });
        }
        if (target.hostname === "identitytoolkit.googleapis.com") {
          assert.ok(target.pathname.endsWith("/accounts:lookup"));
          return Response.json({ users: [{ email: "demo@example.invalid" }] });
        }
        assert.equal(target.hostname, "op.coalashakes.com");
        assert.equal(target.pathname, "/api/financial/payment-requests");
        assert.equal(init.headers.Authorization, "Bearer ID_FICTICIO_" + exchanges);
        operations++;
        return Response.json({ requests: [] });
      };
      process.on("exit", () => {
        const failed = scenario === "repeated-conflict" || scenario === "revoked-unchanged";
        assert.equal(operations, failed ? 0 : 1);
        assert.equal(exchanges, scenario === "rotated" || scenario === "revoked-unchanged" ? 1 : 2);
        const expected = {
          rotated: "REFRESH_ROTATED_1_FICTICIO",
          "raced-login": "REFRESH_NEW_LOGIN_1_FICTICIO",
          "revoked-old": "REFRESH_NEW_LOGIN_1_FICTICIO",
          "repeated-conflict": "REFRESH_NEW_LOGIN_2_FICTICIO",
          "revoked-unchanged": "REFRESH_INITIAL_FICTICIO",
        };
        assert.equal(stored, expected[scenario]);
      });
      process.argv = [process.execPath, ${JSON.stringify(cli)}, "requests", "--email", "demo@example.invalid", "--amount-cents", "1"];
      await import(pathToFileURL(${JSON.stringify(cli)}).href);
    `;
    const result = spawnSync(process.execPath, ["--import", "tsx", "--input-type=module", "-e", source], {
      encoding: "utf8", timeout: 15_000,
    });
    assert.equal(result.error, undefined);
    const failed = scenario === "repeated-conflict" || scenario === "revoked-unchanged";
    assert.equal(result.status, failed ? 1 : 0, result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /REFRESH_.*FICTICIO|ID_FICTICIO_/);
  });
}
