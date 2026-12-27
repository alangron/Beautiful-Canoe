/** Never link to resale marketplaces, even when they are the only link found. */
const BLOCKED = ["viagogo.", "stubhub.", "seatgeek.", "vividseats."];

/** A ticket link as the seller gave it (no affiliate tags), or null for a bad URL or a resale site. */
export function ticketLink(url: string | null | undefined): string | null {
  if (!url) return null;
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  if (BLOCKED.some((b) => host.includes(b))) return null;
  return url;
}
