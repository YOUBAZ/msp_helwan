export type Ranked<T> = T & { rank: number };

/**
 * Highest points first. Equal points share a rank (1, 2, 2, 4); ties are
 * then listed by name. People with 0 points come after everyone else who
 * has points, even if others have negative totals.
 */
export function rank<T extends { name: string; points: number }>(
  people: T[],
): Ranked<T>[] {
  const group = (p: T) => (p.points === 0 ? 1 : 0);
  const sorted = [...people].sort(
    (a, b) =>
      group(a) - group(b) ||
      b.points - a.points ||
      a.name.localeCompare(b.name),
  );
  let rankNo = 0;
  return sorted.map((p, i) => {
    const prev = sorted[i - 1];
    if (!prev || prev.points !== p.points || group(prev) !== group(p))
      rankNo = i + 1;
    return { ...p, rank: rankNo };
  });
}
