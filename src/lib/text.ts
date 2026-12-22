/**
 * Stable key for an artist name, so "The War on Drugs", "War On Drugs" and
 * "the war on drugs" all match.
 */
export function artistKey(name: string): string {
  return name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/^the\s+/, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "X", "X and Y" or "X, Y and Z". */
export function listOf(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The play count shown with a "New to you" pick. */
export function newPlays(n: number): string {
  return n === 0 ? "You've never played them" : `You've only played them ${n === 1 ? "once" : `${n} times`}`;
}
