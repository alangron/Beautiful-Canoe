import { artistKey } from "./text";
import { isKidsOrXmas, genreFor } from "./genre";
import { rankCandidates } from "./discover";
import {
  albumLinks,
  coverKey,
  type Covers,
  type IssueAlbum,
  type IssueArtist,
  type IssueGig,
  type IssueReaderAlbum,
  issueSaturday,
  notAnAlbum,
  startHere,
} from "./issue";
import { albumKey } from "./lastfm";
import type { RecItem } from "./recommendations";

/**
 * "Do your homework": an album to play by every act on the bill, folded under each gig in Your tickets.
 * A gig shows its whole line-up, and each act's album stays until the reader has played it. A festival shows a few
 * acts a week, chosen for the reader, and lists the rest by name. Nothing is saved per reader.
 */

/** The section's name, everywhere it appears. */
export const HOMEWORK_TITLE = "Do your homework";
/** A bill with at least this many acts is treated as a festival (or all-dayer): a shortlist, not the whole bill. */
export const FESTIVAL_MIN_ACTS = 6;
/** Festival acts shown each week: mostly ones the reader doesn't know, plus FESTIVAL_KNOWN they do. */
export const FESTIVAL_PICKS = 6;
export const FESTIVAL_KNOWN = 2;
/** An album this recent is probably the one being toured. */
const NEW_ALBUM_DAYS = 365;

/** An act's album found on Deezer and Last.fm, for acts whose albums haven't been acclaimed. Most played on Last.fm first. */
export type Starter = { title: string; date: string | null };

type Scores = { source: string; text: string; url: string | null }[];
export type HomeworkAct = {
  artist: string;
  album: { title: string; year: number | null; scores: Scores; wikiUrl: string | null; deezerUrl: string; spotifyUrl: string; cover?: string | null };
  /** Why this album: their latest, a well-reviewed one, their most played on Last.fm, or the reader's own favourite. */
  why: "new" | "acclaimed" | "popular" | "favourite";
  plays: number;
  /** In the reader's top artists. */
  follows: boolean;
  /** The reader's own artists this act is similar to, strongest first. Empty for acts they already follow. */
  because: string[];
};
export type Homework = {
  id: string;
  /** The marked gigs it covers, soonest first: it is shown under the first. */
  gigIds: string[];
  title: string;
  date: string;
  /** The last marked day, for a festival over several days. */
  endDate: string;
  venue: string;
  city: string;
  festival: boolean;
  acts: HomeworkAct[];
  /** Everyone else on the bill, by name. */
  others: string[];
  /** Acts not looked up yet: their albums appear after the next nightly job. */
  pending: number;
  /** A festival with different acts to come next Saturday. */
  moreToCome: boolean;
};

const DAY = 86_400_000;
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const ms = (day: string) => Date.parse(`${day}T00:00:00Z`);
/** The first Saturday on or after a date. */
const nextSaturday = (t: number) => {
  const sat = issueSaturday(new Date(t)).getTime();
  return sat === ms(iso(t)) ? sat : sat + 7 * DAY;
};

/** "TBA", "+ special guests", "Support": billed, but not an act. */
const NOT_AN_ACT = /\b(tba|tbc)\b|^\W*(plus |and |with )?(very |more )?(special )?(guests?|support|more|others|djs?)( acts?)?\W*$/i;

type Act = { key: string; name: string };
export type BilledEvent = {
  id: string;
  gigIds: string[];
  /** The gig's own act first, then the line-up as listed. */
  acts: Act[];
  eventName: string | null;
  date: string;
  endDate: string;
  venue: string;
  city: string;
  festival: boolean;
  markedAt: Date | null;
};

/**
 * The events behind a reader's marked gigs, soonest first. Gigs are stored once per act, so two marked acts
 * on one bill are one event, and neighbouring days of a festival at the same venue are joined up.
 */
