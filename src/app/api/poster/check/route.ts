import { geniusConfigured, geniusSongUrl, parseLyrics } from "@/lib/genius";
import { lrclibLyrics } from "@/lib/lrclib";

export const maxDuration = 30;

type Step = { ok: boolean; detail: string };

async function step(fn: () => Promise<string>): Promise<Step> {
  try {
    return { ok: true, detail: await fn() };
  } catch (e) {
    return { ok: false, detail: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * GET /api/poster/check?artist=…&track=… → whether each data source answers from this server, for one song.
 * Reports statuses and counts only, never keys or lyrics. Not cached.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const artist = (params.get("artist") ?? "NOFX").slice(0, 120);
  const track = (params.get("track") ?? "Linoleum").slice(0, 160);

  let trackId = 0;
  const deezerSearch = await step(async () => {
    const res = await fetch(`https://api.deezer.com/search/track?limit=1&q=${encodeURIComponent(`${artist} ${track}`)}`, { cache: "no-store" });
    const body = await res.json();
    if (body?.error) throw new Error(`HTTP ${res.status}, Deezer error ${body.error.code}: ${body.error.message}`);
    trackId = body?.data?.[0]?.id ?? 0;
    return `HTTP ${res.status}, first hit ${trackId ? `"${body.data[0].title}" by ${body.data[0].artist?.name}` : "none"}`;
  });
  const deezerTrack = await step(async () => {
    if (!trackId) throw new Error("no track to check");
    const res = await fetch(`https://api.deezer.com/track/${trackId}`, { cache: "no-store" });
    const body = await res.json();
    if (body?.error) throw new Error(`HTTP ${res.status}, Deezer error ${body.error.code}: ${body.error.message}`);
    return `HTTP ${res.status}, bpm ${body?.bpm}, duration ${body?.duration}s`;
  });

  let songUrl: string | null = null;
  const geniusSearch = await step(async () => {
    if (!geniusConfigured()) throw new Error("GENIUS_API_KEY is not set on this deployment");
    songUrl = await geniusSongUrl(artist, track);
    return songUrl ? `found ${songUrl}` : "search worked but no matching song";
  });
  const geniusPage = await step(async () => {
    if (!songUrl) throw new Error("no page to check");
    const res = await fetch(songUrl, { cache: "no-store", headers: { "User-Agent": "Mozilla/5.0 (compatible; BeautifulCanoe/0.2)" } });
    const html = await res.text();
    const n = parseLyrics(html).length;
    if (!res.ok || !n) throw new Error(`HTTP ${res.status}, ${n} lyric characters${/cloudflare|captcha|just a moment/i.test(html) ? ", looks like a bot check" : ""}`);
    return `HTTP ${res.status}, ${n} lyric characters`;
  });
  const lrclib = await step(async () => {
    const l = await lrclibLyrics(artist, track, "", 0);
    if (!l) throw new Error("no lyrics found");
    return `${l.length} lyric characters`;
  });

  return Response.json(
    { artist, track, deezerSearch, deezerTrack, geniusSearch, geniusPage, lrclib },
    { headers: { "Cache-Control": "no-store" } },
  );
}
