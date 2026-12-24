import { getDb } from "@/db";
import { runArchive } from "@/jobs/archive";
import { runDiscover } from "@/jobs/discover";
import { runFamily } from "@/jobs/family";
import { runHomework } from "@/jobs/homework";
import { runSpotify } from "@/jobs/spotify";
import { runDaily, runExtra } from "@/jobs/weekly";
import { logged } from "@/lib/job-log";

export const maxDuration = 300;

/** Called daily by Vercel Cron (see vercel.json). Vercel sends `Authorization: Bearer $CRON_SECRET`. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  // part=extra: release radar and reviews (MusicBrainz is slow, so it runs as its own job).
  // part=discover: Last.fm similar artists and each reader's weekly "New to you" and "Family tree" artists.
  // part=family: who the people in each followed artist also play with (MusicBrainz), for "Family tree".
  // part=homework: albums by the acts on bills readers are going to soon.
  // part=spotify: Spotify pages for the albums in readers' issues (MusicBrainz).
  const part = new URL(request.url).searchParams.get("part");
  const db = getDb();
  const report =
    part === "extra"
      ? await logged(db, "extra", () => runExtra(db))
      : part === "archive"
        ? await logged(db, "archive", () => runArchive(db))
        : part === "discover"
          ? await logged(db, "discover", () => runDiscover(db))
          : part === "family"
            ? await logged(db, "family", () => runFamily(db))
            : part === "homework"
              ? await logged(db, "homework", () => runHomework(db))
              : part === "spotify"
                ? await logged(db, "spotify", () => runSpotify(db))
                : await logged(db, "daily", () => runDaily(db));
  return Response.json(report);
}
