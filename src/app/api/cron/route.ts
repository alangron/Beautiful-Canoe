import { getDb } from "@/db";
import { runArchive } from "@/jobs/archive";
import { runCheck } from "@/jobs/check";
import { runDiscover } from "@/jobs/discover";
import { runFamily } from "@/jobs/family";
import { runFamilyTree } from "@/jobs/family-tree";
import { runHomework } from "@/jobs/homework";
import { runSpotify } from "@/jobs/spotify";
import { runAlbums, runDaily, runExtra } from "@/jobs/weekly";
import { logged } from "@/lib/job-log";

export const maxDuration = 300;

/** Called daily by Vercel Cron (see vercel.json). Vercel sends `Authorization: Bearer $CRON_SECRET`. */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return new Response("Unauthorized", { status: 401 });
  }
  // part=extra: release radar and reviews (MusicBrainz is slow, so it runs as its own job).
  // part=discover: Last.fm similar artists and each reader's weekly "New to you" artist.
  // part=family: who the people in each followed artist also play with (MusicBrainz), for "Family tree".
  // part=family-tree: each reader's "Family tree" acts for the coming Saturday, picked over the week before.
  // part=homework: albums by the acts on bills readers are going to soon.
  // part=spotify: Spotify pages for the albums in readers' issues (MusicBrainz).
  // part=albums: artists' albums and their reviews (Last.fm, Wikipedia); the daily job does some too.
  // part=check: builds every issue and email without sending, and reports what each holds.
  // run=2, run=3: the same job again later in the night, picking up where the last run stopped, logged separately.
  const params = new URL(request.url).searchParams;
  const part = params.get("part");
  const run = /^[2-9]$/.test(params.get("run") ?? "") ? `-${params.get("run")}` : "";
  const db = getDb();
  const report =
    part === "extra"
      ? await logged(db, `extra${run}`, () => runExtra(db))
      : part === "archive"
        ? await logged(db, "archive", () => runArchive(db))
        : part === "discover"
          ? await logged(db, `discover${run}`, () => runDiscover(db))
          : part === "family"
            ? await logged(db, `family${run}`, () => runFamily(db))
            : part === "family-tree"
              ? await logged(db, `family-tree${run}`, () => runFamilyTree(db))
            : part === "homework"
              ? await logged(db, "homework", () => runHomework(db))
              : part === "spotify"
                ? await logged(db, `spotify${run}`, () => runSpotify(db))
                : part === "albums"
                  ? await logged(db, `albums${run}`, () => runAlbums(db))
                  : part === "check"
                    ? await logged(db, "check", () => runCheck(db))
                : await logged(db, "daily", () => runDaily(db));
  return Response.json(report);
}
