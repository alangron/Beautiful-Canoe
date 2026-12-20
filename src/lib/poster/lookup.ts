import { albumLyricCounts } from "../genius";
import { getSongBpm, getSongBpmConfigured } from "../getsongbpm";
import { previewTempo } from "../preview-tempo";
import { artistKey } from "../text";
import type { PosterAlbum, PosterTrack } from "./types";

type Fetch = typeof fetch;
const DEEZER = "https://api.deezer.com";
const UA = "BeautifulCanoe/0.2 ( https://beautifulcanoe.app )";

/** Strip edition noise so "Album (Deluxe)" matches "Album". */
const core = (t: string) => artistKey(t.replace(/\s*[([][^)\]]*[)\]]\s*/g, " "));

type DzAlbumHit = { id: number; title?: string; record_type?: string; nb_tracks?: number; artist?: { name?: string } };
type DzTrack = { id: number; title_short?: string; title?: string; duration?: number; rank?: number; preview?: string };

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * GET a JSON API. Deezer allows 50 requests per 5 seconds per address and answers over that with
 * `{"error":{"code":4}}`, and shared cloud addresses hit that often, so quota errors, 429s, 5xx and
 * dropped connections are retried with backoff.
 */
async function json(f: Fetch, url: string, init?: RequestInit, tries = 5) {
  for (let i = 0; ; i++) {
    let retry = false;
    try {
      const res = await f(url, init);
      if (res.ok) {
        const body = await res.json().catch(() => null);
        if (body?.error?.code === 4 || body?.error?.code === 700) retry = true;
        else if (body?.error) throw Object.assign(new Error(`Deezer ${body.error.message ?? "error"}`), { final: true });
        else return body;
      } else if (res.status === 429 || res.status >= 500) retry = true;
      else throw Object.assign(new Error(`${new URL(url).host} ${res.status}`), { final: true });
    } catch (e) {
      if ((e as { final?: boolean }).final || i >= tries - 1) throw e;
      retry = true;
    }
    if (retry && i >= tries - 1) throw new Error(`${new URL(url).host} busy`);
    await wait(600 * 2 ** i + Math.random() * 400);
  }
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

/** One album in the picker's search results. */
export type AlbumHit = { id: number; title: string; artist: string; cover: string | null; tracks: number; type: string };

/** Search-as-you-type results from Deezer: albums and EPs, best matches first, one row per album. */
export async function searchAlbums(q: string, f: Fetch = fetch): Promise<AlbumHit[]> {
  const body = await json(f, `${DEEZER}/search/album?limit=25&q=${encodeURIComponent(q)}`);
  // One row per album: a plain edition replaces "(Remastered)" or "(Deluxe)" in the same spot, and singles go.
  const byKey = new Map<string, number>();
  const out: AlbumHit[] = [];
  for (const h of (body?.data ?? []) as (DzAlbumHit & { cover_medium?: string })[]) {
    if (!h.id || !h.title || h.record_type === "single") continue;
    const artist = h.artist?.name ?? "";
    const key = `${artistKey(artist)}|${core(h.title)}`;
    const hit: AlbumHit = {
      id: h.id,
      title: h.title,
      artist,
      cover: typeof h.cover_medium === "string" && h.cover_medium.startsWith("https://") ? h.cover_medium : null,
      tracks: h.nb_tracks ?? 0,
      type: h.record_type ?? "album",
    };
    const at = byKey.get(key);
    if (at === undefined) {
      byKey.set(key, out.length);
      out.push(hit);
    } else if (/[([]/.test(out[at].title) && !/[([]/.test(hit.title)) out[at] = hit;
  }
  out.splice(8);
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
  return hit ? lookupPosterAlbumById(hit.id, f) : null;
}

/** The same as lookupPosterAlbum for a Deezer album id, as picked from searchAlbums. Null if Deezer has no such album. */
export async function lookupPosterAlbumById(id: number, f: Fetch = fetch): Promise<PosterAlbum | null> {
  const album = await json(f, `${DEEZER}/album/${id}`).catch((e: Error) => {
    if (/no data|not found/i.test(e.message)) return null;
    throw e;
  });
  if (!album) return null;
  const raw: DzTrack[] = album?.tracks?.data ?? [];
  if (!raw.length) return null;

  const details = await mapLimit(raw, 3, (t) => json(f, `${DEEZER}/track/${t.id}`).catch(() => null));
  // Tempo comes only from these calls; if Deezer refused all of them, fail (and so don't cache) rather than draw no tempo.
  if (details.every((d) => d == null)) throw new Error("Deezer track details unavailable");
  let rawBpms = details.map((d) => Number(d?.bpm) || 0);
  let bpmFailed = details.filter((d) => d == null).length;
  // Deezer has no tempo for some albums; fill those tracks from GetSongBPM when its key is set.
  if (getSongBpmConfigured() && rawBpms.some((b) => !b)) {
    const name: string = album.artist?.name ?? "";
    const known = rawBpms;
    rawBpms = await mapLimit(
      raw.map((t, i) => ({ t, i })),
      3,
      ({ t, i }) =>
        known[i]
          ? Promise.resolve(known[i])
          : getSongBpm(name, t.title_short || t.title || "", f).catch(() => {
              bpmFailed++;
              return 0;
            }),
    );
  }
  // Last resort: measure tempo from Deezer's 30-second preview.
  if (rawBpms.some((b) => !b)) {
    const known = rawBpms;
    rawBpms = await mapLimit(
      raw.map((t, i) => ({ t, i })),
      3,
      ({ t, i }) =>
        known[i] || !t.preview
          ? Promise.resolve(known[i])
          : previewTempo(t.preview, f).catch(() => {
              bpmFailed++;
              return 0;
            }),
    );
  }
  const bpms = fixTempos(rawBpms);
  const topRank = Math.max(...raw.map((t) => t.rank ?? 0), 1);
  const tracks: PosterTrack[] = raw.map((t, i) => ({
    title: t.title_short || t.title || `Track ${i + 1}`,
    seconds: Math.max(1, Number(t.duration) || 0),
    popularity: Math.round(((t.rank ?? 0) / topRank) * 100),
    bpm: bpms[i],
  }));

  const name: string = album.artist?.name ?? "";
  const [year, cover, lyrics] = await Promise.all([
    firstReleaseYear(name, album.title ?? "", f),
    coverDataUri(album.cover_big ?? album.cover_medium, f),
    albumLyricCounts(name, tracks, f, album.title ?? "").catch(() => ({ words: 0, vocab: 0, found: 0, failed: tracks.length })),
  ]);
  const deezerYear = Number(String(album.release_date ?? "").slice(0, 4)) || null;

  return {
    title: album.title ?? "",
    artist: name,
    year: year ?? deezerYear,
    cover,
    tracks,
    words: lyrics?.found ? lyrics.words : null,
    vocab: lyrics?.found ? lyrics.vocab : null,
    lyricsFound: lyrics?.found ?? 0,
    partial: bpmFailed > 0 || (lyrics?.failed ?? 0) > 0,
    deezerUrl: typeof album.link === "string" && album.link.startsWith("https://") ? album.link : null,
  };
}
