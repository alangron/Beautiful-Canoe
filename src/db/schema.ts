import {
  boolean,
  index,
  doublePrecision,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
} from "drizzle-orm/pg-core";
import type { FamilyLink, Relative } from "@/lib/family";

/** A person who signed up. `token` is the secret in their issue URL. */
export const readers = pgTable("readers", {
  id: uuid("id").primaryKey().defaultRandom(),
  email: text("email").notNull().unique(),
  lastfmUser: text("lastfm_user").notNull(),
  homeCity: text("home_city").notNull(),
  city2: text("city2"),
  city3: text("city3"),
  hideKids: boolean("hide_kids").notNull().default(true),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  artistsImportedAt: timestamp("artists_imported_at", { withTimezone: true }),
  /** Gets the issue by email every Saturday. Off after unsubscribing. */
  weeklyEmail: boolean("weekly_email").notNull().default(true),
  lastEmailedAt: timestamp("last_emailed_at", { withTimezone: true }),
  /** When they pressed Confirm in the confirmation email. Until then nothing else is sent and no job does work for them. */
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  /** Confirmation emails sent so far, capped so the form can't be used to pester someone. */
  confirmEmails: integer("confirm_emails").notNull().default(0),
});

/** A reader's merged Last.fm top artists, with a weight (higher = listens more). */
export const readerArtists = pgTable(
  "reader_artists",
  {
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    artistKey: text("artist_key").notNull(),
    weight: doublePrecision("weight").notNull(),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.artistKey] })],
);

/** A reader's all-time plays per album (editions merged under one album key). */
export const readerAlbums = pgTable(
  "reader_albums",
  {
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    albumKey: text("album_key").notNull(),
    artistKey: text("artist_key").notNull(),
    title: text("title").notNull(),
    plays: integer("plays").notNull(),
    /** Plays in the last 12 months, for "Loved, lately untouched". */
    recentPlays: integer("recent_plays").notNull().default(0),
    /** The artist's name as Last.fm spells it (older albums may be by artists outside the top list). */
    artistName: text("artist_name"),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.albumKey] })],
);

/** The "New to you" artist chosen for a reader each week. Kept, so nobody is recommended twice. */
export const readerDiscoveries = pgTable(
  "reader_discoveries",
  {
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    /** The issue's Saturday, YYYY-MM-DD. */
    week: text("week").notNull(),
    artistKey: text("artist_key").notNull(),
    artist: text("artist").notNull(),
    /** The reader's own artists that led to this one, strongest first. */
    because: jsonb("because").$type<string[]>().notNull(),
    /** The reader's all-time plays of the artist when picked: always 0 now, early picks allowed a few. */
    plays: integer("plays").notNull(),
    /** The acclaimed album to start with. */
    album: jsonb("album")
      .$type<{ title: string; year: number | null; scores: { source: string; text: string; url: string | null }[]; wikiUrl: string | null }>()
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.week] })],
);

/** Acts sharing a person with an artist (side projects, other bands, solo work), from MusicBrainz. Shared by every reader. */
export const artistFamilies = pgTable("artist_families", {
  artistKey: text("artist_key").primaryKey(),
  /** Null when the artist couldn't be identified for certain. */
  mbid: text("mbid"),
  links: jsonb("links").$type<FamilyLink[]>().notNull().default([]),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
});

/** The "Family tree" acts chosen for a reader each week. Kept, so nobody is recommended twice. */
export const readerFamilyPicks = pgTable(
  "reader_family_picks",
  {
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    /** The issue's Saturday, YYYY-MM-DD. */
    week: text("week").notNull(),
    artistKey: text("artist_key").notNull(),
    /** Order in the issue, from 0. */
    position: integer("position").notNull(),
    artist: text("artist").notNull(),
    mbid: text("mbid").notNull(),
    /** The reader's own artist it is linked to, and the people they share. */
    fromArtist: text("from_artist").notNull(),
    people: jsonb("people").$type<Relative[]>().notNull(),
    /** The acclaimed album to start with. */
    album: jsonb("album")
      .$type<{ title: string; year: number | null; scores: { source: string; text: string; url: string | null }[]; wikiUrl: string | null }>()
      .notNull(),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.week, t.artistKey] })],
);

