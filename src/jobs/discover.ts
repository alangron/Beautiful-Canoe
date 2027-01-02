import { and, eq, inArray, isNotNull, isNull, lt, or, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { chooseDiscovery, DISCOVER_DEEPER, DISCOVER_SHORTLIST, DISCOVER_TOP_ARTISTS, type Discovery, rankCandidates } from "@/lib/discover";
import { isKidsOrXmas } from "@/lib/genre";
import { issueSaturday, LIKE_TOP_ARTISTS } from "@/lib/issue";
import { acclaimedAlbums } from "@/lib/load-issue";
import { artistKey } from "@/lib/text";
import { finishPick } from "./finish-pick";
import { type AnyDb, liveSources, type Sources } from "./weekly";

const { readers, readerArtists, readerAlbums, readerDiscoveries, readerFamilyPicks, artists } = schema;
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
 * "Family tree" has a job of its own (family-tree.ts); neither picks an artist the other has.
 * Its own job, so Last.fm lookups don't compete for time with MusicBrainz in the extra job.
 */
export async function runDiscover(db: AnyDb, src: Sources = liveSources, now = new Date(), budgetMs = DISCOVER_BUDGET_MS) {
  const report = { similar: 0, picked: 0, noPick: 0, errors: [] as string[] };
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
    report.errors.push(...(await finishPick(db, src, pick.artist, title, now)));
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
    // One look can take over a minute, and the job is cut off 60 s after its budget ends.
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

  return report;
}
