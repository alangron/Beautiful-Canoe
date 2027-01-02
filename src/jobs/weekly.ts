import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "@/db/schema";
import { bandsintownGigs } from "@/lib/gigs/bandsintown";
import { matchSkiddle, skiddleCityEvents } from "@/lib/gigs/skiddle";
import { JAMBASE_DAYS, JAMBASE_MAX_PAGES, jambaseAllowance, jambaseCityEvents, jambaseQuota, matchJamBase } from "@/lib/gigs/jambase";
import { type DeezerAlbum, deezerAlbum, type DeezerStarter, deezerStarters } from "@/lib/deezer";
import { releaseCover } from "@/lib/cover-art";
import { coverKey, shownAlbums } from "@/lib/issue";
import { loadIssue } from "@/lib/load-issue";
import { deleteUnconfirmed } from "@/lib/confirm";
import { artistKey } from "@/lib/text";
import { ticketmasterCityGigs } from "@/lib/gigs/ticketmaster";
import { type City, cityByKey } from "@/lib/cities";
import { nearCity } from "@/lib/near-city";
import { inParallel } from "@/lib/pace";
import { isKidsOrXmas } from "@/lib/genre";
import { type FoundGig, gigId } from "@/lib/gigs/types";
import { type Acclaim, albumAcclaim, EDITIONS_FROM, HIGHLIGHTS_FROM, savedScores } from "@/lib/acclaim";
import {
  type AlbumPlays,
  type ArtistInfo,
  albumImage,
  albumKey,
  artistInfo,
  artistTags,
  artistTopAlbums,
  LastfmError,
  readerTopArtists,
  similarArtists,
  userTopAlbums,
  type WeightedArtist,
} from "@/lib/lastfm";
import type { FamilyLink } from "@/lib/family";
import { albumIsBy, artistFamily, bandCore, artistReleases, type FoundRelease, RELEASE_BATCH, spotifyAlbum } from "@/lib/musicbrainz";
import { FEEDS, type FeedItem, makeMatcher, readFeed, VIDEO_FEEDS } from "@/lib/news";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyDb = PgDatabase<PgQueryResultHKT, typeof schema, any>;
const { readers, readerGigs, readerArtists, readerAlbums, albums, artists, articles, gigs, releases, citySearches, covers, reviews } = schema;

const DAY = 86_400_000;
/** Album review pages in the general news feeds. */
const REVIEW_URL = /pitchfork\.com\/reviews\/albums\/|thelineofbestfit\.com\/albums\//;
/** Hometown picks look this far ahead. */
export const PICKS_DAYS = 182;

/** Pluggable data sources, so tests can run the job without the network. */
export type Sources = {
  /** Best first, with spares beyond READER_ARTISTS. */
  topArtists: (user: string) => Promise<WeightedArtist[]>;
  tags: (name: string) => Promise<string[]>;
  /** Everything in the feeds. `failed` is told the name of each feed that couldn't be read. */
  feeds: (failed?: (feed: string) => void) => Promise<FeedItem[]>;
  gigs: (name: string) => Promise<FoundGig[]>;
  /** Gigs in one city between two dates for any of the given artists (key → name). Optional: city-wide sources. */
  cityGigs?: (
    city: City,
    from: string,
    to: string,
    followed: Map<string, string>,
    allActsUntil?: string,
    stats?: Record<string, number>,
  ) => Promise<FoundGig[]>;
  /** A slower city-wide source with a monthly call limit (JamBase), searched about once a week per city. Optional. */
  weeklyCityGigs?: (...args: [...Parameters<NonNullable<Sources["cityGigs"]>>, maxCalls?: number, changedSince?: Date]) => Promise<FoundGig[]>;
  /** A free city-wide source reaching a year ahead (Ticketmaster), searched about once a week per city. Optional. */
  yearCityGigs?: (city: City, from: string, to: string) => Promise<FoundGig[]>;
  /** How many calls that source may be sent for one city now, by whether it's the city's first search. Without it, any number. */
  weeklyAllowance?: (first: boolean, now: Date) => Promise<number>;
  topAlbums: (user: string) => Promise<AlbumPlays[]>;
  /** Album plays in the last 12 months, for "Loved, lately untouched". Optional so old tests keep working. */
  topAlbumsYear?: (user: string) => Promise<AlbumPlays[]>;
  artistAlbums: (name: string) => Promise<string[]>;
  acclaim: (artist: string, album: string) => Promise<Acclaim | null>;
  /** An album's cover and Deezer page, or an artist's photo and page when the title is empty. Optional (Deezer, then Last.fm for the cover). */
  cover?: (artist: string, title: string) => Promise<DeezerAlbum>;
  /** A new or upcoming release's cover by its MusicBrainz id, for those Deezer has no cover for. Optional (Cover Art Archive). */
  releaseCover?: (releaseGroupId: string) => Promise<string | null>;
  /** Albums and EPs by any of these artists first released between two dates. Optional (MusicBrainz). */
  releases?: (names: string[], from: string, to: string) => Promise<FoundRelease[]>;
  /** An album's Spotify page, null when unknown (the Spotify job). Optional (MusicBrainz). */
  spotify?: (artist: string, title: string) => Promise<string | null>;
  /** Last.fm similar artists, for "If you like X" and "New to you" (the discover job). Optional. */
  similar?: (name: string) => Promise<{ name: string; match: number }[]>;
  /** An artist's Last.fm listeners and tags and a user's plays of them, null if unknown, for "New to you". Optional. */
  artistInfo?: (name: string, user: string) => Promise<ArtistInfo | null>;
  /** Acts sharing a person with an artist, found through albums readers play, for "Family tree". Optional (MusicBrainz). */
  family?: (name: string, albums: string[], until: number) => Promise<{ mbid: string; links: FamilyLink[] } | null>;
  /** Whether an album is by exactly this MusicBrainz artist, for "Family tree". Optional (MusicBrainz). */
  albumIsBy?: (mbid: string, title: string) => Promise<boolean>;
  /** The people who shaped a band, by MusicBrainz id, for "Family tree". Optional (MusicBrainz). */
  bandCore?: (mbid: string) => Promise<Set<string>>;
  /** An act's albums to start with, and their covers, for "Do your homework". Optional (Last.fm and Deezer). */
  starters?: (name: string) => Promise<DeezerStarter[]>;
};

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const liveSources: Sources = {
  topArtists: (user) => readerTopArtists(user),
  tags: (name) => artistTags(name),
  feeds: async (failed) => {
    const feeds = [...FEEDS.map((f) => ({ f, kind: "news" as const })), ...VIDEO_FEEDS.map((f) => ({ f, kind: "video" as const }))];
    const results = await Promise.allSettled(feeds.map(({ f, kind }) => readFeed(f, kind)));
    return results.flatMap((r, i) => {
      if (r.status === "fulfilled") return r.value;
      failed?.(`${feeds[i].f.name}: ${String((r.reason as Error)?.message ?? r.reason).slice(0, 80)}`);
      return [];
    });
  },
  gigs: (name) => bandsintownGigs(name).catch(() => []),
  yearCityGigs: process.env.TICKETMASTER_API_KEY ? (city, from, to) => ticketmasterCityGigs(city, from, to) : undefined,
  cityGigs: async (city, from, to, followed, allActsUntil, stats) => {
    const events = await skiddleCityEvents(city, from, to);
    if (stats) {
      stats.events = events.length;
      stats.withArtists = events.filter((e) => (e.artists ?? []).length > 0).length;
    }
    return matchSkiddle(events, followed, allActsUntil);
  },
  weeklyAllowance: async (first, now) => (process.env.JAMBASE_API_KEY ? jambaseAllowance(await jambaseQuota(), first, now) : JAMBASE_MAX_PAGES),
  weeklyCityGigs: async (city, from, to, followed, allActsUntil, stats, maxCalls = JAMBASE_MAX_PAGES, changedSince) => {
    const events = await jambaseCityEvents(city, from, to, fetch, maxCalls, changedSince);
    if (stats) {
      stats.jambaseEvents = events.length;
      if (events.length >= maxCalls * 100) stats.jambaseCutShort = 1;
    }
    return matchJamBase(events, followed, allActsUntil);
  },
  // Deezer allows 50 requests every 5 seconds; a short pause keeps well under it.
  cover: async (artist, title) => {
    await sleep(150);
    const found = await deezerAlbum(artist, title);
    // Last.fm failing must not lose the Deezer page.
    if (!found.coverUrl && title.trim()) found.coverUrl = await albumImage(artist, title).catch(() => null);
    return found;
  },
  releaseCover: (id) => releaseCover(id),
  spotify: (artist, title) => spotifyAlbum(artist, title),
  topAlbums: (user) => userTopAlbums(user),
  topAlbumsYear: (user) => userTopAlbums(user, fetch, "12month"),
  similar: (name) => similarArtists(name),
  artistInfo: (name, user) => artistInfo(name, user),
  artistAlbums: (name) => artistTopAlbums(name),
  starters: async (name) => {
    const popular = await artistTopAlbums(name).catch((e) => {
      if (e instanceof LastfmError && e.code === 6) return []; // an act Last.fm doesn't know
      throw e;
    });
    await sleep(150);
    return popular.length ? deezerStarters(name, popular) : [];
  },
  acclaim: (artist, album) => albumAcclaim(artist, album),
  releases: (names, from, to) => artistReleases(names, from, to),
  family: (name, albums, until) => artistFamily(name, albums, fetch, undefined, until),
  // MusicBrainz asks for no more than one request a second.
  albumIsBy: async (mbid, title) => {
    await sleep(1100);
    return albumIsBy(mbid, title);
  },
  bandCore: async (mbid) => {
    await sleep(1100);
    return bandCore(mbid);
  },
};

