import { artistKey } from "./text";

type Fetch = typeof fetch;

/**
 * GetSongBPM (getsongbpm.com), used for tracks Deezer has no tempo for. Needs GETSONGBPM_API_KEY, and its
 * terms require a visible link to getsongbpm.com on the page that uses it (the credit on /poster).
 * The API moved from api.getsongbpm.com to api.getsong.co; both are tried.
 */
const BASES = ["https://api.getsong.co", "https://api.getsongbpm.com"];

export const getSongBpmConfigured = () => !!process.env.GETSONGBPM_API_KEY;

const core = (t: string) => artistKey(t.replace(/\s*[([][^)\]]*[)\]]\s*/g, " ").replace(/\s+-\s+.*$/, ""));

type Hit = { title?: string; song_title?: string; tempo?: string | number; artist?: { name?: string } };

/** A song's tempo from GetSongBPM, or 0 if it isn't configured or has no match by this artist with this title. */
export async function getSongBpm(artist: string, title: string, f: Fetch = fetch): Promise<number> {
  const key = process.env.GETSONGBPM_API_KEY;
  if (!key) return 0;
  const q = new URLSearchParams({ api_key: key, type: "both", lookup: `song:${core(title)} artist:${artist}` });
  const tried: string[] = [];
  for (const base of BASES) {
    const res = await f(`${base}/search/?${q}`).catch((e: Error) => {
      tried.push(`${new URL(base).host}: ${e.message}`);
      return null;
    });
    if (!res) continue;
    if (res.status === 404) {
      tried.push(`${new URL(base).host}: HTTP 404`);
      continue;
    }
    if (!res.ok) throw new Error(`GetSongBPM ${new URL(base).host} HTTP ${res.status}`);
    const body = await res.json().catch(() => null);
    const hits: Hit[] = Array.isArray(body?.search) ? body.search : [];
    const a = artistKey(artist),
      t = core(title);
    const hit = hits.find((h) => artistKey(h.artist?.name ?? "") === a && core(h.title ?? h.song_title ?? "") === t);
    const bpm = Number(hit?.tempo);
    return Number.isFinite(bpm) && bpm > 0 && bpm < 300 ? bpm : 0;
  }
  throw new Error(`GetSongBPM unreachable (${tried.join("; ")})`);
}
