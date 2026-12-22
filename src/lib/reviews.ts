import seed from "../../data/acclaim-seed.json";
import Parser from "rss-parser";
import { albumKey } from "./lastfm";
import { artistKey } from "./text";
import type { IssueAlbum } from "./issue";

/**
 * Review sources. Each is a WordPress-style feed that pages back through the archive with ?paged=N,
 * so a nightly job can backfill years of reviews a few dozen pages at a time.
 * `pick` marks a feed where every item is an editors' pick (acclaim on its own).
 * `mixed` feeds also carry news, so only titles shaped like "Artist – Album" are kept.
 */
export type ReviewSource = { id: string; name: string; url: string; pick?: string; mixed?: boolean; archive?: boolean };

export const REVIEW_SOURCES: ReviewSource[] = [
  { id: "stereogum-aotw", name: "Stereogum", url: "https://stereogum.com/category/reviews/album-of-the-week/feed/", pick: "Album of the Week", archive: true },
  { id: "quietus", name: "The Quietus", url: "https://thequietus.com/feed/", mixed: true, archive: true },
  { id: "clash", name: "Clash", url: "https://www.clashmusic.com/reviews/feed/", archive: true },
  { id: "treble", name: "Treble", url: "https://www.treblezine.com/category/reviews/feed/", archive: true },
  { id: "loudandquiet", name: "Loud and Quiet", url: "https://www.loudandquiet.com/category/reviews/feed/", archive: true },
  { id: "popmatters", name: "PopMatters", url: "https://www.popmatters.com/category/music-reviews/feed", archive: true },
  { id: "uncut", name: "Uncut", url: "https://www.uncut.co.uk/reviews/album/feed/", archive: true },
  // Beats Per Minute (beatsperminute.com) left Dec 2026: the site was rebuilt as a listener-ratings app with no review feed.
  // Its reviews already in the archive stay.
  { id: "giittv", name: "God Is In The TV", url: "https://www.godisinthetvzine.co.uk/category/reviews/albums/feed/", archive: true },
];

/** Years of archive to backfill. */
export const ARCHIVE_YEARS = 10;

export type ReviewItem = { url: string; outlet: string; artist: string; album: string; pick: string | null; publishedAt: Date };

const DASH = /\s+[–—-]\s+/;
const NOT_ALBUM = /^(new|video|watch|listen|premiere|stream|interview|live review|track|single|ep premiere)\b|^[^–—-]*:\s/i;

/**
 * "Artist – Album" from a review headline, or null. Strips prefixes like "Album Review:" or
 * "Album Of The Week:", and suffixes like "| Review". Songs in quotes, news and features are skipped.
 */
