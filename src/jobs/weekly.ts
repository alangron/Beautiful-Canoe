import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "@/db/schema";
import { bandsintownGigs } from "@/lib/gigs/bandsintown";
import { matchSkiddle, skiddleCityEvents } from "@/lib/gigs/skiddle";
import { ticketmasterGigs } from "@/lib/gigs/ticketmaster";
import { type City, cityByKey } from "@/lib/cities";
import { type FoundGig, gigId } from "@/lib/gigs/types";
import { type Acclaim, albumAcclaim } from "@/lib/acclaim";
import {
  type AlbumPlays,
  albumKey,
  artistTags,
  artistTopAlbums,
  readerTopArtists,
  userTopAlbums,
  type WeightedArtist,
} from "@/lib/lastfm";
import { FEEDS, type FeedItem, makeMatcher, readFeed } from "@/lib/news";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyDb = PgDatabase<PgQueryResultHKT, typeof schema, any>;
const { readers, readerArtists, readerAlbums, albums, artists, articles, gigs } = schema;

const DAY = 86_400_000;

/** Pluggable data sources, so tests can run the job without the network. */
export type Sources = {
  topArtists: (user: string) => Promise<WeightedArtist[]>;
  tags: (name: string) => Promise<string[]>;
  feeds: () => Promise<FeedItem[]>;
  gigs: (name: string) => Promise<FoundGig[]>;
  /** Gigs in one city between two dates for any of the given artists (key → name). Optional: city-wide sources. */
  cityGigs?: (city: City, from: string, to: string, followed: Map<string, string>) => Promise<FoundGig[]>;
  topAlbums: (user: string) => Promise<AlbumPlays[]>;
  artistAlbums: (name: string) => Promise<string[]>;
  acclaim: (artist: string, album: string) => Promise<Acclaim | null>;
};

export const liveSources: Sources = {
  topArtists: (user) => readerTopArtists(user),
  tags: (name) => artistTags(name),
  feeds: async () => {
    const results = await Promise.allSettled(FEEDS.map(readFeed));
    return results.flatMap((r) => (r.status === "fulfilled" ? r.value : []));
  },
  gigs: async (name) => {
    const [bit, tm] = await Promise.allSettled([bandsintownGigs(name), ticketmasterGigs(name)]);
    return [...(bit.status === "fulfilled" ? bit.value : []), ...(tm.status === "fulfilled" ? tm.value : [])];
  },
  cityGigs: async (city, from, to, followed) => matchSkiddle(await skiddleCityEvents(city, from, to), followed),
  topAlbums: (user) => userTopAlbums(user),
  artistAlbums: (name) => artistTopAlbums(name),
  acclaim: (artist, album) => albumAcclaim(artist, album),
};

/** Replace a reader's artist list with their current Last.fm top artists. */
export async function importReaderArtists(db: AnyDb, src: Sources, readerId: string, lastfmUser: string) {
  const top = await src.topArtists(lastfmUser);
  if (!top.length) return 0;
  await db
    .insert(artists)
    .values(top.map((a) => ({ key: a.key, name: a.name })))
    .onConflictDoNothing();
  await db.delete(readerArtists).where(eq(readerArtists.readerId, readerId));
  await db.insert(readerArtists).values(top.map((a) => ({ readerId, artistKey: a.key, weight: a.weight })));

  // Album plays, for Gaps. Editions of the same album are summed.
  const plays = new Map<string, { albumKey: string; artistKey: string; title: string; plays: number }>();
  for (const a of await src.topAlbums(lastfmUser)) {
    const key = albumKey(a.artist, a.title);
    const cur = plays.get(key);
    if (cur) cur.plays += a.plays;
    else plays.set(key, { albumKey: key, artistKey: key.split("|")[0], title: a.title, plays: a.plays });
  }
  await db.delete(readerAlbums).where(eq(readerAlbums.readerId, readerId));
  const rows = [...plays.values()].map((p) => ({ readerId, ...p }));
  for (let i = 0; i < rows.length; i += 500) await db.insert(readerAlbums).values(rows.slice(i, i + 500));

  await db.update(readers).set({ artistsImportedAt: new Date() }).where(eq(readers.id, readerId));
  return top.length;
}

export type JobLimits = { readers: number; tagArtists: number; gigArtists: number; albumChecks: number };
export const DEFAULT_LIMITS: JobLimits = { readers: 100, tagArtists: 150, gigArtists: 150, albumChecks: 150 };

