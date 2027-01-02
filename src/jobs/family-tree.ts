import { and, eq, inArray, isNotNull, ne, not, or, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { chooseFamily, FAMILY_PER_ISSUE, rankFamily } from "@/lib/family";
import { isKidsOrXmas } from "@/lib/genre";
import { issueSaturday } from "@/lib/issue";
import type { ArtistInfo } from "@/lib/lastfm";
import { acclaimedAlbums } from "@/lib/load-issue";
import { artistKey } from "@/lib/text";
import { reviewFamily } from "./family";
import { finishPick } from "./finish-pick";
import { type AnyDb, liveSources, type Sources } from "./weekly";

const { readers, readerArtists, readerAlbums, readerDiscoveries, readerFamilyPicks, artistFamilies, artists } = schema;
const DAY = 86_400_000;

/** The job may run for 300 s (route maxDuration); leave room to finish the last pick and log the report. */
export const FAMILY_TREE_BUDGET_MS = 230_000;
/** The least time a reader gets before the job moves on. Readers it doesn't reach wait for the next run. */
const MIN_SHARE_MS = 40_000;
/** The Saturday emails have gone out by this hour (UTC). */
const EMAILS_SENT_HOUR = 11;

/**
 * The family tree job: picks a few acts a week for each reader, sharing a person with their artists, from the links
 * the family job saved. MusicBrainz and Wikipedia are too slow to do this for everyone on a Saturday morning, so the
 * coming Saturday's picks are made over the week before, several runs a day, until every reader has a full set.
 * This week's issue comes first for readers whose first issue is due, and on Saturday until the emails have gone.
 */
export async function runFamilyTree(db: AnyDb, src: Sources = liveSources, now = new Date(), budgetMs = FAMILY_TREE_BUDGET_MS) {
  // `short` counts readers still without a full set for this week's issue and the next one.
  const report = { picked: 0, reviewed: 0, ruledOut: 0, short: {} as Record<string, number>, errors: [] as string[] };
  const { artistInfo, albumIsBy, bandCore } = src;
  if (!artistInfo || !albumIsBy || !bandCore) return report;
  const started = Date.now();
  const elapsed = () => Date.now() - started;

  const saturday = issueSaturday(now);
  const isoDay = (d: Date) => d.toISOString().slice(0, 10);
  const week = isoDay(saturday);
  const nextWeek = isoDay(new Date(saturday.getTime() + 7 * DAY));
  const sendingToday = now.getUTCDay() === 6 && now.getUTCHours() < EMAILS_SENT_HOUR;

  // Something picked ahead that the reader has since played is no longer new to them.
  await db.delete(readerFamilyPicks).where(
    and(
      eq(readerFamilyPicks.week, nextWeek),
      sql`exists (select 1 from ${readerAlbums} where ${readerAlbums.readerId} = ${readerFamilyPicks.readerId} and ${readerAlbums.artistKey} = ${readerFamilyPicks.artistKey})`,
    ),
  );

  // Picks from before links were limited to people who shaped the band are replaced once there are new ones.
  const coreOnly = sql<boolean>`(${readerFamilyPicks.people}->0->>'core' is not null)`;
  const everyone = await db
    .select({ id: readers.id, user: readers.lastfmUser, hideKids: readers.hideKids, confirmedAt: readers.confirmedAt })
    .from(readers)
    .where(isNotNull(readers.confirmedAt));
  const counts = async () =>
    new Map(
      (
        await db
          .select({ id: readerFamilyPicks.readerId, week: readerFamilyPicks.week, n: sql<number>`count(*)::int` })
          .from(readerFamilyPicks)
          .where(and(inArray(readerFamilyPicks.week, [week, nextWeek]), coreOnly))
          .groupBy(readerFamilyPicks.readerId, readerFamilyPicks.week)
      ).map((c) => [`${c.id} ${c.week}`, c.n]),
    );
  const sofar = await counts();
  const turns = everyone
    .flatMap((reader) =>
      [week, nextWeek].map((w) => {
        const n = sofar.get(`${reader.id} ${w}`) ?? 0;
        const isNew = now.getTime() - reader.confirmedAt!.getTime() < 2 * DAY;
        const urgent = sendingToday || isNew ? w === week : w === nextWeek;
        // Fewest picks first, with some chance in it: a reader with nothing to find can't hold up the rest every time.
        return { reader, week: w, n, order: (urgent ? 0 : 10) + n + Math.random() * 2 };
      }),
    )
    .filter((t) => t.n < FAMILY_PER_ISSUE)
    .sort((a, b) => a.order - b.order);

  // One failed lookup only costs that act its turn. Three in a row and MusicBrainz is down: leave it for the next run.
  let failures = 0;
  let unsure = false;
  const patiently = async <T>(look: () => Promise<T>, otherwise: T): Promise<T> => {
    try {
      const found = await look();
      failures = 0;
      return found;
    } catch (e) {
      unsure = true;
      failures++;
      report.errors.push(`family tree lookup: ${(e as Error).message}`);
      return otherwise;
    }
  };
  const down = () => failures >= 3;
  const cores = new Map<string, Set<string>>();

  for (const [turn, { reader: r, week: forWeek }] of turns.entries()) {
    const from = elapsed();
    if (from >= budgetMs) break;
    if (down()) {
      report.errors.push("stopped after 3 failures in a row");
      break;
    }
    const until = Math.min(budgetMs, from + Math.max(MIN_SHARE_MS, (budgetMs - from) / (turns.length - turn)));
    try {
      const mine = await db.select().from(readerArtists).where(eq(readerArtists.readerId, r.id));
      if (!mine.length) continue;
      const rows = await db
        .select({ key: artists.key, name: artists.name, tags: artists.tags, mbid: artistFamilies.mbid, links: artistFamilies.links })
        .from(artistFamilies)
        .innerJoin(artists, eq(artists.key, artistFamilies.artistKey))
        .where(inArray(artistFamilies.artistKey, mine.map((m) => m.artistKey)));
      const byKey = new Map(rows.map((a) => [a.key, a]));
      const played = await db.selectDistinct({ key: readerAlbums.artistKey }).from(readerAlbums).where(eq(readerAlbums.readerId, r.id));
      const discovered = await db.select({ key: readerDiscoveries.artistKey }).from(readerDiscoveries).where(eq(readerDiscoveries.readerId, r.id));
      const past = await db
        .select({ key: readerFamilyPicks.artistKey, from: readerFamilyPicks.fromArtist, week: readerFamilyPicks.week, position: readerFamilyPicks.position })
        .from(readerFamilyPicks)
        .where(and(eq(readerFamilyPicks.readerId, r.id), or(ne(readerFamilyPicks.week, forWeek), coreOnly)));
      const candidates = rankFamily({
        top: mine.flatMap((m) => {
          const a = byKey.get(m.artistKey);
          return a && !(r.hideKids && isKidsOrXmas(a.name, a.tags)) ? [{ name: a.name, mbid: a.mbid, weight: m.weight, links: a.links }] : [];
        }),
        exclude: new Set([...mine.map((m) => m.artistKey), ...[...played, ...discovered, ...past].map((p) => p.key)]),
        used: past.map((p) => p.from),
      });
      const keys = candidates.map((c) => c.link.key);
      const asked = new Map<string, ArtistInfo | null>();
      const info = async (name: string) => {
        if (!asked.has(name)) asked.set(name, await artistInfo(name, r.user));
        return asked.get(name) ?? null;
      };

      let have = past.filter((p) => p.week === forWeek);
      const gone = new Set<string>();
      const choose = async () => {
        const left = candidates.filter((c) => !gone.has(c.link.key));
        const picks = await chooseFamily({
          candidates: left,
          albums: await acclaimedAlbums(db, left.map((c) => c.link.key)),
          want: FAMILY_PER_ISSUE - have.length,
          hideKids: r.hideKids,
          info,
          madeBy: (mbid, title) => patiently(() => albumIsBy(mbid, title), false),
          core: async (mbid) => {
            const known = cores.get(mbid);
            if (known) return known;
            const core = await patiently(() => bandCore(mbid), null);
            if (core) cores.set(mbid, core);
            return core ?? new Set();
          },
          // What MusicBrainz rules out stays out, so the next run starts with acts nobody has checked.
          ruledOut: async (c) => {
            gone.add(c.link.key);
            if (unsure) {
              unsure = false; // a lookup failed, so this may still be a good link
              return;
            }
            const key = artistKey(c.from);
            const [saved] = await db.select({ links: artistFamilies.links }).from(artistFamilies).where(eq(artistFamilies.artistKey, key));
            if (!saved) return;
            await db.update(artistFamilies).set({ links: saved.links.filter((l) => l.mbid !== c.link.mbid) }).where(eq(artistFamilies.artistKey, key));
            report.ruledOut++;
          },
          stop: () => elapsed() >= until || down(),
        });
        if (picks.length) await db.delete(readerFamilyPicks).where(and(eq(readerFamilyPicks.readerId, r.id), eq(readerFamilyPicks.week, forWeek), not(coreOnly)));
        for (const p of picks) {
          const { title, year, scores, wikiUrl } = p.album;
          const position = Math.max(-1, ...have.map((h) => h.position)) + 1;
          await db
            .insert(readerFamilyPicks)
            .values({ readerId: r.id, week: forWeek, position, artistKey: p.artistKey, artist: p.artist, mbid: p.mbid, fromArtist: p.from, people: p.people, album: { title, year, scores, wikiUrl } })
            .onConflictDoNothing();
          have = [...have, { key: p.artistKey, from: p.from, week: forWeek, position }];
          gone.add(p.artistKey);
          report.picked++;
          report.errors.push(...(await finishPick(db, src, p.artist, title, now)));
        }
      };

      // Acts already known to be well reviewed first. Only a reader still short waits for more reviews to be read.
      await choose();
      if (have.length >= FAMILY_PER_ISSUE || elapsed() >= until || down()) continue;
      const reviewed = await reviewFamily(db, src, candidates, {
        reviewed: new Set((await acclaimedAlbums(db, keys)).map((a) => a.artistKey)),
        info,
        stop: () => elapsed() >= from + (until - from) * 0.8,
        errors: report.errors,
        now,
      });
      report.reviewed += reviewed;
      if (reviewed) await choose();
    } catch (e) {
      report.errors.push(`family tree ${r.id}: ${(e as Error).message}`);
    }
  }
  const after = await counts();
  for (const w of [week, nextWeek]) report.short[w] = everyone.filter((r) => (after.get(`${r.id} ${w}`) ?? 0) < FAMILY_PER_ISSUE).length;
  return report;
}
