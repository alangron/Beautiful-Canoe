import { isKidsOrXmas } from "./genre";
import { albumKey, type ArtistInfo } from "./lastfm";
import { type IssueAlbum, notAnAlbum, startHere } from "./issue";

/**
 * "New to you": one artist a week the reader has never played, chosen from Last.fm's similar artists.
 * An artist similar to several of the reader's favourites beats one that is close to a single favourite.
 */

/** Similar artists of the reader's top DISCOVER_TOP_ARTISTS artists are considered. */
export const DISCOVER_TOP_ARTISTS = 100;
/** Last.fm's long tail of faint matches says little, so weaker ones don't count. */
export const DISCOVER_MIN_MATCH = 0.1;
/** Only the best DISCOVER_SHORTLIST candidates have their plays and listeners looked up. */
export const DISCOVER_SHORTLIST = 80;
/** A reader who has played all of those gets a second look, down to this many. */
export const DISCOVER_DEEPER = 300;
/** Artists with more Last.fm listeners than this are marked down: the reader has probably heard of them. */
export const DISCOVER_POPULAR = 500_000;

export type SimilarArtist = { key: string; name?: string; match: number };
export type Candidate = { key: string; name: string; score: number; because: string[] };
export type Discovery = { artistKey: string; artist: string; because: string[]; album: IssueAlbum };

/** Every artist similar to the reader's top artists, best first, with the favourites that led to it. */
export function rankCandidates(opts: {
  /** The reader's artists, without any the kids' music filter hides. */
  top: { name: string; weight: number; similar: SimilarArtist[] }[];
  /** Artist keys to leave out: anyone the reader is known to have played, and past picks. */
  exclude: Set<string>;
}): Candidate[] {
  const found = new Map<string, { name: string; score: number; from: { name: string; score: number }[] }>();
  for (const a of [...opts.top].sort((x, y) => y.weight - x.weight).slice(0, DISCOVER_TOP_ARTISTS)) {
    for (const s of a.similar) {
      if (!s.name || s.match < DISCOVER_MIN_MATCH || opts.exclude.has(s.key)) continue;
      const score = s.match * a.weight;
      const cur = found.get(s.key) ?? { name: s.name, score: 0, from: [] };
      cur.score += score;
      cur.from.push({ name: a.name, score });
      found.set(s.key, cur);
    }
  }
  return [...found.entries()]
    .map(([key, c]) => ({
      key,
      name: c.name,
      score: c.score,
      because: c.from.sort((x, y) => y.score - x.score).slice(0, 3).map((f) => f.name),
    }))
    .sort((a, b) => b.score - a.score);
}

/** 1 up to DISCOVER_POPULAR listeners, then falling: four times as many listeners halves the score. */
export function popularityFactor(listeners: number): number {
  return listeners <= DISCOVER_POPULAR ? 1 : Math.sqrt(DISCOVER_POPULAR / listeners);
}

/** The album to start with: an editors' pick first, then the best reviewed, then the newest. */
export function startingAlbum(albums: IssueAlbum[]): IssueAlbum | undefined {
  return albums
    .filter((al) => al.acclaimed && al.studio !== false && al.scores.length > 0 && !notAnAlbum(al.title))
    .sort(startHere)[0];
}

/** The acts in a joint credit ("Freddie Gibbs & Madlib"), or none for a single act. */
export function jointActs(name: string): string[] {
  const parts = name.split(/\s+(?:&|feat\.?|ft\.?|with|x)\s+|,\s+/i).filter(Boolean);
  return parts.length > 1 ? parts : [];
}

/**
 * The week's pick. Only candidates with a well-reviewed album count, so there is always an obvious place to start.
 * `info` gives a candidate's Last.fm listeners, tags and the reader's exact plays; one it can't find is passed over.
 * Only an artist with no plays at all will do, and for a joint credit, none of its acts may have been played either.
 * `range` is the part of the shortlist to look through.
 */
export async function chooseDiscovery(opts: {
  candidates: Candidate[];
  albums: IssueAlbum[];
  hideKids: boolean;
  info: (name: string) => Promise<ArtistInfo | null>;
  range?: [from: number, to: number];
}): Promise<Discovery | null> {
  const byArtist = new Map<string, IssueAlbum[]>();
  for (const al of opts.albums) byArtist.set(al.artistKey, [...(byArtist.get(al.artistKey) ?? []), al]);
  const shortlist = opts.candidates
    .map((c) => ({ c, album: startingAlbum(byArtist.get(c.key) ?? []) }))
    .filter((x): x is { c: Candidate; album: IssueAlbum } => !!x.album)
    .slice(...(opts.range ?? [0, DISCOVER_SHORTLIST]));
  let best: { score: number; pick: Discovery } | null = null;
  for (const { c, album } of shortlist) {
    // Already beaten: listener numbers can only lower a score, and the rest of the list scores no higher.
    if (best && c.score <= best.score) break;
    const info = await opts.info(c.name);
    if (!info || info.plays !== 0 || (opts.hideKids && isKidsOrXmas(c.name, info.tags))) continue;
    const score = c.score * popularityFactor(info.listeners);
    if (!best || score > best.score) {
      const acts = await Promise.all(jointActs(c.name).map(opts.info));
      if (acts.some((a) => a && a.plays !== 0)) continue;
      best = { score, pick: { artistKey: c.key, artist: c.name, because: c.because, album: { ...album, key: albumKey(c.name, album.title) } } };
    }
  }
  return best?.pick ?? null;
}
