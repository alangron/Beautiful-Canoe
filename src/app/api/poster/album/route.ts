import { cacheLife } from "next/cache";
import { lookupPosterAlbum, lookupPosterAlbumById } from "@/lib/poster/lookup";

// One album means about 20 Deezer calls, a MusicBrainz search and, with Genius, two calls per song.
export const maxDuration = 60;

/** Cached for a week per artist and title, so a popular album is looked up once, not once per visitor. */
async function cachedAlbum(artist: string, title: string, genius: boolean) {
  "use cache";
  cacheLife("weeks");
  void genius; // part of the cache key: adding a Genius token refreshes albums looked up without it
  return lookupPosterAlbum(artist, title);
}

async function cachedAlbumById(id: number, genius: boolean) {
  "use cache";
  cacheLife("weeks");
  void genius;
  return lookupPosterAlbumById(id);
}

/**
 * GET /api/poster/album?id=… (a Deezer album id from the picker) or ?artist=…&album=… (from Last.fm)
 * → the album's poster data, or 404 if Deezer doesn't have it.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const id = Number(params.get("id"));
  if (params.has("id")) {
    if (!Number.isSafeInteger(id) || id <= 0) return Response.json({ error: "Bad album id." }, { status: 400 });
    try {
      const data = await cachedAlbumById(id, !!process.env.GENIUS_API_KEY);
      if (!data) return Response.json({ error: "Deezer doesn't have that album any more." }, { status: 404 });
      return Response.json(data);
    } catch (e) {
      console.error("poster album lookup", e);
      return Response.json({ error: "The music services didn't answer. Try again in a minute." }, { status: 502 });
    }
  }
  const artist = (params.get("artist") ?? "").trim().slice(0, 120);
  const album = (params.get("album") ?? "").trim().slice(0, 160);
  if (!artist || !album) return Response.json({ error: "Give an artist and an album." }, { status: 400 });
  try {
    const data = await cachedAlbum(artist.toLowerCase(), album.toLowerCase(), !!process.env.GENIUS_API_KEY);
    if (!data) return Response.json({ error: "We couldn't find that album on Deezer. Check the spelling." }, { status: 404 });
    return Response.json(data);
  } catch (e) {
    console.error("poster album lookup", e);
    return Response.json({ error: "The music services didn't answer. Try again in a minute." }, { status: 502 });
  }
}
