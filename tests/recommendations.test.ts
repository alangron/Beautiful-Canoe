import { describe, expect, it } from "vitest";
import { buildIssue, findGaps, findRediscover, type Issue, type LikePick, type Pick } from "@/lib/issue";
import { renderIssueEmail } from "@/lib/issue-email";
import { recommendations } from "@/lib/recommendations";

const NOW = new Date("2026-12-22T12:00:00Z");
const links = { deezerUrl: "https://dz.test", spotifyUrl: "https://sp.test" };
const empty: Issue = buildIssue({
  reader: { homeCity: "sheffield", city2: null, city3: null, hideKids: true, createdAt: NOW },
  readerArtists: [], artists: [], articles: [], gigs: [], now: NOW,
});
const album = (title: string) => ({ title, year: 2024, scores: [{ source: "Pitchfork", text: "8.5", url: "https://p4k.test" }], wikiUrl: null, ...links });
const gig = { date: "2027-02-20", venue: "Leadmill", link: "https://tix.test", soldOut: false, gigId: "g1", going: false };
const pick = (n: number): Pick => ({ artist: `Act ${n}`, album: album(`Album ${n}`), albumPlays: 0, follows: false, ...gig });
const like: LikePick = { artist: "Modern Woman", because: "Geese", ...gig, ...links };
const full: Issue = {
  ...empty,
  newToYou: { artist: "First Pick", because: ["Geese"], album: album("Debut") },
  gaps: [{ artist: "Wednesday", title: "Rat Saw God", year: 2023, plays: 1, favourite: { title: "Bleeds", plays: 60 }, scores: [], wikiUrl: null, ...links }],
  rediscover: [{ artist: "Bright Eyes", title: "Lifted", plays: 90, recentPlays: 0, ...links }],
  picks: [1, 2, 3, 4, 5].map(pick),
  likePicks: [like],
};
const mail = (i: Issue) => renderIssueEmail(i, { issueUrl: "https://bc.test/i", unsubscribeUrl: "https://bc.test/u" });

describe("recommendations", () => {
  it("lists every subsection in order, three items each, keeping spare gig picks behind 'more'", () => {
    const recs = recommendations(full);
    expect(recs.map((g) => [g.id, g.items.length, g.more.length])).toEqual([
      ["new-to-you", 1, 0], ["gaps", 1, 0], ["rediscover", 1, 0], ["picks", 3, 2], ["if-you-like", 1, 0],
    ]);
    expect(recs[3].title).toBe("Sheffield picks");
  });

  it("shows a photo of an 'If you like' act", () => {
    const photo = "https://cdn.test/act.jpg";
    const withPhoto = { ...full, likePicks: [{ ...like, photo }] };
    expect(recommendations(withPhoto).at(-1)!.items[0]).toMatchObject({ cover: photo, coverAlt: "Modern Woman" });
    expect(mail(withPhoto).html).toContain(photo);
  });

  it("leaves the whole section out when there's nothing to recommend", () => {
    expect(recommendations(empty)).toEqual([]);
    expect(mail(empty).html).not.toContain("Recommendations");
  });

  it("shows them once in the email, above Gigs, linking to the rest", () => {
    const { html, text } = mail(full);
    expect(html.match(/>Recommendations</g)).toHaveLength(1);
    expect(html.indexOf("Sheffield picks")).toBeLessThan(html.indexOf(">Gigs<"));
    expect(html).toContain("Album 3 (2024)");
    expect(html).not.toContain("Album 4");
    expect(html).toContain('href="https://bc.test/i#picks"');
    expect(text).toContain("See all 5: https://bc.test/i#picks");
  });
});

describe("weekly rotation", () => {
  const names = Array.from({ length: 7 }, (_, i) => `a${i}`);
  it("moves on to the next three favourites each issue", () => {
    const rows = [
      ...names.map((n, i) => ({ albumKey: n, artistKey: n, artistName: n, title: `T${i}`, plays: 100 - i, recentPlays: 0 })),
      { albumKey: "now", artistKey: "now", artistName: "now", title: "Current", plays: 60, recentPlays: 40 },
    ];
    const week = (n: number) => findRediscover(rows, true, new Map(), n).map((r) => r.artist);
    expect([week(1), week(2), week(3)]).toEqual([["a0", "a1", "a2"], ["a3", "a4", "a5"], ["a6", "a0", "a1"]]);
  });

  it("lowers the bar for a light listener only as far as it takes to fill the section", () => {
    const row = (n: string, plays: number, recentPlays = 0) => ({ albumKey: `${n}|fav`, artistKey: n, artistName: n, title: "Fav", plays, recentPlays });
    const loved = (...rows: ReturnType<typeof row>[]) => findRediscover([...rows, row("now", 5, 5)], true, new Map(), 1).map((r) => r.artist);
    expect(loved(row("a", 60), row("b", 30), row("c", 20))).toEqual(["a", "b"]);
    expect(loved(row("a", 60), row("b", 55), row("c", 51), row("d", 30))).toEqual(["a", "b", "c"]);
    const gaps = (fav: number, heard: number) =>
      findGaps({
        number: 1, rankedArtistKeys: ["a"], nameOf: (k) => k,
        readerAlbums: [row("a", fav), { albumKey: "a|gap", artistKey: "a", title: "Gap", plays: heard }],
        albums: [{ key: "a|gap", artistKey: "a", title: "Gap", year: 2020, studio: true, acclaimed: true, scores: [], wikiUrl: null }],
      }).length;
    expect([gaps(20, 1), gaps(20, 8), gaps(10, 0), gaps(50, 8)]).toEqual([1, 0, 0, 1]);
  });

  it("does the same for gaps", () => {
    const gaps = (number: number) =>
      findGaps({
        number,
        rankedArtistKeys: names,
        nameOf: (k) => k,
        readerAlbums: names.map((n) => ({ albumKey: `${n}|fav`, artistKey: n, title: "Fav", plays: 50 })),
        albums: names.map((n) => ({ key: `${n}|gap`, artistKey: n, title: "Gap", year: 2020, studio: true, acclaimed: true, scores: [], wikiUrl: null })),
      }).map((g) => g.artist);
    expect([gaps(1), gaps(2)]).toEqual([["a0", "a1", "a2"], ["a3", "a4", "a5"]]);
  });
});

describe("feedback link", () => {
  const send = (feedbackEmail?: string) => renderIssueEmail(empty, { issueUrl: "https://bc.test/i", unsubscribeUrl: "https://bc.test/u", feedbackEmail });
  it("starts a fresh message to the sender, and is left out when there's no address", () => {
    const { html, text } = send("issues@bc.test");
    expect(html).toContain('href="mailto:issues@bc.test?subject=Beautiful%20Canoe%20feedback"');
    expect(text).toContain("Write to issues@bc.test");
    expect(send().html).not.toContain("mailto:");
  });
});

describe("share link", () => {
  it("goes to the sharing part of the reader's settings, and is left out without a settings link", () => {
    const { html, text } = renderIssueEmail(empty, { issueUrl: "https://bc.test/i", unsubscribeUrl: "https://bc.test/u", settingsUrl: "https://bc.test/s" });
    expect(html).toContain('href="https://bc.test/s#share"');
    expect(text).toContain("Share your edition: https://bc.test/s#share");
    expect(mail(empty).html).not.toContain("Share your edition");
  });
});
