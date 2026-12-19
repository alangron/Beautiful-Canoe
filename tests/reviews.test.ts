import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { runArchive } from "@/jobs/archive";
import type { AnyDb } from "@/jobs/weekly";
import { acclaimFromReviews, acclaimFromSeed, mergeAlbums, parseReviewTitle, type ReviewSource } from "@/lib/reviews";

describe("review titles", () => {
  it("reads Artist – Album headlines", () => {
    expect(parseReviewTitle("Modern Woman – Johnny's Dreamworld")).toEqual({ artist: "Modern Woman", album: "Johnny's Dreamworld" });
    expect(parseReviewTitle("Album Of The Week: Geese &#8211; Getting Killed")).toEqual({ artist: "Geese", album: "Getting Killed" });
    expect(parseReviewTitle("Ghold - Bludgeoning Simulations | Review")).toEqual({ artist: "Ghold", album: "Bludgeoning Simulations" });
    expect(parseReviewTitle("Erykah Badu &amp; The Alchemist&#8217;s Before The World Blows reviewed: an Afrofuturistic voyage")).toEqual({ artist: "Erykah Badu & The Alchemist", album: "Before The World Blows" });
    expect(parseReviewTitle("Peter Gabriel's o/i reviewed – confronting the present")).toEqual({ artist: "Peter Gabriel", album: "o/i" });
    expect(parseReviewTitle("Lizabett Russo – Pe unde trece dorul (Self released)")).toEqual({ artist: "Lizabett Russo", album: "Pe unde trece dorul" });
    expect(parseReviewTitle("Album Review: Party Dozen – 21 Bum Salute")).toEqual({ artist: "Party Dozen", album: "21 Bum Salute" });
  });
  it("skips news, songs and features", () => {
    expect(parseReviewTitle("Phoebe Bridgers has cancelled her UK acoustic shows")).toBeNull();
    expect(parseReviewTitle("new Burial – “Shy Occult” + “Laters”")).toBeNull();
    expect(parseReviewTitle("Soul Glo – “The Hardest R”")).toBeNull();
    expect(parseReviewTitle("video: Warpstr – GIRL")).toBeNull();
    expect(parseReviewTitle("LIVE: The Unthanks – Assembly Rooms, Edinburgh 17/12/2026")).toBeNull();
    expect(parseReviewTitle("Laura Dean's Albums of the Year 2026")).toBeNull();
  });
});

const row = (outlet: string, album: string, pick: string | null = null) => ({
  url: `https://${outlet}/${album}`,
  outlet,
  artistKey: "modern woman",
  artist: "Modern Woman",
  album,
  pick,
  publishedAt: new Date("2026-06-01"),
});

describe("acclaim", () => {
  it("counts an editors' pick, or reviews from two outlets", () => {
    const albums = acclaimFromReviews([
      row("Clash", "Johnny's Dreamworld"),
      row("The Quietus", "Johnny's Dreamworld"),
      row("Clash", "Dogs Fight in the Pit"),
      row("Stereogum", "Ride a Cockhorse", "Album of the Week"),
    ]);
    expect(albums.map((a) => a.title).sort()).toEqual(["Johnny's Dreamworld", "Ride a Cockhorse"]);
    expect(albums.find((a) => a.title === "Ride a Cockhorse")!.scores[0]).toMatchObject({ source: "Stereogum", text: "Album of the Week" });
  });
  it("finds acclaimed albums in the Pitchfork and Needle Drop datasets", () => {
    const rat = acclaimFromSeed(["wednesday"]).find((a) => a.title === "Rat Saw God");
    expect(rat?.scores[0]).toMatchObject({ source: "Pitchfork", text: "8.8 · Best New Music" });
  });
  it("merges sources for the same album", () => {
    const [wiki] = acclaimFromSeed(["wednesday"]).filter((a) => a.title === "Rat Saw God");
    const merged = mergeAlbums([{ ...wiki, scores: [{ source: "Metacritic", text: "85/100", url: null }] }], [wiki]);
    expect(merged[0].scores.map((s) => s.source)).toEqual(["Metacritic", "Pitchfork"]);
  });
});

describe("review archive job", () => {
  it("reads new reviews, then backfills the archive until it is ten years back", async () => {
    const db = drizzle(new PGlite(), { schema }) as unknown as AnyDb;
    await migrate(db as never, { migrationsFolder: "./drizzle" });
    const src: ReviewSource = { id: "clash", name: "Clash", url: "https://x/feed/", archive: true };
    const ageOf = (page: number) => new Date(Date.UTC(2026 - page * 3, 0, 1)); // page 4 is 12 years back
    const read = async (_s: ReviewSource, page: number) => ({
      items: [{ url: `https://x/${page}`, outlet: "Clash", artist: "Geese", album: `Album ${page}`, pick: null, publishedAt: ageOf(page) }],
      oldest: ageOf(page),
    });
    const now = new Date("2026-12-15");
    const report = await runArchive(db, read, now, { pauseMs: 0, sources: [src] });
    expect(report.sources.clash).toBe("done");
    const saved = await db.select().from(schema.reviews);
    expect(saved.map((r) => r.album).sort()).toEqual(["Album 1", "Album 2", "Album 3"]); // page 4 is too old
    const again = await runArchive(db, read, now, { pauseMs: 0, sources: [src] });
    expect(again.sources.clash).toBe("done");
  });
});
