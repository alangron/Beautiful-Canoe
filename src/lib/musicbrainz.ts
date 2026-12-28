import type { FamilyLink, Part } from "./family";
import { artistKey } from "./text";

export type FoundRelease = {
  id: string;
  artistKey: string;
  title: string;
  type: string;
  date: string;
  /** MusicBrainz ids of the credited acts with this name (several acts can share a name). */
  artistIds?: string[];
};

type MbReleaseGroup = {
  id: string;
  title?: string;
  "primary-type"?: string;
  "secondary-types"?: string[];
  "first-release-date"?: string;
  "artist-credit"?: { name?: string; artist?: { id?: string; name?: string } }[];
};

const UA = "BeautifulCanoe/0.2 ( https://beautifulcanoe.app )";

/** One MusicBrainz API request. Null when the reply isn't readable; throws when MusicBrainz refuses. */
async function mbGet<T>(path: string, params: Record<string, string>, f: typeof fetch, retries = 3): Promise<T | null> {
  const url = `https://musicbrainz.org/ws/2/${path}?${new URLSearchParams({ fmt: "json", ...params })}`;
  const headers = { "User-Agent": UA, Accept: "application/json" };
  let res = await f(url, { headers });
  // 503 means "slow down": MusicBrainz limits by IP, and serverless hosts share IPs. Back off and retry.
  // 500, 502 and 504 are its server struggling, and usually pass as quickly.
  for (let attempt = 0; res.status >= 500 && attempt < retries; attempt++) {
    const wait = Number(res.headers.get("retry-after")) * 1000 || 2000 * 2 ** attempt;
    await new Promise((r) => setTimeout(r, Math.min(wait, 10000)));
    res = await f(url, { headers });
  }
  if (!res.ok) throw new Error(`MusicBrainz ${res.status}`);
  return res.json().catch(() => null);
}

/** Artists asked about in one release search. MusicBrainz is often busy, so fewer, bigger requests get far more done. */
export const RELEASE_BATCH = 20;
/** The most results MusicBrainz returns to one search. */
const MAX_RESULTS = 100;

/**
 * Albums and EPs by any of these artists first released between two dates (YYYY-MM-DD), from MusicBrainz, in one
 * search. If there are too many results for one reply, the artists are split in two and asked about again.
 * MusicBrainz allows about one request a second; `wait` runs before each.
 */
export async function artistReleases(
  names: string[],
  from: string,
  to: string,
  f: typeof fetch = fetch,
  wait: () => Promise<void> = pause,
): Promise<FoundRelease[]> {
  const acts = names.filter((n) => artistKey(n));
  if (!acts.length) return [];
  const q = `artist:(${acts.map(quoted).join(" OR ")}) AND firstreleasedate:[${from} TO ${to}] AND (primarytype:album OR primarytype:ep)`;
  await wait();
  const body = await mbGet<{ count?: number; "release-groups"?: MbReleaseGroup[] }>("release-group", { query: q, limit: String(MAX_RESULTS) }, f, 6);
  // An unreadable reply is not "no releases": leave these artists to be asked about again.
  if (!body) throw new Error("MusicBrainz sent an unreadable reply");
  if ((body.count ?? 0) > MAX_RESULTS && names.length > 1) {
    const half = Math.ceil(names.length / 2);
    return [...(await artistReleases(names.slice(0, half), from, to, f, wait)), ...(await artistReleases(names.slice(half), from, to, f, wait))];
  }
  return names.flatMap((name) => parseReleaseGroups(name, body["release-groups"] ?? [], from, to));
}

/** Keeps exact-dated studio albums and EPs credited to the artist (no live albums, compilations or remixes). */
export function parseReleaseGroups(name: string, groups: MbReleaseGroup[], from: string, to: string): FoundRelease[] {
  const key = artistKey(name);
  const out: FoundRelease[] = [];
  for (const g of groups) {
    const date = g["first-release-date"] ?? "";
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < from || date > to) continue;
    const type = g["primary-type"];
    if (type !== "Album" && type !== "EP") continue;
    if ((g["secondary-types"] ?? []).length) continue;
    const credits = (g["artist-credit"] ?? []).filter((c) => artistKey(c.artist?.name ?? c.name ?? "") === key);
    if (!credits.length || !g.title) continue;
    const artistIds = credits.map((c) => c.artist?.id).filter((id): id is string => !!id);
    out.push({ id: g.id, artistKey: key, title: g.title, type, date, artistIds });
  }
  return out;
}

// ---------- family tree ----------

