import { artistKey } from "./text";

export type DeezerAlbum = { coverUrl: string | null; deezerUrl: string | null };

type Hit = { title?: string; link?: string; cover_medium?: string | null; md5_image?: string; artist?: { name?: string } };

/**
 * An album's 250px cover. Until release day Deezer leaves the cover links empty, but still gives the picture's id,
 * which is where its own /album/<id>/image address leads.
 */
const coverOf = (h: { cover_medium?: string | null; md5_image?: string }) =>
  h.cover_medium ||
  (/^[0-9a-f]{32}$/.test(h.md5_image ?? "") ? `https://cdn-images.dzcdn.net/images/cover/${h.md5_image}/250x250-000000-80-0-0.jpg` : null);

/** Strip edition noise so "Album (Deluxe)" matches "Album". */
const core = (t: string) => artistKey(t.replace(/\s*[([][^)\]]*[)\]]\s*/g, " "));
const INVISIBLE = /[\u200b-\u200d\u2060\ufeff]/g;
/** A looser key: "Drop 7 EP" matches "Drop 7", and "nose of (y)our face" matches "nose of your face". */
const loose = (t: string) => artistKey(t.replace(INVISIBLE, "").replace(/[()[\]]/g, "")).replace(/ ep$/, "");

async function search<T>(path: string, f: typeof fetch): Promise<T[]> {
  const res = await f(`https://api.deezer.com/search/${path}`);
  if (!res.ok) throw new Error(`Deezer ${res.status}`);
  const body = await res.json().catch(() => null);
  if (body?.error) throw new Error(`Deezer ${body.error.message ?? "error"}`);
  return Array.isArray(body?.data) ? body.data : [];
}

/**
 * The album's cover (250px) and its real Deezer page, from Deezer's public search API (no key).
 * Only a hit whose artist and title both match counts, so a wrong cover is never shown.
 */
export async function deezerAlbum(artist: string, title: string, f: typeof fetch = fetch): Promise<DeezerAlbum> {
  // No title: the artist's page and photo (used for "If you like" acts).
  if (!title.trim()) {
    const act = await deezerArtist(artist, f);
    return { coverUrl: act?.picture ?? null, deezerUrl: act?.link ?? null };
  }
  const a = artistKey(artist);
  const t = core(title);
  const l = loose(title);
  // The field search misses many albums that Deezer has; the plain one finds them.
  const clean = (x: string) => x.replace(INVISIBLE, "").replace(/["()[\]]/g, "");
  for (const q of [`artist:"${clean(artist)}" album:"${clean(title)}"`, `${clean(artist)} ${clean(title)}`]) {
    const hits = (await search<Hit>(`album?limit=10&q=${encodeURIComponent(q)}`, f)).filter((h) => artistKey(h.artist?.name ?? "") === a);
    const hit = hits.find((h) => core(h.title ?? "") === t) ?? (l ? hits.find((h) => loose(h.title ?? "") === l) : undefined);
    if (hit) return { coverUrl: coverOf(hit), deezerUrl: hit.link ?? null };
  }
  // Album not on Deezer: link the artist's page instead. A Deezer search link opens the app on its home screen.
  return { coverUrl: null, deezerUrl: (await deezerArtist(artist, f))?.link ?? null };
}

/** The artist's real Deezer page and photo (250px), when an artist with exactly this name exists. */
export async function deezerArtist(artist: string, f: typeof fetch = fetch): Promise<{ link: string | null; picture: string | null } | null> {
  const hits = await search<{ name?: string; link?: string; nb_fan?: number; picture_medium?: string | null }>(`artist?limit=10&q=${encodeURIComponent(artist)}`, f);
  const a = artistKey(artist);
  // Several artists can share a name: take the best-known one.
  const hit = hits.filter((h) => artistKey(h.name ?? "") === a).sort((x, y) => (y.nb_fan ?? 0) - (x.nb_fan ?? 0))[0];
  // An artist with no photo gets an address with the picture's id missing, which shows a grey silhouette.
  return hit ? { link: hit.link ?? null, picture: hit.picture_medium && !hit.picture_medium.includes("/artist//") ? hit.picture_medium : null } : null;
}

/** An album by an act on a bill, with its release date, cover and Deezer page. */
export type DeezerStarter = { title: string; date: string | null } & DeezerAlbum;

type Release = { title?: string; record_type?: string; release_date?: string; link?: string; cover_medium?: string | null; md5_image?: string };
const REISSUE = /[([][^)\]]*(deluxe|edition|remaster|expanded|anniversary|bonus|version|instrumental|remix)[^)\]]*[)\]]|\s-\s(deluxe|remaster)/i;
const MAX_STARTERS = 6;

/**
 * An act's own albums (EPs if they have no albums), most played on Last.fm first, for "Do your homework".
 * Small acts often share a name, so a Deezer artist only counts when one of their releases is also in
 * `popular`, Last.fm's titles for the act. The newest album is always kept, however little it's been played so far.
 */
export async function deezerStarters(artist: string, popular: string[], f: typeof fetch = fetch): Promise<DeezerStarter[]> {
  const get = async (path: string) => {
    const res = await f(`https://api.deezer.com/${path}`);
    if (!res.ok) throw new Error(`Deezer ${res.status}`);
    const body = await res.json().catch(() => null);
    if (body?.error) throw new Error(`Deezer ${body.error.message ?? "error"}`);
    return Array.isArray(body?.data) ? body.data : [];
  };
  const a = artistKey(artist);
  const rank = new Map<string, number>();
  popular.forEach((t, i) => core(t) && !rank.has(core(t)) && rank.set(core(t), i));
  const named: { id: number; name?: string; nb_fan?: number }[] = (await get(`search/artist?limit=10&q=${encodeURIComponent(artist)}`))
    .filter((h: { name?: string }) => artistKey(h.name ?? "") === a)
    .sort((x: { nb_fan?: number }, y: { nb_fan?: number }) => (y.nb_fan ?? 0) - (x.nb_fan ?? 0));
  for (const hit of named.slice(0, 3)) {
    const releases: Release[] = await get(`artist/${hit.id}/albums?limit=300`);
    if (!releases.some((r) => rank.has(core(r.title ?? "")))) continue;
    const albums = releases.filter((r) => r.record_type === "album");
    const byTitle = new Map<string, DeezerStarter>();
    for (const r of albums.length ? albums : releases.filter((x) => x.record_type === "ep")) {
      const key = core(r.title ?? "");
      if (!key) continue;
      const date = r.release_date && !r.release_date.startsWith("0000") ? r.release_date : null;
      const cur = byTitle.get(key);
      // Editions of one album: the plain title, and the earliest date, so a reissue doesn't look like a new album.
      const plain = !cur || (REISSUE.test(cur.title) && !REISSUE.test(r.title!));
      const first = cur?.date && (!date || cur.date < date) ? cur.date : date;
      if (plain) byTitle.set(key, { title: r.title!, date: first, coverUrl: coverOf(r), deezerUrl: r.link ?? null });
      else cur.date = first;
    }
    const newest = [...byTitle.values()].filter((s) => !REISSUE.test(s.title)).sort((x, y) => (y.date ?? "").localeCompare(x.date ?? ""))[0];
    const ranked = [...byTitle.values()].filter((s) => rank.has(core(s.title))).sort((x, y) => rank.get(core(x.title))! - rank.get(core(y.title))!);
    const out = ranked.slice(0, MAX_STARTERS);
    if (newest && !out.includes(newest)) out.push(newest);
    return out.map((s) => ({ ...s, title: s.title.replace(REISSUE, "").trim() || s.title }));
  }
  return [];
}