/** How many artists each reader's issue follows. */
export const READER_ARTISTS = 100;

/**
 * Replace a reader's artist list with their current Last.fm top READER_ARTISTS. Kids' and Christmas acts are
 * taken out first if the reader hides them. An act without tags yet is judged on its name; see refillHidden.
 */
async function saveTopArtists(db: AnyDb, src: Sources, readerId: string, lastfmUser: string) {
  const ranked = await src.topArtists(lastfmUser);
  if (!ranked.length) return 0;
  const [reader] = await db.select({ hideKids: readers.hideKids }).from(readers).where(eq(readers.id, readerId));
  const known = await db.select({ key: artists.key, tags: artists.tags }).from(artists).where(inArray(artists.key, ranked.map((a) => a.key)));
  const tags = new Map(known.map((a) => [a.key, a.tags]));
  const top = ranked.filter((a) => !(reader?.hideKids && isKidsOrXmas(a.name, tags.get(a.key) ?? []))).slice(0, READER_ARTISTS);
  if (!top.length) return 0;
  await db
    .insert(artists)
    .values(top.map((a) => ({ key: a.key, name: a.name })))
    .onConflictDoNothing();
  await db.delete(readerArtists).where(eq(readerArtists.readerId, readerId));
  await db.insert(readerArtists).values(top.map((a) => ({ readerId, artistKey: a.key, weight: a.weight })));
  return top.length;
}

/** Swaps out followed acts that turned out to be kids' or Christmas music once tagged. Returns how many readers' lists changed. */
async function refillHidden(db: AnyDb, src: Sources, errors: string[], readerId?: string) {
  const rows = await db
    .select({ id: readers.id, user: readers.lastfmUser, name: artists.name, tags: artists.tags })
    .from(readerArtists)
    .innerJoin(readers, eq(readers.id, readerArtists.readerId))
    .innerJoin(artists, eq(artists.key, readerArtists.artistKey))
    .where(and(eq(readers.hideKids, true), isNotNull(readers.confirmedAt), readerId ? eq(readers.id, readerId) : undefined));
  const due = new Map(rows.filter((r) => isKidsOrXmas(r.name, r.tags)).map((r) => [r.id, r.user]));
  let changed = 0;
  for (const [id, user] of due) {
    try {
      if (await saveTopArtists(db, src, id, user)) changed++;
    } catch (e) {
      errors.push(`refill ${user}: ${(e as Error).message}`);
    }
  }
  return changed;
}

/** Import a reader's top artists and album plays from Last.fm. */
export async function importReaderArtists(db: AnyDb, src: Sources, readerId: string, lastfmUser: string) {
  const count = await saveTopArtists(db, src, readerId, lastfmUser);
  if (!count) return 0;

  // Album plays, for Gaps. Editions of the same album are summed.
  const plays = new Map<string, { albumKey: string; artistKey: string; artistName: string; title: string; plays: number; recentPlays: number }>();
  for (const a of await src.topAlbums(lastfmUser)) {
    const key = albumKey(a.artist, a.title);
    const cur = plays.get(key);
    if (cur) cur.plays += a.plays;
    else plays.set(key, { albumKey: key, artistKey: key.split("|")[0], artistName: a.artist, title: a.title, plays: a.plays, recentPlays: 0 });
  }
  // Last 12 months, for "Loved, lately untouched". If Last.fm won't say, last week's numbers stand and the import runs again tomorrow.
  const recent = src.topAlbumsYear ? await src.topAlbumsYear(lastfmUser).catch(() => null) : [];
  if (!recent) {
    const before = await db.select({ key: readerAlbums.albumKey, n: readerAlbums.recentPlays }).from(readerAlbums).where(eq(readerAlbums.readerId, readerId));
    for (const b of before) {
      const cur = plays.get(b.key);
      if (cur) cur.recentPlays = b.n;
    }
  }
  for (const a of recent ?? []) {
    const cur = plays.get(albumKey(a.artist, a.title));
    if (cur) cur.recentPlays += a.plays;
  }
  await db.delete(readerAlbums).where(eq(readerAlbums.readerId, readerId));
  const rows = [...plays.values()].map((p) => ({ readerId, ...p }));
  for (let i = 0; i < rows.length; i += 500) await db.insert(readerAlbums).values(rows.slice(i, i + 500));

  await db.update(readers).set({ artistsImportedAt: new Date(Date.now() - (recent ? 0 : 6.5 * DAY)) }).where(eq(readers.id, readerId));
  return count;
}

