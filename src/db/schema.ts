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

/** Shared artist record: one row per artist across all readers. */
export const artists = pgTable("artists", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  tagsAt: timestamp("tags_at", { withTimezone: true }),
  gigsAt: timestamp("gigs_at", { withTimezone: true }),
  /** First time gigs were looked up; gigs seen on that first look are not "just announced". */
  gigsFirstAt: timestamp("gigs_first_at", { withTimezone: true }),
});

/** A headline from an outlet's RSS feed that mentions at least one known artist. */
export const articles = pgTable(
  "articles",
  {
    url: text("url").primaryKey(),
    title: text("title").notNull(),
    source: text("source").notNull(),
    publishedAt: timestamp("published_at", { withTimezone: true }).notNull(),
    artistKeys: jsonb("artist_keys").$type<string[]>().notNull(),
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
  ticketUrl: text("ticket_url"),
  soldOut: boolean("sold_out").notNull().default(false),
  source: text("source").notNull(),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  checks: integer("checks").notNull().default(1),
  },
  (t) => [index("gigs_artist_idx").on(t.artistKey)],
);
