import { albumHighlights, WIKI_SOURCE } from "./highlights";
import { spacer } from "./pace";
import { plainAlbum } from "./lastfm";
import { artistKey } from "./text";

/**
 * Critical acclaim for an album, read from its English Wikipedia page.
 *
 * Wikipedia album pages carry a ratings box ({{Music ratings}}, formerly
 * {{Album ratings}}) listing the Metacritic score and individual critics'
 * scores, each with a citation to the review. That is open, reusable data
 * (CC BY-SA), so we don't scrape Metacritic or AOTY. Results are cached per
 * album and shared by every reader.
 */
export type Score = { source: string; text: string; value: number; outOf: number; url: string | null };
export type Acclaim = {
  wikiTitle: string;
  wikiUrl: string;
  year: number | null;
  studio: boolean;
  scores: Score[]; // only the scores that meet the bar
  /** Prizes, list placings and top marks worth quoting, for an acclaimed album. */
  highlights: string[];
  acclaimed: boolean;
};

const UA = "BeautifulCanoe/0.1 (https://github.com/alangron/Beautiful-Canoe)";
const API = "https://en.wikipedia.org/w/api.php";

/** "Well reviewed", as in the original magazine. Fractions of the maximum score. */
const BARS: { match: RegExp; atLeast: number }[] = [
  { match: /^metacritic$/i, atLeast: 0.75 },
  { match: /^album of the year$|^aoty$/i, atLeast: 0.75 },
  { match: /^pitchfork/i, atLeast: 0.75 },
  { match: /^sputnikmusic/i, atLeast: 0.8 }, // 4.0 / 5
];

export function meetsBar(s: Pick<Score, "source" | "value" | "outOf">): boolean {
  const bar = BARS.find((b) => b.match.test(s.source));
  return !!bar && s.outOf > 0 && s.value / s.outOf >= bar.atLeast - 1e-9;
}

// ---------- wikitext helpers ----------

/** Find a top-level template by name (case-insensitive) and return its inner text. */
export function findTemplate(text: string, names: string[]): string | null {
  const re = new RegExp(`\\{\\{\\s*(?:${names.map((n) => n.replace(/ /g, "[ _]")).join("|")})\\s*[|}\\n]`, "i");
  const m = re.exec(text);
  if (!m) return null;
  let depth = 0;
  for (let i = m.index; i < text.length - 1; i++) {
    if (text.startsWith("{{", i)) {
      depth++;
      i++;
    } else if (text.startsWith("}}", i)) {
      depth--;
      i++;
      if (depth === 0) return text.slice(m.index + 2, i - 1);
    }
  }
  return null;
}

/** Split a template's inner text into named params, ignoring pipes inside nested templates, links and refs. */
export function templateParams(inner: string): Record<string, string> {
  const parts: string[] = [];
  let depth = 0;
  let inRef = false;
  let cur = "";
  for (let i = 0; i < inner.length; i++) {
    const two = inner.slice(i, i + 2);
    if (!inRef && /^<ref[\s>]/i.test(inner.slice(i, i + 5)) && !/^<ref[^>]*\/>/i.test(inner.slice(i, i + 200))) inRef = true;
    if (inRef && inner.slice(i, i + 6).toLowerCase() === "</ref>") {
      inRef = false;
      cur += inner.slice(i, i + 6);
      i += 5;
      continue;
    }
    if (two === "{{" || two === "[[") {
      depth++;
      cur += two;
      i++;
      continue;
    }
    if (two === "}}" || two === "]]") {
      depth--;
      cur += two;
      i++;
      continue;
    }
    if (inner[i] === "|" && depth === 0 && !inRef) {
      parts.push(cur);
      cur = "";
      continue;
    }
    cur += inner[i];
  }
  parts.push(cur);
  const out: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    if (eq > 0) out[p.slice(0, eq).trim().toLowerCase()] = p.slice(eq + 1).trim();
  }
  return out;
}

/** Plain text of a wikitext snippet: links unwrapped, refs, comments and formatting removed. */
export function plain(s: string): string {
  return s
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<ref[^>]*\/>/gi, "")
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, "")
    .replace(/\[\[(?:[^|\]]*\|)?([^\]]*)\]\]/g, "$1")
    .replace(/'{2,}/g, "")
    .replace(/<[^>]+>/g, "")
    .trim();
}

/** First cited URL in a snippet (from <ref>{{cite ... |url=...}}</ref> or [http://... label]). */
export function citedUrl(s: string): string | null {
  const m = /\burl\s*=\s*(https?:\/\/[^\s|}<]+)/i.exec(s) ?? /\[(https?:\/\/[^\s\]]+)/.exec(s);
  return m ? m[1] : null;
}

