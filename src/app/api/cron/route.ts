import { getDb } from "@/db";
import { runDaily, runExtra } from "@/jobs/weekly";

export const maxDuration = 300;

/** Called daily by Vercel Cron (see vercel.json). Vercel sends `Authorization: Bearer $CRON_SECRET`. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  // part=extra: release radar and reviews (MusicBrainz is slow, so it runs as its own job).
  const part = new URL(request.url).searchParams.get("part");
  const report = part === "extra" ? await runExtra(getDb()) : await runDaily(getDb());
  return Response.json(report);
}
