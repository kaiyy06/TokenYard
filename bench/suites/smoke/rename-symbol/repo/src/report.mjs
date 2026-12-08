import { calcTotal } from "./cart.mjs";

export function dailyReport(carts) {
  const totals = carts.map((cart) => calcTotal(cart.lines));
  return { orders: carts.length, revenue: totals.reduce((a, b) => a + b, 0) };
}
