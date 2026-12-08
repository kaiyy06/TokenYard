/**
 * Turns a title into a URL slug.
 *
 * - Letters with accents lose them ("Crème brûlée" -> "creme-brulee").
 * - Everything is lower case.
 * - "&" becomes "and".
 * - Any run of characters that are not a-z or 0-9 becomes a single "-".
 * - No "-" at the start or end.
 * - `options.maxLength` (default 60) caps the length. Cut only at a "-" so no word is split;
 *   if the first word alone is too long, cut that word at the limit.
 * - An empty result becomes "untitled".
 *
 * @param {string} text
 * @param {{ maxLength?: number }} [options]
 * @returns {string}
 */
export function slugify(text, options = {}) {
  throw new Error("not implemented");
}
