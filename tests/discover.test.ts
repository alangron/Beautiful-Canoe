import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { runDiscover } from "@/jobs/discover";
import type { AnyDb, Sources } from "@/jobs/weekly";
import { chooseDiscovery, popularityFactor, rankCandidates } from "@/lib/discover";
import type { IssueAlbum } from "@/lib/issue";
import { renderIssueEmail } from "@/lib/issue-email";
import { loadIssue } from "@/lib/load-issue";
import { listOf } from "@/lib/text";

const sim = (name: string, match: number) => ({ key: name.toLowerCase(), name, match });
const album = (artist: string, title: string, over: Partial<IssueAlbum> = {}): IssueAlbum => ({
  key: `${artist.toLowerCase()}|${title.toLowerCase()}`,
  artistKey: artist.toLowerCase(),
  title,
  year: 2020,
  studio: true,
  acclaimed: true,
  scores: [{ source: "Pitchfork", text: "8.5/10", url: "https://pitchfork.com/x" }],
  wikiUrl: null,
  ...over,
});

describe("rankCandidates", () => {
  it("puts an artist similar to several favourites above one close to a single favourite", () => {
    const ranked = rankCandidates({
      top: [
        { name: "Aye", weight: 1, similar: [sim("Close", 1), sim("Shared", 0.5)] },
        { name: "Bee", weight: 1.2, similar: [sim("Shared", 0.5), sim("Faint", 0.05)] },
        { name: "Cee", weight: 0.9, similar: [sim("Shared", 0.5), sim("Played", 1)] },
      ],
      exclude: new Set(["played"]),
    });
    expect(ranked.map((c) => c.name)).toEqual(["Shared", "Close"]);
    expect(ranked[0].because).toEqual(["Bee", "Aye", "Cee"]); // strongest reason first
  });
});

describe("chooseDiscovery", () => {
  const candidates = [
    { key: "huge", name: "Huge", score: 2, because: ["Aye"] },
    { key: "unreviewed", name: "Unreviewed", score: 1.9, because: ["Aye"] },
    { key: "right", name: "Right", score: 1.5, because: ["Aye", "Bee"] },
    { key: "lower", name: "Lower", score: 1, because: ["Aye"] },
  ];
  const albums = [album("Huge", "Hit"), album("Right", "Live at Leeds"), album("Right", "Debut"), album("Lower", "Other")];
  const listeners: Record<string, number> = { Huge: 8_000_000, Right: 90_000, Lower: 10 };

  it("marks down very popular artists and needs a well-reviewed studio album", async () => {
    const asked: string[] = [];
    const pick = await chooseDiscovery({ candidates, albums, hideKids: true, info: async (n) => (asked.push(n), { listeners: listeners[n], tags: [], plays: 0 }) });
    expect(pick).toMatchObject({ artist: "Right", because: ["Aye", "Bee"], album: { title: "Debut" } });
    expect(asked).toEqual(["Huge", "Right"]); // Lower can't win, so it isn't looked up
  });

  it("skips kids' music when the reader hides it, and artists Last.fm doesn't know", async () => {
    const pick = await chooseDiscovery({
      candidates,
      albums,
      hideKids: true,
      info: async (n) => (n === "Huge" ? null : { listeners: 1, plays: 0, tags: n === "Right" ? ["disney"] : [] }),
    });
    expect(pick?.artist).toBe("Lower");
  });

  it("only picks an artist with no plays at all, skipping any whose plays Last.fm doesn't give", async () => {
    const plays: Record<string, number | null> = { Huge: 1, Right: null, Lower: 0 };
    const pick = await chooseDiscovery({ candidates, albums, hideKids: true, info: async (n) => ({ listeners: 1, tags: [], plays: plays[n] }) });
    expect(pick?.artist).toBe("Lower");
  });

  it("skips a joint credit when the reader has played one of its acts", async () => {
    const plays: Record<string, number> = { "Gibbs & Madlib": 0, Gibbs: 0, Madlib: 3, Lower: 0 };
    const pick = await chooseDiscovery({
      candidates: [{ key: "gibbs and madlib", name: "Gibbs & Madlib", score: 2, because: ["Aye"] }, candidates[3]],
      albums: [album("Gibbs and Madlib", "Joint"), ...albums],
      hideKids: true,
      info: async (n) => ({ listeners: 1, tags: [], plays: plays[n] }),
    });
    expect(pick?.artist).toBe("Lower");
  });

  it("halves the score at four times the popular mark", () => {
    expect(popularityFactor(400_000)).toBe(1);
    expect(popularityFactor(2_000_000)).toBeCloseTo(0.5);
  });
});

