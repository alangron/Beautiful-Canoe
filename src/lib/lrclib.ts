type Fetch = typeof fetch;

const LRCLIB = "https://lrclib.net/api";
const UA = "BeautifulCanoe/0.2 (https://github.com/alangron/Beautiful-Canoe)";

type Entry = { plainLyrics?: string | null; instrumental?: boolean; duration?: number };

/** GET with retries: LRCLIB answers bursts with 429s and the odd 5xx. */
async function get(f: Fetch, url: string, headers: Record<string, string>): Promise<Response> {
  for (let i = 0; ; i++) {
    const res = await f(url, { headers }).catch((e: Error) => {
      if (i >= 3) throw e;
      return null;
    });
    if (res && res.status !== 429 && res.status < 500) return res;
    if (i >= 3) return res ?? new Response(null, { status: 503 });
    await new Promise((r) => setTimeout(r, 500 * 2 ** i + Math.random() * 300));
  }
}

const text = (e: Entry | null | undefined) => (e?.instrumental ? "[Instrumental]" : e?.plainLyrics?.trim() || null);

/**
 * One song's lyrics from LRCLIB (lrclib.net), a free lyrics database with an open API and no key.
 * Tries an exact match on artist, title, album and length first, then a search; null if it has none.
 */
export async function lrclibLyrics(artist: string, title: string, album: string, seconds: number, f: Fetch = fetch): Promise<string | null> {
  const headers = { "User-Agent": UA };
  if (seconds > 0 && album) {
    const exact = new URLSearchParams({ artist_name: artist, track_name: title, album_name: album, duration: String(Math.round(seconds)) });
    const res = await get(f, `${LRCLIB}/get?${exact}`, headers);
    if (res.ok) {
      const hit = text(await res.json().catch(() => null));
      if (hit) return hit;
    } else if (res.status !== 404) {
      throw new Error(`LRCLIB ${res.status}`);
    }
  }
  const search = await get(f, `${LRCLIB}/search?${new URLSearchParams({ artist_name: artist, track_name: title })}`, headers);
  if (!search.ok) throw new Error(`LRCLIB ${search.status}`);
  const list: Entry[] = (await search.json().catch(() => [])) ?? [];
  // Same artist and title; the closest length wins (single edits and live takes have the same words, mostly).
  const withText = list.filter((e) => text(e));
  if (seconds > 0) withText.sort((x, y) => Math.abs((x.duration ?? 0) - seconds) - Math.abs((y.duration ?? 0) - seconds));
  return text(withText[0]);
}
