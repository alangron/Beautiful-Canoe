import { cacheLife } from "next/cache";
import { lookupPosterAlbum, lookupPosterAlbumById } from "./lookup";

// One album means about 20 Deezer calls, a MusicBrainz search and up to three lyric calls per song.

/** Part of every cache key: bump it when a lookup fix should replace albums already cached. */
const DATA_VERSION = 7;

/** Which optional data sources are switched on; part of the cache key, so adding a key refreshes albums. */
const sourceKeys = () => `${!!process.env.GENIUS_API_KEY}-${!!process.env.GETSONGBPM_API_KEY}`;

/**
 * Cached for weeks per album, so a popular album is looked up once, not once per visitor. When a source
 * failed (rate limits, outages) the result is kept only for minutes, so the gaps fill on the next visit.
 */
async function cachedAlbum(artist: string, title: string, keys: string, version: number) {
  "use cache";
  void keys;
  void version;
  const data = await lookupPosterAlbum(artist, title);
  if (data?.partial) cacheLife("minutes");
  else cacheLife("weeks");
  return data;
}

async function cachedAlbumById(id: number, keys: string, version: number) {
  "use cache";
  void keys;
  void version;
  const data = await lookupPosterAlbumById(id);
  if (data?.partial) cacheLife("minutes");
  else cacheLife("weeks");
  return data;
}

/** An album's poster data by artist and title (from Last.fm). */
export const albumByName = (artist: string, title: string) => cachedAlbum(artist.toLowerCase(), title.toLowerCase(), sourceKeys(), DATA_VERSION);

/** An album's poster data by Deezer id. The print file uses this too, so a print matches what the buyer saw. */
export const albumById = (id: number) => cachedAlbumById(id, sourceKeys(), DATA_VERSION);
