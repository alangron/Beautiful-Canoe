import { getDb } from "@/db";
import { runDaily } from "@/jobs/weekly";

export const maxDuration = 300;

/** Called daily by Vercel Cron (see vercel.json). Vercel sends `Authorization: Bearer $CRON_SECRET`. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  const report = await runDaily(getDb());
  return Response.json(report);
}
