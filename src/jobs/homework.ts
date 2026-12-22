import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { coverKey } from "@/lib/issue";
import { albumKey } from "@/lib/lastfm";
import { billedEvents, HOMEWORK_FESTIVAL_DAYS } from "@/lib/homework";
import { type AnyDb, liveSources, type Sources } from "./weekly";

const { readerGigs, gigs, artists, albums, covers } = schema;
const DAY = 86_400_000;
/** Reviews are looked up for this many of an act's albums. */
const REVIEWED_ALBUMS = 3;
/** The job may run for 300 s (route maxDuration); leave room to log its report. */
export const HOMEWORK_BUDGET_MS = 240_000;

/**
 * The homework job, run daily before the covers job: for every act on a bill a reader is going to soon, finds
 * albums to start with (Last.fm and Deezer), their covers, tags and reviews. Shared by all readers and refreshed
 * monthly. Works a week further ahead than the issue shows, soonest gigs first and festivals last, so a big
 * festival can take a few nights without holding up anyone's gig.
 */
export async function runHomework(db: AnyDb, src: Sources = liveSources, now = new Date(), budgetMs = HOMEWORK_BUDGET_MS) {
  const report = { events: 0, acts: 0, lookedUp: 0, found: 0, reviewed: 0, errors: [] as string[] };
  if (!src.starters) return report;
  const started = Date.now();
  const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

  const going = await db
    .selectDistinctOn([gigs.id], { gig: gigs })
    .from(readerGigs)
    .innerJoin(gigs, eq(readerGigs.gigId, gigs.id))
    .where(sql`${gigs.date} between ${iso(now.getTime())} and ${iso(now.getTime() + (HOMEWORK_FESTIVAL_DAYS + 7) * DAY)}`);
  if (!going.length) return report;
  const headliners = await db.select({ key: artists.key, name: artists.name }).from(artists).where(inArray(artists.key, going.map((g) => g.gig.artistKey)));
  const names = new Map(headliners.map((a) => [a.key, a.name]));
  const events = billedEvents(going.map((g) => g.gig), (key) => names.get(key) ?? key).sort((a, b) => Number(a.festival) - Number(b.festival));
  report.events = events.length;

  const acts = new Map(events.flatMap((e) => e.acts.map((a) => [a.key, a.name] as const)));
  report.acts = acts.size;
  await db.insert(artists).values([...acts].map(([key, name]) => ({ key, name }))).onConflictDoNothing();
  const rows = new Map((await db.select().from(artists).where(inArray(artists.key, [...acts.keys()]))).map((a) => [a.key, a]));

  for (const key of acts.keys()) {
    const a = rows.get(key);
    if (!a || (a.startersAt && a.startersAt.getTime() > now.getTime() - 30 * DAY)) continue;
    if (Date.now() - started >= budgetMs) {
      report.errors.push("stopped: out of time, the rest carries over to tomorrow");
      break;
    }
    try {
      const found = await src.starters(a.name);
      if (!a.tagsAt) {
        // Used to match festival acts to the reader's genres, and for the kids' music filter.
        const tags = await src.tags(a.name).catch(() => null);
        if (tags) await db.update(artists).set({ tags, tagsAt: now }).where(eq(artists.key, key));
      }
      if (found.length) {
        await db
          .insert(covers)
          .values([...new Map(found.map((s) => [coverKey(a.name, s.title), s])).entries()].map(([k, s]) => ({ key: k, coverUrl: s.coverUrl, deezerUrl: s.deezerUrl, checkedAt: now })))
          .onConflictDoNothing();
        const known = new Map(found.map((s) => [albumKey(a.name, s.title), s.title]));
        await db.insert(albums).values([...known].map(([k, title]) => ({ key: k, artistKey: key, title }))).onConflictDoNothing();
        const newest = [...found].sort((x, y) => (y.date ?? "").localeCompare(x.date ?? ""))[0];
        const wanted = [...new Set([newest, ...found].map((s) => albumKey(a.name, s.title)))].slice(0, REVIEWED_ALBUMS);
        const unchecked = await db.select({ key: albums.key, title: albums.title }).from(albums).where(and(inArray(albums.key, wanted), isNull(albums.checkedAt)));
        for (const al of unchecked) {
          // A failed review lookup only costs the scores; the album can still be suggested.
          try {
            const r = await src.acclaim(a.name, al.title);
            const scores = (r?.scores ?? []).map(({ source, text, url }) => ({ source, text, url }));
            await db
              .update(albums)
              .set({ year: r?.year ?? null, studio: r?.studio ?? null, acclaimed: r?.acclaimed ?? false, scores, wikiUrl: r?.wikiUrl ?? null, checkedAt: now })
              .where(eq(albums.key, al.key));
            report.reviewed++;
          } catch (e) {
            report.errors.push(`reviews ${a.name} – ${al.title}: ${(e as Error).message}`);
          }
        }
        report.found++;
      }
      await db.update(artists).set({ starters: found.map(({ title, date }) => ({ title, date })), startersAt: now }).where(eq(artists.key, key));
      report.lookedUp++;
    } catch (e) {
      report.errors.push(`homework ${a.name}: ${(e as Error).message}`);
    }
  }
  return report;
}
