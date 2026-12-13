import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { type AnyDb, importReaderArtists, runDaily, type Sources } from "@/jobs/weekly";
import { loadIssue } from "@/lib/load-issue";
import type { FoundGig } from "@/lib/gigs/types";
import { matchSkiddle, type SkiddleEvent } from "@/lib/gigs/skiddle";

const NOW = new Date("2026-12-05T08:00:00Z"); // a Saturday

function gig(artistKey: string, over: Partial<FoundGig>): FoundGig {
  return {
    artistKey,
    date: "2027-03-01",
    venue: "Leadmill",
    city: "Sheffield",
    country: "GB",
    lat: 53.378,
    lon: -1.466,
    lineup: [],
    ticketUrl: "https://www.ticketmaster.co.uk/event/1",
    soldOut: false,
    source: "ticketmaster",
    ...over,
  };
}

let gigsByArtist: Record<string, FoundGig[]>;

const fake: Sources = {
  topArtists: async () => [
    { key: "geese", name: "Geese", weight: 2 },
    { key: "armand hammer", name: "Armand Hammer", weight: 1.5 },
    { key: "converge", name: "Converge", weight: 1 },
    { key: "huntr x", name: "HUNTR/X", weight: 3 },
  ],
  tags: async (name) =>
    ({ Geese: ["indie rock"], "Armand Hammer": ["hip-hop"], Converge: ["metalcore"] })[name] ?? ["soundtrack"],
  feeds: async () => [
    { title: "Geese announce UK tour", url: "https://stereogum.com/1", source: "Stereogum", publishedAt: new Date("2026-12-03T10:00:00Z") },
    { title: "Armand Hammer's new album reviewed", url: "https://npr.org/2", source: "NPR Music", publishedAt: new Date("2026-12-01T10:00:00Z") },
    { title: "HUNTR/X Christmas special", url: "https://x/3", source: "Somewhere", publishedAt: new Date("2026-12-02T10:00:00Z") },
    { title: "Old Converge news", url: "https://x/4", source: "Lambgoat", publishedAt: new Date("2026-10-01T10:00:00Z") },
  ],
  gigs: async (name) => gigsByArtist[name] ?? [],
  topAlbums: async () => [
    { artist: "Geese", title: "Getting Killed", plays: 380 },
    { artist: "Geese", title: "Getting Killed (Deluxe)", plays: 20 },
    { artist: "Geese", title: "3D Country", plays: 2 },
    { artist: "Armand Hammer", title: "Haram", plays: 50 },
  ],
  artistAlbums: async (name) =>
    ({ Geese: ["Getting Killed", "3D Country", "Projector"], "Armand Hammer": ["Haram", "Shrines"] })[name] ?? [],
  acclaim: async (artist, album) => {
    const good: Record<string, number> = { "Getting Killed": 9, "3D Country": 8.4, Shrines: 8.1, Haram: 8.5 };
    const score = good[album];
    return {
      wikiTitle: album,
      wikiUrl: `https://en.wikipedia.org/wiki/${album}`,
      year: 2023,
      studio: true,
      acclaimed: !!score,
      scores: score ? [{ source: "Pitchfork", text: `${score}/10`, value: score, outOf: 10, url: `https://pitchfork.com/${album}` }] : [],
    };
  },
};

let db: AnyDb;

beforeEach(async () => {
  db = drizzle(new PGlite(), { schema }) as unknown as AnyDb;
  await migrate(db as never, { migrationsFolder: "./drizzle" });
  gigsByArtist = {
    Geese: [
      gig("geese", {}),
      gig("geese", { source: "bandsintown", ticketUrl: null, soldOut: true }), // same show, second source
      gig("geese", { date: "2027-03-05", venue: "Albert Hall", city: "Manchester", lat: 53.477, lon: -2.248 }),
      gig("geese", { date: "2027-03-07", venue: "Electric Ballroom", city: "London", lat: 51.539, lon: -0.142 }),
    ],
  };
});

async function addReader() {
  await db.insert(schema.readers).values({
    email: "a@example.com",
    lastfmUser: "someone",
    homeCity: "sheffield",
    city2: "manchester",
    token: "tok",
    createdAt: new Date("2026-11-28T09:00:00Z"),
  });
}

