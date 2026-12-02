import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const bin = resolve(here, "..", "src", "index.js");

function run(entry: string, args: string[]) {
  return spawnSync(process.execPath, [entry, ...args], { encoding: "utf8" });
}

test("CLI entry point runs directly", () => {
  const result = run(bin, ["--version"]);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^\d+\.\d+\.\d+/);
});

test("CLI entry point runs through an npm-style bin symlink", (t) => {
  if (process.platform === "win32") {
    t.skip("symlink creation needs extra privileges on Windows");
    return;
  }
  const dir = mkdtempSync(join(tmpdir(), "naba-bin-"));
  const link = join(dir, "naba");
  symlinkSync(bin, link);
  try {
    const result = run(link, ["--version"]);
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /^\d+\.\d+\.\d+/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
