import { isKidsOrXmas } from "./genre";
import { type IssueAlbum } from "./issue";
import { type Discovery, jointActs, startingAlbum } from "./discover";
import { albumKey, type ArtistInfo } from "./lastfm";
import { listOf } from "./text";

/**
 * "Family tree": a few acts a week made by someone from a band the reader plays, such as a side project,
 * an earlier band or solo work. Every link is a relationship recorded in MusicBrainz, never a guess.
 */

/** How a person is tied to an act: in the band, on a joint project, under their own name, or under a stage name. */
export type Part = {
  as: "member" | "collaborator" | "self" | "alias";
  /** Years, when MusicBrainz has them. */
  begin?: number;
  end?: number;
  instruments?: string[];
};
/** Someone who links the reader's artist (`from`) to the other act (`to`). */
export type Relative = {
  name: string;
  mbid: string;
  dead?: boolean;
  /** Set once checked as someone who shaped the reader's band. Missing on links saved before that rule. */
  core?: boolean;
  from: Part;
  to: Part;
};
/** An act linked to one of the reader's artists, and everyone they have in common. */
export type FamilyLink = { key: string; name: string; mbid: string; people: Relative[] };

/** Picks per week. */
export const FAMILY_PER_ISSUE = 3;
/** Only the best FAMILY_SHORTLIST candidates with a well-reviewed album are checked for plays and identity. */
export const FAMILY_SHORTLIST = 40;

export type FamilyCandidate = { link: FamilyLink; from: string; /** MusicBrainz id of `from`. */ fromMbid: string | null; score: number };
export type FamilyPick = {
  artistKey: string;
  artist: string;
  mbid: string;
  /** The reader's own artist it is linked to. */
  from: string;
  people: Relative[];
  album: Discovery["album"];
};

/** Every act linked to the reader's artists, best first: artists they play most, then those sharing more people. */
export function rankFamily(opts: {
  /** The reader's artists, without any the kids' music filter hides. */
  top: { name: string; mbid: string | null; weight: number; links: FamilyLink[] }[];
  /** Artist keys to leave out: anyone the reader is known to have played, and past picks. */
  exclude: Set<string>;
  /** The reader's artists behind past picks, once per pick: each use halves its turn, so the picks move around. */
  used: string[];
}): FamilyCandidate[] {
  const best = new Map<string, FamilyCandidate>();
  for (const a of opts.top) {
    const turns = 2 ** opts.used.filter((u) => u === a.name).length;
    for (const link of a.links) {
      if (opts.exclude.has(link.key)) continue;
      const score = (a.weight / turns) * (1 + 0.1 * (Math.min(link.people.length, 5) - 1));
      const cur = best.get(link.key);
      if (!cur || score > cur.score) best.set(link.key, { link, from: a.name, fromMbid: a.mbid, score });
    }
  }
  return [...best.values()].sort((a, b) => b.score - a.score);
}

/**
 * The week's picks: the best candidates with a well-reviewed album that the reader has never played,
 * each from a different one of their artists where possible.
 * Reviews are matched by name, so `madeBy` confirms the album really is by this act and not a namesake.
 * `core` gives the people who shaped a band: whoever links the two must be one of them in the recommended act too,
 * and in the reader's band if the saved link is too old to have been checked. `stop` ends the search early, out of time.
 */
