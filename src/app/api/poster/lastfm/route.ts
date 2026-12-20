import { cacheLife } from "next/cache";
import { albumKey, LastfmError, userTopAlbums } from "@/lib/lastfm";

const PERIODS = ["overall", "12month", "3month"] as const;
type Period = (typeof PERIODS)[number];

/** A listener's most-played albums, editions of the same album counted once. */
async function cachedTop(user: string, period: Period) {
  "use cache";
  cacheLife("hours");
  const seen = new Set<string>();
  const out: { artist: string; title: string; plays: number }[] = [];
  for (const a of await userTopAlbums(user, fetch, period, 50)) {
    const k = albumKey(a.artist, a.title);
    if (!a.title || seen.has(k)) continue;
    seen.add(k);
    out.push(a);
    if (out.length >= 15) break; // spares, for albums the lookup cannot find
  }
  return out;
}

/** GET /api/poster/lastfm?user=…&period=overall|12month|3month → that listener's top albums. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const user = (params.get("user") ?? "").trim();
  const p = params.get("period");
  const period: Period = PERIODS.includes(p as Period) ? (p as Period) : "overall";
  if (!/^[A-Za-z][\w-]{1,14}$/.test(user)) return Response.json({ error: "That doesn't look like a Last.fm username." }, { status: 400 });
  try {
    const albums = await cachedTop(user.toLowerCase(), period);
    if (!albums.length) return Response.json({ error: "No album plays on that Last.fm account yet." }, { status: 404 });
    return Response.json(albums);
  } catch (e) {
    if (e instanceof LastfmError && e.code === 6) return Response.json({ error: "No Last.fm user by that name." }, { status: 404 });
    console.error("poster lastfm", e);
    return Response.json({ error: "Last.fm isn't answering. Try again in a moment." }, { status: 502 });
  }
}