type MbRelation = {
  type?: string;
  /** "backward" when the relationship runs from `artist` to the artist asked about. */
  direction?: string;
  begin?: string | null;
  end?: string | null;
  attributes?: string[];
  ended?: boolean | null;
  artist?: { id: string; name: string; "sort-name"?: string; type?: string | null };
};
export type MbArtist = {
  id: string;
  name: string;
  type?: string | null;
  "sort-name"?: string;
  "life-span"?: { begin?: string | null; end?: string | null; ended?: boolean | null };
  relations?: MbRelation[];
};

/** Bands with a longer list of members than this only have the first ones followed up. */
const MAX_MEMBERS = 15;
/** Membership attributes that aren't instruments. */
const NOT_INSTRUMENTS = new Set(["original", "founder", "additional", "guest", "minor", "eponymous", "solo", "principal"]);

/** Marks a member as passing through or helping out, rather than in the band proper. */
const MINOR = ["additional", "guest", "minor"];
const FOUNDING = ["original", "founder"];
const MEMBERSHIP = ["member of band", "collaboration"];
/** Someone who didn't found the band counts if they were in it for this share of its active years... */
const CORE_SHARE = 1 / 3;
/** ...or for this many years, so long spells in very old bands still count. */
const CORE_YEARS = 10;

/** A MusicBrainz date as a number of years. A year or month on its own runs to its end when it closes a spell. */
function when(date: string | null | undefined, closing = false): number | undefined {
  const m = /^(\d{4})(?:-(\d{2}))?/.exec(date ?? "");
  if (!m) return undefined;
  return m[2] ? Number(m[1]) + (Number(m[2]) - (closing ? 0 : 1)) / 12 : Number(m[1]) + (closing ? 1 : 0);
}

/** Total length of some spells, counting overlaps once. */
function covered(spells: [number, number][]): number {
  let total = 0;
  let reached = -Infinity;
  for (const [from, to] of [...spells].sort((a, b) => a[0] - b[0])) {
    total += Math.max(0, to - Math.max(from, reached));
    reached = Math.max(reached, to);
  }
  return total;
}

/**
 * The people who shaped a band, by MusicBrainz id: its founding members, and anyone in it for at least a third of its
 * active years or ten years. Years with nobody in the band (a hiatus) don't count as active. Touring and guest
 * members never count. With no dates to go by, a member stays in unless MusicBrainz says they left.
 */
export function corePeople(act: MbArtist, now = new Date()): Set<string> {
  const rows = (act.relations ?? []).filter((r) => r.artist && r.direction === "backward" && MEMBERSHIP.includes(r.type ?? ""));
  const has = (r: MbRelation, any: string[]) => (r.attributes ?? []).some((a) => any.includes(a));
  const proper = rows.filter((r) => !has(r, MINOR));
  const today = now.getUTCFullYear() + now.getUTCMonth() / 12;
  const life = act["life-span"];
  const start = when(life?.begin);
  const finish = when(life?.end, true) ?? today;
  const spell = (r: MbRelation): [number, number] | null => {
    const from = when(r.begin) ?? (r.end ? start : undefined);
    const to = when(r.end, true) ?? (r.ended ? undefined : finish);
    return from === undefined || to === undefined ? null : [from, Math.max(from, to)];
  };
  const spells = proper.map(spell).filter((x) => x !== null);
  // Only a full set of dates shows when the band was active; otherwise go by its whole life.
  const active = spells.length < proper.length && start !== undefined ? finish - start : covered(spells);
  const core = new Set<string>();
  for (const id of new Set(proper.map((r) => r.artist!.id))) {
    const mine = proper.filter((r) => r.artist!.id === id);
    const dated = mine.map(spell).filter((x) => x !== null);
    const years = covered(dated);
    if (mine.some((r) => has(r, FOUNDING)) || (dated.length ? years >= CORE_YEARS || years >= active * CORE_SHARE : !mine.some((r) => r.ended))) core.add(id);
  }
  return core;
}

const year = (d?: string | null) => Number(d?.slice(0, 4)) || undefined;

/** Everything a person records as: their own name, their bands, joint projects and stage names. */
export function partsOf(person: MbArtist): { id: string; name: string; part: Part }[] {
  const out = [{ id: person.id, name: person.name, part: { as: "self" } as Part }];
  for (const r of person.relations ?? []) {
    if (!r.artist || r.direction === "backward") continue;
    if (r.artist.type === "Orchestra" || r.artist.type === "Choir" || r.artist.type === "Character") continue;
    const as = r.type === "member of band" ? "member" : r.type === "collaboration" ? "collaborator" : r.type === "is person" ? "alias" : null;
    if (!as) continue;
    const instruments = as === "alias" ? [] : (r.attributes ?? []).filter((a) => !NOT_INSTRUMENTS.has(a)).map((a) => a.replace(/\s*\(.*\)$/, "")); // "drums (drum set)"
    // Someone who left and came back has a row for each spell: keep the whole span, and an open end if any spell has one.
    const again = out.find((o) => o.id === r.artist!.id);
    if (again) {
      const begins = [again.part.begin, year(r.begin)];
      const ends = [again.part.end, year(r.end)];
      again.part.begin = begins.every(Boolean) ? Math.min(...(begins as number[])) : undefined;
      again.part.end = ends.every(Boolean) ? Math.max(...(ends as number[])) : undefined;
      again.part.instruments = [...new Set([...(again.part.instruments ?? []), ...instruments])];
      continue;
    }
    out.push({ id: r.artist.id, name: r.artist.name, part: { as, begin: year(r.begin), end: year(r.end), instruments } });
  }
  return out;
}

