// Shared by import previews and teaching dashboards. Explicit duties take
// priority. Compare teachers within this class, never across different classes.
export function inferFollow(count, total, top, peers) {
  if (![count, total, top, peers].every(n => Number.isInteger(n) && n > 0) ||
      count > top || top > total || peers > 2 * total) return 'review';
  if (count < 3) return peers > 1 && top >= 3 && total >= 5 ? 'qa' : 'review';
  // Two or more teachers can share a class in comparable proportions.
  return count * 100 >= 15 * total && 2 * count >= top ? 'follow' : 'review';
}
