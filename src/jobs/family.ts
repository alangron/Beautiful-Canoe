import { desc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { FamilyCandidate } from "@/lib/family";
import { savedScores } from "@/lib/acclaim";
import { albumKey, type ArtistInfo } from "@/lib/lastfm";
import { OutOfTime } from "@/lib/musicbrainz";
import { type AnyDb, liveSources, type Sources } from "./weekly";

const { readerArtists, readerAlbums, artistFamilies, artists, albums } = schema;
const DAY = 86_400_000;

/** The job may run for 300 s (route maxDuration); an artist not finished by then is left for the next night. */
export const FAMILY_BUDGET_MS = 270_000;
/** Band memberships rarely change, so each artist is looked up again after this many days. */
const REFRESH_DAYS = 180;
/** Links saved before they were limited to people who shaped the band, looked up again (until then the family tree job checks them). */
const BEFORE_CORE_RULE = sql`(jsonb_array_length(${artistFamilies.links}) > 0 and ${artistFamilies.links}->0->'people'->0->>'core' is null)`;
/** Albums tried when working out which artist of that name readers play. */
const ALBUMS_TRIED = 3;

/**
 * The family job, run nightly: who else the people in each followed artist make music with, from MusicBrainz.
 * Every reader's most-played artists go first, a dozen or so a run as MusicBrainz is slow, and results are kept for months.
 * The family tree job picks each reader's "Family tree" acts from them.
 */
export async function runFamily(db: AnyDb, src: Sources = liveSources, now = new Date(), budgetMs = FAMILY_BUDGET_MS) {
  const report = { checked: 0, unidentified: 0, links: 0, left: 0, errors: [] as string[] };
  if (!src.family) return report;
  const started = Date.now();
  // Each artist's place in its readers' own lists, so one heavy listener's artists don't come before everyone else's.
  const ranked = db
    .select({ artistKey: readerArtists.artistKey, place: sql<number>`row_number() over (partition by ${readerArtists.readerId} order by ${readerArtists.weight} desc)`.as("place") })
    .from(readerArtists)
    .as("ranked");
  const due = await db
    .select({ key: artists.key, name: artists.name })
    .from(artists)
    .innerJoin(ranked, eq(ranked.artistKey, artists.key))
    .leftJoin(artistFamilies, eq(artistFamilies.artistKey, artists.key))
    .where(or(isNull(artistFamilies.checkedAt), BEFORE_CORE_RULE, lt(artistFamilies.checkedAt, new Date(now.getTime() - REFRESH_DAYS * DAY))))
    .groupBy(artists.key, artists.name, artistFamilies.artistKey)
    .orderBy(sql`case when ${BEFORE_CORE_RULE} then null else ${artistFamilies.checkedAt} end asc nulls first`, sql`min(${ranked.place})`);
  report.left = due.length;
  let streak = 0;
  for (const a of due) {
    if (Date.now() - started >= budgetMs) break;
    try {
      const played = await db
        .select({ title: readerAlbums.title })
        .from(readerAlbums)
        .where(eq(readerAlbums.artistKey, a.key))
        .groupBy(readerAlbums.title)
        .orderBy(desc(sql`sum(${readerAlbums.plays})`))
        .limit(ALBUMS_TRIED);
      const titles = played.map((p) => p.title.replace(/\s*[([][^)\]]*[)\]]\s*$/, "").trim()).filter(Boolean);
      const found = titles.length ? await src.family(a.name, [...new Set(titles)], started + budgetMs) : null;
      const row = { mbid: found?.mbid ?? null, links: found?.links ?? [], checkedAt: now };
      await db.insert(artistFamilies).values({ artistKey: a.key, ...row }).onConflictDoUpdate({ target: artistFamilies.artistKey, set: row });
      report.checked++;
      report.left--;
      report.links += row.links.length;
      if (!found) report.unidentified++;
      streak = 0;
    } catch (e) {
      if (e instanceof OutOfTime) break;
      report.errors.push(`family ${a.name}: ${(e as Error).message}`);
      // MusicBrainz is refusing us: stop for tonight rather than hammer it.
      if (++streak >= 3) {
        report.errors.push("stopped after 3 failures in a row");
        break;
      }
    }
  }
  return report;
}

/** Acts whose albums' reviews are looked up per reader per run, and how many of each act's most played albums. */
const REVIEW_ACTS = 15;
const REVIEW_ALBUMS = 5;
/** Acts with fewer Last.fm listeners than this rarely have a reviewed album, so they aren't looked up. */
const REVIEW_MIN_LISTENERS = 2000;

/**
 * Looks up reviews (Wikipedia) of albums by linked acts nobody follows: the daily job only covers followed artists, so
 * most side projects would otherwise never count as acclaimed. Best candidates first, each act once, kept in `albums`.
 * Returns how many acts were looked up.
 */
export async function reviewFamily(
  db: AnyDb,
  src: Sources,
  candidates: FamilyCandidate[],
  opts: { reviewed: Set<string>; info: (name: string) => Promise<ArtistInfo | null>; stop: () => boolean; errors: string[]; now: Date },
): Promise<number> {
  if (!candidates.length) return 0;
  const known = await db
    .selectDistinct({ key: albums.artistKey })
    .from(albums)
    .where(inArray(albums.artistKey, candidates.map((c) => c.link.key)));
  const skip = new Set([...opts.reviewed, ...known.map((k) => k.key)]);
  let done = 0;
  let streak = 0;
  for (const { link } of candidates) {
    if (done >= REVIEW_ACTS || opts.stop()) break;
    if (skip.has(link.key)) continue;
    skip.add(link.key);
    try {
      const info = await opts.info(link.name);
      if (!info || info.plays !== 0 || info.listeners < REVIEW_MIN_LISTENERS) continue;
      const rows = new Map<string, typeof albums.$inferInsert>();
      for (const title of (await src.artistAlbums(link.name)).slice(0, REVIEW_ALBUMS)) {
        const key = albumKey(link.name, title);
        if (rows.has(key)) continue;
        const found = await src.acclaim(link.name, title);
        rows.set(key, {
          key,
          artistKey: link.key,
          title,
          year: found?.year ?? null,
          studio: found?.studio ?? null,
          acclaimed: found?.acclaimed ?? false,
          scores: savedScores(found),
          wikiUrl: found?.wikiUrl ?? null,
          checkedAt: opts.now,
        });
      }
      // Only saved once every album has been checked, so an act cut short is looked up again.
      if (rows.size) await db.insert(albums).values([...rows.values()]).onConflictDoNothing();
      done++;
      streak = 0;
    } catch (e) {
      opts.errors.push(`family reviews ${link.name}: ${(e as Error).message}`);
      if (++streak >= 3) break; // being refused: leave the rest for tomorrow
    }
  }
  return done;
}
