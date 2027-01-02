import { getDb } from "@/db";
import { sendWeeklyEmails } from "@/jobs/email";
import { emailConfigured, siteUrl } from "@/lib/email";
import { logged } from "@/lib/job-log";

export const maxDuration = 300;

/** Every morning (see vercel.json): first issues for new readers, and the weekly edition on Saturdays. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!emailConfigured()) return Response.json({ skipped: "email not configured" });
  const db = getDb();
  // The second run has a report of its own, so it can't hide how many emails the first one sent.
  const job = new URL(request.url).searchParams.get("run") === "2" ? "email-2" : "email";
  const report = await logged(db, job, () => sendWeeklyEmails(db, { site: siteUrl(new URL(request.url).host) }));
  return Response.json(report);
}
