import assert from "node:assert/strict";
import { test } from "node:test";
import { paginate } from "../src/paginate.mjs";

const items = Array.from({ length: 23 }, (_, i) => i + 1);

test("pages do not overlap and cover every item", () => {
  const seen = [];
  for (let page = 1; page <= 3; page++) seen.push(...paginate(items, page, 10).items);
  assert.deepEqual(seen, items);
});

test("page 2 starts right after page 1", () => {
  assert.deepEqual(paginate(items, 2, 10).items, [11, 12, 13, 14, 15, 16, 17, 18, 19, 20]);
});

test("totalPages rounds up", () => {
  assert.equal(paginate(items, 1, 10).totalPages, 3);
  assert.equal(paginate(items.slice(0, 20), 1, 10).totalPages, 2);
  assert.equal(paginate([], 1, 10).totalPages, 0);
});