describe("daily job and issue", () => {
  it("builds an issue from the reader's artists, feeds and gigs", async () => {
    await addReader();
    const report = await runDaily(db, fake, NOW);
    expect(report.errors).toEqual([]);
    expect(report.readers).toBe(1);

    const issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.number).toBe(2);
    expect(issue.lead?.title).toBe("Geese announce UK tour");
    expect(issue.sections.indie.map((h) => h.title)).toEqual(["Geese announce UK tour"]);
    expect(issue.sections.hiphop.map((h) => h.title)).toEqual(["Armand Hammer's new album reviewed"]);
    expect(issue.sections.heavy).toEqual([]); // the Converge story is too old
    expect(issue.nothingNew).toEqual(["Converge"]);
    expect(issue.covered).not.toContain("HUNTR/X"); // hidden as kids' music

    // Sheffield and Manchester only; the duplicate Sheffield listing merged, keeping its link and sold-out flag.
    expect(issue.comingUp.map((g) => `${g.city} ${g.date}`)).toEqual(["Sheffield 2027-03-01", "Manchester 2027-03-05"]);
    expect(issue.comingUp[0]).toMatchObject({ soldOut: true, link: "https://www.ticketmaster.co.uk/event/1" });
    expect(issue.justAnnounced).toEqual([]); // first lookup: nothing counts as newly announced
  });

  it("marks gigs found on a later lookup as just announced", async () => {
    await addReader();
    await runDaily(db, fake, NOW);
    gigsByArtist.Geese.push(gig("geese", { date: "2027-05-01", venue: "Foundry" }));
    const later = new Date("2026-12-09T08:00:00Z");
    await runDaily(db, fake, later);
    const issue = (await loadIssue(db, "tok", later))!;
    expect(issue.justAnnounced.map((g) => g.venue)).toEqual(["Foundry"]);
  });

  it("picks acclaimed albums the reader has barely played as gaps", async () => {
    await addReader();
    await runDaily(db, fake, NOW);
    const issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.gaps.map((g) => [g.artist, g.title, g.plays, g.favourite.title, g.favourite.plays])).toEqual([
      ["Geese", "3D Country", 2, "Getting Killed", 400], // deluxe edition plays merged into the favourite
      ["Armand Hammer", "Shrines", 0, "Haram", 50],
    ]);
    expect(issue.gaps[0].scores[0].url).toBe("https://pitchfork.com/3D Country");
    expect(issue.gaps[0].deezerUrl).toBe("https://www.deezer.com/search/Geese%203D%20Country/album");
  });

  it("reports a new reader's issue as being built until their artists are looked up", async () => {
    await addReader();
    const [r] = await db.select().from(schema.readers);
    await importReaderArtists(db, fake, r.id, "someone");
    const before = (await loadIssue(db, "tok", NOW))!;
    expect(before.progress.checked).toBe(0);
    expect(before.progress.total).toBeGreaterThan(0);
    await runDaily(db, fake, NOW);
    const after = (await loadIssue(db, "tok", NOW))!;
    expect(after.progress.checked).toBe(after.progress.total);
  });

  it("adds city-wide Skiddle gigs, treating the first search as old news", async () => {
    await addReader();
    const events: SkiddleEvent[] = [
      { eventname: "Converge", date: "2027-04-01", link: "https://www.skiddle.com/e/1", venue: { name: "Corporation", town: "Sheffield", latitude: "53.38", longitude: "-1.47" }, artists: [{ name: "Converge" }] },
      { eventname: "Someone Else", date: "2027-04-02", venue: { name: "Leadmill", town: "Sheffield", latitude: "53.37", longitude: "-1.46" }, artists: [{ name: "Someone Else" }] },
    ];
    const withCity: Sources = { ...fake, cityGigs: async (_c, _f, _t, followed) => matchSkiddle(events, followed) };
    await runDaily(db, withCity, NOW);
    let issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.comingUp.map((g) => g.artist)).toContain("Converge");
    expect(issue.comingUp.map((g) => g.venue)).not.toContain("Leadmill 2027-04-02");
    expect(issue.justAnnounced).toEqual([]);

    events.push({ eventname: "Armand Hammer - UK Tour", date: "2027-05-01", link: "https://www.skiddle.com/e/2", venue: { name: "Hope Works", town: "Sheffield", latitude: "53.37", longitude: "-1.46" } });
    const later = new Date("2026-12-09T08:00:00Z");
    await runDaily(db, withCity, later);
    issue = (await loadIssue(db, "tok", later))!;
    expect(issue.justAnnounced.map((g) => g.artist)).toEqual(["Armand Hammer"]);
  });

  it("returns null for an unknown token", async () => {
    expect(await loadIssue(db, "nope", NOW)).toBeNull();
  });
});
