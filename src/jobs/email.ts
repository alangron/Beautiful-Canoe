import { and, eq, inArray, isNull, lt, or } from "drizzle-orm";
import * as schema from "@/db/schema";
import { type OutgoingEmail, sendBatch } from "@/lib/email";
import { issueSaturday } from "@/lib/issue";
import { renderIssueEmail } from "@/lib/issue-email";
import { loadIssue } from "@/lib/load-issue";
import type { AnyDb } from "./weekly";

const { readers } = schema;

/**
 * Emails this week's issue to every subscribed reader not yet sent it since Saturday 00:00 UTC.
 * Safe to run more than once: each reader gets one email a week. Readers whose first issue
 * is still being built are skipped until it is ready.
 */
export async function sendWeeklyEmails(
  db: AnyDb,
  opts: { site: string; now?: Date; limit?: number; send?: (batch: OutgoingEmail[]) => Promise<boolean> },
) {
  const now = opts.now ?? new Date();
  const send = opts.send ?? sendBatch;
  const weekStart = issueSaturday(now);
  const report = { sent: 0, skipped: 0, failed: 0 };
  const due = await db
    .select({ id: readers.id, email: readers.email, token: readers.token })
    .from(readers)
    .where(and(eq(readers.weeklyEmail, true), or(isNull(readers.lastEmailedAt), lt(readers.lastEmailedAt, weekStart))))
    .limit(opts.limit ?? 500);

  const ready: { id: string; msg: OutgoingEmail }[] = [];
  for (const r of due) {
    const issue = await loadIssue(db, r.token, now);
    if (!issue || issue.progress.checked < issue.progress.total) {
      report.skipped++;
      continue;
    }
    const unsubscribeUrl = `${opts.site}/unsubscribe/${r.token}`;
    const mail = renderIssueEmail(issue, {
      issueUrl: `${opts.site}/issue/${r.token}`,
      unsubscribeUrl,
      kofiUrl: process.env.KOFI_URL || undefined,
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
