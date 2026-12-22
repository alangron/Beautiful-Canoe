import { connection } from "./family";
import { HOMEWORK_TITLE, homeworkOthers, homeworkReason } from "./homework";
import type { Issue } from "./issue";
import { escapeRegExp, listOf } from "./text";

/** Text with bold ({b}) and italic ({i}) parts, drawn the same way on the web page and in the email. */
export type RecText = (string | { b: string } | { i: string })[];

/** One recommended album (or act), whichever subsection it is in. */
export type RecItem = {
  artist: string;
  /** Small label after the artist: the album's year, or a gig's date and venue. */
  when?: string | null;
  /** The headline: usually the album title. */
  title: string;
  /** Why it was picked. */
  why: RecText;
  cover?: string | null;
  scores?: { source: string; text: string; url: string | null }[];
  wikiUrl?: string | null;
  deezerUrl: string;
  spotifyUrl: string;
  /** Adds a ticket link and an "I'm going" button. */
  gig?: { id: string; link: string | null; soldOut: boolean; going: boolean };
};

/** What a subsection's builder returns, best items first. */
export type RecDraft = {
  /** Anchor on the issue page. */
  id: string;
  title: string;
  intro: string;
  items: RecItem[];
  /** Keep items past REC_SHOWN behind a "more" toggle (web) or link (email). Otherwise they are dropped. */
  keepRest?: boolean;
  /** Extra text folded under the items, such as the rest of a line-up. Shown even when there are no items. */
  notes?: RecNote[];
};
export type RecNote = { summary: string; text: string };
export type RecGroup = { id: string; title: string; intro: string; items: RecItem[]; more: RecItem[]; notes: RecNote[] };

/** How many albums each subsection shows. */
export const REC_SHOWN = 3;

const gigDay = (iso: string) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const times = (n: number) => `${n} ${n === 1 ? "time" : "times"}`;
const plays = (n: number) => `${n} ${n === 1 ? "play" : "plays"}`;

/** Albums by the acts on bills the reader is going to soon, soonest event first. */
function homework(issue: Issue): RecDraft {
  const dates = (h: Issue["homework"][number]) => (h.endDate > h.date ? `${gigDay(h.date)} to ${gigDay(h.endDate)}` : gigDay(h.date));
  const shortlist = issue.homework.some((h) => h.moreToCome);
  return {
    id: "homework",
    title: HOMEWORK_TITLE,
    intro: `Albums to play before the gigs you're going to, by the acts on the bill.${shortlist ? " For a festival, you get a few acts picked for you each week." : ""}`,
    items: issue.homework.flatMap((h) =>
      h.acts.map((a) => ({
        ...a.album,
        artist: a.artist,
        when: a.artist === h.title ? `${dates(h)} · ${h.venue}` : `${h.title} · ${dates(h)}`,
        title: `${a.album.title}${a.album.year ? ` (${a.album.year})` : ""}`,
        why: [homeworkReason(a)],
      })),
    ),
    keepRest: true,
    notes: issue.homework.flatMap((h) => {
      const label = homeworkOthers(h);
      return label ? [{ summary: `${h.title}: ${label}`, text: h.others.join(" · ") }] : [];
    }),
  };
}

function newToYou({ newToYou: n }: Issue): RecDraft {
  return {
    id: "new-to-you",
    title: "New to you",
    intro: "One artist a week you've never played, chosen from the ones you do.",
    items: n
      ? [{ ...n.album, artist: n.artist, when: n.album.year?.toString(), why: ["Because you play ", { b: listOf(n.because) }, ". You've never played them: start with this album."] }]
      : [],
  };
}

/** The sentence with every mention of these names in bold. */
function boldNames(sentence: string, names: string[]): RecText {
  const any = [...new Set(names)].sort((a, b) => b.length - a.length).map(escapeRegExp).join("|");
  // Splitting on a captured group puts the names at the odd positions.
  return sentence
    .split(new RegExp(`(?<![\\p{L}\\p{N}])(${any})(?![\\p{L}\\p{N}])`, "u"))
    .map((t, i) => (i % 2 ? { b: t } : t))
    .filter((t) => t !== "");
}

function familyTree(issue: Issue): RecDraft {
  return {
    id: "family-tree",
    title: "Family tree",
    intro: "Side projects, other bands and solo work by the people in bands you play. You've never played these.",
    items: issue.familyTree.map((p) => ({
      ...p.album,
      artist: p.artist,
      when: p.album.year?.toString(),
      why: boldNames(connection(p.from, p.artist, p.people), [p.from, ...p.people.map((x) => x.name)]),
    })),
  };
}

function gaps(issue: Issue): RecDraft {
  return {
    id: "gaps",
    title: "Gaps in your collection",
    intro: "Well-reviewed albums by artists you play a lot, that you've barely played.",
    items: issue.gaps.map((g) => ({
      ...g,
      when: g.year?.toString(),
      why: [{ b: plays(g.plays) }, " · you've played ", { i: g.favourite.title }, ` ${times(g.favourite.plays)}`],
      wikiUrl: null,
    })),
  };
}

function rediscover(issue: Issue): RecDraft {
  return {
    id: "rediscover",
    title: "Loved, lately untouched",
    intro: "Albums high in your all-time plays that you've barely played in the past year.",
    items: issue.rediscover.map((r) => ({ ...r, why: [{ b: plays(r.plays) }, ` all time · ${r.recentPlays} in the past 12 months`] })),
  };
}

function hometownPicks(issue: Issue): RecDraft {
  const home = issue.cities[0]?.name ?? "Hometown";
  return {
    id: "picks",
    title: `${home} picks`,
    intro: `Artists playing ${issue.cities[0]?.name ?? "your city"} in the next six months who have a critically acclaimed album.`,
    items: issue.picks.map((p) => ({
      ...p.album,
      artist: p.artist,
      when: `${gigDay(p.date)} · ${p.venue}`,
      title: `${p.album.title}${p.album.year ? ` (${p.album.year})` : ""}`,
      why: [p.albumPlays > 0 ? `You've played this album ${times(p.albumPlays)}` : p.follows ? "You haven't played this album yet" : "New to you"],
      gig: { id: p.gigId, link: p.link, soldOut: p.soldOut, going: p.going },
    })),
    keepRest: true,
  };
}

function ifYouLike(issue: Issue): RecDraft {
  return {
    id: "if-you-like",
    title: "If you like…",
    intro: `Acts playing ${issue.cities[0]?.name ?? "your city"} in the next six months that are similar to artists you love.`,
    items: issue.likePicks.map((p) => ({
      artist: p.artist,
      when: `${gigDay(p.date)} · ${p.venue}`,
      title: `If you like ${p.because}`,
      why: [],
      deezerUrl: p.deezerUrl,
      spotifyUrl: p.spotifyUrl,
      gig: { id: p.gigId, link: p.link, soldOut: p.soldOut, going: p.going },
    })),
    keepRest: true,
  };
}

/** Every subsection, in the order they appear. To add one, write a builder and put it in this list. */
const BUILDERS: ((issue: Issue) => RecDraft)[] = [homework, newToYou, familyTree, gaps, rediscover, hometownPicks, ifYouLike];

/** The Recommendations section: each subsection that has something to show this week. */
export function recommendations(issue: Issue): RecGroup[] {
  return BUILDERS.map((build) => build(issue))
    .filter((d) => d.items.length > 0 || !!d.notes?.length)
    .map(({ keepRest, items, notes = [], ...d }) => ({ ...d, notes, items: items.slice(0, REC_SHOWN), more: keepRest ? items.slice(REC_SHOWN) : [] }));
}
