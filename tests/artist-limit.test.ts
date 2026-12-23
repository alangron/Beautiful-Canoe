import { describe, expect, it } from "vitest";
import { buildIssue, type IssueArticle } from "@/lib/issue";

const NOW = new Date("2026-12-22T12:00:00Z");
const PB = "phoebe bridgers";
const art = (title: string, day: number, artistKeys: string[], more: Partial<IssueArticle> = {}): IssueArticle => ({
  url: `https://news.test/${encodeURIComponent(title)}`, title, source: "Stereogum", publishedAt: new Date(Date.UTC(2026, 11, day)), artistKeys, ...more,
});
const issueOf = (articles: IssueArticle[]) => buildIssue({
  reader: { homeCity: "sheffield", city2: null, city3: null, hideKids: true, createdAt: NOW },
  readerArtists: [{ artistKey: PB, weight: 9 }, { artistKey: "geese", weight: 5 }, { artistKey: "wednesday", weight: 3 }],
  artists: [[PB, "Phoebe Bridgers"], ["geese", "Geese"], ["wednesday", "Wednesday"]].map(([key, name]) => ({ key, name, tags: ["indie"], gigsFirstAt: null })),
  articles, gigs: [], rules: [], now: NOW,
});
const titles = (i: ReturnType<typeof issueOf>) => [i.lead!, ...i.sections.flatMap((s) => s.items)].map((h) => h.title);

describe("limit per artist", () => {
  const four = [
    art("Album details revealed", 21, [PB]),
    art("Festival headline slot confirmed", 20, [PB]),
    art("Magazine interview about songwriting", 19, [PB]),
    art("Surprise cover performed in Chicago", 14, [PB]),
  ];

  it("shows two headlines per artist, lead included, and leaves other artists alone", () => {
    const i = issueOf([...four, art("Geese extend tour", 15, ["geese"])]);
    expect(titles(i)).toEqual(["Album details revealed", "Festival headline slot confirmed", "Geese extend tour"]);
  });

  it("prefers the story more outlets ran over a newer one", () => {
    const i = issueOf([...four, art("Surprise cover performed in Chicago", 14, [PB], { url: "https://p4k.test/1", source: "Pitchfork" })]);
    expect(titles(i)).toEqual(["Album details revealed", "Surprise cover performed in Chicago"]);
  });

  it("counts a shared headline towards everyone it names, and only lists shown artists as covered", () => {
    const i = issueOf([...four, art("Wednesday join Bridgers on stage", 13, [PB, "wednesday"])]);
    expect(titles(i)).toHaveLength(2);
    expect(i.covered).toEqual(["Phoebe Bridgers"]);
  });

  it("shows one Watch item per artist, the newest", () => {
    const i = issueOf([art("Old session", 12, [PB], { kind: "video" }), art("New session", 18, [PB], { kind: "video" }), art("Geese live", 10, ["geese"], { kind: "video" })]);
    expect(i.watch.map((h) => h.title)).toEqual(["New session", "Geese live"]);
  });
});
