import { artistKey } from "./text";

const API = "https://ws.audioscrobbler.com/2.0/";

export type Period = "12month" | "3month" | "overall";
export type TopArtist = { name: string; playcount: number; rank: number };
export type WeightedArtist = { key: string; name: string; weight: number };

type Fetch = typeof fetch;

async function call(params: Record<string, string>, f: Fetch = fetch) {
  const key = process.env.LASTFM_API_KEY;
  if (!key) throw new Error("LASTFM_API_KEY is not set");
  const url = new URL(API);
  for (const [k, v] of Object.entries({ ...params, api_key: key, format: "json" })) {
    url.searchParams.set(k, v);
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const res = await f(url, { headers: { "User-Agent": "BeautifulCanoe/0.1" } });
    if (res.ok) {
      const body = await res.json();
      if (body.error) throw new LastfmError(body.error, body.message);
      return body;
    }
    if (res.status < 500 && res.status !== 429) throw new LastfmError(res.status, res.statusText);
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

/**
 * Merge several top-artist lists into one weighted list. An artist scores
 * more for ranking higher and for appearing in more lists.
 */
export function mergeTopArtists(lists: Partial<Record<Period, TopArtist[]>>, max = 60): WeightedArtist[] {
  const scores = new Map<string, WeightedArtist>();
  for (const [period, list] of Object.entries(lists) as [Period, TopArtist[]][]) {
    const n = list.length;
    for (const a of list) {
      const key = artistKey(a.name);
      if (!key) continue;
      const add = PERIOD_WEIGHTS[period] * (1 - (a.rank - 1) / Math.max(n, 1));
      const cur = scores.get(key);
      if (cur) cur.weight += add;
      else scores.set(key, { key, name: a.name, weight: add });
    }
  }
  return [...scores.values()].sort((a, b) => b.weight - a.weight).slice(0, max);
}

/** Fetch and merge a reader's top artists. */
export async function readerTopArtists(user: string, f: Fetch = fetch): Promise<WeightedArtist[]> {
  const [y, q, all] = await Promise.all([
    topArtists(user, "12month", 60, f),
    topArtists(user, "3month", 20, f),
    topArtists(user, "overall", 40, f),
  ]);
  return mergeTopArtists({ "12month": y, "3month": q, overall: all });
}
