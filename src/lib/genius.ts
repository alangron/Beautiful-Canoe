import { artistKey } from "./text";

type Fetch = typeof fetch;

/** Genius is configured when GENIUS_API_KEY (a client access token from genius.com/api-clients) is set. */
export const geniusConfigured = () => !!process.env.GENIUS_API_KEY;

const core = (t: string) =>
  artistKey(
    t
      .replace(/\s*[([][^)\]]*[)\]]\s*/g, " ")
      .replace(/\s+-\s+.*$/, "")
      .replace(/\b(feat|ft)\.?\s.*$/i, ""),
  );

type Hit = { result?: { url?: string; title?: string; primary_artist?: { name?: string } } };

/** The Genius page URL for a song, if the API finds one by this artist with this title. */
export async function geniusSongUrl(artist: string, title: string, f: Fetch = fetch): Promise<string | null> {
  const token = process.env.GENIUS_API_KEY;
  if (!token) return null;
  const url = `https://api.genius.com/search?q=${encodeURIComponent(`${core(title)} ${artist}`)}`;
  const res = await f(url, { headers: { Authorization: `Bearer ${token}` } });
  if (!res.ok) throw new Error(`Genius ${res.status}`);
  const body = await res.json().catch(() => null);
  const hits: Hit[] = body?.response?.hits ?? [];
  const a = artistKey(artist),
    t = core(title);
  const hit = hits.find((h) => artistKey(h.result?.primary_artist?.name ?? "") === a && core(h.result?.title ?? "") === t);
  return hit?.result?.url ?? null;
}

/** The end index of the element that opens at `start` (counting nested tags of the same name). */
function elementEnd(html: string, start: number, tag: string): number {
  const re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
  re.lastIndex = start;
  let depth = 0;
  for (let m = re.exec(html); m; m = re.exec(html)) {
    depth += m[1] ? -1 : 1;
    if (depth === 0) return m.index + m[0].length;
  }
  return html.length;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) =>
    e[0] === "#"
      ? String.fromCodePoint(e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1)))
      : (ENTITIES[e.toLowerCase()] ?? m),
  );

/**
 * The lyrics text from a Genius song page: the contents of its `data-lyrics-container` blocks,
 * without the page furniture Genius marks `data-exclude-from-selection` or the [Verse]/[Chorus] headings.
 */
export function parseLyrics(html: string): string {
  const parts: string[] = [];
  const open = /<div[^>]*data-lyrics-container="true"[^>]*>/gi;
  for (let m = open.exec(html); m; m = open.exec(html)) {
    const end = elementEnd(html, m.index, "div");
    let inner = html.slice(m.index + m[0].length, end);
    for (let ex = /<(\w+)[^>]*data-exclude-from-selection="true"[^>]*>/i.exec(inner); ex; ex = /<(\w+)[^>]*data-exclude-from-selection="true"[^>]*>/i.exec(inner)) {
      inner = inner.slice(0, ex.index) + inner.slice(elementEnd(inner, ex.index, ex[1]));
    }
    parts.push(inner.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""));
    open.lastIndex = end;
  }
  return decode(parts.join("\n"))
    .split("\n")
    .filter((l) => !/^\s*\[.*\]\s*$/.test(l))
    .join("\n")
    .trim();
}

/** Words in lyrics, lower-cased, keeping apostrophes inside words ("don't"). */
export function lyricWords(lyrics: string): string[] {
  return (lyrics.toLowerCase().match(/[\p{L}\p{N}]+(?:['’][\p{L}]+)*/gu) ?? []).map((w) => w.replace(/’/g, "'"));
}

/** The lyrics of one song from Genius, or null if Genius has no page for it or the page has no lyrics. */
export async function geniusLyrics(artist: string, title: string, f: Fetch = fetch): Promise<string | null> {
  const url = await geniusSongUrl(artist, title, f);
  if (!url?.startsWith("https://genius.com/")) return null;
  const res = await f(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; BeautifulCanoe/0.2)" } });
  if (!res.ok) return null;
  const lyrics = parseLyrics(await res.text());
  return lyrics || null;
}

/**
 * Word counts for an album's lyrics, four songs at a time. When some songs have no lyrics on Genius,
 * `words` is scaled up from the songs found, by running time, so words per minute stays fair;
 * `vocab` counts only what was found. `found` is the number of songs with lyrics.
 */
export async function albumLyricCounts(
  artist: string,
  tracks: { title: string; seconds: number }[],
  f: Fetch = fetch,
): Promise<{ words: number; vocab: number; found: number } | null> {
  if (!geniusConfigured()) return null;
  const all: string[] = [];
  let found = 0,
    foundSeconds = 0,
    next = 0;
  async function worker() {
    while (next < tracks.length) {
      const t = tracks[next++];
      const lyrics = await geniusLyrics(artist, t.title, f).catch(() => null);
      if (lyrics == null) continue;
      found++;
      foundSeconds += t.seconds;
      if (/^\s*\[?instrumental\]?\s*$/i.test(lyrics)) continue;
      all.push(...lyricWords(lyrics));
    }
  }
  await Promise.all(Array.from({ length: 4 }, worker));
  if (!found) return null;
  const total = tracks.reduce((a, t) => a + t.seconds, 0);
  return { words: Math.round((all.length * total) / Math.max(foundSeconds, 1)), vocab: new Set(all).size, found };
}
