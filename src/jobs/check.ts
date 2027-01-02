import { asc, and, eq, isNotNull, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import { renderIssueEmail } from "@/lib/issue-email";
import { REDISCOVER_MIN_PLAYS } from "@/lib/issue";
import { loadIssue } from "@/lib/load-issue";
import { recommendations } from "@/lib/recommendations";
import type { AnyDb } from "./weekly";

const { readers, readerAlbums, readerArtists, albums } = schema;

/** Gmail cuts an email off beyond about this size. */
const GMAIL_KB = 102;

/**
 * The check job, run before the emails go out: builds every subscribed reader's issue and email exactly as they'd be
 * sent, sends nothing, and reports what each holds. The report is shown on /api/health, so it's numbers only: nothing
 * that says whose issue it is, what they play or where they live.
 */
export async function runCheck(db: AnyDb, now = new Date()) {
  const report = { issues: [] as Record<string, unknown>[], toSend: 0, problems: [] as string[], errors: [] as string[] };
  const list = await db
    .select({ id: readers.id, token: readers.token, lastEmailedAt: readers.lastEmailedAt })
    .from(readers)
    .where(and(isNotNull(readers.confirmedAt), eq(readers.weeklyEmail, true)))
    .orderBy(asc(readers.confirmedAt));
  for (const [i, r] of list.entries()) {
    const n = i + 1;
    try {
      const issue = await loadIssue(db, r.token, now);
      if (!issue) continue;
      const mail = renderIssueEmail(issue, { issueUrl: "https://x/issue", unsubscribeUrl: "https://x/unsubscribe", settingsUrl: "https://x/settings", first: !r.lastEmailedAt });
      const recs = Object.fromEntries(recommendations(issue).map((g) => [g.id, g.items.length]));
      const headlines = issue.sections.reduce((sum, s) => sum + s.items.length, issue.lead ? 1 : 0);
      const gigs = issue.justAnnounced.length + issue.comingUp.length;
      const kb = Math.round(Buffer.byteLength(mail.html) / 1024);
      // Why Gaps or Loved, lately untouched might be short: a light listener, or reviews still waiting to be looked up.
      const [played] = await db
        .select({
          loved: sql<number>`count(*) filter (where ${readerAlbums.plays} >= ${REDISCOVER_MIN_PLAYS})::int`,
          thisYear: sql<number>`count(*) filter (where ${readerAlbums.recentPlays} > 0)::int`,
        })
        .from(readerAlbums)
        .where(eq(readerAlbums.readerId, r.id));
      const [waiting] = await db
        .select({ n: sql<number>`count(*)::int` })
        .from(albums)
        .innerJoin(readerArtists, eq(readerArtists.artistKey, albums.artistKey))
        .where(and(eq(readerArtists.readerId, r.id), sql`${albums.checkedAt} is null`));
      report.issues.push({
        n,
        first: !r.lastEmailedAt,
        artists: `${issue.progress.checked}/${issue.progress.total}`,
        headlines,
        outNow: issue.outNow.length,
        radar: issue.radar.length,
        watch: issue.watch.length,
        gigs,
        recs,
        albums: { ...played, unreviewed: waiting.n },
        kb,
      });
      if (issue.progress.building) report.problems.push(`${n}: still being built, so it won't be sent yet`);
      else report.toSend++;
      if (!headlines) report.problems.push(`${n}: no headlines`);
      if (!gigs) report.problems.push(`${n}: no gigs`);
      if (!Object.keys(recs).length) report.problems.push(`${n}: no recommendations`);
      if (kb > GMAIL_KB) report.problems.push(`${n}: email is ${kb} KB, so Gmail will cut it short`);
      if (/undefined|NaN|\[object Object\]|Invalid Date/.test(mail.text)) report.problems.push(`${n}: a value is missing in the text`);
    } catch (e) {
      // Only the kind of error: a database error's message can hold the reader's token.
      const err = ((e as { cause?: unknown }).cause ?? e) as { code?: string; name?: string };
      report.errors.push(`${n}: ${err.code ?? err.name ?? "error"}`);
    }
  }
  return report;
}
