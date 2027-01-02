import { spacer } from "./pace";
import { artistKey } from "./text";

const API = "https://ws.audioscrobbler.com/2.0/";

export type Period = "12month" | "3month" | "overall";
export type TopArtist = { name: string; playcount: number; rank: number };
export type WeightedArtist = { key: string; name: string; weight: number };

type Fetch = typeof fetch;

/** Last.fm asks for no more than about five calls a second. */
const paced = spacer(200);
/** Last.fm's own codes for "try again": operation failed, service offline, temporary error, rate limit exceeded. */
const PASSING = new Set([8, 11, 16, 29]);

async function call(params: Record<string, string>, f: Fetch = fetch) {
  const key = process.env.LASTFM_API_KEY;
  if (!key) throw new Error("LASTFM_API_KEY is not set");
  const url = new URL(API);
  for (const [k, v] of Object.entries({ ...params, api_key: key, format: "json" })) {
    url.searchParams.set(k, v);
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    if (f === fetch) await paced();
    const res = await f(url, { headers: { "User-Agent": "BeautifulCanoe/0.1" } });
    if (res.ok) {
      const body = await res.json();
      if (!body.error) return body;
      if (!PASSING.has(body.error)) throw new LastfmError(body.error, body.message);
    } else if (res.status < 500 && res.status !== 429) throw new LastfmError(res.status, res.statusText);
    await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
  }
  throw new LastfmError(0, "Last.fm unavailable after retries");
}

export class LastfmError extends Error {
  constructor(
    public code: number,
    message: string,
  ) {
    super(message);
  }
}

/** True if the Last.fm user exists. */
export async function userExists(user: string, f: Fetch = fetch): Promise<boolean> {
  try {
    await call({ method: "user.getinfo", user }, f);
    return true;
  } catch (e) {
    if (e instanceof LastfmError && e.code === 6) return false; // "User not found"
    throw e;
  }
}

export async function topArtists(user: string, period: Period, limit: number, f: Fetch = fetch) {
  const body = await call({ method: "user.gettopartists", user, period, limit: String(limit) }, f);
  const list: { name: string; playcount: string; "@attr": { rank: string } }[] =
    body.topartists?.artist ?? [];
  return list.map((a) => ({
    name: a.name,
    playcount: Number(a.playcount),
    rank: Number(a["@attr"].rank),
  }));
}

export async function artistTags(name: string, f: Fetch = fetch): Promise<string[]> {
  const body = await call({ method: "artist.gettoptags", artist: name, autocorrect: "1" }, f);
  const tags: { name: string; count: number }[] = body.toptags?.tag ?? [];
  return tags
    .filter((t) => t.count >= 10)
    .slice(0, 10)
    .map((t) => t.name.toLowerCase());
}

/** How much each list counts. The last 12 months matters most, as in the original magazine. */
const PERIOD_WEIGHTS: Record<Period, number> = { "12month": 1, "3month": 0.7, overall: 0.4 };

/** How far down each list an artist still scores. */
const PERIOD_DEPTHS: Record<Period, number> = { "12month": 100, "3month": 40, overall: 80 };

/**
 * Merge several top-artist lists into one weighted list, best first. An artist
 * scores more for ranking higher and for appearing in more lists. Artists below
 * PERIOD_DEPTHS score nothing, so they come last, as spares.
 */
export function mergeTopArtists(lists: Partial<Record<Period, TopArtist[]>>): WeightedArtist[] {
  const scores = new Map<string, WeightedArtist>();
  for (const [period, list] of Object.entries(lists) as [Period, TopArtist[]][]) {
    const n = Math.min(list.length, PERIOD_DEPTHS[period]);
    for (const a of list) {
      const key = artistKey(a.name);
      if (!key) continue;
      const add = PERIOD_WEIGHTS[period] * Math.max(0, 1 - (a.rank - 1) / Math.max(n, 1));
      const cur = scores.get(key);
      if (cur) cur.weight += add;
      else scores.set(key, { key, name: a.name, weight: add });
    }
  }
  return [...scores.values()].sort((a, b) => b.weight - a.weight);
}

/** Fetch and merge a reader's top artists: more than an issue uses, so hidden kids' and Christmas acts can be replaced. */
export async function readerTopArtists(user: string, f: Fetch = fetch): Promise<WeightedArtist[]> {
  const [y, q, all] = await Promise.all([
    topArtists(user, "12month", 2 * PERIOD_DEPTHS["12month"], f),
    topArtists(user, "3month", PERIOD_DEPTHS["3month"], f),
    topArtists(user, "overall", PERIOD_DEPTHS.overall, f),
  ]);
  return mergeTopArtists({ "12month": y, "3month": q, overall: all });
}