export function parseReviewTitle(raw: string): { artist: string; album: string } | null {
  let t = raw
    .replace(/&#8211;|&ndash;/g, "–")
    .replace(/&#8212;|&mdash;/g, "—")
    .replace(/&amp;/g, "&")
    .replace(/&#8217;/g, "’")
    .trim();
  t = t.replace(/^(album review|album of the week|lp review|review|reissue of the week)\s*:\s*/i, "");
  // Uncut: "Artist's Album reviewed: blurb" / "Artist's Album reviewed – blurb"
  const uncut = t.match(/^(.+?)[’']s (.+?) reviewed(?:\s*[:–—-]|$)/);
  if (uncut) {
    const artist = uncut[1].trim();
    const album = uncut[2].trim();
    return artist && album && artist.length <= 80 && album.length <= 120 ? { artist, album } : null;
  }
  t = t.replace(/\s*[|·]\s*(album )?review$/i, "").replace(/\s+(album )?review$/i, "").trim();
  if (NOT_ALBUM.test(t)) return null;
  const parts = t.split(DASH);
  if (parts.length !== 2) return null;
  const artist = parts[0].trim();
  let album = parts[1].trim();
  if (/^["“‘'].*["”’']$/.test(album)) return null; // a song in quotes
  album = album.replace(/^[‘'"“]|[’'"”]$/g, "").trim();
  album = album.replace(/\s*\((?:self[- ]released|[^()]*(?:records|recordings|music|label|ltd)[^()]*)\)$/i, "").trim();
  if (!artist || !album || artist.length > 80 || album.length > 120) return null;
  return { artist, album };
}

const parser = new Parser({ timeout: 15000, headers: { "User-Agent": "BeautifulCanoe/0.2 (+https://beautifulcanoe.app)" } });

/** One page of a review source (page 1 is the live feed). Returns null when the page doesn't exist. */
export async function readReviewPage(src: ReviewSource, page: number, f: typeof fetch = fetch): Promise<{ items: ReviewItem[]; oldest: Date | null } | null> {
  const url = page > 1 ? `${src.url}${src.url.includes("?") ? "&" : "?"}paged=${page}` : src.url;
  const res = await f(url, { headers: { "User-Agent": "BeautifulCanoe/0.2 (+https://beautifulcanoe.app)" } });
  if (res.status === 404 || res.status === 410) return null;
  if (!res.ok) throw new Error(`${src.name} ${res.status}`);
  const feed = await parser.parseString(await res.text());
  let oldest: Date | null = null;
  const items: ReviewItem[] = [];
  for (const i of feed.items) {
    const date = new Date(i.isoDate ?? i.pubDate ?? "");
    if (Number.isNaN(date.getTime())) continue;
    if (!oldest || date < oldest) oldest = date;
    const parsed = i.title && i.link ? parseReviewTitle(i.title) : null;
    if (!parsed) continue;
    items.push({ url: i.link!, outlet: src.name, ...parsed, pick: src.pick ?? null, publishedAt: date });
  }
  if (!feed.items.length) return null;
  return { items, oldest };
}

export type ReviewRow = { url: string; outlet: string; artistKey: string; artist: string; album: string; pick: string | null; publishedAt: Date };

/**
 * Albums the review archive counts as acclaimed: an editors' pick anywhere, or reviewed by two or more outlets.
 * Each comes back as an album with its reviews as links, to merge with Wikipedia's.
 */
export function acclaimFromReviews(rows: ReviewRow[]): IssueAlbum[] {
  const byAlbum = new Map<string, ReviewRow[]>();
  for (const r of rows) {
    const key = albumKey(r.artist, r.album);
    byAlbum.set(key, [...(byAlbum.get(key) ?? []), r]);
  }
  const out: IssueAlbum[] = [];
  for (const [key, list] of byAlbum) {
    const outlets = new Set(list.map((r) => r.outlet));
    const picked = list.some((r) => r.pick);
    if (!picked && outlets.size < 2) continue;
    const first = [...list].sort((a, b) => a.publishedAt.getTime() - b.publishedAt.getTime())[0];
    const seen = new Set<string>();
    const scores = list
      .sort((a, b) => Number(!!b.pick) - Number(!!a.pick))
      .filter((r) => !seen.has(r.outlet) && seen.add(r.outlet))
      .map((r) => ({ source: r.outlet, text: r.pick ?? "review", url: r.url }));
    out.push({
      key,
      artistKey: first.artistKey,
      title: first.album,
      year: first.publishedAt.getUTCFullYear(),
      studio: true,
      acclaimed: true,
      scores,
      wikiUrl: null,
    });
  }
  return out;
}

/** Merge review-archive albums into Wikipedia's: same album gets both sets of links. */
export function mergeAlbums(wiki: IssueAlbum[], fromReviews: IssueAlbum[]): IssueAlbum[] {
  const byKey = new Map(wiki.map((a) => [a.key, { ...a, scores: [...a.scores] }]));
  for (const r of fromReviews) {
    const w = byKey.get(r.key);
    if (w) {
      for (const s of r.scores) if (!w.scores.some((x) => x.source === s.source)) w.scores.push(s);
      w.acclaimed = true;
    } else byKey.set(r.key, r);
  }
  return [...byKey.values()];
}

export { artistKey };


type SeedRow = [artist: string, album: string, year: number | null, outlet: string, score: string, pick: string | null];

let seedByArtist: Map<string, SeedRow[]> | undefined;
function seedIndex() {
  if (!seedByArtist) {
    seedByArtist = new Map();
    for (const row of seed as SeedRow[]) {
      const k = artistKey(row[0]);
      seedByArtist.set(k, [...(seedByArtist.get(k) ?? []), row]);
    }
  }
  return seedByArtist;
}

function seedLink(outlet: string, artist: string, album: string): string {
  const q = encodeURIComponent(`${artist} ${album}`);
  return outlet === "Pitchfork"
    ? `https://pitchfork.com/search/?query=${q}`
    : `https://www.youtube.com/results?search_query=${encodeURIComponent(`theneedledrop ${artist} ${album} review`)}`;
}

/** Acclaimed albums from the bundled Pitchfork (1999 to 2024) and Needle Drop datasets, for the given artists. */
export function acclaimFromSeed(artistKeys: Iterable<string>): IssueAlbum[] {
  const idx = seedIndex();
  const byAlbum = new Map<string, IssueAlbum>();
  for (const ak of artistKeys) {
    for (const [artist, album, year, outlet, score, pick] of idx.get(ak) ?? []) {
      const key = albumKey(artist, album);
      const cur = byAlbum.get(key) ?? { key, artistKey: ak, title: album, year, studio: true, acclaimed: true, scores: [], wikiUrl: null };
      if (!cur.scores.some((s) => s.source === outlet)) {
        cur.scores.push({ source: outlet, text: pick && pick !== "Classic" ? `${score} · ${pick}` : pick === "Classic" ? "Classic" : score, url: seedLink(outlet, artist, album) });
      }
      cur.year ??= year;
      byAlbum.set(key, cur);
    }
  }
  return [...byAlbum.values()];
}
