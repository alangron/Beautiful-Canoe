import { and, eq, inArray, isNotNull, isNull, lt, ne, not, or, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { chooseDiscovery, DISCOVER_DEEPER, DISCOVER_SHORTLIST, DISCOVER_TOP_ARTISTS, type Discovery, rankCandidates } from "@/lib/discover";
import { chooseFamily, FAMILY_PER_ISSUE, rankFamily } from "@/lib/family";
import { isKidsOrXmas } from "@/lib/genre";
import { coverKey, issueSaturday, LIKE_TOP_ARTISTS } from "@/lib/issue";
import { acclaimedAlbums } from "@/lib/load-issue";
import { albumKey } from "@/lib/lastfm";
import { artistKey } from "@/lib/text";
import { reviewFamily } from "./family";
import { type AnyDb, liveSources, refreshHighlights, type Sources } from "./weekly";

const { readers, readerArtists, readerAlbums, readerDiscoveries, readerFamilyPicks, artistFamilies, artists, covers } = schema;
const DAY = 86_400_000;

/** Similar artists are kept for each reader's top artists, as many as "If you like X" and "New to you" use. */
export const SIMILAR_TOP_ARTISTS = Math.max(LIKE_TOP_ARTISTS, DISCOVER_TOP_ARTISTS);
/** Similar-artist lookups per run. */
export const SIMILAR_LIMIT = 300;
/** The job may run for 300 s (route maxDuration); leave room to log its report. */
export const DISCOVER_BUDGET_MS = 240_000;

/**
 * The discover job, run daily before the emails:
 * 1. Last.fm's similar artists for each reader's top artists, refreshed monthly.
 * 2. "New to you": one artist a week for each reader without a pick for the current issue, with its cover.
 * 3. "Family tree": a few acts a week sharing a person with the reader's artists, from links the family job saved.
 * Its own job, so Last.fm lookups don't compete for time with MusicBrainz in the extra job.
 */
export async function runDiscover(db: AnyDb, src: Sources = liveSources, now = new Date(), budgetMs = DISCOVER_BUDGET_MS) {
  const report = { similar: 0, picked: 0, noPick: 0, family: 0, familyReviewed: 0, errors: [] as string[] };
  const started = Date.now();
  // The first step gets at most half the time, so a backlog of lookups can't stop readers getting a pick.
  const spent = (share: number) => Date.now() - started >= budgetMs * share;

  const byReader = new Map<string, { artistKey: string; weight: number }[]>();
  for (const r of await db.select().from(readerArtists)) {
    const list = byReader.get(r.readerId);
    if (list) list.push(r);
    else byReader.set(r.readerId, [r]);
  }
  for (const list of byReader.values()) list.sort((a, b) => b.weight - a.weight);

  if (src.similar) {
    const tops = new Set([...byReader.values()].flatMap((list) => list.slice(0, SIMILAR_TOP_ARTISTS).map((r) => r.artistKey)));
    // Each reader's most-played artists count most, so they go first.
    const rank = new Map<string, number>();
    for (const list of byReader.values()) list.forEach((r, i) => rank.set(r.artistKey, Math.min(i, rank.get(r.artistKey) ?? i)));
    const due = tops.size
      ? await db
          .select({ key: artists.key, name: artists.name, at: artists.similarAt })
          .from(artists)
          .where(
            and(
              inArray(artists.key, [...tops]),
              or(
                isNull(artists.similarAt),
                lt(artists.similarAt, new Date(now.getTime() - 30 * DAY)),
                // Saved before names were kept: "New to you" needs them.
                sql`jsonb_array_length(${artists.similar}) > 0 and ${artists.similar}->0->>'name' is null`,
              ),
            ),
          )
      : [];
    due.sort((x, y) => Number(!!x.at) - Number(!!y.at) || (rank.get(x.key) ?? 0) - (rank.get(y.key) ?? 0));
    for (const a of due.slice(0, SIMILAR_LIMIT)) {
      if (spent(0.5)) {
        report.errors.push("stopped at similar: out of time, the rest carries over to tomorrow");
        break;
      }
      try {
        const found = await src.similar(a.name);
        const similar = found.map((s) => ({ key: artistKey(s.name), name: s.name, match: s.match })).filter((s) => s.key && s.key !== a.key);
        await db.update(artists).set({ similar, similarAt: now }).where(eq(artists.key, a.key));
        report.similar++;
      } catch (e) {
        report.errors.push(`similar ${a.name}: ${(e as Error).message}`);
      }
    }
  }

  const { artistInfo } = src;
  if (!artistInfo) return report;
  const week = issueSaturday(now).toISOString().slice(0, 10);
  // A pick from before the "never played" rule (plays above 0) is replaced.
  const hasPick = db
    .select({ id: readerDiscoveries.readerId })
    .from(readerDiscoveries)
    .where(and(eq(readerDiscoveries.week, week), eq(readerDiscoveries.plays, 0)));
  // The extra job finds covers for everything else, but it has already run by now.
  const saveCover = async (artist: string, title: string) => {
    if (!src.cover) return;
    const key = coverKey(artist, title);
    const [known] = await db.select({ key: covers.key }).from(covers).where(eq(covers.key, key));
    if (!known) await db.insert(covers).values({ key, ...(await src.cover(artist, title)), checkedAt: now }).onConflictDoNothing();
  };
  // The issue shows a pick's current reviews, so a new pick's highlights are read before the emails go out.
  const highlight = async (artist: string, title: string) => {
    report.errors.push(...(await refreshHighlights(db, src, [albumKey(artist, title)], now)).errors);
  };
  const waiting = await db
    .select({ id: readers.id, user: readers.lastfmUser, hideKids: readers.hideKids })
    .from(readers)
    .where(and(isNotNull(readers.confirmedAt), sql`${readers.id} not in ${hasPick}`));
  const savePick = async (readerId: string, pick: Discovery) => {
    const { title, year, scores, wikiUrl } = pick.album;
    const row = { artistKey: pick.artistKey, artist: pick.artist, because: pick.because, plays: 0, album: { title, year, scores, wikiUrl } };
    await db
      .insert(readerDiscoveries)
      .values({ readerId, week, ...row })
      .onConflictDoUpdate({ target: [readerDiscoveries.readerId, readerDiscoveries.week], set: row });
    report.picked++;
    await saveCover(pick.artist, title);
    await highlight(pick.artist, title);
  };
  // Readers who have played everyone on their shortlist: looked at further once everyone else has a pick.
  const deeper: { id: string; choose: () => Promise<Discovery | null> }[] = [];
  for (const r of waiting) {
    if (spent(1)) {
      report.errors.push("stopped at new to you: out of time, the rest carries over to tomorrow");
      break;
    }
    try {
      const mine = byReader.get(r.id) ?? [];
      if (!mine.length) continue;
      const rows = await db.select().from(artists).where(inArray(artists.key, mine.map((m) => m.artistKey)));
      const byKey = new Map(rows.map((a) => [a.key, a]));
      // Album plays rule out most known artists; the exact count is checked for those that are left.
      const played = await db
        .selectDistinct({ key: readerAlbums.artistKey })
        .from(readerAlbums)
        .where(eq(readerAlbums.readerId, r.id));
      const past = [
        ...(await db.select({ key: readerDiscoveries.artistKey }).from(readerDiscoveries).where(eq(readerDiscoveries.readerId, r.id))),
        ...(await db.select({ key: readerFamilyPicks.artistKey }).from(readerFamilyPicks).where(eq(readerFamilyPicks.readerId, r.id))),
      ];
      const candidates = rankCandidates({
        top: mine.flatMap((m) => {
          const a = byKey.get(m.artistKey);
          return a && !(r.hideKids && isKidsOrXmas(a.name, a.tags)) ? [{ name: a.name, weight: m.weight, similar: a.similar }] : [];
        }),
        exclude: new Set([...mine.map((m) => m.artistKey), ...played.map((p) => p.key), ...past.map((p) => p.key)]),
      });
      const opts = {
        candidates,
        albums: await acclaimedAlbums(db, candidates.map((c) => c.key)),
        hideKids: r.hideKids,
        info: (name: string) => artistInfo(name, r.user),
      };
      const pick = await chooseDiscovery(opts);
      if (pick) await savePick(r.id, pick);
      else deeper.push({ id: r.id, choose: () => chooseDiscovery({ ...opts, range: [DISCOVER_SHORTLIST, DISCOVER_DEEPER] }) });
    } catch (e) {
      report.errors.push(`new to you ${r.id}: ${(e as Error).message}`);
    }
  }

  for (const r of deeper) {
    if (spent(0.75)) {
      report.noPick++;
      continue;
    }
    try {
      const pick = await r.choose();
      if (pick) await savePick(r.id, pick);
      else report.noPick++;
    } catch (e) {
      report.errors.push(`new to you ${r.id}: ${(e as Error).message}`);
    }
  }

  // Family tree comes after "New to you", so the two never pick the same artist.
  const { albumIsBy, bandCore } = src;
  if (!albumIsBy || !bandCore) return report;
  // Picks from before links were limited to people who shaped the band are replaced once there are new ones.
  const coreOnly = sql<boolean>`(${readerFamilyPicks.people}->0->>'core' is not null)`;
  const hasFamily = db
    .select({ id: readerFamilyPicks.readerId })
    .from(readerFamilyPicks)
    .where(and(eq(readerFamilyPicks.week, week), coreOnly))
    .groupBy(readerFamilyPicks.readerId)
    .having(sql`count(*) >= ${FAMILY_PER_ISSUE}`);
  const noFamily = await db
    .select({ id: readers.id, user: readers.lastfmUser, hideKids: readers.hideKids })
    .from(readers)
    .where(and(isNotNull(readers.confirmedAt), sql`${readers.id} not in ${hasFamily}`));
  const cores = new Map<string, Set<string>>();
  // One failed lookup only costs that act its turn. Three in a row and MusicBrainz is down: leave it for tomorrow.
  let failures = 0;
  const patiently = async <T>(look: () => Promise<T>, otherwise: T): Promise<T> => {
    try {
      const found = await look();
      failures = 0;
      return found;
    } catch (e) {
      if (++failures >= 3) throw e;
      report.errors.push(`family tree lookup: ${(e as Error).message}`);
      return otherwise;
    }
  };
  // Readers with the fewest acts so far go first, and each gets an even share of the time left: looking up reviews of
  // one reader's side projects can take minutes.
  const sofar = new Map(
    (
      await db
        .select({ id: readerFamilyPicks.readerId, n: sql<number>`count(*)::int` })
        .from(readerFamilyPicks)
        .where(and(eq(readerFamilyPicks.week, week), coreOnly))
        .groupBy(readerFamilyPicks.readerId)
    ).map((r) => [r.id, r.n]),
  );
  noFamily.sort((x, y) => (sofar.get(x.id) ?? 0) - (sofar.get(y.id) ?? 0));
  for (const [turn, r] of noFamily.entries()) {
    const from = Date.now() - started;
    const share = (budgetMs - from) / (noFamily.length - turn);
    const shareSpent = (part: number) => Date.now() - started >= from + share * part;
    if (spent(1)) {
      report.errors.push("stopped at family tree: out of time, the rest carries over to tomorrow");
      break;
    }
    try {
      const mine = byReader.get(r.id) ?? [];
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
        .where(and(eq(readerFamilyPicks.readerId, r.id), or(ne(readerFamilyPicks.week, week), coreOnly)));
      const candidates = rankFamily({
        top: mine.flatMap((m) => {
          const a = byKey.get(m.artistKey);
          return a && !(r.hideKids && isKidsOrXmas(a.name, a.tags)) ? [{ name: a.name, mbid: a.mbid, weight: m.weight, links: a.links }] : [];
        }),
        exclude: new Set([...mine.map((m) => m.artistKey), ...[...played, ...discovered, ...past].map((p) => p.key)]),
        used: past.map((p) => p.from),
      });
      // A short week is topped up on later nights, as more bands and reviews have been looked up.
      const thisWeek = past.filter((p) => p.week === week);
      const nextPosition = Math.max(-1, ...thisWeek.map((p) => p.position)) + 1;
      const candidateKeys = candidates.map((c) => c.link.key);
      const info = (name: string) => artistInfo(name, r.user);
      report.familyReviewed += await reviewFamily(db, src, candidates, {
        reviewed: new Set((await acclaimedAlbums(db, candidateKeys)).map((a) => a.artistKey)),
        info,
        stop: () => shareSpent(0.7),
        errors: report.errors,
        now,
      });
      const picks = await chooseFamily({
        candidates,
        albums: await acclaimedAlbums(db, candidateKeys),
        want: FAMILY_PER_ISSUE - thisWeek.length,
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
        stop: () => shareSpent(1),
      });
      if (picks.length) await db.delete(readerFamilyPicks).where(and(eq(readerFamilyPicks.readerId, r.id), eq(readerFamilyPicks.week, week), not(coreOnly)));
      for (const [i, p] of picks.entries()) {
        const { title, year, scores, wikiUrl } = p.album;
        await db
          .insert(readerFamilyPicks)
          .values({ readerId: r.id, week, position: nextPosition + i, artistKey: p.artistKey, artist: p.artist, mbid: p.mbid, fromArtist: p.from, people: p.people, album: { title, year, scores, wikiUrl } })
          .onConflictDoNothing();
        report.family++;
        await saveCover(p.artist, title);
        await highlight(p.artist, title);
      }
    } catch (e) {
      report.errors.push(`family tree ${r.id}: ${(e as Error).message}`);
    }
  }
  return report;
}