export type AlbumPlays = { artist: string; title: string; plays: number };

/** Remove edition noise so "Album (Deluxe Edition)" and "Album" count as one album. */
export function albumKey(artist: string, title: string): string {
  const t = title
    .replace(/\s*[([][^)\]]*(deluxe|edition|remaster|expanded|anniversary|bonus|version)[^)\]]*[)\]]/gi, "")
    .replace(/\s+-\s+(deluxe|remaster).*$/i, "");
  return `${artistKey(artist)}|${artistKey(t)}`;
}

/** The title an album's own page goes by: "The Wall (Remastered)" and "Smash - 2008 Remaster" without the edition. */
export function plainAlbum(title: string): string {
  const edition = "deluxe|edition|remaster|expanded|anniversary|bonus|version|explicit";
  return (
    title
      .replace(new RegExp(`\\s*[([][^)\\]]*(?:${edition})[^)\\]]*[)\\]]`, "gi"), "")
      .replace(new RegExp(`\\s+-\\s+[^-]*(?:${edition})[^-]*$`, "i"), "")
      .trim() || title
  );
}

/** A reader's album play counts, all time, the last 12 months or the last 3 (up to 1,000 albums). */
export async function userTopAlbums(
  user: string,
  f: Fetch = fetch,
  period: "overall" | "12month" | "3month" = "overall",
  limit = 1000,
): Promise<AlbumPlays[]> {
  const body = await call({ method: "user.gettopalbums", user, period, limit: String(limit) }, f);
  const list: { name: string; playcount: string; artist: { name: string } }[] = body.topalbums?.album ?? [];
  return list.map((a) => ({ artist: a.artist.name, title: a.name, plays: Number(a.playcount) }));
}

/** Artists Last.fm calls similar, with its 0–1 match score. */
export async function similarArtists(name: string, f: Fetch = fetch): Promise<{ name: string; match: number }[]> {
  const body = await call({ method: "artist.getsimilar", artist: name, autocorrect: "1", limit: "50" }, f);
  const list: { name: string; match: string }[] = body.similarartists?.artist ?? [];
  return list.map((a) => ({ name: a.name, match: Number(a.match) })).filter((a) => a.name && a.match > 0);
}

export type ArtistInfo = { listeners: number; tags: string[]; plays: number | null };

/** An artist's Last.fm listeners and top tags, and one user's all-time plays of them (null if it doesn't say). Null if Last.fm doesn't know them. */
export async function artistInfo(name: string, user: string, f: Fetch = fetch): Promise<ArtistInfo | null> {
  try {
    const body = await call({ method: "artist.getinfo", artist: name, username: user, autocorrect: "1" }, f);
    const tags: { name: string }[] = body.artist?.tags?.tag ?? [];
    const plays = body.artist?.stats?.userplaycount;
    return {
      listeners: Number(body.artist?.stats?.listeners ?? 0),
      tags: tags.map((t) => t.name.toLowerCase()),
      plays: plays === undefined ? null : Number(plays),
    };
  } catch (e) {
    if (e instanceof LastfmError && e.code === 6) return null; // "The artist you supplied could not be found"
    throw e;
  }
}

/** An artist's most popular albums on Last.fm, used as the list of albums to check for acclaim. */
export async function artistTopAlbums(name: string, f: Fetch = fetch): Promise<string[]> {
  const body = await call({ method: "artist.gettopalbums", artist: name, autocorrect: "1", limit: "15" }, f);
  const list: { name: string }[] = body.topalbums?.album ?? [];
  return list.map((a) => a.name).filter((n) => n && n !== "(null)");
}

/** Last.fm's picture of an album (300px), or null when it has none. Used when Deezer doesn't have the album. */
export async function albumImage(artist: string, title: string, f: Fetch = fetch): Promise<string | null> {
  try {
    const body = await call({ method: "album.getinfo", artist, album: title, autocorrect: "1" }, f);
    const images: { size: string; "#text": string }[] = body.album?.image ?? [];
    const url = images.find((i) => i.size === "extralarge")?.["#text"];
    return url?.startsWith("https://") && !url.includes(NO_IMAGE) ? url : null;
  } catch (e) {
    if (e instanceof LastfmError && e.code === 6) return null; // album not found
    throw e;
  }
}
/** The grey star Last.fm gives when it has no picture. */
const NO_IMAGE = "2a96cbd8b46e442fc41c2b86b821562f";
