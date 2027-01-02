/**
 * Stable key for an artist name, so "The War on Drugs", "War On Drugs" and
 * "the war on drugs" all match.
 */
export function artistKey(name: string): string {
  const plain = name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/^the\s+/, "");
  const key = plain.replace(/[^a-z0-9]+/g, " ").trim();
  // A name with no Latin letters (米津玄師) keeps its own, or it would have no key and the artist would be dropped.
  return key || plain.normalize("NFC").replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
}

export function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** "X", "X and Y" or "X, Y and Z". */
export function listOf(names: string[]): string {
  return names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** An invisible image some feeds (NPR) use to count readers, not a picture. */
export function isTrackingPixel(url: string): boolean {
  return /\/tracking\/|[/_-]pixel\.(gif|png|jpe?g)/i.test(url);
}