export type JobLimits = { readers: number; tagArtists: number; gigArtists: number; albumChecks: number };
export const DEFAULT_LIMITS: JobLimits = { readers: 100, tagArtists: 1000, gigArtists: 600, albumChecks: 1000 };
/** Jobs may run for 300 s (route maxDuration); leave room to log their report. */
export const DAILY_BUDGET_MS = 240_000;
/** How far into the budget each step of the daily job may run. Time a step doesn't use passes to the next one. */
const DAILY_SHARES = { "artist tags": 0.35, "artist gigs": 0.45, "city gigs": 0.75 };
/** Lookups in flight at once. Each service's own pace (see pace.ts) still applies. */
const LOOKUPS = 3;
/** A city being searched by one run is left alone by others for this long, by which time that run must have ended. */
const CITY_CLAIM_MS = 6 * 60_000;

/**
 * The shared job. Run it daily: each run does a slice of the work, most needed
 * first, so it fits in a serverless time limit however many readers there are.
 * 1. Refresh Last.fm artists for readers not imported in the past week.
 * 2. Fetch tags (for sections and the kids filter) for artists missing them, and replace any that turn out to be hidden.
 * 3. Read every RSS feed and keep headlines naming any known artist.
 * 4. Look up gigs for the artists checked longest ago, and in every reader's cities.
 * 5. For Gaps: albums and their reviews (runAlbums), with the time left.
 *
 * With `readerId`, only that reader's artists and cities are looked up: run when they confirm, so that sign-ups
 * arriving together each get their own share of the work instead of queueing for the nightly run.
 */
export async function runDaily(
  db: AnyDb,
  src: Sources = liveSources,
  now = new Date(),
  limits = DEFAULT_LIMITS,
  { readerId, budgetMs = DAILY_BUDGET_MS }: { readerId?: string; budgetMs?: number } = {},
) {
  const report = {
    readers: 0,
    tagged: 0,
    articles: 0,
    videos: 0,
    feedItems: 0,
    feedVideos: 0,
    feedVideosRecent: 0,
    feedsFailed: [] as string[],
    gigArtists: 0,
    cities: 0,
    gigs: 0,
    albumsChecked: 0,
    reviews: 0,
    cityStats: {} as Record<string, Record<string, number>>,
    errors: [] as string[],
  };
  const started = Date.now();
  const timeUp = (step: keyof typeof DAILY_SHARES) => Date.now() - started >= budgetMs * DAILY_SHARES[step];
  const ranOut = (step: string) => report.errors.push(`stopped at ${step}: out of time, the rest carries over to the next run`);
  const weekAgo = new Date(now.getTime() - 7 * DAY);

  if (!readerId) await deleteUnconfirmed(db, now);

  const stale = await db
    .select({ id: readers.id, user: readers.lastfmUser })
    .from(readers)
    .where(
      and(
        isNotNull(readers.confirmedAt),
        readerId ? eq(readers.id, readerId) : undefined,
        or(isNull(readers.artistsImportedAt), lt(readers.artistsImportedAt, weekAgo)),
      ),
    )
    .orderBy(sql`${readers.artistsImportedAt} asc nulls first`)
    .limit(limits.readers);
  for (const r of stale) {
    try {
      await importReaderArtists(db, src, r.id, r.user);
      report.readers++;
    } catch (e) {
      report.errors.push(`lastfm ${r.user}: ${(e as Error).message}`);
    }
  }

  const cityRows = await db
    .select({ a: readers.homeCity, b: readers.city2, c: readers.city3 })
    .from(readers)
    .where(and(isNotNull(readers.confirmedAt), readerId ? eq(readers.id, readerId) : undefined));
  const homeCities = new Set(cityRows.map((r) => r.a));

  // Only artists someone still follows are worth work, plus acts playing a reader's home city soon (hometown picks).
  const everyFollowed = db.selectDistinct({ key: readerArtists.artistKey }).from(readerArtists);
  const followed = readerId
    ? db.selectDistinct({ key: readerArtists.artistKey }).from(readerArtists).where(eq(readerArtists.readerId, readerId))
    : everyFollowed;
  const tracked = readerId ? inArray(artists.key, followed) : await trackedArtists(db, artists.key, now);

  const top = mostPlayed(db);
  // A replacement can itself turn out to be hidden once tagged, so this goes round a few times; any left wait for the next run.
  for (let round = 0; round < 3; round++) {
    const untagged = await db
      .select({ key: artists.key, name: artists.name })
      .from(artists)
      .leftJoin(top, eq(top.key, artists.key))
      .where(and(tracked, or(isNull(artists.tagsAt), lt(artists.tagsAt, new Date(now.getTime() - 60 * DAY)))))
      .orderBy(byPlays, sql`${artists.tagsAt} asc nulls first`)
      .limit(Math.max(0, limits.tagArtists - report.tagged));
    const done = await inParallel(untagged, LOOKUPS, () => timeUp("artist tags"), async (a) => {
      try {
        const tags = await src.tags(a.name);
        await db.update(artists).set({ tags, tagsAt: now }).where(eq(artists.key, a.key));
        report.tagged++;
      } catch (e) {
        report.errors.push(`tags ${a.name}: ${(e as Error).message}`);
        // An act Last.fm doesn't know is marked as looked up anyway (no tags) and retried in 60 days. Any other
        // failure is Last.fm having a bad moment, so the act stays due.
        if (e instanceof LastfmError && e.code === 6) await db.update(artists).set({ tagsAt: now }).where(eq(artists.key, a.key));
      }
    });
    if (done < untagged.length) {
      ranOut("artist tags");
      break;
    }
    if (!(await refillHidden(db, src, report.errors, readerId))) break;
  }

  const known = await db
    .select({ key: artists.key, name: artists.name })
    .from(artists)
    .where(inArray(artists.key, everyFollowed));
  const match = makeMatcher(known);
  const items = await src.feeds((feed) => report.feedsFailed.push(feed));

  // Album reviews in the news feeds (Pitchfork, The Line of Best Fit) go into the review archive too.
  // Their headlines are free-form ("X strikes a balancing act on Y"), so a review counts only when it
  // names a tracked artist and one of that artist's known albums.
  const reviewItems = items.filter((i) => REVIEW_URL.test(i.url) && i.publishedAt.getTime() >= now.getTime() - 14 * DAY);
  if (reviewItems.length) {
    const reviewable = await db.select({ key: artists.key, name: artists.name }).from(artists).where(tracked);
    const reviewMatch = makeMatcher(reviewable);
    const nameByKey = new Map(reviewable.map((a) => [a.key, a.name]));
    for (const item of reviewItems) {
      const keys = reviewMatch(item.title);
      if (!keys.length) continue;
      const [albumRows, releaseRows] = await Promise.all([
        db.select({ title: albums.title }).from(albums).where(inArray(albums.artistKey, keys)),
        db.select({ title: releases.title }).from(releases).where(inArray(releases.artistKey, keys)),
      ]);
      const hay = ` ${artistKey(`${item.title} ${item.url.split("/").filter(Boolean).pop() ?? ""}`.replace(/-/g, " "))} `;
      const album = [...albumRows, ...releaseRows]
        .map((r) => r.title)
        .filter((t) => artistKey(t).length >= 4 && hay.includes(` ${artistKey(t)} `))
        .sort((x, y) => y.length - x.length)[0];
      if (!album) continue;
      await db
        .insert(reviews)
        .values({ url: item.url, outlet: item.source, artistKey: keys[0], artist: nameByKey.get(keys[0]) ?? keys[0], album, pick: null, publishedAt: item.publishedAt })
        .onConflictDoNothing();
      report.reviews++;
    }
  }
  // How many items the feeds returned, so an empty Watch section can be told apart from a blocked feed.
  report.feedItems = items.filter((i) => i.kind !== "video").length;
  report.feedVideos = items.filter((i) => i.kind === "video").length;
  const since = now.getTime() - 14 * DAY;
  // Channels go quiet over Christmas: old videos still fill their feeds but are too old to show.
  report.feedVideosRecent = items.filter((i) => i.kind === "video" && i.publishedAt.getTime() >= since).length;
  for (const item of items) {
    if (item.publishedAt.getTime() < since) continue;
    const keys = match(item.title);
    if (!keys.length) continue;
    await db
      .insert(articles)
      .values({ ...item, artistKeys: keys })
      .onConflictDoUpdate({ target: articles.url, set: { artistKeys: keys, title: item.title, summary: item.summary ?? null, imageUrl: item.imageUrl ?? null } });
    if (item.kind === "video") report.videos++;
    else report.articles++;
  }

  const due = await db
    .select({ key: artists.key, name: artists.name, gigsFirstAt: artists.gigsFirstAt })
    .from(artists)
    .where(and(inArray(artists.key, followed), or(isNull(artists.gigsAt), lt(artists.gigsAt, new Date(now.getTime() - 3 * DAY)))))
    .orderBy(sql`${artists.gigsAt} asc nulls first`)
    .limit(limits.gigArtists);
  const gigsDone = await inParallel(due, LOOKUPS, () => timeUp("artist gigs"), async (a) => {
    try {
      const found = dedupe(await src.gigs(a.name));
      await saveGigs(db, found.map((g) => ({ ...g, firstSeenAt: now })), now);
      report.gigs += found.length;
      await db
        .update(artists)
        .set({ gigsAt: now, gigsFirstAt: a.gigsFirstAt ?? now })
        .where(eq(artists.key, a.key));
      report.gigArtists++;
    } catch (e) {
      report.errors.push(`gigs ${a.name}: ${(e as Error).message}`);
    }
  });
  if (gigsDone < due.length) ranOut("artist gigs");

  // City-wide sources (Skiddle, JamBase, Ticketmaster): one search per reader city, matched to every followed artist.
  if (src.cityGigs) {
    const names = await db.select({ key: artists.key, name: artists.name }).from(artists).where(inArray(artists.key, everyFollowed));
    const byKey = new Map(names.map((a) => [a.key, a.name]));
    const searches = await db.select().from(citySearches);
    const lastRun = (source: string, key: string) => searches.find((r) => r.source === source && r.cityKey === key)?.searchedAt.getTime() ?? 0;
    // Longest ago first, so if time or JamBase calls run out it isn't always the same cities that miss out.
    const cityKeys = [...new Set(cityRows.flatMap((r) => [r.a, r.b, r.c]).filter((k): k is string => !!cityByKey(k)))].sort(
      (x, y) => lastRun("city", x) - lastRun("city", y) || lastRun("jambase", x) - lastRun("jambase", y),
    );
    for (const key of cityKeys) {
      if (timeUp("city gigs")) {
        ranOut("city gigs");
        break;
      }
      // Sign-ups from the same city can arrive together. One search is enough, and JamBase's are rationed.
      if (!(await claimCity(db, key))) continue;
      try {
        const stats = await searchCity(db, src, { city: cityByKey(key)!, home: homeCities.has(key), followed: byKey, now, errors: report.errors });
        report.cityStats[key] = stats;
        report.gigs += stats.saved;
        if (stats.saved) report.cities++;
        await markSearched(db, "city", key, now);
      } catch (e) {
        report.errors.push(`city gigs ${key}: ${(e as Error).message}`);
      } finally {
        await db.delete(citySearches).where(and(eq(citySearches.source, "claim"), eq(citySearches.cityKey, key)));
      }
    }
  }

  const reviewed = await runAlbums(db, src, now, limits, { readerId, budgetMs: budgetMs - (Date.now() - started) });
  report.albumsChecked = reviewed.albumsChecked;
  report.errors.push(...reviewed.errors);

  // Tidy: old headlines and past gigs are no longer shown.
  if (!readerId) {
    await db.delete(articles).where(lt(articles.publishedAt, new Date(now.getTime() - 30 * DAY)));
    await db.delete(gigs).where(lt(gigs.date, new Date(now.getTime() - DAY).toISOString().slice(0, 10)));
  }
  return report;
}