export function billedEvents(gigs: IssueGig[], nameOf: (key: string) => string): BilledEvent[] {
  const byDay = new Map<string, BilledEvent>();
  for (const g of [...gigs].sort((a, b) => a.date.localeCompare(b.date))) {
    const id = `${artistKey(g.venue)}|${g.date}`;
    const marked = g.markedAt ?? null;
    const e = byDay.get(id) ?? { id, gigIds: [], acts: [], eventName: null, date: g.date, endDate: g.date, venue: g.venue, city: g.city, festival: false, markedAt: marked };
    byDay.set(id, e);
    e.gigIds.push(g.id);
    e.eventName ??= g.eventName ?? null;
    if (marked && (!e.markedAt || marked < e.markedAt)) e.markedAt = marked;
    const billed = [{ key: g.artistKey, name: nameOf(g.artistKey) }, ...g.lineup.map((name) => ({ key: artistKey(name), name: name.trim() }))];
    for (const act of billed) {
      if (act.key && !NOT_AN_ACT.test(act.name) && !e.acts.some((a) => a.key === act.key)) e.acts.push(act);
    }
  }
  const out: BilledEvent[] = [];
  for (const e of byDay.values()) {
    e.festival = e.acts.length >= FESTIVAL_MIN_ACTS;
    const before = e.festival && out.find((o) => o.festival && artistKey(o.venue) === artistKey(e.venue) && ms(e.date) - ms(o.endDate) <= DAY);
    if (before) {
      before.endDate = e.date;
      before.gigIds.push(...e.gigIds);
      before.eventName ??= e.eventName;
      if (e.markedAt && (!before.markedAt || e.markedAt < before.markedAt)) before.markedAt = e.markedAt;
      before.acts.push(...e.acts.filter((a) => !before.acts.some((b) => b.key === a.key)));
    } else out.push(e);
  }
  return out;
}

type Option = Omit<HomeworkAct, "artist" | "plays" | "follows" | "because" | "album"> & { key: string; title: string; year: number | null; scores: Scores; wikiUrl: string | null };

/** An act's albums in the order to suggest them: the one being toured, then acclaimed ones, then their most played. */
function albumOptions(artist: string, acclaimed: IssueAlbum[], starters: Starter[], today: string): Option[] {
  const good = acclaimed.filter((a) => a.acclaimed && a.studio !== false && !notAnAlbum(a.title)).sort(startHere);
  const popular = starters.filter((s) => !notAnAlbum(s.title));
  const since = iso(ms(today) - NEW_ALBUM_DAYS * DAY);
  const reviewOf = (title: string) => good.find((g) => coverKey(artist, g.title) === coverKey(artist, title));
  // Deezer sometimes dates an old album by its re-upload, so a review from an earlier year rules it out.
  const isNew = (s: Starter) => !!s.date && s.date >= since && s.date <= today && (reviewOf(s.title)?.year ?? 9999) >= Number(s.date.slice(0, 4));
  const latest = popular.filter(isNew).sort((a, b) => b.date!.localeCompare(a.date!))[0];
  const out: Option[] = [];
  const add = (o: Omit<Option, "key">) => {
    if (!out.some((x) => coverKey(artist, x.title) === coverKey(artist, o.title))) out.push({ ...o, key: albumKey(artist, o.title) });
  };
  const fromStarter = (s: Starter, why: Option["why"]) => {
    const review = reviewOf(s.title);
    // For the same reason, an older album's year is only shown when a review gives it.
    add({ title: s.title, year: review?.year ?? (why === "new" ? Number(s.date!.slice(0, 4)) : null), scores: review?.scores ?? [], wikiUrl: review?.wikiUrl ?? null, why });
  };
  if (latest) fromStarter(latest, "new");
  for (const g of good) add({ title: g.title, year: g.year, scores: g.scores, wikiUrl: g.wikiUrl, why: "acclaimed" });
  for (const s of popular) fromStarter(s, "popular");
  return out;
}

