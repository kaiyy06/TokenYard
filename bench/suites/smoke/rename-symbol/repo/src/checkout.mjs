import { calcTotal } from "./cart.mjs";

export function checkout(cart, { taxRate = 0 } = {}) {
  const subtotal = calcTotal(cart.lines);
  const tax = Math.round(subtotal * taxRate);
  return { subtotal, tax, total: subtotal + tax };
}
