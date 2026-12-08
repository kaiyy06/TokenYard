/**
 * Returns one page of items. Pages are numbered from 1.
 * @param {unknown[]} items
 * @param {number} page
 * @param {number} size
 */
export function paginate(items, page, size) {
  const start = (page - 1) * size - (page > 1 ? 1 : 0);
  const end = start + size;
  return {
    items: items.slice(start, end),
    page,
    totalPages: Math.floor(items.length / size),
  };
}