export function buildHomework(input: {
  goingGigs: IssueGig[];
  /** Rows for the reader's artists and everyone on the bills. */
  artists: Map<string, IssueArtist>;
  /** The reader's artists and how much they play them, without any the kids' music filter hides. */
  weight: Map<string, number>;
  readerAlbums: IssueReaderAlbum[];
  albums: IssueAlbum[];
  hideKids: boolean;
  covers?: Covers;
  now: Date;
}): Homework[] {
  const { artists, weight, now } = input;
  const today = iso(now.getTime());
  const week = issueSaturday(now).getTime();
  const nameOf = (key: string) => artists.get(key)?.name ?? key;
  const events = billedEvents(input.goingGigs.filter((g) => g.date >= today), nameOf);
  if (!events.length) return [];

  const albumsBy = new Map<string, IssueAlbum[]>();
  for (const al of input.albums) albumsBy.set(al.artistKey, [...(albumsBy.get(al.artistKey) ?? []), al]);
  const plays = new Map(input.readerAlbums.map((r) => [r.albumKey, r.plays]));
  const favourite = new Map<string, IssueReaderAlbum>();
  for (const r of input.readerAlbums) if (r.plays > (favourite.get(r.artistKey)?.plays ?? 0)) favourite.set(r.artistKey, r);
  // How well each act fits the reader: Last.fm's similar artists first, then how much they play the act's genre.
  const top = [...weight].flatMap(([key, w]) => {
    const a = artists.get(key);
    return a ? [{ name: a.name, weight: w, similar: a.similar ?? [] }] : [];
  });
  const similar = new Map(rankCandidates({ top, exclude: new Set(weight.keys()) }).map((c) => [c.key, c]));
  const genreWeight = new Map<string, number>();
  let total = 0;
  for (const [key, w] of weight) {
    const g = genreFor(artists.get(key)?.tags ?? []).key;
    genreWeight.set(g, (genreWeight.get(g) ?? 0) + w);
    total += w;
  }
  const genreShare = (key: string) => {
    const g = genreFor(artists.get(key)?.tags ?? []).key;
    return g === "other" || !total ? 0 : (genreWeight.get(g) ?? 0) / total;
  };

  /** The act's best album the reader hasn't played, or null when there's nothing to suggest. */
  const suggest = (act: Act): HomeworkAct | null => {
    const row = artists.get(act.key);
    const fav = favourite.get(act.key);
    const next = albumOptions(act.name, albumsBy.get(act.key) ?? [], row?.starters ?? [], today)
      // The same bar as Gaps: barely played, for this reader.
      .find((o) => (plays.get(o.key) ?? 0) < Math.max(15, (fav?.plays ?? 0) * 0.1));
    const o: Option | undefined =
      next ??
      (fav && { key: fav.albumKey, title: fav.title, year: null, scores: [], wikiUrl: null, why: "favourite" });
    if (!o) return null;
    return {
      artist: act.name,
      album: { title: o.title, year: o.year, scores: o.scores, wikiUrl: o.wikiUrl, ...albumLinks(input.covers, act.name, o.title) },
      why: o.why,
      plays: plays.get(o.key) ?? 0,
      follows: weight.has(act.key),
      because: similar.get(act.key)?.because ?? [],
    };
  };

  return events.flatMap((e) => {
    const bill = e.acts.filter((a) => !(input.hideKids && isKidsOrXmas(a.name, artists.get(a.key)?.tags ?? [])));
    if (!bill.length) return [];
    let acts: HomeworkAct[];
    let moreToCome = false;
    if (e.festival) {
      const queue = festivalQueue(
        bill.flatMap((act) => {
          const s = suggest(act);
          if (!s) return [];
          const fit = similar.get(act.key)?.score ?? 0;
          const genre = genreShare(act.key);
          const acclaimed = s.album.scores.length > 0;
          // Nothing links this act to the reader: leave it in the full line-up.
          if (!s.follows && !fit && !acclaimed && genre < 0.1) return [];
          return [{ s, follows: s.follows, score: s.follows ? weight.get(act.key)! : 2 * fit + genre + (acclaimed ? 0.3 : 0) }];
        }),
      );
      const batches = Math.max(1, Math.ceil(queue.length / FESTIVAL_PICKS));
      // The best acts come first, and stay until the first Saturday email after the reader marked it.
      const step = Math.max(0, Math.round((week - nextSaturday(e.markedAt?.getTime() ?? 0)) / (7 * DAY)));
      const batch = step % batches;
      acts = queue.slice(batch * FESTIVAL_PICKS, (batch + 1) * FESTIVAL_PICKS).map((x) => x.s);
      moreToCome = batches > 1 && ms(e.date) >= week + 7 * DAY;
    } else {
      acts = bill.flatMap((act) => suggest(act) ?? []);
    }
    const shown = new Set(acts.map((a) => artistKey(a.artist)));
    return [
      {
        id: e.id,
        gigIds: e.gigIds,
        title: e.festival ? (e.eventName ?? `${e.venue} line-up`) : bill[0].name,
        date: e.date,
        endDate: e.endDate,
        venue: e.venue,
        city: e.city,
        festival: e.festival,
        acts,
        others: bill.filter((a) => !shown.has(artistKey(a.name))).map((a) => a.name),
        pending: bill.filter((a) => !artists.get(a.key)?.startersAt).length,
        moreToCome,
      },
    ];
  });
}

