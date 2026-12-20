import { acclaimFromReviews, acclaimFromSeed, mergeAlbums } from "./reviews";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { cityByKey } from "./cities";
import * as schema from "@/db/schema";
import type { AnyDb } from "@/jobs/weekly";
import { attachCovers, buildIssue, coverKey, type Issue, OUT_NOW_DAYS, PICKS_DAYS, RADAR_DAYS, shownAlbums } from "./issue";
import { affiliateRules } from "./tickets";

const { readers, readerArtists, readerAlbums, readerGigs, albums, artists, articles, gigs, releases, reviews, covers } = schema;
const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Load everything a reader's issue needs and build it. Returns null for an unknown token. */
export async function loadIssue(db: AnyDb, token: string, now = new Date()): Promise<Issue | null> {
  const [reader] = await db.select().from(readers).where(eq(readers.token, token)).limit(1);
  if (!reader) return null;
  const ra = await db
    .select({ artistKey: readerArtists.artistKey, weight: readerArtists.weight })
    .from(readerArtists)
    .where(eq(readerArtists.readerId, reader.id));
  const keys = ra.map((r) => r.artistKey);
  if (!keys.length) {
    return buildIssue({ reader, readerArtists: [], artists: [], articles: [], gigs: [], rules: [], now });
  }
  const home = cityByKey(reader.homeCity);
  const [artistRows, articleRows, gigRows, readerAlbumRows, releaseRows, homeGigRows] = await inOrder([
    db.select().from(artists).where(inArray(artists.key, keys)),
    db
      .select()
      .from(articles)
      // Recent headlines are few (only ones naming a followed artist are stored); buildIssue picks this reader's.
      .where(gte(articles.publishedAt, new Date(now.getTime() - 14 * DAY))),
    db.select().from(gigs).where(inArray(gigs.artistKey, keys)),
    db.select().from(readerAlbums).where(eq(readerAlbums.readerId, reader.id)),
    db
      .select()
      .from(releases)
      .where(
        and(
          inArray(releases.artistKey, keys),
          sql`${releases.date} between ${isoDay(now.getTime() - OUT_NOW_DAYS * DAY)} and ${isoDay(now.getTime() + RADAR_DAYS * DAY)}`,
        ),
      ),
    // Gigs by anyone near the home city soon, for hometown picks (buildIssue applies the exact distance).
    home
      ? db
          .select()
          .from(gigs)
          .where(
            and(
              sql`${gigs.lat} between ${home.lat - 0.4} and ${home.lat + 0.4}`,
              sql`${gigs.lon} between ${home.lon - 0.7} and ${home.lon + 0.7}`,
              sql`${gigs.date} between ${isoDay(now.getTime())} and ${isoDay(now.getTime() + PICKS_DAYS * DAY)}`,
            ),
          )
      : Promise.resolve([]),
  ]);
  // Gigs the reader marked "I'm going", whoever is playing.
  const goingIds = (await db.select({ id: readerGigs.gigId }).from(readerGigs).where(eq(readerGigs.readerId, reader.id))).map((r) => r.id);
  const goingRows = goingIds.length ? await db.select().from(gigs).where(inArray(gigs.id, goingIds)) : [];
  const pickKeys = [...new Set([...homeGigRows, ...goingRows].map((g) => g.artistKey))].filter((k) => !keys.includes(k));
  const allKeys = [...keys, ...pickKeys];
  const [pickArtistRows, wikiRows, reviewRows] = await inOrder([
    pickKeys.length ? db.select().from(artists).where(inArray(artists.key, pickKeys)) : Promise.resolve([]),
    db
      .select()
      .from(albums)
      .where(and(inArray(albums.artistKey, allKeys), eq(albums.acclaimed, true))),
    allKeys.length ? db.select().from(reviews).where(inArray(reviews.artistKey, allKeys)) : Promise.resolve([]),
  ]);
  // Acclaim from three places: Wikipedia ratings boxes, the bundled Pitchfork and Needle Drop
  // datasets, and the review archive built nightly from music sites' feeds.
  const albumRows = mergeAlbums(mergeAlbums(wikiRows, acclaimFromSeed(allKeys)), acclaimFromReviews(reviewRows));
  const issue = buildIssue({
    reader,
    readerArtists: ra,
    artists: artistRows,
    articles: articleRows,
    gigs: gigRows,
    readerAlbums: readerAlbumRows,
    albums: albumRows,
    releases: releaseRows,
    homeGigs: homeGigRows,
    pickArtists: pickArtistRows,
    goingGigs: goingRows,
    rules: affiliateRules(),
    now,
  });
  // Covers and real Deezer links for the albums this issue shows, found by the nightly job.
  const keys2 = shownAlbums(issue).map((a) => coverKey(a.artist, a.title));
  const coverRows = keys2.length ? await db.select().from(covers).where(inArray(covers.key, keys2)) : [];
  return attachCovers(issue, new Map(coverRows.map((c) => [c.key, c])));
}

/**
 * Runs queries one after another instead of all at once. Drizzle queries only start when awaited, so this
 * keeps a single query in flight: firing several together through Supabase's transaction pooler could
 * leave one stuck mid-reply until the database's statement timeout cancelled the issue.
 */
async function inOrder<T extends readonly unknown[]>(queries: [...T]): Promise<{ [K in keyof T]: Awaited<T[K]> }> {
  const out: unknown[] = [];
  for (const q of queries) out.push(await q);
  return out as { [K in keyof T]: Awaited<T[K]> };
}
