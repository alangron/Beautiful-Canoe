import { type City, cityByKey, matchCity } from "./cities";
import type { Relative } from "./family";
import { WIKI_SOURCE } from "./highlights";
import { genreFor, isKidsOrXmas, isXmasHeadline, MORE_SECTION, readerSections } from "./genre";
import { artistKey, isTrackingPixel } from "./text";
import { ticketLink } from "./tickets";
import { buildHomework, type Starter, type Homework } from "./homework";

/** A new reader's first issue is ready once this share of their artists has been looked up. */
const READY_SHARE = 0.9;

export type IssueReader = {
  homeCity: string;
  city2: string | null;
  city3: string | null;
  hideKids: boolean;
  createdAt: Date;
  confirmedAt?: Date | null;
  /** Null until their first issue email; optional so test fixtures can leave it out. */
  lastEmailedAt?: Date | null;
};
export type IssueArtist = {
  key: string;
  name: string;
  tags: string[];
  gigsFirstAt: Date | null;
  /** When tags and gigs were last looked up; null = not yet (a new reader's issue is still being built). */
  tagsAt?: Date | null;
  gigsAt?: Date | null;
  /** Last.fm's similar artists (keys, 0–1 match), for "If you like X". */
  similar?: { key: string; name?: string; match: number }[];
  /** Albums to start with, for "Do your homework". startersAt null = not looked up yet. */
  starters?: Starter[];
  startersAt?: Date | null;
};
export type IssueArticle = {
  url: string;
  title: string;
  source: string;
  publishedAt: Date;
  artistKeys: string[];
  kind?: string;
  summary?: string | null;
  imageUrl?: string | null;
};
export type IssueRelease = {
  artistKey: string;
  title: string;
  type: string;
  date: string;
  scores: { source: string; text: string; url: string | null }[];
  wikiUrl: string | null;
};
export type ReleaseRow = {
  artist: string;
  title: string;
  type: string;
  date: string;
  scores: { source: string; text: string; url: string | null }[];
  wikiUrl: string | null;
  deezerUrl: string;
  spotifyUrl: string;
  cover?: string | null;
};
/** An act playing the reader's home city soon with a critically acclaimed album, whatever the reader's plays. */
export type Pick = {
  artist: string;
  date: string;
  venue: string;
  link: string | null;
  soldOut: boolean;
  album: { title: string; year: number | null; scores: { source: string; text: string; url: string | null }[]; wikiUrl: string | null; deezerUrl: string; spotifyUrl: string; cover?: string | null };
  albumPlays: number;
  follows: boolean;
  /** The gig's id, for "I'm going". */
  gigId: string;
  going: boolean;
};
/** A gig in the home city by an act similar to one the reader plays a lot: "If you like X". */
export type LikePick = {
  artist: string;
  /** The reader's own artist this act is similar to. */
  because: string;
  date: string;
  venue: string;
  link: string | null;
  soldOut: boolean;
  gigId: string;
  going: boolean;
  deezerUrl: string;
  spotifyUrl: string;
  /** A photo of the act. */
  photo?: string | null;
};
/** "New to you": this week's artist the reader has never played, with an acclaimed album to start with. */
export type NewToYou = {
  artist: string;
  /** Up to three of the reader's own artists that led to this one, strongest first. */
  because: string[];
  album: { title: string; year: number | null; scores: { source: string; text: string; url: string | null }[]; wikiUrl: string | null; deezerUrl: string; spotifyUrl: string; cover?: string | null };
};
/** "Family tree": an act the reader has never played, sharing people with one they do play. */
export type FamilyTreePick = {
  artist: string;
  /** The reader's own artist it is linked to, and the people in common (see `connection` in family.ts). */
  from: string;
  people: Relative[];
  album: { title: string; year: number | null; scores: { source: string; text: string; url: string | null }[]; wikiUrl: string | null; deezerUrl: string; spotifyUrl: string; cover?: string | null };
};
/** A saved "Family tree" pick, as chosen by the family tree job. */
export type IssueFamilyPick = {
  artist: string;
  from: string;
  people: Relative[];
  album: { title: string; year: number | null; scores: { source: string; text: string; url: string | null }[]; wikiUrl: string | null };
};
/** A saved weekly pick, as chosen by the discover job. */
export type IssueDiscovery = {
  artist: string;
  because: string[];
  album: { title: string; year: number | null; scores: { source: string; text: string; url: string | null }[]; wikiUrl: string | null };
};
export type IssueGig = {
  id: string;
  artistKey: string;
  date: string;
  venue: string;
  city: string;
  lat: number | null;
  lon: number | null;
  lineup: string[];
  ticketUrl: string | null;
  soldOut: boolean;
  firstSeenAt: Date;
  eventName?: string | null;
  /** When the reader said they're going. */
  markedAt?: Date | null;
};