/** How much each followed artist matters to whoever plays them most. Join it to do the most-played first (see byPlays). */
const mostPlayed = (db: AnyDb) =>
  db
    .select({ key: readerArtists.artistKey, weight: sql<number>`max(${readerArtists.weight})`.as("top_weight") })
    .from(readerArtists)
    .groupBy(readerArtists.artistKey)
    .as("most_played");
/** Acts nobody follows come last. */
const byPlays = sql`top_weight desc nulls last`;

/** Artists worth looking up: ones someone follows, plus acts playing a reader's home city soon. */
async function trackedArtists(db: AnyDb, col: typeof artists.key | typeof albums.artistKey, now: Date) {
  const followed = db.selectDistinct({ key: readerArtists.artistKey }).from(readerArtists);
  const homes = (await db.selectDistinct({ key: readers.homeCity }).from(readers).where(isNotNull(readers.confirmedAt)))
    .map((r) => cityByKey(r.key))
    .filter((c): c is City => !!c);
  if (!homes.length) return inArray(col, followed);
  const pickActs = db
    .selectDistinct({ key: gigs.artistKey })
    .from(gigs)
    .where(
      and(
        inArray(gigs.source, ["skiddle", "jambase"]),
        lt(gigs.date, new Date(now.getTime() + PICKS_DAYS * DAY).toISOString().slice(0, 10)),
        or(...homes.map((c) => nearCity(c))),
      ),
    );
  return or(inArray(col, followed), inArray(col, pickActs));
}