/** The people who shaped an act: a band's core members, or the person using a stage name. */
export function peopleBehind(act: MbArtist): string[] {
  const core = corePeople(act);
  const ids = (act.relations ?? [])
    .filter((r) => r.direction === "backward" && (r.type === "is person" || (MEMBERSHIP.includes(r.type ?? "") && core.has(r.artist?.id ?? ""))))
    .flatMap((r) => (r.artist ? [r.artist.id] : []));
  return [...new Set(ids)].slice(0, MAX_MEMBERS);
}

/** A name in the Latin alphabet where there is one: MusicBrainz sort names ("Oleartchik, Max") always are. */
function readable(a: { name: string; "sort-name"?: string }): string {
  if (/\p{Script=Latin}/u.test(a.name) || !a["sort-name"]) return a.name;
  return a["sort-name"].split(", ").reverse().join(" ");
}

/** Acts linked to `act` through the people behind it. The same band under a new name doesn't count. */
export function familyLinks(act: MbArtist, people: MbArtist[]): FamilyLink[] {
  const renamed = new Set((act.relations ?? []).filter((r) => r.type === "artist rename").map((r) => r.artist?.id));
  const found = new Map<string, FamilyLink>();
  for (const person of people) {
    const parts = partsOf(person);
    const from = parts.find((p) => p.id === act.id)?.part;
    if (!from) continue;
    for (const to of parts) {
      const key = artistKey(to.name);
      if (to.id === act.id || renamed.has(to.id) || !key || key === artistKey(act.name)) continue;
      const link = found.get(to.id) ?? { key, name: to.name, mbid: to.id, people: [] };
      link.people.push({ name: readable(person), mbid: person.id, core: true, ...(person["life-span"]?.ended ? { dead: true } : {}), from, to: to.part });
      found.set(to.id, link);
    }
  }
  return [...found.values()];
}

/** An artist takes several requests and one refusal loses them all, so family lookups are more patient. */
const FAMILY_RETRIES = 6;
const pause = () => new Promise<void>((r) => setTimeout(r, 1100));
const quoted = (s: string) => `"${s.replace(/["\\]/g, " ").trim()}"`;

export class OutOfTime extends Error {}

/**
 * Side projects, other bands and solo work of the people behind an artist. Names are often shared, so the artist
 * is found through an album readers play by them; with no such album in MusicBrainz it returns null.
 * One request to find the artist, one to read it and one per member, about a second apart. Gives up with an OutOfTime error once `until` (ms) has passed.
 */
export async function artistFamily(name: string, albums: string[], f: typeof fetch = fetch, wait: () => Promise<void> = pause, until = Infinity): Promise<{ mbid: string; links: FamilyLink[] } | null> {
  // Last.fm drops the "and" or "&" from some names: "~2" lets the search skip a word, and names are compared without it.
  const bare = (s?: string) => artistKey(s ?? "").replace(/\band /g, "");
  const key = bare(name);
  let mbid: string | undefined;
  const turn = async () => {
    if (Date.now() >= until) throw new OutOfTime();
    await wait();
  };
  for (const title of albums) {
    await turn();
    const body = await mbGet<{ "release-groups"?: MbReleaseGroup[] }>(
      "release-group",
      { query: `releasegroup:${quoted(title)} AND artist:${quoted(name)}~2`, limit: "10" },
      f,
      FAMILY_RETRIES,
    );
    const ids = (body?.["release-groups"] ?? [])
      .filter((g) => artistKey(g.title ?? "") === artistKey(title))
      .flatMap((g) => g["artist-credit"] ?? [])
      .filter((c) => bare(c.artist?.name) === key || bare(c.name) === key)
      .flatMap((c) => c.artist?.id ?? []);
    // Two artists of the same name with an album of the same name (often self-titled): try the next album.
    if (new Set(ids).size === 1) {
      mbid = ids[0];
      break;
    }
  }
  if (!mbid) return null;
  const read = async (id: string) => {
    await turn();
    return mbGet<MbArtist>(`artist/${id}`, { inc: "artist-rels" }, f, FAMILY_RETRIES);
  };
  const act = await read(mbid);
  if (!act) throw new Error("MusicBrainz sent an unreadable reply");
  const people: MbArtist[] = act.type === "Person" ? [act] : [];
  for (const id of peopleBehind(act)) {
    const person = await read(id);
    if (person) people.push(person);
  }
  return { mbid, links: familyLinks(act, people) };
}