export type IssueReaderAlbum = { albumKey: string; artistKey: string; title: string; plays: number; recentPlays?: number; artistName?: string | null };
/** An all-time favourite album the reader has barely played in the past year. */
export type Rediscover = { artist: string; title: string; plays: number; recentPlays: number; deezerUrl: string; spotifyUrl: string; cover?: string | null };
const STOP = new Set(
  "a an and the of to in on at for with by from as is are be his her their its new first after over off up out into this that it watch listen hear video share shares shared announce announces announced".split(" "),
);
const words = (t: string) =>
  new Set(
    t
      .toLowerCase()
      .replace(/[\u2018\u2019']s\b/g, "")
      .split(/[^\p{L}\p{N}]+/u)
      .filter((w) => w.length > 2 && !STOP.has(w)),
  );

/**
 * One item per story: headlines about the same lead artist within three days whose words mostly overlap
 * are merged, keeping the one with a summary (else the earliest) and linking the others as "also".
 */
export function mergeSameStory(heads: Headline[]): Headline[] {
  const ordered = [...heads].sort((a, b) => Number(!!b.summary) - Number(!!a.summary) || a.date.getTime() - b.date.getTime());
  const out: (Headline & { w: Set<string> })[] = [];
  for (const h of ordered) {
    const w = words(h.title);
    const same = out.find((o) => {
      if (o.artistKeys[0] !== h.artistKeys[0] || Math.abs(o.date.getTime() - h.date.getTime()) > 3 * DAY) return false;
      const shared = [...w].filter((x) => o.w.has(x)).length;
      const fewest = Math.min(w.size, o.w.size);
      return fewest >= 2 && shared >= Math.min(3, fewest) && shared / fewest >= 0.5;
    });
    if (same) {
      if (same.source !== h.source) same.also = [...(same.also ?? []), { source: h.source, url: h.url }];
      same.image ??= h.image;
    } else out.push({ ...h, w });
  }
  return out.map((h) => {
    const { w, ...rest } = h;
    void w;
    return rest;
  });
}

/**
 * At most `max` items naming any one artist, in the order given (best first). An item naming
 * several artists counts towards each of them, and is left out if any is already at the limit.
 */
export function limitPerArtist(items: Headline[], max: number): Headline[] {
  const count = new Map<string, number>();
  return items.filter((h) => {
    if (h.artistKeys.some((k) => (count.get(k) ?? 0) >= max)) return false;
    h.artistKeys.forEach((k) => count.set(k, (count.get(k) ?? 0) + 1));
    return true;
  });
}

/** Compilations, live albums, box sets and soundtracks: not where to start with an act. */
export function notAnAlbum(title: string): boolean {
  return /greatest hits|best of|\blive (at|in|from|[0-9])|\blive$|anthology|collection|sessions|volumes|box set|b-sides|rarities|demos|singles|soundtrack|\bost\b|1[0-9]{3}\s*[-–]\s*[0-9]|[0-9]{2}\s*[-–]\s*[’']?[0-9]{2}/i.test(title);
}

/** 1 when an outlet made the album a pick (Best New Music, Album of the Week, a classic). */
const editorsPick = (al: IssueAlbum) =>
  al.scores.some((s) => s.source !== WIKI_SOURCE && /best new music|album of the week|classic/i.test(s.text)) ? 1 : 0;

/** Wikipedia's line of highlights isn't a review. */
const reviewCount = (al: IssueAlbum) => al.scores.filter((s) => s.source !== WIKI_SOURCE).length;

/** Sorts an artist's acclaimed albums by where to start: editors' picks, then most reviewed, then newest. */
export const startHere = (x: IssueAlbum, y: IssueAlbum) =>
  editorsPick(y) - editorsPick(x) || reviewCount(y) - reviewCount(x) || (y.year ?? 0) - (x.year ?? 0);

export type IssueAlbum = {
  key: string;
  artistKey: string;
  title: string;
  year: number | null;
  studio: boolean | null;
  acclaimed: boolean | null;
  scores: { source: string; text: string; url: string | null }[];
  wikiUrl: string | null;
};
export type Gap = {
  artist: string;
  title: string;
  year: number | null;
  plays: number;
  favourite: { title: string; plays: number };
  scores: { source: string; text: string; url: string | null }[];
  wikiUrl: string | null;
  deezerUrl: string;
  spotifyUrl: string;
  cover?: string | null;
};

export type Headline = {
  artistKeys: string[];
  artists: string[];
  title: string;
  url: string;
  source: string;
  date: Date;
  /** The outlet's own standfirst from its feed, trimmed. */
  summary: string | null;
  /** A picture from the outlet's feed, if it had one. */
  image?: string | null;
  /** The same story from other outlets. */
  also?: { source: string; url: string }[];
};
export type GigRow = {
  date: string;
  artist: string;
  support: string[];
  venue: string;
  city: string;
  link: string | null;
  soldOut: boolean;
  /** The gig's id, for "I'm going". */
  id: string;
  going: boolean;
};
export type IssueSection = { key: string; title: string; items: Headline[] };
export type Issue = {
  number: number;
  weekOf: Date;
  cities: City[];
  /** Headlines grouped under the reader's own top genres, most-listened first. Only non-empty sections. */
  sections: IssueSection[];
  lead: Headline | null;
  covered: string[];
  nothingNew: string[];
  justAnnounced: GigRow[];
  comingUp: GigRow[];
  gaps: Gap[];
  /** Albums and EPs out in the past fortnight, with their reviews so far. */
  outNow: ReleaseRow[];
  /** Exact-dated albums and EPs due in the next RADAR_DAYS days. */
  radar: ReleaseRow[];
  /** Live sessions, videos and video reviews from the past WATCH_DAYS days. */
  watch: Headline[];
  /** Acclaimed acts playing the home city in the next PICKS_DAYS days. */
  picks: Pick[];
  /** Home-city gigs by acts similar to the reader's top artists. */
  likePicks: LikePick[];
  /** The week's new artist, or null when the discover job found none. */
  newToYou: NewToYou | null;
  /** The week's side projects and related acts, best first. */
  familyTree: FamilyTreePick[];
  /** All-time favourite albums barely played in the past 12 months. */
  rediscover: Rediscover[];
  /** Upcoming gigs the reader said they're going to, soonest first. */
  yourTickets: GigRow[];
  /** Albums to play before each gig in yourTickets. */
  homework: Homework[];
  /** How many of the reader's artists have been looked up at least once. Below total = issue still being built. */
  /** building: a new reader's first issue is still being put together (never emailed, not every artist looked up yet). */
  progress: { checked: number; total: number; building: boolean };
};

const DAY = 86_400_000;
export const NEWS_DAYS = 10;
export const ANNOUNCED_DAYS = 14;
export const GIG_HORIZON_DAYS = 365;
/** Gaps: only artists among a reader's top GAP_TOP_ARTISTS, whose favourite album has at least GAP_MIN_TOP_PLAYS plays. */
export const GAP_TOP_ARTISTS = 40;
export const GAP_MIN_TOP_PLAYS = 30;
/** Loved, lately untouched: albums with at least REDISCOVER_MIN_PLAYS plays all time and at most REDISCOVER_MAX_RECENT in the past year. */
export const REDISCOVER_MIN_PLAYS = 50;
/** Lighter listeners, with too few albums over those bars to fill the section, get these instead. */
export const REDISCOVER_LIGHT_PLAYS = 25;
export const GAP_LIGHT_TOP_PLAYS = 15;
export const REDISCOVER_MAX_RECENT = 2;
export const REDISCOVER_COUNT = 3;
/** The favourites REDISCOVER_COUNT are taken from in turn, so the section changes each week. */
export const REDISCOVER_POOL = 15;
export const GAPS_PER_ISSUE = 3;
export const RADAR_DAYS = 365;
export const OUT_NOW_DAYS = 14;
export const WATCH_DAYS = 14;
/** One artist can't fill an issue: at most this many headlines (lead story included) and this many Watch items each. */
export const NEWS_PER_ARTIST = 2;
export const WATCH_PER_ARTIST = 1;
export const PICKS_DAYS = 182;
export const PICKS_PER_ISSUE = 8;
/** If you like X: from the reader's top LIKE_TOP_ARTISTS artists, Last.fm match at least LIKE_MIN_MATCH, up to LIKE_PER_ISSUE gigs. */
export const LIKE_TOP_ARTISTS = 100;
export const LIKE_MIN_MATCH = 0.25;
export const LIKE_PER_ISSUE = 6;

export function deezerSearch(artist: string, album: string): string {
  return `https://www.deezer.com/search/${encodeURIComponent(`${artist} ${album}`.trim())}`;
}

export function spotifySearch(artist: string, album: string): string {
  return `https://open.spotify.com/search/${encodeURIComponent(`${artist} ${album}`.trim())}`;
}

/** Album cover and real Deezer and Spotify pages found by the nightly jobs, keyed by coverKey(artist, title). */
export type Covers = Map<string, { coverUrl: string | null; deezerUrl: string | null; spotifyUrl?: string | null }>;

export function coverKey(artist: string, title: string): string {
  return `${artistKey(artist)}|${artistKey(title.replace(/\s*[([][^)\]]*[)\]]\s*/g, " "))}`;
}

/** Every album an issue shows with a listen link. */
export function shownAlbums(issue: Issue): { artist: string; title: string }[] {
  return [
    ...issue.outNow.map((r) => ({ artist: r.artist, title: r.title })),
    ...issue.radar.map((r) => ({ artist: r.artist, title: r.title })),
    ...issue.gaps.map((g) => ({ artist: g.artist, title: g.title })),
    ...issue.picks.map((p) => ({ artist: p.artist, title: p.album.title })),
    ...issue.rediscover.map((r) => ({ artist: r.artist, title: r.title })),
    ...issue.homework.flatMap((w) => w.acts.map((a) => ({ artist: a.artist, title: a.album.title }))),
    ...(issue.newToYou ? [{ artist: issue.newToYou.artist, title: issue.newToYou.album.title }] : []),
    ...issue.familyTree.map((p) => ({ artist: p.artist, title: p.album.title })),
    // "If you like" acts link their artist page (empty title).
    ...issue.likePicks.map((p) => ({ artist: p.artist, title: "" })),
  ];
}

/** Adds covers and real Deezer and Spotify links found by the nightly jobs. */
export function attachCovers(issue: Issue, covers: Covers): Issue {
  if (!covers.size) return issue;
  const row = <T extends { artist: string; title: string }>(r: T) => ({ ...r, ...albumLinks(covers, r.artist, r.title) });
  return {
    ...issue,
    outNow: issue.outNow.map(row),
    radar: issue.radar.map(row),
    gaps: issue.gaps.map(row),
    picks: issue.picks.map((p) => ({ ...p, album: { ...p.album, ...albumLinks(covers, p.artist, p.album.title) } })),
    rediscover: issue.rediscover.map(row),
    likePicks: issue.likePicks.map((p) => {
      const act = covers.get(coverKey(p.artist, ""));
      return { ...p, deezerUrl: act?.deezerUrl ?? p.deezerUrl, photo: act?.coverUrl ?? null };
    }),
    familyTree: issue.familyTree.map((p) => ({ ...p, album: { ...p.album, ...albumLinks(covers, p.artist, p.album.title) } })),
    homework: issue.homework.map((w) => ({
      ...w,
      acts: w.acts.map((a) => ({ ...a, album: { ...a.album, ...albumLinks(covers, a.artist, a.album.title) } })),
    })),
    newToYou: issue.newToYou && {
      ...issue.newToYou,
      album: { ...issue.newToYou.album, ...albumLinks(covers, issue.newToYou.artist, issue.newToYou.album.title) },
    },
  };
}

/** Listen links and cover for an album: the real album pages when known, else a search. */
export function albumLinks(covers: Covers | undefined, artist: string, title: string) {
  const c = covers?.get(coverKey(artist, title));
  return { deezerUrl: c?.deezerUrl ?? deezerSearch(artist, title), spotifyUrl: c?.spotifyUrl ?? spotifySearch(artist, title), cover: c?.coverUrl ?? null };
}

/**
 * Well-reviewed albums by artists the reader plays a lot but has barely played:
 * under 15 plays, or under 10% of their favourite album by that artist.
 * One per artist, rotated each issue so the picks change week to week.
 */
export function findGaps(opts: {
  number: number;
  rankedArtistKeys: string[];
  nameOf: (key: string) => string;
  readerAlbums: IssueReaderAlbum[];
  albums: IssueAlbum[];
  covers?: Covers;
}): Gap[] {
  const byArtist = new Map<string, IssueReaderAlbum[]>();
  for (const ra of opts.readerAlbums) {
    const list = byArtist.get(ra.artistKey) ?? [];
    list.push(ra);
    byArtist.set(ra.artistKey, list);
  }
  const plays = new Map(opts.readerAlbums.map((r) => [r.albumKey, r.plays]));
  const heavy: Gap[] = [];
  const light: Gap[] = [];
  for (const key of opts.rankedArtistKeys.slice(0, GAP_TOP_ARTISTS)) {
    const fav = (byArtist.get(key) ?? []).sort((a, b) => b.plays - a.plays)[0];
    if (!fav || fav.plays < GAP_LIGHT_TOP_PLAYS) continue;
    const isLight = fav.plays < GAP_MIN_TOP_PLAYS;
    const gap = opts.albums
      .filter((a) => a.artistKey === key && a.acclaimed && a.studio !== false && a.key !== fav.albumKey && !notAnAlbum(a.title))
      .map((a) => ({ a, n: plays.get(a.key) ?? 0 }))
      // Under 15 plays means little next to a favourite with 20.
      .filter(({ n }) => (!isLight && n < 15) || n < fav.plays * 0.1)
      .sort((x, y) => x.n - y.n || (y.a.year ?? 0) - (x.a.year ?? 0))[0];
    if (!gap) continue;
    const artist = opts.nameOf(key);
    (isLight ? light : heavy).push({
      artist,
      title: gap.a.title,
      year: gap.a.year,
      plays: gap.n,
      favourite: { title: fav.title, plays: fav.plays },
      scores: gap.a.scores,
      wikiUrl: gap.a.wikiUrl,
      ...albumLinks(opts.covers, artist, gap.a.title),
    });
  }
  return rotate(heavy.length >= GAPS_PER_ISSUE ? heavy : [...heavy, ...light], GAPS_PER_ISSUE, opts.number);
}

/** The next `count` items for this issue number, going round the list so each week's differ. */
function rotate<T>(list: T[], count: number, number: number): T[] {
  if (list.length <= count) return list;
  const start = ((number - 1) * count) % list.length;
  return Array.from({ length: count }, (_, i) => list[(start + i) % list.length]);
}

/** The Saturday that names the issue: the most recent Saturday on or before `d` (UTC). */
export function issueSaturday(d: Date): Date {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const back = (day.getUTCDay() + 1) % 7; // Sat=6 → 0, Sun=0 → 1, ...
  return new Date(day.getTime() - back * DAY);
}

/** Readers who confirmed before this keep the numbers they've already been sent, counted from the week they signed up. */
const FIRST_IS_ONE_SINCE = Date.UTC(2027, 0, 1);

/**
 * A reader's issue number: 1 for the week of their first email, then one more each Saturday. The first email goes out
 * the morning after they confirm, so for someone who confirms on a Friday that is the Saturday edition.
 */
export function issueNumber(reader: { createdAt: Date; confirmedAt?: Date | null }, now: Date): number {
  const confirmed = reader.confirmedAt;
  const start = confirmed && confirmed.getTime() >= FIRST_IS_ONE_SINCE ? new Date(confirmed.getTime() + DAY) : reader.createdAt;
  return Math.max(1, Math.round((issueSaturday(now).getTime() - issueSaturday(start).getTime()) / (7 * DAY)) + 1);
}

export function buildIssue(input: {
  reader: IssueReader;
  readerArtists: { artistKey: string; weight: number }[];
  artists: IssueArtist[];
  articles: IssueArticle[];
  gigs: IssueGig[];
  readerAlbums?: IssueReaderAlbum[];
  albums?: IssueAlbum[];
  releases?: IssueRelease[];
  /** Gigs near the home city by any act (for picks), and those acts' artist rows. */
  homeGigs?: IssueGig[];
  pickArtists?: IssueArtist[];
  covers?: Covers;
  /** Gigs the reader marked "I'm going" (any act, any city). */
  goingGigs?: IssueGig[];
  /** This week's saved "New to you" pick. */
  discovery?: IssueDiscovery | null;
  /** This week's saved "Family tree" picks, in order. */
  familyPicks?: IssueFamilyPick[];
  now: Date;
}): Issue {
  const { reader, now } = input;
  const weekOf = issueSaturday(now);
  const number = issueNumber(reader, now);

  const byKey = new Map(input.artists.map((a) => [a.key, a]));
  const weight = new Map<string, number>();
  for (const ra of input.readerArtists) {
    const a = byKey.get(ra.artistKey);
    if (!a) continue;
    if (reader.hideKids && isKidsOrXmas(a.name, a.tags)) continue;
    weight.set(a.key, ra.weight);
  }
  const mine = (key: string) => weight.has(key);
  const nameOf = (key: string) => byKey.get(key)?.name ?? key;
  const goingIds = new Set((input.goingGigs ?? []).map((g) => g.id));

  // Headlines from the past NEWS_DAYS days about the reader's artists, filed
  // under the section of the most-played artist they mention.
  // Sections come from the reader's own listening: their top genres by weight.
  const genreOf = new Map([...weight.keys()].map((k) => [k, genreFor(byKey.get(k)!.tags)]));
  const plan = readerSections([...weight.entries()].map(([k, w]) => ({ genre: genreOf.get(k)!, weight: w })));
  const byGenre = new Map<string, Headline[]>();
  const sectionKeyFor = (artist: string) => {
    const g = genreOf.get(artist)!;
    return plan.keys.has(g.key) ? g.key : MORE_SECTION.key;
  };
  const covered = new Set<string>();
  const newsSince = now.getTime() - NEWS_DAYS * DAY;
  const all: Headline[] = [];
  const watchSince = now.getTime() - WATCH_DAYS * DAY;
  const videos: Headline[] = [];
  for (const art of input.articles) {
    if (art.kind === "video") {
      if (art.publishedAt.getTime() < watchSince || art.publishedAt.getTime() > now.getTime()) continue;
      const keys = art.artistKeys.filter(mine).sort((a, b) => weight.get(b)! - weight.get(a)!);
      if (!keys.length) continue;
      videos.push({ artistKeys: keys, artists: keys.map(nameOf), title: art.title, url: art.url, source: art.source, date: art.publishedAt, summary: art.summary ?? null });
      continue;
    }
    if (art.publishedAt.getTime() < newsSince || art.publishedAt.getTime() > now.getTime()) continue;
    if (reader.hideKids && isXmasHeadline(art.title)) continue;
    const keys = art.artistKeys.filter(mine).sort((a, b) => weight.get(b)! - weight.get(a)!);
    if (!keys.length) continue;
    all.push({
      artistKeys: keys,
      artists: keys.map(nameOf),
      title: art.title,
      url: art.url,
      source: art.source,
      date: art.publishedAt,
      summary: art.summary ?? null,
      // Stories saved before the feed reader skipped tracking pixels.
      image: art.imageUrl && !isTrackingPixel(art.imageUrl) ? art.imageUrl : null,
    });
  }
  const merged = mergeSameStory(all);

  // Lead story: the headline about the reader's most-played artist, newest first on ties. It isn't repeated below.
  const topWeight = (h: Headline) => weight.get(h.artistKeys[0]) ?? 0;
  const lead = [...merged].sort((a, b) => topWeight(b) - topWeight(a) || b.date.getTime() - a.date.getTime())[0] ?? null;
  // After the lead, an artist's biggest stories (run by the most outlets) are kept first, then the newest.
  const outlets = (h: Headline) => h.also?.length ?? 0;
  const byImportance = merged
    .filter((h) => h !== lead)
    .sort((a, b) => outlets(b) - outlets(a) || b.date.getTime() - a.date.getTime());
  const stories = limitPerArtist(lead ? [lead, ...byImportance] : byImportance, NEWS_PER_ARTIST);
  for (const h of stories) {
    if (h === lead) continue;
    const sk = sectionKeyFor(h.artistKeys[0]);
    byGenre.set(sk, [...(byGenre.get(sk) ?? []), h]);
  }
  const sections: IssueSection[] = [...plan.sections, MORE_SECTION]
    .map((sec) => ({ ...sec, items: (byGenre.get(sec.key) ?? []).sort((a, b) => b.date.getTime() - a.date.getTime()) }))
    .filter((sec) => sec.items.length);


  // Gigs in the reader's cities over the next year.
  const cities = [reader.homeCity, reader.city2, reader.city3]
    .map((k) => cityByKey(k))
    .filter((c): c is City => !!c);
  const today = now.toISOString().slice(0, 10);
  const horizon = new Date(now.getTime() + GIG_HORIZON_DAYS * DAY).toISOString().slice(0, 10);
  const announcedSince = now.getTime() - ANNOUNCED_DAYS * DAY;
  const justAnnounced: GigRow[] = [];
  const comingUp: GigRow[] = [];
  // Sources can name a show's town differently ("Stretford", "Manchester"), which saves it twice. Listed once, as the
  // copy the reader marked if there is one.
  const listed = new Set<string>();
  const byDate = [...input.gigs].sort((a, b) => a.date.localeCompare(b.date) || Number(goingIds.has(b.id)) - Number(goingIds.has(a.id)));
  for (const g of byDate) {
    if (!mine(g.artistKey) || g.date < today || g.date > horizon) continue;
    const city = matchCity(g, cities);
    if (!city) continue;
    const show = `${g.artistKey}|${g.date}|${city.key}`;
    if (listed.has(show)) continue;
    listed.add(show);
    const row: GigRow = {
      date: g.date,
      artist: nameOf(g.artistKey),
      support: g.lineup,
      venue: g.venue,
      city: city.name,
      link: ticketLink(g.ticketUrl),
      soldOut: g.soldOut,
      id: g.id,
      going: goingIds.has(g.id),
    };
    covered.add(g.artistKey);
    const firstLook = byKey.get(g.artistKey)?.gigsFirstAt;
    const isNew =
      g.firstSeenAt.getTime() >= announcedSince &&
      !!firstLook &&
      g.firstSeenAt.getTime() - firstLook.getTime() > DAY; // not just found on the first ever lookup
    (isNew ? justAnnounced : comingUp).push(row);
  }

  const watch = limitPerArtist(videos.sort((a, b) => b.date.getTime() - a.date.getTime()), WATCH_PER_ARTIST);
  [...stories, ...watch].forEach((h) => h.artistKeys.forEach((k) => covered.add(k)));

  // Release radar and out-now albums by the reader's artists.
  const radarUntil = new Date(now.getTime() + RADAR_DAYS * DAY).toISOString().slice(0, 10);
  const outSince = new Date(now.getTime() - OUT_NOW_DAYS * DAY).toISOString().slice(0, 10);
  const releaseRow = (r: IssueRelease): ReleaseRow => ({
    artist: nameOf(r.artistKey),
    title: r.title,
    type: r.type,
    date: r.date,
    scores: r.scores,
    wikiUrl: r.wikiUrl,
    ...albumLinks(input.covers, nameOf(r.artistKey), r.title),
  });
  const myReleases = (input.releases ?? []).filter((r) => mine(r.artistKey));
  const radarRows = myReleases.filter((r) => r.date > today && r.date <= radarUntil).sort((a, b) => a.date.localeCompare(b.date));
  const outRows = myReleases.filter((r) => r.date >= outSince && r.date <= today).sort((a, b) => b.date.localeCompare(a.date));
  [...radarRows, ...outRows].forEach((r) => covered.add(r.artistKey));
  const radar = radarRows.map(releaseRow);
  const outNow = outRows.map(releaseRow);

  // Hometown picks: any act with an acclaimed album playing the home city soon.
  const home = cities.find((c) => c.key === reader.homeCity);
  const picks: Pick[] = [];
  if (home) {
    const pickArtists = new Map([...(input.pickArtists ?? []), ...input.artists].map((a) => [a.key, a]));
    const albumPlays = new Map((input.readerAlbums ?? []).map((r) => [r.albumKey, r.plays]));
    const picksUntil = new Date(now.getTime() + PICKS_DAYS * DAY).toISOString().slice(0, 10);
    const seen = new Set<string>();
    for (const g of [...(input.homeGigs ?? [])].sort((a, b) => a.date.localeCompare(b.date))) {
      if (g.date < today || g.date > picksUntil || seen.has(g.artistKey) || !matchCity(g, [home])) continue;
      const a = pickArtists.get(g.artistKey);
      if (!a || (reader.hideKids && isKidsOrXmas(a.name, a.tags))) continue;
      const best = (input.albums ?? [])
        .filter((al) => al.artistKey === g.artistKey && al.acclaimed && al.studio !== false && !notAnAlbum(al.title))
        .sort(startHere)[0];
      if (!best) continue;
      seen.add(g.artistKey);
      picks.push({
        artist: a.name,
        date: g.date,
        venue: g.venue,
        link: ticketLink(g.ticketUrl),
        soldOut: g.soldOut,
        album: { title: best.title, year: best.year, scores: best.scores, wikiUrl: best.wikiUrl, ...albumLinks(input.covers, a.name, best.title) },
        albumPlays: albumPlays.get(best.key) ?? 0,
        follows: weight.has(g.artistKey),
        gigId: g.id,
        going: goingIds.has(g.id),
      });
      if (picks.length >= PICKS_PER_ISSUE) break;
    }
  }

  // If you like X: home-city gigs by acts Last.fm calls similar to one of the reader's top artists.
  const likePicks: LikePick[] = [];
  if (home) {
    const topKeys = [...weight.keys()].sort((a, b) => weight.get(b)! - weight.get(a)!).slice(0, LIKE_TOP_ARTISTS);
    const best = new Map<string, { because: string; score: number }>();
    for (const k of topKeys) {
      for (const sim of byKey.get(k)?.similar ?? []) {
        if (sim.match < LIKE_MIN_MATCH || weight.has(sim.key)) continue;
        const score = sim.match * weight.get(k)!;
        const cur = best.get(sim.key);
        if (!cur || score > cur.score) best.set(sim.key, { because: nameOf(k), score });
      }
    }
    const names = new Map([...(input.pickArtists ?? []), ...input.artists].map((a) => [a.key, a]));
    const alreadyPicked = new Set(picks.map((p) => artistKey(p.artist)));
    const picksUntil = new Date(now.getTime() + PICKS_DAYS * DAY).toISOString().slice(0, 10);
    const found = new Map<string, { g: IssueGig; because: string; score: number }>();
    for (const g of input.homeGigs ?? []) {
      const b = best.get(g.artistKey);
      if (!b || g.date < today || g.date > picksUntil || alreadyPicked.has(g.artistKey) || !matchCity(g, [home])) continue;
      const cur = found.get(g.artistKey);
      if (!cur || g.date < cur.g.date) found.set(g.artistKey, { g, ...b });
    }
    for (const { g, because } of [...found.values()].sort((a, b) => b.score - a.score).slice(0, LIKE_PER_ISSUE)) {
      const a = names.get(g.artistKey);
      if (!a || (reader.hideKids && isKidsOrXmas(a.name, a.tags))) continue;
      likePicks.push({
        artist: a.name,
        because,
        date: g.date,
        venue: g.venue,
        link: ticketLink(g.ticketUrl),
        soldOut: g.soldOut,
        gigId: g.id,
        going: goingIds.has(g.id),
        deezerUrl: `https://www.deezer.com/search/${encodeURIComponent(a.name)}`,
        spotifyUrl: `https://open.spotify.com/search/${encodeURIComponent(a.name)}`,
      });
    }
    likePicks.sort((a, b) => a.date.localeCompare(b.date));
  }

  // Your tickets: every upcoming gig the reader marked, whoever is playing and wherever.
  const allNames = new Map([...(input.pickArtists ?? []), ...input.artists].map((a) => [a.key, a.name]));
  const yourTickets: GigRow[] = (input.goingGigs ?? [])
    .filter((g) => g.date >= today)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((g) => ({
      date: g.date,
      artist: allNames.get(g.artistKey) ?? g.artistKey,
      support: g.lineup,
      venue: g.venue,
      city: matchCity(g, cities)?.name ?? g.city,
      link: ticketLink(g.ticketUrl),
      soldOut: g.soldOut,
      id: g.id,
      going: true,
    }));

  const rediscover = findRediscover(input.readerAlbums ?? [], reader.hideKids, byKey, number, input.covers);

  const ranked = [...weight.keys()].sort((a, b) => weight.get(b)! - weight.get(a)!);
  const d = input.discovery;
  return {
    likePicks,
    newToYou: d ? { ...d, album: { ...d.album, ...albumLinks(input.covers, d.artist, d.album.title) } } : null,
    familyTree: (input.familyPicks ?? []).map((p) => ({ ...p, album: { ...p.album, ...albumLinks(input.covers, p.artist, p.album.title) } })),
    rediscover,
    yourTickets,
    homework: buildHomework({
      goingGigs: input.goingGigs ?? [],
      artists: new Map([...(input.pickArtists ?? []), ...input.artists].map((a) => [a.key, a])),
      weight,
      readerAlbums: input.readerAlbums ?? [],
      albums: input.albums ?? [],
      hideKids: reader.hideKids,
      covers: input.covers,
      now,
    }),
    outNow,
    radar,
    watch,
    picks,
    number,
    weekOf,
    cities,
    sections,
    lead,
    covered: ranked.filter((k) => covered.has(k)).map(nameOf),
    nothingNew: ranked.filter((k) => !covered.has(k)).map(nameOf),
    justAnnounced,
    comingUp,
    progress: (() => {
      const checked = input.readerArtists.filter((ra) => {
        const a = byKey.get(ra.artistKey);
        return !!a && a.tagsAt !== null && a.gigsAt !== null;
      }).length;
      const total = input.readerArtists.length;
      // Once a reader has had an issue, newly added artists fill in quietly: no "being built" banner, emails carry on.
      // A few that keep failing don't hold up the first issue.
      return { checked, total, building: checked < total * READY_SHARE && !reader.lastEmailedAt };
    })(),
    gaps: findGaps({
      covers: input.covers,
      number,
      rankedArtistKeys: ranked,
      nameOf,
      readerAlbums: input.readerAlbums ?? [],
      albums: input.albums ?? [],
    }),
  };
}

/**
 * Loved, lately untouched: the reader's most-played albums of all time that they've barely played
 * in the past 12 months, a few each issue in turn. Empty until a 12-month import has happened (no recent plays recorded at all).
 */
export function findRediscover(
  readerAlbums: IssueReaderAlbum[],
  hideKids: boolean,
  artists: Map<string, IssueArtist>,
  number: number,
  covers?: Covers,
): Rediscover[] {
  if (!readerAlbums.some((r) => (r.recentPlays ?? 0) > 0)) return [];
  const seenArtist = new Set<string>();
  const out: Rediscover[] = [];
  for (const r of [...readerAlbums].sort((a, b) => b.plays - a.plays)) {
    if (r.plays < (out.length < REDISCOVER_COUNT ? REDISCOVER_LIGHT_PLAYS : REDISCOVER_MIN_PLAYS)) break;
    if ((r.recentPlays ?? 0) > REDISCOVER_MAX_RECENT || seenArtist.has(r.artistKey) || notAnAlbum(r.title)) continue;
    const a = artists.get(r.artistKey);
    const name = r.artistName ?? a?.name;
    if (!name) continue;
    if (hideKids && isKidsOrXmas(name, a?.tags ?? [])) continue;
    seenArtist.add(r.artistKey);
    out.push({ artist: name, title: r.title, plays: r.plays, recentPlays: r.recentPlays ?? 0, ...albumLinks(covers, name, r.title) });
    if (out.length >= REDISCOVER_POOL) break;
  }
  return rotate(out, REDISCOVER_COUNT, number);
}