/** Saves gigs, merging with what other sources said about the same show. */
async function saveGigs(db: AnyDb, found: (FoundGig & { firstSeenAt: Date })[], now: Date) {
  const rows = found.map(({ artistName: _name, festivalStart: _start, ...g }) => ({ ...g, id: gigId(g), seenAt: now }));
  for (let i = 0; i < rows.length; i += 300) {
    await db
      .insert(gigs)
      .values(rows.slice(i, i + 300))
      .onConflictDoUpdate({
        target: gigs.id,
        set: {
          venue: sql`excluded.venue`,
          // Sources differ in how much of the bill they list, so the fuller one wins.
          lineup: sql`case when jsonb_array_length(excluded.lineup) >= jsonb_array_length(${gigs.lineup}) then excluded.lineup else ${gigs.lineup} end`,
          eventName: sql`coalesce(excluded.event_name, ${gigs.eventName})`,
          ticketUrl: sql`coalesce(${gigs.ticketUrl}, excluded.ticket_url)`,
          soldOut: sql`excluded.sold_out`,
          seenAt: now,
          checks: sql`${gigs.checks} + 1`,
        },
      });
  }
}

const markSearched = (db: AnyDb, source: string, cityKey: string, searchedAt: Date) =>
  db
    .insert(citySearches)
    .values({ source, cityKey, searchedAt })
    .onConflictDoUpdate({ target: [citySearches.source, citySearches.cityKey], set: { searchedAt } });

/** Takes a city for this run. False if another run is searching it now. */
async function claimCity(db: AnyDb, cityKey: string): Promise<boolean> {
  const at = new Date();
  const got = await db
    .insert(citySearches)
    .values({ source: "claim", cityKey, searchedAt: at })
    .onConflictDoUpdate({
      target: [citySearches.source, citySearches.cityKey],
      set: { searchedAt: at },
      setWhere: lt(citySearches.searchedAt, new Date(at.getTime() - CITY_CLAIM_MS)),
    })
    .returning({ key: citySearches.cityKey });
  return got.length > 0;
}

/**
 * Festival acts used to be saved under the festival's first day, and still are until their own day is settled. Once an
 * act is found on a later day, its first-day entry goes, and anyone going keeps their mark.
 */
async function moveFestivalActs(db: AnyDb, found: FoundGig[]) {
  const ids = new Set(found.map(gigId));
  const moves = new Map(
    found.flatMap((g) => {
      const old = g.festivalStart ? gigId({ ...g, date: g.festivalStart }) : null;
      return old && !ids.has(old) ? [[old, g] as const] : [];
    }),
  );
  if (!moves.size) return;
  const stale: { id: string; venue: string }[] = [];
  const keys = [...moves.keys()];
  for (let i = 0; i < keys.length; i += 500) {
    stale.push(...(await db.select({ id: gigs.id, venue: gigs.venue }).from(gigs).where(inArray(gigs.id, keys.slice(i, i + 500)))));
  }
  for (const { id, venue } of stale) {
    const g = moves.get(id)!;
    if (venue !== g.venue) continue; // another show in the same town that day
    const going = await db.select({ readerId: readerGigs.readerId, createdAt: readerGigs.createdAt }).from(readerGigs).where(eq(readerGigs.gigId, id));
    if (going.length) await db.insert(readerGigs).values(going.map((r) => ({ ...r, gigId: gigId(g) }))).onConflictDoNothing();
    await db.delete(readerGigs).where(eq(readerGigs.gigId, id));
    await db.delete(gigs).where(eq(gigs.id, id));
  }
}

/** Searches one city: Skiddle every time, JamBase and Ticketmaster about once a week, JamBase only as its calls allow. */
async function searchCity(
  db: AnyDb,
  src: Sources,
  { city, home, followed, now, errors }: { city: City; home: boolean; followed: Map<string, string>; now: Date; errors: string[] },
): Promise<Record<string, number>> {
  const iso = (days: number) => new Date(now.getTime() + days * DAY).toISOString().slice(0, 10);
  const from = iso(0);
  const jambaseTo = iso(JAMBASE_DAYS);
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const stats: Record<string, number> = { saved: 0 };
  let found = await src.cityGigs!(city, from, iso(365), followed, home ? iso(PICKS_DAYS) : undefined, stats);
  const past = await db.select().from(citySearches).where(eq(citySearches.cityKey, city.key));
  const ranAt = (source: string) => past.find((r) => r.source === source)?.searchedAt;

  const last = ranAt("jambase");
  // The last date JamBase has been read up to. Shows beyond it have only just come into range, so they aren't news.
  const savedReach = ranAt("jambase-reach");
  const oldReach = (savedReach ?? new Date((last?.getTime() ?? 0) + JAMBASE_DAYS * DAY)).toISOString().slice(0, 10);
  let reach = last ? oldReach : from;
  let searched = false;
  let readInFull = false;
  if (src.weeklyCityGigs) {
    // Every act is kept, not only followed ones: whoever signs up next may follow others, and it is a while until the next search.
    const search = async (start: string, calls: number | undefined, changedSince?: Date) => {
      const got: Record<string, number> = {};
      const gigsFound = await src.weeklyCityGigs!(city, start, jambaseTo, followed, jambaseTo, got, calls, changedSince);
      found = [...found, ...gigsFound];
      stats.jambaseEvents = (stats.jambaseEvents ?? 0) + (got.jambaseEvents ?? 0);
      // Soonest come first, so a search cut short has read up to the last date it returned.
      return got.jambaseCutShort ? gigsFound.reduce((max, g) => (g.date > max ? g.date : max), start) : jambaseTo;
    };
    const allowance = async (urgent: boolean) => (src.weeklyAllowance ? await src.weeklyAllowance(urgent, now) : undefined);
    try {
      if (!last || last < weekAgo) {
        const calls = await allowance(!last);
        if (calls === 0) stats.jambaseWaiting = 1;
        else {
          // Once a city has been read in full, only what's new or changed is asked for, with a day's overlap.
          const since = last && ranAt("jambase-full") ? new Date(last.getTime() - DAY) : undefined;
          const got = await search(from, calls, since);
          if (!since) {
            reach = got;
            readInFull = true;
          }
          searched = true;
        }
      }
      // Each week another week of dates comes into range. Reading just those takes a call or two, so it doesn't wait its
      // turn like other repeat searches: waiting is how shows six months off went missing.
      if (last && reach <= iso(JAMBASE_DAYS - 7)) {
        const calls = await allowance(true);
        if (calls !== 0) reach = await search(reach, calls);
      }
    } catch (e) {
      errors.push(`jambase ${city.key}: ${(e as Error).message}`);
    }
    if (last || searched) stats.jambaseDaysAhead = Math.round((Date.parse(reach) - Date.parse(from)) / DAY);
  }

  const lastYear = ranAt("ticketmaster");
  let searchedYear = false;
  if (src.yearCityGigs && (!lastYear || lastYear < weekAgo)) {
    try {
      const got = await src.yearCityGigs(city, from, iso(365));
      stats.ticketmasterGigs = got.length;
      found = [...found, ...got];
      searchedYear = true;
    } catch (e) {
      errors.push(`ticketmaster ${city.key}: ${(e as Error).message}`);
    }
  }
  found = dedupe(found);
  stats.followedGigs = found.filter((g) => followed.has(g.artistKey)).length;
  stats.pickGigs = found.length - stats.followedGigs;
  // Acts new to us (hometown picks) get an artist row, so their albums and reviews are looked up.
  const newActs = home ? [...new Map(found.filter((g) => !followed.has(g.artistKey) && g.artistName).map((g) => [g.artistKey, g.artistName!]))] : [];
  for (let i = 0; i < newActs.length; i += 1000) {
    await db
      .insert(artists)
      .values(newActs.slice(i, i + 1000).map(([key, name]) => ({ key, name })))
      .onConflictDoNothing();
  }
  // On a city's first search everything already on sale is old news, not "just announced".
  const [seen] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(gigs)
    .where(and(eq(gigs.source, "skiddle"), nearCity(city)));
  const firstSeen = seen.n > 0 ? now : new Date(0);
  await saveGigs(
    db,
    found.map((g) => {
      if (g.source === "ticketmaster") return { ...g, firstSeenAt: lastYear ? now : new Date(0) };
      if (g.source !== "jambase") return { ...g, firstSeenAt: firstSeen };
      // JamBase's first search of a city is old news too, even where Skiddle has already been searched.
      return { ...g, firstSeenAt: last && g.date < oldReach ? now : new Date(0) };
    }),
    now,
  );
  stats.saved = found.length;
  await moveFestivalActs(db, found);
  if (searched) await markSearched(db, "jambase", city.key, now);
  if (readInFull) await markSearched(db, "jambase-full", city.key, now);
  if (stats.jambaseDaysAhead !== undefined && (searched || reach > oldReach)) await markSearched(db, "jambase-reach", city.key, new Date(reach));
  if (searchedYear) await markSearched(db, "ticketmaster", city.key, now);
  return stats;
}

