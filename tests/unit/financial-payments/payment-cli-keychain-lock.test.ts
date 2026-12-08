import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("Chaves usa o mesmo diretório de lock para CLIs com TMPDIR diferentes", { skip: process.platform !== "darwin" }, async () => {
  const directory = await mkdtemp(join(tmpdir(), "coala-keychain-lock-test-"));
  try {
    const source = await readFile(new URL("../../../scripts/financial/coala-keychain.swift", import.meta.url), "utf8");
    // Compile only the production path resolver. Security and the Keychain are never called.
    const start = source.indexOf("private func accountLockDirectory()");
    const end = source.indexOf("\nprivate let service", start);
    assert.ok(start >= 0 && end > start);
    const fixture = join(directory, "lock-path.swift");
    const binary = join(directory, "lock-path");
    await writeFile(fixture, "import Foundation\nimport Darwin\n" + source.slice(start, end) + "\nprint(accountLockDirectory().path)\n");
    const compiled = spawnSync("swiftc", ["-module-cache-path", join(directory, "module-cache"), fixture, "-o", binary], {
      encoding: "utf8", timeout: 120_000,
    });
    assert.equal(compiled.error, undefined);
    assert.equal(compiled.status, 0, compiled.stderr);
    const firstTemp = join(directory, "first");
    const secondTemp = join(directory, "second");
    await mkdir(firstTemp);
    await mkdir(secondTemp);
    const first = spawnSync(binary, { env: { ...process.env, TMPDIR: firstTemp }, encoding: "utf8" });
    const second = spawnSync(binary, { env: { ...process.env, TMPDIR: secondTemp }, encoding: "utf8" });
    assert.equal(first.status, 0, first.stderr);
    assert.equal(second.status, 0, second.stderr);
    assert.equal(first.stdout, second.stdout);
    assert.match(first.stdout, /Library\/Application Support\/Coala\/CLIAuth/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});
