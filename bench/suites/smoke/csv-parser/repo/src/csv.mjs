/**
 * Parses CSV text into rows of strings.
 * @param {string} text
 * @param {{ header?: boolean, delimiter?: string }} [options]
 *   header     when true, returns objects keyed by the first row
 *   delimiter  defaults to ","
 */
export function parseCsv(text, options = {}) {
  const delimiter = options.delimiter ?? ",";
  const rows = text
    .split("\n")
    .filter((line) => line !== "")
    .map((line) =>
      line.split(delimiter).map((field) => field.replace(/^"/, "").replace(/"$/, "")),
    );
  if (!options.header) return rows;
  const [head = [], ...body] = rows;
  return body.map((row) => Object.fromEntries(head.map((name, i) => [name, row[i] ?? ""])));
}
