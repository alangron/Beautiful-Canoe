import { and, eq, inArray, isNull, lt, or, type SQL } from "drizzle-orm";
import * as schema from "@/db/schema";
import { type OutgoingEmail, sendBatch, senderAddress } from "@/lib/email";
import { issueSaturday } from "@/lib/issue";
import { renderIssueEmail } from "@/lib/issue-email";
import { loadIssue } from "@/lib/load-issue";
import type { AnyDb } from "./weekly";

const { readers } = schema;

/**
 * Runs every morning (see vercel.json) and sends:
 * - a reader's first issue, the morning after they confirm their email (once a nightly job has run for them);
 * - on Saturdays, the weekly edition to every subscribed reader not yet sent one since Saturday 00:00 UTC.
 * Readers who haven't confirmed their email address get nothing.
 * Safe to run more than once. Readers whose issue is still being built wait for the next run.
 */
export async function sendWeeklyEmails(
  db: AnyDb,
  opts: { site: string; now?: Date; limit?: number; send?: (batch: OutgoingEmail[]) => Promise<boolean> },
) {
  const now = opts.now ?? new Date();
  const send = opts.send ?? sendBatch;
  const weekStart = issueSaturday(now);
  const todayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const report = { sent: 0, skipped: 0, failed: 0 };
  // First issue: never emailed, and confirmed before today (so last night's job has run for them).
  const first = isNull(readers.lastEmailedAt);
  const conditions: (SQL | undefined)[] = [first];
  // Saturday: everyone not emailed since this Saturday began.
  if (now.getUTCDay() === 6) conditions.push(lt(readers.lastEmailedAt, weekStart));
  const due = await db
    .select({ id: readers.id, email: readers.email, token: readers.token, lastEmailedAt: readers.lastEmailedAt })
    .from(readers)
    .where(and(eq(readers.weeklyEmail, true), lt(readers.confirmedAt, todayStart), or(...conditions)))
    .limit(opts.limit ?? 500);

  const ready: { id: string; msg: OutgoingEmail }[] = [];
  for (const r of due) {
    // One reader's issue failing to load must not stop everyone else's email.
    const issue = await loadIssue(db, r.token, now).catch((e) => {
      console.error("issue for email failed", e);
      return undefined;
    });
    if (issue === undefined) {
      report.failed++;
      continue;
    }
    if (!issue || issue.progress.building) {
      report.skipped++;
      continue;
    }
    const unsubscribeUrl = `${opts.site}/unsubscribe/${r.token}`;
    const settingsUrl = `${opts.site}/settings/${r.token}`;
    const mail = renderIssueEmail(issue, {
      issueUrl: `${opts.site}/issue/${r.token}`,
      unsubscribeUrl,
      settingsUrl,
      kofiUrl: process.env.KOFI_URL || undefined,
      feedbackEmail: senderAddress() || undefined,
      first: !r.lastEmailedAt,
    });
    ready.push({
      id: r.id,
      msg: {
        to: r.email,
        ...mail,
        headers: {
          "List-Unsubscribe": `<${opts.site}/api/unsubscribe?token=${r.token}>`,
          "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
        },
      },
    });
  }

  for (let i = 0; i < ready.length; i += 100) {
    const chunk = ready.slice(i, i + 100);
    if (await send(chunk.map((c) => c.msg))) {
      await db.update(readers).set({ lastEmailedAt: now }).where(inArray(readers.id, chunk.map((c) => c.id)));
      report.sent += chunk.length;
    } else {
      report.failed += chunk.length;
    }
  }
  return report;
}

/** Turns the weekly email off (or back on) for the reader with this token. Returns false for an unknown token. */
export async function setWeeklyEmail(db: AnyDb, token: string, on: boolean): Promise<boolean> {
  const rows = await db.update(readers).set({ weeklyEmail: on }).where(eq(readers.token, token)).returning({ id: readers.id });
  return rows.length > 0;
}
