import { getDb } from "@/db";
import { sendWeeklyEmails } from "@/jobs/email";
import { emailConfigured, siteUrl } from "@/lib/email";

export const maxDuration = 300;

/** Saturday morning (see vercel.json): email this week's issue to every subscribed reader. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  if (!emailConfigured()) return Response.json({ skipped: "email not configured" });
  const report = await sendWeeklyEmails(getDb(), { site: siteUrl(new URL(request.url).host) });
  return Response.json(report);
}
