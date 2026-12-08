import assert from "node:assert/strict";
import { test } from "node:test";
import { LruCache } from "../src/lru.mjs";

test("evicts the least recently used entry", () => {
  const evicted = [];
  const c = new LruCache({ capacity: 2 });
  c.onEvict = (e) => evicted.push(e);
  c.set("a", 1).set("b", 2);
  assert.equal(c.get("a"), 1);
  c.set("c", 3);
  assert.equal(c.get("b"), undefined);
  assert.deepEqual(c.keys(), ["c", "a"]);
  assert.deepEqual(evicted, [{ key: "b", value: 2, reason: "capacity" }]);
});

test("has does not change the order; set replaces", () => {
  const c = new LruCache({ capacity: 2 });
  c.set("a", 1).set("b", 2);
  assert.equal(c.has("a"), true);
  c.set("c", 3);
  assert.equal(c.has("a"), false);
  c.set("b", 20);
  assert.equal(c.get("b"), 20);
  assert.equal(c.size, 2);
});

test("delete", () => {
  const c = new LruCache({ capacity: 3 });
  c.set("a", 1);
  assert.equal(c.delete("a"), true);
  assert.equal(c.delete("a"), false);
  assert.equal(c.size, 0);
});

test("entries expire after ttlMs", () => {
  let t = 0;
  const evicted = [];
  const c = new LruCache({ capacity: 5, ttlMs: 100, now: () => t });
  c.onEvict = (e) => evicted.push(e.reason);
  c.set("a", 1);
  t = 50;
  c.set("b", 2);
  t = 120;
  assert.equal(c.get("a"), undefined);
  assert.equal(c.get("b"), 2);
  assert.deepEqual(c.keys(), ["b"]);
  assert.equal(c.size, 1);
  assert.ok(evicted.includes("expired"));
});

test("stays fast with many entries", () => {
  const c = new LruCache({ capacity: 1000 });
  const start = performance.now();
  for (let i = 0; i < 200_000; i++) {
    c.set(i, i);
    c.get(i - 500);
  }
  assert.equal(c.size, 1000);
  assert.ok(performance.now() - start < 2000);
});
