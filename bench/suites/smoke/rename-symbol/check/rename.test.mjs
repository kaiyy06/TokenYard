import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { test } from "node:test";
import * as cart from "../src/cart.mjs";
import { checkout } from "../src/checkout.mjs";
import { dailyReport } from "../src/report.mjs";

test("computeTotal is exported and calcTotal is gone", () => {
  assert.equal(typeof cart.computeTotal, "function");
  assert.equal(cart.calcTotal, undefined);
  assert.equal(cart.computeTotal([{ price: 250, quantity: 2 }, { price: 100 }]), 600);
});

test("callers still work", () => {
  assert.deepEqual(checkout({ lines: [{ price: 1000 }] }, { taxRate: 0.1 }), {
    subtotal: 1000,
    tax: 100,
    total: 1100,
  });
  assert.deepEqual(dailyReport([{ lines: [{ price: 5 }] }, { lines: [{ price: 7, quantity: 3 }] }]), {
    orders: 2,
    revenue: 26,
  });
});

test("no source file mentions the old name", () => {
  for (const file of readdirSync(new URL("../src", import.meta.url))) {
    const text = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
    assert.ok(!text.includes("calcTotal"), `${file} still mentions calcTotal`);
  }
});