export async function chooseFamily(opts: {
  candidates: FamilyCandidate[];
  albums: IssueAlbum[];
  hideKids: boolean;
  info: (name: string) => Promise<ArtistInfo | null>;
  madeBy: (mbid: string, title: string) => Promise<boolean>;
  core: (mbid: string) => Promise<Set<string>>;
  stop?: () => boolean;
  /** Told of each candidate `core` or `madeBy` turned down. */
  ruledOut?: (c: FamilyCandidate) => Promise<void>;
  /** Picks wanted: fewer than a full week when topping one up. */
  want?: number;
}): Promise<FamilyPick[]> {
  const byArtist = new Map<string, IssueAlbum[]>();
  for (const al of opts.albums) byArtist.set(al.artistKey, [...(byArtist.get(al.artistKey) ?? []), al]);
  const shortlist = opts.candidates
    .flatMap((c) => {
      const album = startingAlbum(byArtist.get(c.link.key) ?? []);
      return album ? [{ ...c, album }] : [];
    })
    .slice(0, FAMILY_SHORTLIST);
  const picks: FamilyPick[] = [];
  const seen = new Set<string>();
  // An artist without a pick yet comes before anyone's second (the sort keeps the ranking otherwise).
  const next = () =>
    shortlist
      .filter((r) => !seen.has(r.link.mbid) && !picks.some((p) => p.artistKey === r.link.key))
      .sort((a, b) => Number(picks.some((p) => p.from === a.from)) - Number(picks.some((p) => p.from === b.from)))[0];
  for (let r = next(); r && picks.length < (opts.want ?? FAMILY_PER_ISSUE) && !opts.stop?.(); r = next()) {
    const { link, from, fromMbid, album } = r;
    seen.add(link.mbid);
    const info = await opts.info(link.name);
    if (!info || info.plays !== 0 || (opts.hideKids && isKidsOrXmas(link.name, info.tags))) continue;
    const acts = await Promise.all(jointActs(link.name).map(opts.info));
    if (acts.some((a) => a && a.plays !== 0)) continue;
    const inBand = (x: Part) => x.as === "member" || x.as === "collaborator";
    let people = link.people;
    const unchecked = (p: Relative) => !p.core && inBand(p.from);
    if (people.some(unchecked)) {
      const core = fromMbid ? await opts.core(fromMbid) : new Set<string>();
      people = people.filter((p) => !unchecked(p) || core.has(p.mbid));
    }
    if (people.some((p) => inBand(p.to))) {
      const core = await opts.core(link.mbid);
      people = people.filter((p) => !inBand(p.to) || core.has(p.mbid));
    }
    people = people.map((p) => ({ ...p, core: true }));
    if (!people.length || !(await opts.madeBy(link.mbid, album.title))) {
      await opts.ruledOut?.(r);
      continue;
    }
    picks.push({
      artistKey: link.key,
      artist: link.name,
      mbid: link.mbid,
      from,
      people,
      album: { ...album, key: albumKey(link.name, album.title) },
    });
  }
  return picks;
}

/** At most three names, then "and 2 others". */
function names(people: Relative[]): string {
  const all = people.map((p) => p.name);
  return all.length > 3 ? listOf([...all.slice(0, 2), `${all.length - 2} others`]) : listOf(all);
}

/** The instruments a person is credited with in both acts, or in the only one that says. */
export function plays(p: Relative): string[] {
  const a = p.from.instruments ?? [];
  const b = p.to.instruments ?? [];
  if (!a.length || !b.length) return a.length ? a : b;
  return a.filter((i) => b.includes(i));
}

/**
 * The connection in plain words, naming the people and the reader's artist.
 * "Has been a member" stays true whether or not they've left: MusicBrainz often doesn't record that someone has.
 */
export function connection(from: string, to: string, people: Relative[]): string {
  const inBand = people.filter((p) => p.from.as === "member" && p.to.as === "member");
  if (inBand.length > 1) return `${names(inBand)} have ${inBand.length > 2 ? "all" : "both"} been members of ${from} and ${to}.`;
  // One person tells the story best: a band member if there is one.
  const p = inBand[0] ?? people[0];
  if (!p) return "";
  const has = p.dead ? "was" : "has been";
  const part = (x: Part, act: string) => (x.as === "collaborator" ? `${p.dead ? "" : "has "}collaborated on ${act}` : `${has} a member of ${act}`);
  const instruments = plays(p);
  const who = instruments.length ? `${p.name} (${listOf(instruments)})` : p.name;
  const group = (x: Part) => x.as === "member" || x.as === "collaborator";

  if (group(p.from) && group(p.to)) {
    if (p.from.as === "member" && p.to.as === "member") {
      if (p.to.end && p.from.begin && p.to.end <= p.from.begin) return `${who} was in ${to} before joining ${from}.`;
      if (p.from.end && p.to.begin && p.from.end <= p.to.begin) return `${who} was in ${from}, then joined ${to}.`;
      return `${who} ${has} a member of both ${from} and ${to}.`;
    }
    return `${who} ${part(p.from, from)} and ${part(p.to, to)}.`;
  }
  if (group(p.from)) {
    return p.to.as === "self"
      ? `${who} ${part(p.from, from)}. This is their music under their own name.`
      : `${who} ${part(p.from, from)}. ${to} is a name they record under.`;
  }
  if (p.from.as === "self") {
    return p.to.as === "alias" ? `${to} is another name ${p.name} ${p.dead ? "recorded" : "records"} under.` : `${from}, who you play, ${part(p.to, to)}.`;
  }
  const records = p.dead ? "recorded" : "records";
  if (p.to.as === "alias") return `${p.name} ${records} as both ${from} and ${to}.`;
  if (p.to.as === "self") return `${from} is a name used by ${p.name}. This is their music under their own name.`;
  return `${p.name}, who ${records} as ${from}, ${part(p.to, to)}.`;
}
