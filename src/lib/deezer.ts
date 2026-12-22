import { artistKey } from "./text";

export type DeezerAlbum = { coverUrl: string | null; deezerUrl: string | null };

type Hit = { title?: string; link?: string; cover_medium?: string; artist?: { name?: string } };

/** Strip edition noise so "Album (Deluxe)" matches "Album". */
const core = (t: string) => artistKey(t.replace(/\s*[([][^)\]]*[)\]]\s*/g, " "));

/**
 * The album's cover (250px) and its real Deezer page, from Deezer's public search API (no key).
 * Only a hit whose artist and title both match counts, so a wrong cover is never shown.
 */
export async function deezerAlbum(artist: string, title: string, f: typeof fetch = fetch): Promise<DeezerAlbum> {
  // No title: just the artist's page (used for "If you like" acts).
  if (!title.trim()) return { coverUrl: null, deezerUrl: await deezerArtist(artist, f) };
  const q = `artist:"${artist.replace(/"/g, "")}" album:"${title.replace(/"/g, "")}"`;
  const res = await f(`https://api.deezer.com/search/album?limit=10&q=${encodeURIComponent(q)}`);
  if (!res.ok) throw new Error(`Deezer ${res.status}`);
  const body = await res.json().catch(() => null);
  if (body?.error) throw new Error(`Deezer ${body.error.message ?? "error"}`);
  const hits: Hit[] = Array.isArray(body?.data) ? body.data : [];
  const a = artistKey(artist);
  const t = core(title);
  const hit = hits.find((h) => artistKey(h.artist?.name ?? "") === a && core(h.title ?? "") === t);
  if (hit) return { coverUrl: hit.cover_medium ?? null, deezerUrl: hit.link ?? null };
  // Album not on Deezer: link the artist's page instead. A Deezer search link opens the app on its home screen.
  return { coverUrl: null, deezerUrl: await deezerArtist(artist, f) };
}

/** The artist's real Deezer page, when an artist with exactly this name exists. */
export async function deezerArtist(artist: string, f: typeof fetch = fetch): Promise<string | null> {
  const res = await f(`https://api.deezer.com/search/artist?limit=10&q=${encodeURIComponent(artist)}`);
  if (!res.ok) throw new Error(`Deezer ${res.status}`);
  const body = await res.json().catch(() => null);
  if (body?.error) throw new Error(`Deezer ${body.error.message ?? "error"}`);
  const hits: { name?: string; link?: string; nb_fan?: number }[] = Array.isArray(body?.data) ? body.data : [];
  const a = artistKey(artist);
  // Several artists can share a name: take the best-known one.
  const hit = hits.filter((h) => artistKey(h.name ?? "") === a).sort((x, y) => (y.nb_fan ?? 0) - (x.nb_fan ?? 0))[0];
  return hit?.link ?? null;
}