/**
 * How far into its budget the albums job may spend listing artists' albums, before checking their reviews: longer for
 * artists readers follow, as a big city has thousands of other acts playing.
 */
const LISTING_SHARES = { followed: 0.4, others: 0.15 };

/**
 * The albums job, for Gaps and hometown picks: lists each artist's main albums (Last.fm) and looks up their reviews on
 * Wikipedia, once per album for every reader. It runs at the end of the daily job and again on its own during the
 * night, because twenty readers' artists have over 20,000 albums between them. The artists readers play most go first.
 */
export async function runAlbums(
  db: AnyDb,
  src: Sources = liveSources,
  now = new Date(),
  limits = DEFAULT_LIMITS,
  { readerId, budgetMs = DAILY_BUDGET_MS }: { readerId?: string; budgetMs?: number } = {},
) {
  // `artistsLeft` (albums not listed yet) and `albumsLeft` (reviews not looked up yet) wait for a later run.
  const report = { listed: 0, albumsChecked: 0, artistsLeft: 0, albumsLeft: 0, errors: [] as string[] };
  /** How many rows matched in all, whatever the query's limit. */
  const total = sql<number>`(count(*) over ())::int`;
  const started = Date.now();
  const timeUp = (share: number) => Date.now() - started >= budgetMs * share;
  const mine = db.select({ key: readerArtists.artistKey }).from(readerArtists).where(readerId ? eq(readerArtists.readerId, readerId) : undefined);

  const top = mostPlayed(db);
  const needAlbums = await db
    .select({ key: artists.key, name: artists.name, weight: top.weight, total })
    .from(artists)
    .leftJoin(top, eq(top.key, artists.key))
    .where(
      and(
        readerId ? inArray(artists.key, mine) : await trackedArtists(db, artists.key, now),
        or(isNull(artists.albumsAt), lt(artists.albumsAt, new Date(now.getTime() - 90 * DAY))),
      ),
    )
    .orderBy(byPlays)
    .limit(limits.tagArtists);
  report.artistsLeft = needAlbums[0]?.total ?? 0;
  const list = async (a: { key: string; name: string }) => {
    try {
      const titles = await src.artistAlbums(a.name);
      const seen = new Set<string>();
      const rows = titles
        .map((title) => ({ key: albumKey(a.name, title), artistKey: a.key, title }))
        .filter((r) => !seen.has(r.key) && seen.add(r.key));
      if (rows.length) await db.insert(albums).values(rows).onConflictDoNothing();
      await db.update(artists).set({ albumsAt: now }).where(eq(artists.key, a.key));
      report.listed++;
      report.artistsLeft--;
    } catch (e) {
      report.errors.push(`albums ${a.name}: ${(e as Error).message}`);
      // An act Last.fm doesn't know has no albums to list, so it isn't asked for again every night.
      if (e instanceof LastfmError && e.code === 6) {
        await db.update(artists).set({ albumsAt: now }).where(eq(artists.key, a.key));
        report.artistsLeft--;
      }
    }
  };
  const listed =
    (await inParallel(needAlbums.filter((a) => a.weight !== null), LOOKUPS, () => timeUp(LISTING_SHARES.followed), list)) +
    (await inParallel(needAlbums.filter((a) => a.weight === null), LOOKUPS, () => timeUp(LISTING_SHARES.others), list));
  if (listed < needAlbums.length) report.errors.push("stopped at listing albums: out of time, the rest carries over to the next run");

  // Albums readers can see now come first, so a backlog of never-checked ones can't hold up what's on their page.
  const shown: string[] = [];
  const pages = await db
    .select({ token: readers.token })
    .from(readers)
    .where(and(isNotNull(readers.confirmedAt), readerId ? eq(readers.id, readerId) : undefined));
  for (const r of pages) {
    try {
      const issue = await loadIssue(db, r.token, now);
      if (issue) shown.push(...shownAlbums(issue).map((a) => albumKey(a.artist, a.title)));
    } catch (e) {
      report.errors.push(`shown albums: ${(e as Error).message}`);
    }
  }
  const first = await refreshHighlights(db, src, shown, now, limits.albumChecks, () => timeUp(1));
  report.albumsChecked += first.checked;
  report.errors.push(...first.errors);

  const unchecked = await db
    .select({ key: albums.key, title: albums.title, artist: artists.name, total })
    .from(albums)
    .innerJoin(artists, eq(albums.artistKey, artists.key))
    .leftJoin(top, eq(top.key, albums.artistKey))
    .where(
      and(
        readerId ? inArray(albums.artistKey, mine) : await trackedArtists(db, albums.artistKey, now),
        or(isNull(albums.checkedAt), lt(albums.checkedAt, new Date(now.getTime() - 180 * DAY)), beforeHighlights, missedEdition),
      ),
    )
    // Never properly checked first, then the most-played artists.
    .orderBy(sql`(${albums.checkedAt} is null or ${missedEdition}) desc`, byPlays, sql`${albums.checkedAt} asc`)
    .limit(Math.max(0, limits.albumChecks - first.checked - first.errors.length));
  report.albumsLeft = unchecked[0]?.total ?? 0;
  let streak = 0;
  const checked = await inParallel(unchecked, LOOKUPS, () => timeUp(1) || streak >= REFUSALS, async (al) => {
    try {
      await checkAlbum(db, src, al, now);
      report.albumsChecked++;
      report.albumsLeft--;
      streak = 0;
    } catch (e) {
      report.errors.push(`acclaim ${al.artist} – ${al.title}: ${(e as Error).message}`);
      streak++;
    }
  });
  if (streak >= REFUSALS) report.errors.push(`acclaim: stopped after ${REFUSALS} failures in a row`);
  else if (checked < unchecked.length) report.errors.push("stopped at album reviews: out of time, the rest carries over to the next run");
  return report;
}

