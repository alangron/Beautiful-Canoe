import { inArray, isNotNull } from "drizzle-orm";
import * as schema from "@/db/schema";
import { coverKey, shownAlbums } from "@/lib/issue";
import { loadIssue } from "@/lib/load-issue";
import { type AnyDb, liveSources, type Sources } from "./weekly";

const { readers, covers } = schema;
const DAY = 86_400_000;
/** The job may run for 300 s (route maxDuration); leave room to log its report. */
export const SPOTIFY_BUDGET_MS = 240_000;
/** Albums with no link yet are tried again weekly (new releases gain one); found links are checked twice a year. */
const RETRY_DAYS = 7;
const RECHECK_DAYS = 180;

/**
 * The Spotify job, run daily after the discover job: finds the real Spotify page of every album readers' issues show.
 * Kept apart from the covers step because MusicBrainz must be called slowly. Albums never looked up go first, and
 * whatever is left over carries on the next night.
 */
export async function runSpotify(db: AnyDb, src: Sources = liveSources, now = new Date(), budgetMs = SPOTIFY_BUDGET_MS) {
  const report = { albums: 0, lookedUp: 0, found: 0, errors: [] as string[] };
  if (!src.spotify) return report;
  const started = Date.now();
  const wanted = new Map<string, { artist: string; title: string }>();
  for (const r of await db.select({ token: readers.token }).from(readers).where(isNotNull(readers.confirmedAt))) {
    const issue = await loadIssue(db, r.token, now).catch((e) => void report.errors.push(`shown albums: ${(e as Error).message}`));
    // "If you like" acts have no title: they link to the artist, not an album.
    if (issue) for (const a of shownAlbums(issue)) if (a.title) wanted.set(coverKey(a.artist, a.title), a);
  }
  report.albums = wanted.size;
  if (!wanted.size) return report;
  const known = new Map((await db.select().from(covers).where(inArray(covers.key, [...wanted.keys()]))).map((c) => [c.key, c]));
  const checked = (key: string) => known.get(key)?.spotifyCheckedAt?.getTime() ?? 0;
  const due = [...wanted.keys()]
    .filter((key) => checked(key) <= now.getTime() - (known.get(key)?.spotifyUrl ? RECHECK_DAYS : RETRY_DAYS) * DAY)
    .sort((a, b) => checked(a) - checked(b));
  for (const key of due) {
    if (Date.now() - started >= budgetMs) {
      report.errors.push("stopped: out of time, the rest carries over to tomorrow");
      break;
    }
    const a = wanted.get(key)!;
    try {
      const spotifyUrl = await src.spotify(a.artist, a.title);
      const set = { spotifyUrl, spotifyCheckedAt: now };
      // An album without a row yet gets an old checkedAt, so the covers step still looks for its cover.
      await db.insert(covers).values({ key, checkedAt: new Date(0), ...set }).onConflictDoUpdate({ target: covers.key, set });
      report.lookedUp++;
      if (spotifyUrl) report.found++;
    } catch (e) {
      report.errors.push(`spotify ${a.artist} – ${a.title}: ${(e as Error).message}`);
    }
  }
  return report;
}