it("lists names in words", () => {
  expect([listOf(["A"]), listOf(["A", "B"]), listOf(["A", "B", "C"])]).toEqual(["A", "A and B", "A, B and C"]);
});

describe("discover job", () => {
  const NOW = new Date("2026-12-05T06:17:00Z"); // a Saturday
  const DAY = 86_400_000;
  let db: AnyDb;
  let covers: number;
  const src = {
    similar: async (name: string) =>
      name === "Geese"
        ? [{ name: "First Pick", match: 1 }, { name: "Second Pick", match: 0.6 }, { name: "Dabbled", match: 1 }]
        : [{ name: "Second Pick", match: 0.3 }, { name: "Kids Pick", match: 1 }],
    artistInfo: async () => ({ listeners: 1000, tags: ["indie rock"], plays: 0 }),
    cover: async () => (covers++, { coverUrl: "https://c/1.jpg", deezerUrl: "https://www.deezer.com/album/1" }),
  } as unknown as Sources;

  beforeEach(async () => {
    covers = 0;
    db = drizzle(new PGlite(), { schema }) as unknown as AnyDb;
    await migrate(db as never, { migrationsFolder: "./drizzle" });
    const [r] = await db
      .insert(schema.readers)
      .values({ email: "a@example.com", lastfmUser: "someone", homeCity: "sheffield", token: "tok", createdAt: new Date("2026-11-28T09:00:00Z"), confirmedAt: new Date("2026-11-28T09:00:00Z") })
      .returning();
    await db.insert(schema.artists).values([
      { key: "geese", name: "Geese", tags: ["indie rock"] },
      { key: "converge", name: "Converge", tags: ["metalcore"] },
      // Saved before names were kept, so it has to be fetched again.
      { key: "huntr x", name: "HUNTR/X", similar: [{ key: "kids pick", match: 1 }], similarAt: NOW },
    ]);
    await db.insert(schema.readerArtists).values([
      { readerId: r.id, artistKey: "geese", weight: 2 },
      { readerId: r.id, artistKey: "converge", weight: 1 },
      { readerId: r.id, artistKey: "huntr x", weight: 3 },
    ]);
    // An artist outside the top list the reader has still played.
    await db.insert(schema.readerAlbums).values({ readerId: r.id, albumKey: "dabbled|once", artistKey: "dabbled", title: "Once", plays: 1 });
    const scores = [{ source: "Pitchfork", text: "8.5/10", url: "https://pitchfork.com/x" }];
    await db.insert(schema.albums).values(
      ["First Pick", "Second Pick", "Dabbled"].map((n) => ({ key: `${n.toLowerCase()}|debut`, artistKey: n.toLowerCase(), title: "Debut", year: 2021, studio: true, acclaimed: true, scores })),
    );
  });

  it("picks one new artist a week, keeps it all week and never repeats it", async () => {
    expect((await loadIssue(db, "tok", NOW))!.newToYou).toBeNull();
    expect(await runDiscover(db, src, NOW)).toEqual({ similar: 3, picked: 1, noPick: 0, family: 0, familyReviewed: 0, errors: [] });
    const issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.newToYou).toMatchObject({
      artist: "First Pick",
      because: ["Geese"],
      album: { title: "Debut", year: 2021, cover: "https://c/1.jpg", deezerUrl: "https://www.deezer.com/album/1" },
    });
    expect(covers).toBe(1);

    // Same week: nothing to do, and the pick stays put.
    const thursday = new Date(NOW.getTime() + 5 * DAY);
    expect(await runDiscover(db, src, thursday)).toMatchObject({ similar: 0, picked: 0 });
    expect((await loadIssue(db, "tok", thursday))!.newToYou?.artist).toBe("First Pick");

    // Next Saturday: a different artist. The week after, nobody is left, so the section is dropped.
    const next = new Date(NOW.getTime() + 7 * DAY);
    await runDiscover(db, src, next);
    expect((await loadIssue(db, "tok", next))!.newToYou).toMatchObject({ artist: "Second Pick", because: ["Geese", "Converge"] });
    const third = new Date(NOW.getTime() + 14 * DAY);
    expect(await runDiscover(db, src, third)).toMatchObject({ picked: 0, noPick: 1 });
    expect((await loadIssue(db, "tok", third))!.newToYou).toBeNull();
  });

  it("looks further down when the reader has played everyone on the shortlist", async () => {
    const names = Array.from({ length: 100 }, (_, i) => `Act ${i}`);
    await db.insert(schema.albums).values(names.map((n) => ({ key: `${n.toLowerCase()}|debut`, artistKey: n.toLowerCase(), title: "Debut", studio: true, acclaimed: true, scores: [{ source: "Pitchfork", text: "8.5/10", url: null }] })));
    const fan = {
      ...src,
      similar: async (name: string) => (name === "Geese" ? names.map((n, i) => ({ name: n, match: 1 - i / 200 })) : []),
      artistInfo: async (n: string) => ({ listeners: 1000, tags: [], plays: n === "Act 90" ? 0 : 7 }),
    } as unknown as Sources;
    expect(await runDiscover(db, fan, NOW)).toMatchObject({ picked: 1, noPick: 0, errors: [] });
    expect((await loadIssue(db, "tok", NOW))!.newToYou?.artist).toBe("Act 90");
  });

  it("hides and replaces a pick made when a few plays were allowed", async () => {
    const [r] = await db.select().from(schema.readers);
    await db.insert(schema.readerDiscoveries).values({
      readerId: r.id, week: "2026-12-05", artistKey: "first pick", artist: "First Pick", because: ["Geese"], plays: 5, album: { title: "Debut", year: 2021, scores: [], wikiUrl: null },
    });
    expect((await loadIssue(db, "tok", NOW))!.newToYou).toBeNull();
    expect(await runDiscover(db, src, NOW)).toMatchObject({ picked: 1, errors: [] });
    expect((await loadIssue(db, "tok", NOW))!.newToYou?.artist).toBe("Second Pick");
  });

  it("shows a saved pick with its latest reviews, on the page and in the email", async () => {
    await runDiscover(db, src, NOW);
    const wikiUrl = "https://en.wikipedia.org/wiki/Debut";
    const links = { issueUrl: "https://bc.test/i", unsubscribeUrl: "https://bc.test/u" };
    await db.update(schema.albums).set({ wikiUrl }).where(eq(schema.albums.key, "first pick|debut"));
    expect(renderIssueEmail((await loadIssue(db, "tok", NOW))!, links).html).not.toContain(wikiUrl);
    await db
      .update(schema.albums)
      .set({ scores: [{ source: "Pitchfork", text: "8.5/10", url: null }, { source: "Wikipedia", text: "won the Mercury Prize", url: wikiUrl }] })
      .where(eq(schema.albums.key, "first pick|debut"));
    const issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.newToYou?.album.scores.at(-1)?.text).toBe("won the Mercury Prize");
    expect(renderIssueEmail(issue, links).html).toContain("won the Mercury Prize (<a");
  });

  it("puts the pick in the email", async () => {
    await runDiscover(db, src, NOW);
    const mail = renderIssueEmail((await loadIssue(db, "tok", NOW))!, { issueUrl: "https://bc.test/i", unsubscribeUrl: "https://bc.test/u" });
    expect(mail.html).toContain("New to you");
    expect(mail.html).toContain("Because you play <b style=\"color:#d51007\">Geese</b>. You've never played them: start with this album.");
    expect(mail.text).toContain("- First Pick: Debut (2021) · Because you play Geese. You've never played them: start with this album. https://www.deezer.com/album/1");
  });

  it("stops cleanly when it runs out of time", async () => {
    const report = await runDiscover(db, src, NOW, 0);
    expect(report).toMatchObject({ similar: 0, picked: 0 });
    expect(report.errors).toHaveLength(2);
  });
});