/** Failures in a row that mean Wikipedia is refusing us, so the rest waits for the next run. */
const REFUSALS = 5;

/** Acclaimed albums saved before their Wikipedia page's highlights were read. */
const beforeHighlights = and(eq(albums.acclaimed, true), isNotNull(albums.wikiUrl), lt(albums.checkedAt, HIGHLIGHTS_FROM));

/** Later editions of albums, looked up before editions were left out of the search (see EDITIONS_FROM). */
const missedEdition = and(
  lt(albums.checkedAt, EDITIONS_FROM),
  isNull(albums.wikiUrl),
  sql`${albums.title} ~* '(deluxe|edition|remaster|expanded|anniversary|bonus|version|explicit)'`,
);

/** Looks an album's reviews up and saves them. With `keep`, reviews already saved stay when its page isn't found this time. */
async function checkAlbum(db: AnyDb, src: Sources, al: { key: string; title: string; artist: string }, now: Date, keep = false) {
  const found = await src.acclaim(al.artist, al.title);
  if (!found && keep) {
    await db.update(albums).set({ checkedAt: now }).where(eq(albums.key, al.key));
    return;
  }
  await db
    .update(albums)
    .set({
      year: found?.year ?? null,
      studio: found?.studio ?? null,
      acclaimed: found?.acclaimed ?? false,
      scores: savedScores(found),
      wikiUrl: found?.wikiUrl ?? null,
      checkedAt: now,
    })
    .where(eq(albums.key, al.key));
}

/** Reads the highlights for those of these albums (by albumKey) saved without them. Each is only looked up once. */
export async function refreshHighlights(db: AnyDb, src: Sources, keys: string[], now: Date, limit = 50, stop = () => false) {
  const report = { checked: 0, errors: [] as string[] };
  if (!keys.length) return report;
  const due = await db
    .select({ key: albums.key, title: albums.title, artist: artists.name, artistKey: albums.artistKey })
    .from(albums)
    .leftJoin(artists, eq(albums.artistKey, artists.key))
    // Not ones this same run has just looked up.
    .where(and(inArray(albums.key, [...new Set(keys)]), beforeHighlights, lt(albums.checkedAt, now)))
    .limit(limit);
  for (const al of due) {
    if (stop()) break;
    try {
      // Acts nobody follows have no artist row; their key is their name in plain form, which matches just as well.
      await checkAlbum(db, src, { ...al, artist: al.artist ?? al.artistKey }, now, true);
      report.checked++;
    } catch (e) {
      report.errors.push(`acclaim ${al.artist ?? al.artistKey} – ${al.title}: ${(e as Error).message}`);
    }
  }
  return report;
}

/** Same gig from two sources: keep one, preferring a ticket link and a sold-out flag if either has it. */
export function dedupe(found: FoundGig[]): FoundGig[] {
  const byId = new Map<string, FoundGig>();
  for (const g of found) {
    const id = gigId(g);
    const cur = byId.get(id);
    if (!cur) byId.set(id, g);
    else byId.set(id, { ...cur, lineup: g.lineup.length > cur.lineup.length ? g.lineup : cur.lineup, eventName: cur.eventName ?? g.eventName, ticketUrl: cur.ticketUrl ?? g.ticketUrl, soldOut: cur.soldOut || g.soldOut, lat: cur.lat ?? g.lat, lon: cur.lon ?? g.lon });
  }
  return [...byId.values()];
}

export type ExtraLimits = { releaseArtists: number; reviewChecks: number; covers: number };
export const DEFAULT_EXTRA_LIMITS: ExtraLimits = { releaseArtists: 1000, reviewChecks: 40, covers: 150 };
/** The extra job may run for 300 s (route maxDuration); leave room to log its report. */
export const EXTRA_BUDGET_MS = 240_000;
/**
 * How far into the budget each step may run. MusicBrainz is slow and can fill any amount of time, so it stops early
 * enough for reviews and covers to get a turn every night. Time a step doesn't use passes to the next one.
 */
const EXTRA_SHARES = { releases: 0.65, reviews: 0.8, covers: 1 };
/** Covers missed before the plain Deezer search, Last.fm covers and artist photos went live are looked up again straight away. */
const WIDER_COVER_SEARCH_FROM = new Date("2027-01-02T12:00:00Z");
/** Releases found before this were matched on name alone, so they are looked up again. */
const SAME_NAME_CHECK_FROM = new Date("2026-12-22T20:00:00Z");

/**
 * The second daily job (kept apart because MusicBrainz must be called slowly):
 * 1. Release radar: ask MusicBrainz for followed artists' albums and EPs, 20 artists at a time, from
 *    30 days ago to 10 weeks ahead, once a week per artist.
 * 2. Reception: look up the reviews (Wikipedia ratings box) of releases out in the
 *    past three weeks, every two days, since reviews keep arriving.
 * 3. Covers and Deezer pages for the albums readers' issues show, looked up daily around release day until found.
 * Each step has its own share of the time (EXTRA_SHARES), so a slow one can't shut out the others.
 */
