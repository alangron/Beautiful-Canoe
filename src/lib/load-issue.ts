import { and, eq, gte, inArray } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { AnyDb } from "@/jobs/weekly";
import { buildIssue, type Issue } from "./issue";
import { affiliateRules } from "./tickets";

const { readers, readerArtists, readerAlbums, albums, artists, articles, gigs } = schema;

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
  const [artistRows, articleRows, gigRows, readerAlbumRows, albumRows] = await Promise.all([
    db.select().from(artists).where(inArray(artists.key, keys)),
    db
      .select()
      .from(articles)
      // Recent headlines are few (only ones naming a followed artist are stored); buildIssue picks this reader's.
      .where(gte(articles.publishedAt, new Date(now.getTime() - 14 * 86_400_000))),
    db.select().from(gigs).where(inArray(gigs.artistKey, keys)),
    db.select().from(readerAlbums).where(eq(readerAlbums.readerId, reader.id)),
    db.select().from(albums).where(and(inArray(albums.artistKey, keys), eq(albums.acclaimed, true))),
  ]);
  return buildIssue({
    reader,
    readerArtists: ra,
    artists: artistRows,
    articles: articleRows,
    gigs: gigRows,
    readerAlbums: readerAlbumRows,
    albums: albumRows,
    rules: affiliateRules(),
    now,
  });
}