/** Gigs a reader has said they're going to ("I'm going"), keyed by the gig id. */
export const readerGigs = pgTable(
  "reader_gigs",
  {
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    gigId: text("gig_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.gigId] })],
);

/**
 * Readers who let others read their edition. `shareId` is the secret in the read-only /edition/<shareId> link: it is
 * never their token, which also opens their settings. No row = not shared. Deleting the row ends the link and every
 * bookmark of it.
 */
export const readerShares = pgTable("reader_shares", {
  readerId: uuid("reader_id")
    .primaryKey()
    .references(() => readers.id, { onDelete: "cascade" }),
  shareId: text("share_id").notNull().unique(),
  /** The name others see, chosen by the reader. */
  name: text("name").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Other readers' shared editions a reader has bookmarked. */
export const readerBookmarks = pgTable(
  "reader_bookmarks",
  {
    readerId: uuid("reader_id")
      .notNull()
      .references(() => readers.id, { onDelete: "cascade" }),
    sharedReaderId: uuid("shared_reader_id")
      .notNull()
      .references(() => readerShares.readerId, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.readerId, t.sharedReaderId] }), index("reader_bookmarks_shared_idx").on(t.sharedReaderId)],
);

/** Shared album record: an artist's main albums and their critical acclaim, looked up once for everyone. */
export const albums = pgTable(
  "albums",
  {
    key: text("key").primaryKey(), // albumKey(artist, title)
    artistKey: text("artist_key").notNull(),
    title: text("title").notNull(),
    year: integer("year"),
    studio: boolean("studio"),
    acclaimed: boolean("acclaimed"),
    scores: jsonb("scores").$type<{ source: string; text: string; url: string | null }[]>().notNull().default([]),
    wikiUrl: text("wiki_url"),
    checkedAt: timestamp("checked_at", { withTimezone: true }),
  },
  (t) => [index("albums_artist_idx").on(t.artistKey)],
);

/** Shared artist record: one row per artist across all readers. */
export const artists = pgTable("artists", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  tagsAt: timestamp("tags_at", { withTimezone: true }),
  gigsAt: timestamp("gigs_at", { withTimezone: true }),
  /** First time gigs were looked up; gigs seen on that first look are not "just announced". */
  gigsFirstAt: timestamp("gigs_first_at", { withTimezone: true }),
  albumsAt: timestamp("albums_at", { withTimezone: true }),
  /** When MusicBrainz was last asked for this artist's recent and upcoming releases. */
  releasesAt: timestamp("releases_at", { withTimezone: true }),
  /** Last.fm's similar artists, for "If you like X" gig picks and "New to you": keys and names with a 0–1 match. */
  similar: jsonb("similar").$type<{ key: string; name?: string; match: number }[]>().notNull().default([]),
  similarAt: timestamp("similar_at", { withTimezone: true }),
  /** Albums to start with, most played on Last.fm first, for "Do your homework". Only looked up for acts on a bill a reader is going to. */
  starters: jsonb("starters").$type<{ title: string; date: string | null }[]>().notNull().default([]),
  startersAt: timestamp("starters_at", { withTimezone: true }),
});

/** An album or EP out recently or due soon (MusicBrainz release group), with its early reviews. */
export const releases = pgTable(
  "releases",
  {
    id: text("id").primaryKey(), // MusicBrainz release-group id
    artistKey: text("artist_key").notNull(),
    title: text("title").notNull(),
    type: text("type").notNull(), // Album | EP
    date: text("date").notNull(), // YYYY-MM-DD
    scores: jsonb("scores").$type<{ source: string; text: string; url: string | null }[]>().notNull().default([]),
    wikiUrl: text("wiki_url"),
    reviewsAt: timestamp("reviews_at", { withTimezone: true }),
  },
  (t) => [index("releases_artist_idx").on(t.artistKey), index("releases_date_idx").on(t.date)],
);

/** A headline from an outlet's RSS feed that mentions at least one known artist. */
export const articles = pgTable(
  "articles",
  {
    url: text("url").primaryKey(),
    title: text("title").notNull(),
    source: text("source").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
    artistKeys: jsonb("artist_keys").$type<string[]>().notNull(),
    /** "news" from outlets' feeds, or "video" from session and review channels. */
    kind: text("kind").notNull().default("news"),
    /** The outlet's own standfirst or description from its feed, plain text, trimmed. */
    summary: text("summary"),
    /** A picture the outlet's feed gives for the story (media:content, enclosure or the first image). */
    imageUrl: text("image_url"),
  },
  (t) => [index("articles_published_idx").on(t.publishedAt)],
);

/** A gig by a known artist, from any gig source. */
export const gigs = pgTable(
  "gigs",
  {
  id: text("id").primaryKey(), // `${artistKey}|${date}|${cityKey}` so sources dedupe
  artistKey: text("artist_key").notNull(),
  date: text("date").notNull(), // YYYY-MM-DD, local to the venue
  venue: text("venue").notNull(),
  city: text("city").notNull(),
  country: text("country").notNull(),
  lat: doublePrecision("lat"),
  lon: doublePrecision("lon"),
  lineup: jsonb("lineup").$type<string[]>().notNull().default([]),
  /** The event's own name, e.g. a festival's. */
  eventName: text("event_name"),
  ticketUrl: text("ticket_url"),
  soldOut: boolean("sold_out").notNull().default(false),
  source: text("source").notNull(),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  checks: integer("checks").notNull().default(1),
  },
  (t) => [index("gigs_artist_idx").on(t.artistKey)],
);

/** What each scheduled job did last time, for /api/health. */
export const jobRuns = pgTable("job_runs", {
  job: text("job").primaryKey(),
  ranAt: timestamp("ran_at", { withTimezone: true }).notNull(),
  report: jsonb("report").$type<Record<string, unknown>>().notNull(),
});

/** Album reviews and editors' picks from music sites' feeds, read nightly and backfilled from their archives. */
export const reviews = pgTable(
  "reviews",
  {
    url: text("url").primaryKey(),
    outlet: text("outlet").notNull(),
    artistKey: text("artist_key").notNull(),
    artist: text("artist").notNull(),
    album: text("album").notNull(),
    /** A pick label such as "Album of the Week", or null for an ordinary review. */
    pick: text("pick"),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("reviews_artist_idx").on(t.artistKey)],
);

/** How far back each review source's archive has been read. */
export const reviewBackfill = pgTable("review_backfill", {
  source: text("source").primaryKey(),
  nextPage: integer("next_page").notNull().default(2),
  done: boolean("done").notNull().default(false),
  oldest: timestamp("oldest", { withTimezone: true }),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** An album's cover and real Deezer page, looked up once (key: coverKey(artist, title)). Null url = not on Deezer. */
export const covers = pgTable("covers", {
  key: text("key").primaryKey(),
  coverUrl: text("cover_url"),
  deezerUrl: text("deezer_url"),
  checkedAt: timestamp("checked_at", { withTimezone: true }).notNull(),
  /** The album's Spotify page and when it was last looked for, both set by the Spotify job. */
  spotifyUrl: text("spotify_url"),
  spotifyCheckedAt: timestamp("spotify_checked_at", { withTimezone: true }),
});

/** When a weekly city-wide gig source (JamBase) last searched a city, to stay inside its monthly call limit. */
export const citySearches = pgTable(
  "city_searches",
  {
    source: text("source").notNull(),
    cityKey: text("city_key").notNull(),
    searchedAt: timestamp("searched_at", { withTimezone: true }).notNull(),
  },
  (t) => [primaryKey({ columns: [t.source, t.cityKey] })],
);
