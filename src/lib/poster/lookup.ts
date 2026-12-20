import { albumLyricCounts } from "../genius";
import { artistKey } from "../text";
import type { PosterAlbum, PosterTrack } from "./types";

type Fetch = typeof fetch;
const DEEZER = "https://api.deezer.com";
const UA = "BeautifulCanoe/0.2 ( https://beautifulcanoe.app )";

/** Strip edition noise so "Album (Deluxe)" matches "Album". */
const core = (t: string) => artistKey(t.replace(/\s*[([][^)\]]*[)\]]\s*/g, " "));

type DzAlbumHit = { id: number; title?: string; record_type?: string; nb_tracks?: number; artist?: { name?: string } };
type DzTrack = { id: number; title_short?: string; title?: string; duration?: number; rank?: number };

async function json(f: Fetch, url: string, init?: RequestInit) {
  const res = await f(url, init);
  if (!res.ok) throw new Error(`${new URL(url).host} ${res.status}`);
  const body = await res.json().catch(() => null);
  if (body?.error) throw new Error(`Deezer ${body.error.message ?? "error"}`);
  return body;
}

/**
 * The best Deezer album for an artist and title: artist and title must match, and the plain edition
 * (no "(Deluxe)" or "(Remastered)" in its title, fewest tracks) wins over others.
 */
export function pickAlbum(hits: DzAlbumHit[], artist: string, title: string): DzAlbumHit | null {
  const a = artistKey(artist),
    t = core(title);
  const ok = hits.filter((h) => artistKey(h.artist?.name ?? "") === a && core(h.title ?? "") === t);
  const score = (h: DzAlbumHit) =>
    (/[([]/.test(h.title ?? "") ? 1000 : 0) + (h.record_type === "album" ? 0 : 500) + (h.nb_tracks ?? 99);
  return ok.sort((x, y) => score(x) - score(y))[0] ?? null;
}

/**
 * Fixes tempos detected at double time: a track more than 1.6 times the album's median is halved.
 * Whole albums read at double time can't be told apart from fast ones, so those stay as they are.
 */
export function fixTempos(bpms: number[]): number[] {
  const known = bpms.filter((b) => b > 0).sort((a, b) => a - b);
  if (known.length < 3) return bpms.map((b) => Math.round(b));
  const median = known[Math.floor(known.length / 2)];
  return bpms.map((b) => Math.round(b > median * 1.6 ? b / 2 : b));
}

/** The year an album first came out, from MusicBrainz (Deezer often gives a reissue date). */
export async function firstReleaseYear(artist: string, title: string, f: Fetch = fetch): Promise<number | null> {
  const q = `releasegroup:"${title.replace(/"/g, "")}" AND artist:"${artist.replace(/"/g, "")}" AND primarytype:album`;
  const body = await json(f, `https://musicbrainz.org/ws/2/release-group?fmt=json&limit=10&query=${encodeURIComponent(q)}`, {
    headers: { "User-Agent": UA, Accept: "application/json" },
  }).catch(() => null);
  const a = artistKey(artist),
    t = core(title);
  const years: number[] = [];
  for (const g of body?.["release-groups"] ?? []) {
    const credited = (g["artist-credit"] ?? []).some(
      (c: { name?: string; artist?: { name?: string } }) => artistKey(c.artist?.name ?? c.name ?? "") === a,
    );
    const y = Number(String(g["first-release-date"] ?? "").slice(0, 4));
    if (credited && core(g.title ?? "") === t && y > 1900) years.push(y);
  }
  return years.length ? Math.min(...years) : null;
}

async function coverDataUri(url: string | undefined, f: Fetch): Promise<string | null> {
  if (!url?.startsWith("https://")) return null;
  const res = await f(url).catch(() => null);
  if (!res?.ok) return null;
  const type = res.headers.get("content-type") ?? "image/jpeg";
  if (!/^image\/(jpeg|png|webp)/.test(type)) return null;
  const buf = Buffer.from(await res.arrayBuffer());
  return `data:${type.split(";")[0]};base64,${buf.toString("base64")}`;
}

/** Runs `fn` over `items`, `n` at a time, keeping order. */
async function mapLimit<T, R>(items: T[], n: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i]);
      }
    }),
  );
  return out;
}

/**
 * Everything the poster needs for one album: tracks, lengths, per-track tempo and popularity and the cover
 * from Deezer; the first release year from MusicBrainz; word counts from Genius lyrics when it is configured.
 * Returns null if Deezer has no album with this artist and title.
 */
export async function lookupPosterAlbum(artist: string, title: string, f: Fetch = fetch): Promise<PosterAlbum | null> {
  const q = `artist:"${artist.replace(/"/g, "")}" album:"${title.replace(/"/g, "")}"`;
  let hit = pickAlbum((await json(f, `${DEEZER}/search/album?limit=25&q=${encodeURIComponent(q)}`))?.data ?? [], artist, title);
  if (!hit) {
    const loose = await json(f, `${DEEZER}/search/album?limit=25&q=${encodeURIComponent(`${artist} ${title}`)}`);
    hit = pickAlbum(loose?.data ?? [], artist, title);
  }
  if (!hit) return null;
  const album = await json(f, `${DEEZER}/album/${hit.id}`);
  const raw: DzTrack[] = album?.tracks?.data ?? [];
  if (!raw.length) return null;

  const details = await mapLimit(raw, 5, (t) => json(f, `${DEEZER}/track/${t.id}`).catch(() => null));
  const bpms = fixTempos(details.map((d) => Number(d?.bpm) || 0));
  const topRank = Math.max(...raw.map((t) => t.rank ?? 0), 1);
  const tracks: PosterTrack[] = raw.map((t, i) => ({
    title: t.title_short || t.title || `Track ${i + 1}`,
    seconds: Math.max(1, Number(t.duration) || 0),
    popularity: Math.round(((t.rank ?? 0) / topRank) * 100),
    bpm: bpms[i],
  }));

  const name = album.artist?.name ?? artist;
  const [year, cover, lyrics] = await Promise.all([
    firstReleaseYear(name, album.title ?? title, f),
    coverDataUri(album.cover_big ?? album.cover_medium, f),
    albumLyricCounts(name, tracks, f).catch(() => null),
  ]);
  const deezerYear = Number(String(album.release_date ?? "").slice(0, 4)) || null;

  return {
    title: album.title ?? title,
    artist: name,
    year: year ?? deezerYear,
    cover,
    tracks,
    words: lyrics?.words ?? null,
    vocab: lyrics?.vocab ?? null,
    lyricsFound: lyrics?.found ?? 0,
    deezerUrl: typeof album.link === "string" && album.link.startsWith("https://") ? album.link : null,
  };
}
