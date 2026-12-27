import { acclaimFromReviews, acclaimFromSeed, mergeAlbums } from "./reviews";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import { cityByKey } from "./cities";
import { nearCity } from "./near-city";
import * as schema from "@/db/schema";
import type { AnyDb } from "@/jobs/weekly";
import { attachCovers, buildIssue, coverKey, type Issue, type IssueAlbum, issueSaturday, OUT_NOW_DAYS, PICKS_DAYS, RADAR_DAYS, shownAlbums } from "./issue";
import { albumKey } from "./lastfm";
import { artistKey } from "./text";
import { affiliateRules } from "./tickets";

const { readers, readerArtists, readerAlbums, readerGigs, readerDiscoveries, readerFamilyPicks, albums, artists, articles, gigs, releases, reviews, covers } = schema;
const DAY = 86_400_000;
const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * Acclaimed albums by these artists, from three places: Wikipedia ratings boxes, the bundled Pitchfork
 * and Needle Drop datasets, and the review archive built nightly from music sites' feeds.
 */
export async function acclaimedAlbums(db: AnyDb, artistKeys: string[]): Promise<IssueAlbum[]> {
  if (!artistKeys.length) return [];
  const wikiRows = await db.select().from(albums).where(and(inArray(albums.artistKey, artistKeys), eq(albums.acclaimed, true)));
  const reviewRows = await db.select().from(reviews).where(inArray(reviews.artistKey, artistKeys));
  return mergeAlbums(mergeAlbums(wikiRows, acclaimFromSeed(artistKeys)), acclaimFromReviews(reviewRows));
}

/** Load everything a reader's issue needs and build it. Returns null for an unknown token. */
export async function loadIssue(db: AnyDb, token: string, now = new Date()): Promise<Issue | null> {
  const [reader] = await db.select().from(readers).where(eq(readers.token, token)).limit(1);
  return reader ? loadFor(db, reader, now) : null;
}

/**
 * The read-only copy of a reader's issue that others see. The gigs they're going to are never loaded, so nothing
 * built from them (Your tickets, "Going" marks, homework) can show where they'll be.
 */
export async function loadSharedIssue(db: AnyDb, readerId: string, now = new Date()): Promise<Issue | null> {
  const [reader] = await db.select().from(readers).where(eq(readers.id, readerId)).limit(1);
  return reader ? loadFor(db, reader, now, true) : null;
}

async function loadFor(db: AnyDb, reader: typeof readers.$inferSelect, now: Date, shared = false): Promise<Issue> {
  const ra = await db
    .select({ artistKey: readerArtists.artistKey, weight: readerArtists.weight })
    .from(readerArtists)
    .where(eq(readerArtists.readerId, reader.id));
  const keys = ra.map((r) => r.artistKey);
  if (!keys.length) {
    return buildIssue({ reader, readerArtists: [], artists: [], articles: [], gigs: [], rules: [], now });
  }
  const home = cityByKey(reader.homeCity);
  // Gigs by anyone near the home city soon, for hometown picks (buildIssue applies the exact distance).
  const soonNearHome = home && and(nearCity(home), sql`${gigs.date} between ${isoDay(now.getTime())} and ${isoDay(now.getTime() + PICKS_DAYS * DAY)}`);
  const [artistRows, articleRows, gigRows, readerAlbumRows, releaseRows, homeActs] = await inOrder([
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
    soonNearHome ? db.selectDistinct({ key: gigs.artistKey }).from(gigs).where(soonNearHome) : Promise.resolve([]),
  ]);
  // Gigs the reader marked "I'm going", whoever is playing.
  const goingRows = (
    shared ? [] : await db.select({ gig: gigs, markedAt: readerGigs.createdAt }).from(readerGigs).innerJoin(gigs, eq(readerGigs.gigId, gigs.id)).where(eq(readerGigs.readerId, reader.id))
  ).map((r) => ({ ...r.gig, markedAt: r.markedAt }));
  // Everyone else on those bills, for "Do your homework".
  const billKeys = goingRows.flatMap((g) => g.lineup.map(artistKey));
  const billed = [...goingRows.map((g) => g.artistKey), ...billKeys];
  const albumRows = await acclaimedAlbums(db, [...new Set([...keys, ...billed, ...homeActs.map((a) => a.key)])].filter(Boolean));
  // A big city has thousands of gigs, so only those that could be picked are loaded: acts with an acclaimed album, or
  // similar to one the reader plays.
  const pickable = new Set([...keys, ...albumRows.map((a) => a.artistKey), ...artistRows.flatMap((a) => a.similar.map((s) => s.key))]);
  const pickableActs = homeActs.map((a) => a.key).filter((k) => pickable.has(k));
  const homeGigRows = pickableActs.length ? await db.select().from(gigs).where(and(soonNearHome, inArray(gigs.artistKey, pickableActs))) : [];
  const pickKeys = [...new Set([...pickableActs, ...billed])].filter((k) => k && !keys.includes(k));
  const pickArtistRows = pickKeys.length ? await db.select().from(artists).where(inArray(artists.key, pickKeys)) : [];
  // This week's "New to you" artist, chosen by the discover job.
  const [discovery] = await db
    .select()
    .from(readerDiscoveries)
    .where(and(eq(readerDiscoveries.readerId, reader.id), eq(readerDiscoveries.week, isoDay(issueSaturday(now).getTime())), eq(readerDiscoveries.plays, 0)));
  const familyRows = await db
    .select()
    .from(readerFamilyPicks)
    .where(and(eq(readerFamilyPicks.readerId, reader.id), eq(readerFamilyPicks.week, isoDay(issueSaturday(now).getTime()))))
    .orderBy(readerFamilyPicks.position);
  // Picks are saved with the reviews known at the time. Show today's, where there are any.
  const pickReviews = new Map((await acclaimedAlbums(db, [...(discovery ? [discovery] : []), ...familyRows].map((p) => p.artistKey))).map((a) => [a.key, a]));
  const upToDate = <A extends { title: string; scores: IssueAlbum["scores"]; wikiUrl: string | null }>(artist: string, album: A): A => {
    const now = pickReviews.get(albumKey(artist, album.title));
    return now ? { ...album, scores: now.scores, wikiUrl: now.wikiUrl } : album;
  };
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
    discovery: discovery && { artist: discovery.artist, because: discovery.because, album: upToDate(discovery.artist, discovery.album) },
    familyPicks: familyRows.map((f) => ({ artist: f.artist, from: f.fromArtist, people: f.people, album: upToDate(f.artist, f.album) })),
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