/**
 * The shared job. Run it daily: each run does a slice of the work, oldest
 * first, so it fits in a serverless time limit however many readers there are.
 * 1. Refresh Last.fm artists for readers not imported in the past week.
 * 2. Fetch tags (for sections and the kids filter) for artists missing them.
 * 3. Read every RSS feed and keep headlines naming any known artist.
 * 4. Look up gigs for the artists checked longest ago.
 * 5. For Gaps: list each artist's main albums and look up their reviews on Wikipedia.
 */
export async function runDaily(db: AnyDb, src: Sources = liveSources, now = new Date(), limits = DEFAULT_LIMITS) {
  const report = { readers: 0, tagged: 0, articles: 0, gigArtists: 0, cities: 0, gigs: 0, albumsChecked: 0, errors: [] as string[] };
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const saveGig = (g: FoundGig, seenAt: Date, firstSeenAt: Date = seenAt) =>
    db
      .insert(gigs)
      .values({ ...g, id: gigId(g), firstSeenAt, seenAt })
      .onConflictDoUpdate({
        target: gigs.id,
        set: {
          venue: g.venue,
          lineup: g.lineup,
          ticketUrl: sql`coalesce(${gigs.ticketUrl}, excluded.ticket_url)`,
          soldOut: g.soldOut,
          seenAt,
          checks: sql`${gigs.checks} + 1`,
        },
      });

  const stale = await db
    .select({ id: readers.id, user: readers.lastfmUser })
    .from(readers)
    .where(or(isNull(readers.artistsImportedAt), lt(readers.artistsImportedAt, weekAgo)))
    .orderBy(asc(readers.artistsImportedAt))
    .limit(limits.readers);
  for (const r of stale) {
    try {
      await importReaderArtists(db, src, r.id, r.user);
      report.readers++;
    } catch (e) {
      report.errors.push(`lastfm ${r.user}: ${(e as Error).message}`);
    }
  }

  // Only artists someone still follows are worth work.
  const followed = db.selectDistinct({ key: readerArtists.artistKey }).from(readerArtists);

  const untagged = await db
    .select({ key: artists.key, name: artists.name })
    .from(artists)
    .where(and(inArray(artists.key, followed), or(isNull(artists.tagsAt), lt(artists.tagsAt, new Date(now.getTime() - 60 * DAY)))))
    .limit(limits.tagArtists);
  for (const a of untagged) {
    try {
      const tags = await src.tags(a.name);
      await db.update(artists).set({ tags, tagsAt: now }).where(eq(artists.key, a.key));
      report.tagged++;
    } catch (e) {
      report.errors.push(`tags ${a.name}: ${(e as Error).message}`);
    }
  }

  const known = await db
    .select({ key: artists.key, name: artists.name })
    .from(artists)
    .where(inArray(artists.key, followed));
  const match = makeMatcher(known);
  const items = await src.feeds();
  const since = now.getTime() - 14 * DAY;
  for (const item of items) {
    if (item.publishedAt.getTime() < since) continue;
    const keys = match(item.title);
    if (!keys.length) continue;
    await db
      .insert(articles)
      .values({ ...item, artistKeys: keys })
      .onConflictDoUpdate({ target: articles.url, set: { artistKeys: keys, title: item.title } });
    report.articles++;
  }

  const due = await db
    .select({ key: artists.key, name: artists.name, gigsFirstAt: artists.gigsFirstAt })
    .from(artists)
    .where(and(inArray(artists.key, followed), or(isNull(artists.gigsAt), lt(artists.gigsAt, new Date(now.getTime() - 3 * DAY)))))
    .orderBy(sql`${artists.gigsAt} asc nulls first`)
    .limit(limits.gigArtists);
  for (const a of due) {
    try {
      const found = dedupe(await src.gigs(a.name));
      for (const g of found) {
        await saveGig(g, now);
        report.gigs++;
      }
      await db
        .update(artists)
        .set({ gigsAt: now, gigsFirstAt: a.gigsFirstAt ?? now })
        .where(eq(artists.key, a.key));
      report.gigArtists++;
    } catch (e) {
      report.errors.push(`gigs ${a.name}: ${(e as Error).message}`);
    }
  }

  // City-wide sources (Skiddle): one search per reader city, matched to every followed artist.
  if (src.cityGigs) {
    const cityRows = await db.select({ a: readers.homeCity, b: readers.city2, c: readers.city3 }).from(readers);
    const cityKeys = [...new Set(cityRows.flatMap((r) => [r.a, r.b, r.c]).filter((k): k is string => !!k))];
    const names = await db.select({ key: artists.key, name: artists.name }).from(artists).where(inArray(artists.key, followed));
    const byKey = new Map(names.map((a) => [a.key, a.name]));
    const from = now.toISOString().slice(0, 10);
    const to = new Date(now.getTime() + 365 * DAY).toISOString().slice(0, 10);
    for (const key of cityKeys) {
      const city = cityByKey(key);
      if (!city) continue;
      try {
        const found = dedupe(await src.cityGigs(city, from, to, byKey));
        if (!found.length) continue;
        // On a city's first search everything already on sale is old news, not "just announced".
        const [seen] = await db
          .select({ n: sql<number>`count(*)::int` })
          .from(gigs)
          .where(
            and(
              eq(gigs.source, "skiddle"),
              sql`${gigs.lat} between ${city.lat - 0.4} and ${city.lat + 0.4}`,
              sql`${gigs.lon} between ${city.lon - 0.7} and ${city.lon + 0.7}`,
            ),
          );
        const firstSeen = seen.n > 0 ? now : new Date(0);
        for (const g of found) {
          await saveGig(g, now, firstSeen);
          report.gigs++;
        }
        report.cities++;
      } catch (e) {
        report.errors.push(`city gigs ${key}: ${(e as Error).message}`);
      }
    }
  }

  const needAlbums = await db
    .select({ key: artists.key, name: artists.name })
    .from(artists)
    .where(and(inArray(artists.key, followed), or(isNull(artists.albumsAt), lt(artists.albumsAt, new Date(now.getTime() - 90 * DAY)))))
    .limit(limits.tagArtists);
  for (const a of needAlbums) {
    try {
      const titles = await src.artistAlbums(a.name);
      const seen = new Set<string>();
      const rows = titles
        .map((title) => ({ key: albumKey(a.name, title), artistKey: a.key, title }))
        .filter((r) => !seen.has(r.key) && seen.add(r.key));
      if (rows.length) await db.insert(albums).values(rows).onConflictDoNothing();
      await db.update(artists).set({ albumsAt: now }).where(eq(artists.key, a.key));
    } catch (e) {
      report.errors.push(`albums ${a.name}: ${(e as Error).message}`);
    }
  }

  const unchecked = await db
    .select({ key: albums.key, title: albums.title, artist: artists.name })
    .from(albums)
    .innerJoin(artists, eq(albums.artistKey, artists.key))
    .where(and(inArray(albums.artistKey, followed), or(isNull(albums.checkedAt), lt(albums.checkedAt, new Date(now.getTime() - 180 * DAY)))))
    .orderBy(sql`${albums.checkedAt} asc nulls first`)
    .limit(limits.albumChecks);
  for (const al of unchecked) {
    try {
      const found = await src.acclaim(al.artist, al.title);
      await db
        .update(albums)
        .set({
          year: found?.year ?? null,
          studio: found?.studio ?? null,
          acclaimed: found?.acclaimed ?? false,
          scores: (found?.scores ?? []).map(({ source, text, url }) => ({ source, text, url })),
          wikiUrl: found?.wikiUrl ?? null,
          checkedAt: now,
        })
        .where(eq(albums.key, al.key));
      report.albumsChecked++;
    } catch (e) {
      report.errors.push(`acclaim ${al.artist} – ${al.title}: ${(e as Error).message}`);
    }
  }

  // Tidy: old headlines and past gigs are no longer shown.
  await db.delete(articles).where(lt(articles.publishedAt, new Date(now.getTime() - 30 * DAY)));
  await db.delete(gigs).where(lt(gigs.date, new Date(now.getTime() - DAY).toISOString().slice(0, 10)));
  return report;
}

/** Same gig from two sources: keep one, preferring a ticket link and a sold-out flag if either has it. */
export function dedupe(found: FoundGig[]): FoundGig[] {
  const byId = new Map<string, FoundGig>();
  for (const g of found) {
    const id = gigId(g);
    const cur = byId.get(id);
    if (!cur) byId.set(id, g);
    else byId.set(id, { ...cur, ticketUrl: cur.ticketUrl ?? g.ticketUrl, soldOut: cur.soldOut || g.soldOut, lat: cur.lat ?? g.lat, lon: cur.lon ?? g.lon });
  }
  return [...byId.values()];
}
