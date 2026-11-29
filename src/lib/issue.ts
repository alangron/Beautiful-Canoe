import { type City, cityByKey, matchCity } from "./cities";
import { isKidsOrXmas, isXmasHeadline, type Section, sectionFor } from "./genre";
import { type AffiliateRule, ticketLink } from "./tickets";

export type IssueReader = {
  homeCity: string;
  city2: string | null;
  city3: string | null;
  hideKids: boolean;
  createdAt: Date;
};
export type IssueArtist = { key: string; name: string; tags: string[]; gigsFirstAt: Date | null };
export type IssueArticle = { url: string; title: string; source: string; publishedAt: Date; artistKeys: string[] };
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
};

export type Headline = { artistKeys: string[]; artists: string[]; title: string; url: string; source: string; date: Date };
export type GigRow = {
  date: string;
  artist: string;
  support: string[];
  venue: string;
  city: string;
  link: string | null;
  soldOut: boolean;
};
export type Issue = {
  number: number;
  weekOf: Date;
  cities: City[];
  sections: Record<Section, Headline[]>;
  lead: Headline | null;
  covered: string[];
  nothingNew: string[];
  justAnnounced: GigRow[];
  comingUp: GigRow[];
};

const DAY = 86_400_000;
export const NEWS_DAYS = 10;
export const ANNOUNCED_DAYS = 14;
export const GIG_HORIZON_DAYS = 365;

/** The Saturday that names the issue: the most recent Saturday on or before `d` (UTC). */
export function issueSaturday(d: Date): Date {
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const back = (day.getUTCDay() + 1) % 7; // Sat=6 → 0, Sun=0 → 1, ...
  return new Date(day.getTime() - back * DAY);
}

export function buildIssue(input: {
  reader: IssueReader;
  readerArtists: { artistKey: string; weight: number }[];
  artists: IssueArtist[];
  articles: IssueArticle[];
  gigs: IssueGig[];
  rules: AffiliateRule[];
  now: Date;
}): Issue {
  const { reader, now, rules } = input;
  const weekOf = issueSaturday(now);
  const number = Math.round((weekOf.getTime() - issueSaturday(reader.createdAt).getTime()) / (7 * DAY)) + 1;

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

  // Headlines from the past NEWS_DAYS days about the reader's artists, filed
  // under the section of the most-played artist they mention.
  const sections: Record<Section, Headline[]> = { hiphop: [], heavy: [], indie: [] };
  const covered = new Set<string>();
  const newsSince = now.getTime() - NEWS_DAYS * DAY;
  const all: Headline[] = [];
  for (const art of input.articles) {
    if (art.publishedAt.getTime() < newsSince || art.publishedAt.getTime() > now.getTime()) continue;
    if (reader.hideKids && isXmasHeadline(art.title)) continue;
    const keys = art.artistKeys.filter(mine).sort((a, b) => weight.get(b)! - weight.get(a)!);
    if (!keys.length) continue;
    const h: Headline = {
      artistKeys: keys,
      artists: keys.map(nameOf),
      title: art.title,
      url: art.url,
      source: art.source,
      date: art.publishedAt,
    };
    sections[sectionFor(byKey.get(keys[0])!.tags)].push(h);
    all.push(h);
    keys.forEach((k) => covered.add(k));
  }
  for (const list of Object.values(sections)) list.sort((a, b) => b.date.getTime() - a.date.getTime());

  // Lead story: the headline about the reader's most-played artist, newest first on ties.
  const topWeight = (h: Headline) => weight.get(h.artistKeys[0]) ?? 0;
  const lead = [...all].sort((a, b) => topWeight(b) - topWeight(a) || b.date.getTime() - a.date.getTime())[0] ?? null;

  // Gigs in the reader's cities over the next year.
  const cities = [reader.homeCity, reader.city2, reader.city3]
    .map((k) => cityByKey(k))
    .filter((c): c is City => !!c);
  const today = now.toISOString().slice(0, 10);
  const horizon = new Date(now.getTime() + GIG_HORIZON_DAYS * DAY).toISOString().slice(0, 10);
  const announcedSince = now.getTime() - ANNOUNCED_DAYS * DAY;
  const justAnnounced: GigRow[] = [];
  const comingUp: GigRow[] = [];
  for (const g of [...input.gigs].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!mine(g.artistKey) || g.date < today || g.date > horizon) continue;
    const city = matchCity(g, cities);
    if (!city) continue;
    const row: GigRow = {
      date: g.date,
      artist: nameOf(g.artistKey),
      support: g.lineup,
      venue: g.venue,
      city: city.name,
      link: ticketLink(g.ticketUrl, rules),
      soldOut: g.soldOut,
    };
    covered.add(g.artistKey);
    const firstLook = byKey.get(g.artistKey)?.gigsFirstAt;
    const isNew =
      g.firstSeenAt.getTime() >= announcedSince &&
      !!firstLook &&
      g.firstSeenAt.getTime() - firstLook.getTime() > DAY; // not just found on the first ever lookup
    (isNew ? justAnnounced : comingUp).push(row);
  }

  const ranked = [...weight.keys()].sort((a, b) => weight.get(b)! - weight.get(a)!);
  return {
    number,
    weekOf,
    cities,
    sections,
    lead,
    covered: ranked.filter((k) => covered.has(k)).map(nameOf),
    nothingNew: ranked.filter((k) => !covered.has(k)).map(nameOf),
    justAnnounced,
    comingUp,
  };
}