export async function runExtra(
  db: AnyDb,
  src: Sources = liveSources,
  now = new Date(),
  limits = DEFAULT_EXTRA_LIMITS,
  budgetMs = EXTRA_BUDGET_MS,
) {
  const report = { releaseArtists: 0, releases: 0, reviewed: 0, covers: 0, errors: [] as string[] };
  if (!src.releases) return report;
  // Stop starting new lookups before the platform kills the job, so it always finishes and logs its report.
  // Whatever is left over goes first the next night.
  const started = Date.now();
  const timeUp = (step: keyof typeof EXTRA_SHARES) => {
    if (Date.now() - started < budgetMs * EXTRA_SHARES[step]) return false;
    report.errors.push(`stopped at ${step}: out of time, the rest carries over to tomorrow`);
    return true;
  };
  const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
  const followed = db.selectDistinct({ key: readerArtists.artistKey }).from(readerArtists);
  const from = iso(now.getTime() - 30 * DAY);
  const to = iso(now.getTime() + 370 * DAY);

  /**
   * Several acts can share a name (GENA the duo and a Bulgarian beatmaker called Gena), and MusicBrainz is
   * searched by name. When releases turn up, keep only those by an act that MusicBrainz also credits with one
   * of the albums our readers actually play by this artist. With no played album to check against, keep them.
   */
  const sameAct = async (key: string, list: FoundRelease[]): Promise<{ list: FoundRelease[]; verified: boolean }> => {
    const ids = [...new Set(list.flatMap((r) => r.artistIds ?? []))];
    if (!ids.length || !src.albumIsBy) return { list, verified: false };
    const played = await db
      .select({ title: readerAlbums.title, plays: sql<number>`sum(${readerAlbums.plays})` })
      .from(readerAlbums)
      .where(eq(readerAlbums.artistKey, key))
      .groupBy(readerAlbums.title)
      .orderBy(sql`sum(${readerAlbums.plays}) desc`)
      .limit(3);
    if (!played.length) return { list, verified: false };
    const confirmed = new Set<string>();
    for (const id of ids.slice(0, 4)) {
      for (const p of played) {
        if (await src.albumIsBy(id, p.title)) {
          confirmed.add(id);
          break;
        }
      }
    }
    return { list: list.filter((r) => (r.artistIds ?? []).some((id) => confirmed.has(id))), verified: true };
  };

  const top = mostPlayed(db);
  const due = await db
    .select({ key: artists.key, name: artists.name })
    .from(artists)
    .leftJoin(top, eq(top.key, artists.key))
    .where(
      and(
        inArray(artists.key, followed),
        or(
          isNull(artists.releasesAt),
          lt(artists.releasesAt, new Date(now.getTime() - 6 * DAY)),
          // Recheck finds made before same-name acts were told apart.
          lt(artists.releasesAt, SAME_NAME_CHECK_FROM),
        ),
      ),
    )
    .orderBy(sql`${artists.releasesAt} asc nulls first`, byPlays)
    .limit(limits.releaseArtists);
  let streak = 0;
  for (let i = 0; i < due.length; i += RELEASE_BATCH) {
    if (timeUp("releases")) break;
    const batch = due.slice(i, i + RELEASE_BATCH);
    try {
      const all = await src.releases(batch.map((a) => a.name), from, to);
      for (const a of batch) {
        const found = await sameAct(a.key, all.filter((r) => r.artistKey === artistKey(a.name)));
        // Forget earlier finds that turned out to be another act with the same name.
        if (found.verified) {
          const keep = found.list.map((r) => r.id);
          await db
            .delete(releases)
            .where(
              and(
                eq(releases.artistKey, a.key),
                sql`${releases.date} between ${from} and ${to}`,
                ...(keep.length ? [sql`${releases.id} not in (${sql.join(keep.map((id) => sql`${id}`), sql`, `)})`] : []),
              ),
            );
        }
        for (const r of found.list) {
          await db
            .insert(releases)
            .values({ ...r, artistKey: a.key })
            .onConflictDoUpdate({ target: releases.id, set: { title: r.title, type: r.type, date: r.date } });
          report.releases++;
        }
        await db.update(artists).set({ releasesAt: now }).where(eq(artists.key, a.key));
        report.releaseArtists++;
      }
      streak = 0;
    } catch (e) {
      report.errors.push(`releases ${batch[0].name} and ${batch.length - 1} more: ${(e as Error).message}`);
      // MusicBrainz is refusing us: stop for today rather than hammer it (unchecked artists go first tomorrow).
      if (++streak >= 3) {
        report.errors.push("releases: stopped after 3 failures in a row");
        break;
      }
    }
  }

  const recent = await db
    .select({ id: releases.id, title: releases.title, artist: artists.name })
    .from(releases)
    .innerJoin(artists, eq(releases.artistKey, artists.key))
    .where(
      and(
        sql`${releases.date} between ${iso(now.getTime() - 21 * DAY)} and ${iso(now.getTime())}`,
        or(isNull(releases.reviewsAt), lt(releases.reviewsAt, new Date(now.getTime() - 2 * DAY))),
      ),
    )
    .orderBy(sql`${releases.reviewsAt} asc nulls first`)
    .limit(limits.reviewChecks);
  for (const r of recent) {
    if (timeUp("reviews")) break;
    try {
      const found = await src.acclaim(r.artist, r.title);
      await db
        .update(releases)
        .set({
          scores: savedScores(found),
          wikiUrl: found?.wikiUrl ?? null,
          reviewsAt: now,
        })
        .where(eq(releases.id, r.id));
      report.reviewed++;
    } catch (e) {
      report.errors.push(`reviews ${r.artist} – ${r.title}: ${(e as Error).message}`);
    }
  }

  await db.delete(releases).where(lt(releases.date, iso(now.getTime() - 60 * DAY)));

  // Covers and real Deezer pages for the albums readers' issues show.
  if (src.cover) {
    const wanted = new Map<string, { artist: string; title: string }>();
    for (const r of await db.select({ token: readers.token }).from(readers).where(isNotNull(readers.confirmedAt))) {
      const issue = await loadIssue(db, r.token, now).catch((e) => void report.errors.push(`shown albums: ${(e as Error).message}`));
      if (issue) for (const a of shownAlbums(issue)) wanted.set(coverKey(a.artist, a.title), a);
    }
    const keys = [...wanted.keys()];
    const known = keys.length ? await db.select().from(covers).where(inArray(covers.key, keys)) : [];
    // Upcoming albums, and those out in the past 30 days: Deezer often adds these late.
    const newReleases = new Map(
      (
        await db
          .select({ id: releases.id, title: releases.title, artist: artists.name })
          .from(releases)
          .innerJoin(artists, eq(releases.artistKey, artists.key))
          .where(sql`${releases.date} >= ${from}`)
      ).map((r) => [coverKey(r.artist, r.title), r.id]),
    );
    const before = new Map(known.map((c) => [c.key, c]));
    // New releases are looked up daily until they have both a cover and their own Deezer page.
    // For the rest, found covers are kept and misses are retried after a week.
    const fresh = new Set(
      known
        .filter((c) => {
          if (newReleases.has(c.key)) return (c.coverUrl && c.deezerUrl?.includes("/album/")) || c.checkedAt > new Date(now.getTime() - DAY / 2);
          return c.coverUrl || (c.checkedAt > new Date(now.getTime() - 7 * DAY) && c.checkedAt > WIDER_COVER_SEARCH_FROM);
        })
        .map((c) => c.key),
    );
    // Never looked up first, then the longest ago, so daily retries can't crowd out other albums.
    const lastChecked = (k: string) => before.get(k)?.checkedAt.getTime() ?? 0;
    const toCheck = keys.filter((k) => !fresh.has(k)).sort((x, y) => lastChecked(x) - lastChecked(y));
    for (const key of toCheck.slice(0, limits.covers)) {
      const a = wanted.get(key)!;
      if (timeUp("covers")) break;
      try {
        const { coverUrl, deezerUrl } = await src.cover(a.artist, a.title);
        const found = { coverUrl: coverUrl ?? before.get(key)?.coverUrl ?? null, deezerUrl };
        const releaseId = newReleases.get(key);
        if (!found.coverUrl && releaseId && src.releaseCover) {
          // A failure here must not lose the Deezer page.
          found.coverUrl = await src.releaseCover(releaseId).catch((e) => {
            report.errors.push(`release cover ${a.artist} – ${a.title}: ${(e as Error).message}`);
            return null;
          });
        }
        await db
          .insert(covers)
          .values({ key, ...found, checkedAt: now })
          .onConflictDoUpdate({ target: covers.key, set: { ...found, checkedAt: now } });
        report.covers++;
      } catch (e) {
        report.errors.push(`cover ${a.artist} – ${a.title}: ${(e as Error).message}`);
      }
    }
  }
  return report;
}