/** Whether MusicBrainz credits an album of this title to exactly this artist. */
export async function albumIsBy(mbid: string, title: string, f: typeof fetch = fetch): Promise<boolean> {
  const body = await mbGet<{ "release-groups"?: MbReleaseGroup[] }>("release-group", { query: `arid:${mbid} AND releasegroup:${quoted(title)}`, limit: "25" }, f, FAMILY_RETRIES);
  return (body?.["release-groups"] ?? []).some((g) => artistKey(g.title ?? "") === artistKey(title));
}

/** The people who shaped a band (see corePeople), looked up by its MusicBrainz id. */
export async function bandCore(mbid: string, f: typeof fetch = fetch): Promise<Set<string>> {
  const act = await mbGet<MbArtist>(`artist/${mbid}`, { inc: "artist-rels" }, f, FAMILY_RETRIES);
  if (!act) throw new Error("MusicBrainz sent an unreadable reply");
  return corePeople(act);
}

// ---------- Spotify links ----------

type MbRelease = {
  title?: string;
  status?: string | null;
  date?: string;
  country?: string | null;
  disambiguation?: string;
  relations?: { ended?: boolean; url?: { resource?: string } }[];
};

/** A title without its edition: "Album (Deluxe)" is "Album". */
const plainTitle = (t: string) => t.replace(/\s*[([][^)\]]*[)\]]\s*/g, " ").trim() || t;
/** Release countries that include the UK: worldwide, Europe and the UK itself. */
const UK_REGIONS = ["XW", "XE", "GB"];

/** The Spotify page of the release closest to the plain album as sold in the UK. */
export function pickSpotify(releases: MbRelease[]): string | null {
  const found = releases.flatMap((r) =>
    (r.relations ?? []).flatMap((rel) => {
      const id = /^https?:\/\/open\.spotify\.com\/(?:intl-[a-z-]+\/)?album\/([A-Za-z0-9]{22})/.exec(rel.url?.resource ?? "")?.[1];
      if (!id || rel.ended) return [];
      const note = `${r.title ?? ""} ${r.disambiguation ?? ""}`;
      const penalty =
        (r.status && r.status !== "Official" ? 8 : 0) +
        (/\b(clean|censored|edited|instrumental)\b/i.test(note) ? 4 : 0) +
        (r.country && !UK_REGIONS.includes(r.country) ? 2 : 0) +
        (plainTitle(r.title ?? "") !== r.title || r.disambiguation ? 1 : 0);
      return [{ url: `https://open.spotify.com/album/${id}`, penalty, date: r.date || "9999" }];
    }),
  );
  return found.sort((a, b) => a.penalty - b.penalty || a.date.localeCompare(b.date))[0]?.url ?? null;
}

/**
 * An album's Spotify page, from the streaming links MusicBrainz keeps for each release. Artist and title must both
 * match. Null when there's no link, or when the artist has several albums of that title and it can't tell which is meant.
 */
export async function spotifyAlbum(artist: string, title: string, f: typeof fetch = fetch, wait: () => Promise<void> = pause): Promise<string | null> {
  const plain = plainTitle(title);
  const bare = (s?: string) => artistKey(s ?? "").replace(/\band /g, "");
  await wait();
  const body = await mbGet<{ "release-groups"?: MbReleaseGroup[] }>("release-group", { query: `releasegroup:${quoted(plain)} AND artist:${quoted(artist)}~2`, limit: "25" }, f);
  if (!body) throw new Error("MusicBrainz sent an unreadable reply");
  const groups = (body["release-groups"] ?? []).filter(
    (g) =>
      g["primary-type"] !== "Single" &&
      artistKey(plainTitle(g.title ?? "")) === artistKey(plain) &&
      (g["artist-credit"] ?? []).some((c) => bare(c.artist?.name) === bare(artist) || bare(c.name) === bare(artist)),
  );
  // A studio album first, then an EP, then live albums and compilations.
  const rank = (g: MbReleaseGroup) => (g["secondary-types"]?.length ? 2 : g["primary-type"] === "Album" ? 0 : 1);
  const best = Math.min(...groups.map(rank));
  const same = groups.filter((g) => rank(g) === best);
  if (same.length !== 1) return null;
  await wait();
  const releases = await mbGet<{ releases?: MbRelease[] }>("release", { "release-group": same[0].id, inc: "url-rels", limit: "100" }, f);
  if (!releases) throw new Error("MusicBrainz sent an unreadable reply");
  return pickSpotify(releases.releases ?? []);
}
