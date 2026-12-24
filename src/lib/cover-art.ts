/**
 * The front cover (250px) of a MusicBrainz release group from the Cover Art Archive (no key), or null when it has none.
 * Releases found by the extra job are stored under their release group id, so the cover is always the right album's.
 */
export async function releaseCover(releaseGroupId: string, f: typeof fetch = fetch): Promise<string | null> {
  const url = `https://coverartarchive.org/release-group/${encodeURIComponent(releaseGroupId)}/front-250`;
  // A redirect to the picture means there is one; following it would only download it.
  const res = await f(url, { method: "HEAD", redirect: "manual" });
  if (res.ok || (res.status >= 300 && res.status < 400)) return url;
  if (res.status === 404 || res.status === 400) return null;
  throw new Error(`Cover Art Archive ${res.status}`);
}