/** Festival acts in the order to show them: each week's FESTIVAL_PICKS holds FESTIVAL_KNOWN the reader plays, the rest new to them. */
function festivalQueue<T extends { follows: boolean; score: number }>(acts: T[]): T[] {
  const ranked = [...acts].sort((a, b) => b.score - a.score);
  const known = ranked.filter((a) => a.follows);
  const fresh = ranked.filter((a) => !a.follows);
  const out: T[] = [];
  while (known.length || fresh.length) {
    const k = known.splice(0, Math.max(FESTIVAL_KNOWN, FESTIVAL_PICKS - fresh.length));
    out.push(...fresh.splice(0, FESTIVAL_PICKS - k.length), ...k);
  }
  return out;
}

/** One line on why an act's album is suggested, the same on the page and in the email. */
export function homeworkReason(a: HomeworkAct): string {
  const why = { new: "Their latest album", acclaimed: "A well-reviewed place to start", popular: "One of their most played on Last.fm", favourite: "Your favourite of theirs" }[a.why];
  if (a.why === "favourite") return `${why}, played ${a.plays} times: give it another spin`;
  if (a.plays > 0) return `${a.why === "acclaimed" ? "Well reviewed" : why}. You've played it ${a.plays} ${a.plays === 1 ? "time" : "times"}`;
  if (a.follows) return `${a.why === "acclaimed" ? "Well reviewed" : why}. You haven't played it yet`;
  return a.because.length ? `${why}. Similar to ${a.because.slice(0, 2).join(" and ")}` : why;
}

/** An event's albums in the shape the Recommendations albums use, so both are drawn the same way. */
export function homeworkItems(h: Homework): RecItem[] {
  return h.acts.map((a) => ({ ...a.album, artist: a.artist, when: a.album.year?.toString(), why: [homeworkReason(a)] }));
}

/** The line about acts on the bill without an album shown, or null when there are none. */
export function homeworkOthers(h: Homework): string | null {
  if (!h.others.length) return null;
  const names = h.others.join(" · ");
  if (h.festival && h.acts.length) return `Also on the line-up: ${names}`;
  if (h.pending) return `Albums on their way, check back tomorrow: ${names}`;
  return `No album found for: ${names}`;
}

/** The fold's anchor on the issue page. */
export const homeworkAnchor = (h: Homework) => `homework-${h.id.replace(/[^a-z0-9]+/gi, "-")}`;
