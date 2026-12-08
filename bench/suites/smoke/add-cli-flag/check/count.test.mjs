import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../bin/count.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "count-"));
const file = join(dir, "sample.txt");
writeFileSync(file, "héllo wörld\nsecond line 🙂\n");

const count = (...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });

test("plain output is unchanged", () => {
  const r = count(file);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "lines: 2\nwords: 5\n");
});

test("--chars counts code points", () => {
  const r = count("--chars", file);
  assert.equal(r.status, 0);
  assert.match(r.stdout, /lines: 2/);
  assert.match(r.stdout, /chars: 26/);
});

test("--json prints an object, with chars when asked, flags in any position", () => {
  assert.deepEqual(JSON.parse(count(file, "--json").stdout), { lines: 2, words: 5 });
  assert.deepEqual(JSON.parse(count("--json", file, "--chars").stdout), {
    lines: 2,
    words: 5,
    chars: 26,
  });
});

test("no file still prints usage and exits 2", () => {
  const r = count();
  assert.equal(r.status, 2);
  assert.match(r.stderr, /usage/);
});
