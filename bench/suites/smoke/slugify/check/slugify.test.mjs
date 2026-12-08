import assert from "node:assert/strict";
import { test } from "node:test";
import { slugify } from "../src/slugify.mjs";

test("basic rules", () => {
  assert.equal(slugify("Hello, World!"), "hello-world");
  assert.equal(slugify("  --Crème brûlée--  "), "creme-brulee");
  assert.equal(slugify("Salt & Pepper"), "salt-and-pepper");
  assert.equal(slugify("v2.0 release (beta)"), "v2-0-release-beta");
});

test("empty results", () => {
  assert.equal(slugify(""), "untitled");
  assert.equal(slugify("!!!"), "untitled");
});

test("length is capped at a word boundary", () => {
  assert.equal(slugify("one two three four", { maxLength: 9 }), "one-two");
  assert.equal(slugify("one two three four", { maxLength: 7 }), "one-two");
  assert.equal(slugify("supercalifragilistic", { maxLength: 5 }), "super");
  const long = slugify("word ".repeat(40));
  assert.ok(long.length <= 60);
  assert.ok(!long.endsWith("-"));
});
