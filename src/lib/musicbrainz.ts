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
  for (let attempt = 0; res.status === 503 && attempt < retries; attempt++) {
    const wait = Number(res.headers.get("retry-after")) * 1000 || 2000 * 2 ** attempt;
    await new Promise((r) => setTimeout(r, Math.min(wait, 10000)));
    res = await f(url, { headers });
  }
  if (!res.ok) throw new Error(`MusicBrainz ${res.status}`);
  return res.json().catch(() => null);
}

/**
 * Albums and EPs by an artist first released between two dates (YYYY-MM-DD), from MusicBrainz.
 * MusicBrainz allows about one request a second; the caller spaces calls out.
 */
export async function artistReleases(name: string, from: string, to: string, f: typeof fetch = fetch): Promise<FoundRelease[]> {
  const q = `artist:"${name.replace(/"/g, "")}" AND firstreleasedate:[${from} TO ${to}] AND (primarytype:album OR primarytype:ep)`;
  const body = await mbGet<{ "release-groups"?: MbReleaseGroup[] }>("release-group", { query: q, limit: "25" }, f);
  return parseReleaseGroups(name, body?.["release-groups"] ?? [], from, to);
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
  artist?: { id: string; name: string; type?: string | null };
};
export type MbArtist = {
  id: string;
  name: string;
  type?: string | null;
  "life-span"?: { ended?: boolean | null };
  relations?: MbRelation[];
};

/** Bands with a longer list of members than this only have the first ones followed up. */
const MAX_MEMBERS = 15;
/** Membership attributes that aren't instruments. */
const NOT_INSTRUMENTS = new Set(["original", "founder", "additional", "guest", "minor", "eponymous", "solo", "principal"]);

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

/** The people behind an act: a band's members, or the person using a stage name. */
export function peopleBehind(act: MbArtist): string[] {
  const ids = (act.relations ?? [])
    .filter((r) => r.direction === "backward" && ["member of band", "collaboration", "is person"].includes(r.type ?? ""))
    .flatMap((r) => (r.artist ? [r.artist.id] : []));
  return [...new Set(ids)].slice(0, MAX_MEMBERS);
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
      link.people.push({ name: person.name, mbid: person.id, ...(person["life-span"]?.ended ? { dead: true } : {}), from, to: to.part });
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
