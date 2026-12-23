import { desc, eq, isNull, lt, or, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { OutOfTime } from "@/lib/musicbrainz";
import { type AnyDb, liveSources, type Sources } from "./weekly";

const { readerArtists, readerAlbums, artistFamilies, artists } = schema;
const DAY = 86_400_000;

/** The job may run for 300 s (route maxDuration); an artist not finished by then is left for the next night. */
export const FAMILY_BUDGET_MS = 270_000;
/** Band memberships rarely change, so each artist is looked up again after this many days. */
const REFRESH_DAYS = 180;
/** Links saved before they were limited to people who shaped the band, looked up again (until then the discover job checks them). */
const BEFORE_CORE_RULE = sql`(jsonb_array_length(${artistFamilies.links}) > 0 and ${artistFamilies.links}->0->'people'->0->>'core' is null)`;
/** Albums tried when working out which artist of that name readers play. */
const ALBUMS_TRIED = 3;

/**
 * The family job, run nightly: who else the people in each followed artist make music with, from MusicBrainz.
 * The most-played artists go first, a dozen or so a night as MusicBrainz is slow, and results are kept for months.
 * The discover job picks each reader's "Family tree" acts from them.
 */
export async function runFamily(db: AnyDb, src: Sources = liveSources, now = new Date(), budgetMs = FAMILY_BUDGET_MS) {
  const report = { checked: 0, unidentified: 0, links: 0, left: 0, errors: [] as string[] };
  if (!src.family) return report;
  const started = Date.now();
  const due = await db
    .select({ key: artists.key, name: artists.name })
    .from(artists)
    .innerJoin(readerArtists, eq(readerArtists.artistKey, artists.key))
    .leftJoin(artistFamilies, eq(artistFamilies.artistKey, artists.key))
    .where(or(isNull(artistFamilies.checkedAt), BEFORE_CORE_RULE, lt(artistFamilies.checkedAt, new Date(now.getTime() - REFRESH_DAYS * DAY))))
    .groupBy(artists.key, artists.name, artistFamilies.artistKey)
    .orderBy(sql`case when ${BEFORE_CORE_RULE} then null else ${artistFamilies.checkedAt} end asc nulls first`, desc(sql`max(${readerArtists.weight})`));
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
