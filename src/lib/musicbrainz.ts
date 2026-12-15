import { artistKey } from "./text";

export type FoundRelease = { id: string; artistKey: string; title: string; type: string; date: string };

type MbReleaseGroup = {
  id: string;
  title?: string;
  "primary-type"?: string;
  "secondary-types"?: string[];
  "first-release-date"?: string;
  "artist-credit"?: { name?: string; artist?: { name?: string } }[];
};

const UA = "BeautifulCanoe/0.2 ( https://beautifulcanoe.app )";

/**
 * Albums and EPs by an artist first released between two dates (YYYY-MM-DD), from MusicBrainz.
 * MusicBrainz allows about one request a second; the caller spaces calls out.
 */
export async function artistReleases(name: string, from: string, to: string, f: typeof fetch = fetch): Promise<FoundRelease[]> {
  const q = `artist:"${name.replace(/"/g, "")}" AND firstreleasedate:[${from} TO ${to}] AND (primarytype:album OR primarytype:ep)`;
  const url = `https://musicbrainz.org/ws/2/release-group?fmt=json&limit=25&query=${encodeURIComponent(q)}`;
  let res = await f(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
  // 503 means "slow down": MusicBrainz limits by IP, and serverless hosts share IPs. Back off and retry.
  for (let attempt = 0; res.status === 503 && attempt < 3; attempt++) {
    const wait = Number(res.headers.get("retry-after")) * 1000 || 2000 * 2 ** attempt;
    await new Promise((r) => setTimeout(r, Math.min(wait, 10000)));
    res = await f(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
  }
  if (!res.ok) throw new Error(`MusicBrainz ${res.status}`);
  const body = await res.json().catch(() => null);
  return parseReleaseGroups(name, body?.["release-groups"] ?? [], from, to);
}

/** Keeps exact-dated studio albums and EPs credited to the artist (no live albums, compilations or remixes). */
export function parseReleaseGroups(name: string, groups: MbReleaseGroup[], from: string, to: string): FoundRelease[] {
  const key = artistKey(name);
  const out: FoundRelease[] = [];
  for (const g of groups) {
    const date = g["first-release-date"] ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to) continue;
    const type = g["primary-type"];
    if (type !== "Album" && type !== "EP") continue;
    if ((g["secondary-types"] ?? []).length) continue;
    const credited = (g["artist-credit"] ?? []).some((c) => artistKey(c.artist?.name ?? c.name ?? "") === key);
    if (!credited || !g.title) continue;
    out.push({ id: g.id, artistKey: key, title: g.title, type, date });
  }
  return out;
}
