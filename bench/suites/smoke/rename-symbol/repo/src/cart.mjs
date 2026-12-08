/** Sums line prices, applying each line's quantity. Prices are in cents. */
export function calcTotal(lines) {
  return lines.reduce((sum, line) => sum + line.price * (line.quantity ?? 1), 0);
}