/** Parse "86/100", "8.5/10", "{{Rating|4.5|5}}" or "4.5/5 stars" into a value and maximum. */
export function parseScore(s: string): { value: number; outOf: number } | null {
  const rating = /\{\{\s*rating\s*\|\s*([\d.]+)\s*\|\s*([\d.]+)/i.exec(s);
  if (rating) return { value: Number(rating[1]), outOf: Number(rating[2]) };
  const text = plain(s);
  const frac = /([\d.]+)\s*\/\s*([\d.]+)/.exec(text);
  if (frac) return { value: Number(frac[1]), outOf: Number(frac[2]) };
  return null;
}

export function parseAlbumPage(title: string, wikitext: string, artist: string): Acclaim | null {
  const info = findTemplate(wikitext, ["Infobox album"]);
  if (!info) return null;
  const ip = templateParams(`x|${info.slice(info.indexOf("|") + 1)}`);
  if (ip.artist && artistKey(plain(ip.artist)) !== artistKey(artist)) return null;
  const studio = /studio/i.test(ip.type ?? "");
  const year = Number(/\b(19|20)\d{2}\b/.exec(ip.released ?? "")?.[0]) || null;

  const ratings = findTemplate(wikitext, ["Music ratings", "Album ratings", "Album reviews"]);
  const scores: Score[] = [];
  if (ratings) {
    const rp = templateParams(ratings);
    const add = (source: string, raw: string | undefined) => {
      if (!raw) return;
      const sc = parseScore(raw);
      if (!sc) return;
      scores.push({ source, text: `${sc.value}/${sc.outOf}`, ...sc, url: citedUrl(raw) });
    };
    add("Metacritic", rp.mc);
    add("Album of the Year", rp.aoty);
    for (let i = 1; i <= 30; i++) {
      const name = rp[`rev${i}`];
      if (name) add(plain(name), rp[`rev${i}score`]);
    }
  }
  const good = scores.filter(meetsBar);
  return {
    wikiTitle: title,
    wikiUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`,
    year,
    studio,
    scores: good,
    highlights: good.length ? albumHighlights(wikitext) : [],
    acclaimed: good.length > 0,
  };
}

/** When highlights took their current form; acclaimed albums checked before this are looked up again, once. */
export const HIGHLIGHTS_FROM = new Date("2026-12-24T13:00:00Z");

/** Albums listed as a later edition ("The Wall (Remastered)") and looked up before this were never found: look again, once. */
export const EDITIONS_FROM = new Date("2027-01-02T12:00:00Z");

/** The scores as saved with an album: source, text and link, plus one Wikipedia line when it has highlights. */
export function savedScores(found: Acclaim | null): { source: string; text: string; url: string | null }[] {
  if (!found) return [];
  const saved: { source: string; text: string; url: string | null }[] = found.scores.map(({ source, text, url }) => ({ source, text, url }));
  if (found.highlights?.length) saved.push({ source: WIKI_SOURCE, text: found.highlights.join("; "), url: found.wikiUrl });
  return saved;
}

// ---------- fetching ----------

/** Wikimedia allows 200 requests a minute from a client that says who it is. */
const paced = spacer(320);

/** Look an album up on Wikipedia. Returns null if no matching album page is found. */
export async function albumAcclaim(artist: string, title: string, f: typeof fetch = fetch): Promise<Acclaim | null> {
  // Last.fm often lists an album as a later edition; its page is under the plain title.
  const album = plainAlbum(title);
  // The search and the pages it finds in one request, to get the most out of the limit.
  const url = new URL(API);
  const params = {
    action: "query",
    generator: "search",
    gsrsearch: `${album} ${artist} album`,
    gsrlimit: "4",
    prop: "revisions",
    rvprop: "content",
    rvslots: "main",
    format: "json",
    formatversion: "2",
  };
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (f === fetch) await paced();
  const res = await f(url, { headers: { "User-Agent": UA } });
  if (!res.ok) throw new Error(`Wikipedia ${res.status}`);
  const body = await res.json();
  type Page = { title: string; index?: number; revisions?: { slots?: { main?: { content?: string } } }[] };
  const pages: Page[] = [...(body.query?.pages ?? [])].sort((a: Page, b: Page) => (a.index ?? 0) - (b.index ?? 0));
  const want = artistKey(album);
  for (const p of pages.filter((x) => artistKey(x.title.replace(/\s*\(.*\)$/, "")) === want).slice(0, 2)) {
    const text = p.revisions?.[0]?.slots?.main?.content;
    const parsed = text ? parseAlbumPage(p.title, text, artist) : null;
    if (parsed) return parsed;
  }
  return null;
}
