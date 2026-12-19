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
  const q = `artist:"${artist.replace(/"/g, "")}" album:"${title.replace(/"/g, "")}"`;
  const res = await f(`https://api.deezer.com/search/album?limit=10&q=${encodeURIComponent(q)}`);
  if (!res.ok) throw new Error(`Deezer ${res.status}`);
  const body = await res.json().catch(() => null);
  if (body?.error) throw new Error(`Deezer ${body.error.message ?? "error"}`);
  const hits: Hit[] = Array.isArray(body?.data) ? body.data : [];
  const a = artistKey(artist);
  const t = core(title);
  const hit = hits.find((h) => artistKey(h.artist?.name ?? "") === a && core(h.title ?? "") === t);
  return { coverUrl: hit?.cover_medium ?? null, deezerUrl: hit?.link ?? null };
}
