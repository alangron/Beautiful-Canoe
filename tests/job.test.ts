import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { sendWeeklyEmails, setWeeklyEmail } from "@/jobs/email";
import { runDiscover } from "@/jobs/discover";
import { type AnyDb, importReaderArtists, refreshHighlights, runDaily, runExtra, DEFAULT_EXTRA_LIMITS, DEFAULT_LIMITS, type Sources } from "@/jobs/weekly";
import type { OutgoingEmail } from "@/lib/email";
import { shownAlbums } from "@/lib/issue";
import { loadIssue } from "@/lib/load-issue";
import type { FoundGig } from "@/lib/gigs/types";
import { matchSkiddle, type SkiddleEvent } from "@/lib/gigs/skiddle";
import { type JamBaseEvent, matchJamBase } from "@/lib/gigs/jambase";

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
    { title: "Geese announce UK tour", url: "https://stereogum.com/1", source: "Stereogum", publishedAt: new Date("2026-12-03T10:00:00Z"), summary: "Twelve dates in March." },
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
    ({ Geese: ["Getting Killed", "3D Country", "Projector"], "Armand Hammer": ["Haram", "Shrines"], "Big Thief": ["Capacity"] })[name] ?? [],
  acclaim: async (artist, album) => {
    const good: Record<string, number> = { "Getting Killed": 9, "3D Country": 8.4, Shrines: 8.1, Haram: 8.5, Capacity: 8.6, "New One": 8 };
    const score = good[album];
    return {
      wikiTitle: album,
      wikiUrl: `https://en.wikipedia.org/wiki/${album}`,
      year: 2023,
      studio: true,
      acclaimed: !!score,
      highlights: [],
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
    createdAt: new Date("2026-11-28T09:00:00Z"), confirmedAt: new Date("2026-11-28T09:00:00Z"),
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
    expect(issue.lead?.summary).toBe("Twelve dates in March.");
    // The lead isn't repeated in its section; the Converge story is too old, so no Heavy section.
    expect(issue.sections.map((s) => [s.title, s.items.map((h) => h.title)])).toEqual([["Hip-hop news", ["Armand Hammer's new album reviewed"]]]);
    expect(issue.nothingNew).toEqual(["Converge"]);
    expect(issue.covered).not.toContain("HUNTR/X"); // hidden as kids' music

    // Sheffield and Manchester only; the duplicate Sheffield listing merged, keeping its link and sold-out flag.
    expect(issue.comingUp.map((g) => `${g.city} ${g.date}`)).toEqual(["Sheffield 2027-03-01", "Manchester 2027-03-05"]);
    expect(issue.comingUp[0]).toMatchObject({ soldOut: true, link: "https://www.ticketmaster.co.uk/event/1" });
    expect(issue.justAnnounced).toEqual([]); // first lookup: nothing counts as newly announced
  });

  it("takes kids' and Christmas music out before choosing the top 100", async () => {
    await addReader();
    // 120 acts; one is hidden by name, two by tags, one of those a replacement from below the first 100.
    const acts = Array.from({ length: 120 }, (_, i) => ({ key: `act ${i + 1}`, name: `Act ${i + 1}`, weight: 120 - i }));
    acts[4] = { key: "huntr x", name: "HUNTR/X", weight: 116 };
    const many: Sources = { ...fake, topArtists: async () => acts, tags: async (n) => (n === "Act 10" ? ["christmas"] : n === "Act 102" ? ["disney"] : ["indie rock"]) };
    const followed = async () => (await db.select().from(schema.readerArtists)).map((r) => r.artistKey);
    expect((await runDaily(db, many, NOW)).errors).toEqual([]);
    const keys = await followed();
    expect(keys).toHaveLength(100);
    expect(keys).toEqual(expect.arrayContaining(["act 101", "act 103"]));
    for (const k of ["huntr x", "act 10", "act 102", "act 104"]) expect(keys).not.toContain(k);
    const issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.covered.length + issue.nothingNew.length).toBe(100);

    // With the filter off, it's simply the top 100.
    await db.update(schema.readers).set({ hideKids: false, artistsImportedAt: null });
    await runDaily(db, many, NOW);
    expect((await followed()).sort()).toEqual(acts.slice(0, 100).map((a) => a.key).sort());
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
    expect(issue.gaps[0].deezerUrl).toBe("https://www.deezer.com/search/Geese%203D%20Country");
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

  it("searches JamBase once a week per city and merges its gigs", async () => {
    await addReader();
    const events: JamBaseEvent[] = [
      {
        name: "Protomartyr at Leadmill",
        startDate: "2027-02-11T19:00:00",
        eventStatus: "scheduled",
        location: { name: "Leadmill", geo: { latitude: 53.37, longitude: -1.46 }, address: { addressLocality: "Sheffield", addressCountry: { identifier: "GB" } } },
        offers: [
          { url: "https://viagogo.example/x", category: "ticketingLinkPrimary", seller: { identifier: "viagogo" } },
          { url: "https://link.dice.fm/abc", category: "ticketingLinkPrimary", seller: { identifier: "dice" } },
        ],
        performer: [{ name: "Converge" }],
      },
    ];
    let calls = 0;
    const withJb: Sources = {
      ...fake,
      cityGigs: async () => [],
      weeklyCityGigs: async (_c, _f, _t, followed, until) => {
        calls++;
        return matchJamBase(events, followed, until);
      },
    };
    await runDaily(db, withJb, NOW);
    const firstCalls = calls;
    expect(firstCalls).toBeGreaterThan(0);
    const issue = (await loadIssue(db, "tok", NOW))!;
    const g = issue.comingUp.find((x) => x.artist === "Converge" && x.venue.startsWith("Leadmill"));
    expect(g?.link).toBe("https://link.dice.fm/abc");
    expect(issue.justAnnounced).toEqual([]);
    await runDaily(db, withJb, new Date(NOW.getTime() + 3 * 86400000));
    expect(calls).toBe(firstCalls); // not again within the week
    const day = (n: number) => new Date(NOW.getTime() + n * 86400000).toISOString().slice(0, 10);
    const show = (date: string, venue: string) => ({ ...events[0], startDate: `${date}T19:00:00`, location: { ...events[0].location!, name: venue } });
    events.push(show(day(60), "Hope Works"), show(day(186), "Tramlines"));
    const later = new Date(NOW.getTime() + 8 * 86400000);
    await runDaily(db, withJb, later);
    expect(calls).toBe(firstCalls * 3); // what has changed, and the week of dates newly in range
    const after = (await loadIssue(db, "tok", later))!;
    // A newly listed show is news; one that has only just come into JamBase's six-month range is not.
    expect(after.justAnnounced.map((x) => x.venue)).toEqual([expect.stringContaining("Hope Works")]);
  });

  it("builds release radar, out-now reviews and the Watch section", async () => {
    await addReader();
    const withMore: Sources = {
      ...fake,
      feeds: async () => [
        ...(await fake.feeds()),
        { title: "Geese - Full Performance (Live on KEXP)", url: "https://youtube.com/watch?v=1", source: "KEXP", publishedAt: new Date("2026-12-02T10:00:00Z"), kind: "video" },
      ],
      releases: async (names) =>
        names.includes("Geese")
          ? [
              { id: "rg1", artistKey: "geese", title: "New One", type: "Album", date: "2026-11-27" },
              { id: "rg2", artistKey: "geese", title: "Next One", type: "EP", date: "2027-01-16" },
              { id: "rg3", artistKey: "geese", title: "Far Off", type: "Album", date: "2027-06-01" },
            ]
          : [],
    };
    await runDaily(db, withMore, NOW);
    const extra = await runExtra(db, withMore, NOW);
    expect(extra.errors).toEqual([]);
    const issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.radar.map((r) => r.title)).toEqual(["Next One", "Far Off"]); // every upcoming release with a date
    expect(issue.outNow.map((r) => [r.title, r.scores[0]?.text])).toEqual([["New One", "8/10"]]);
    expect(issue.watch.map((h) => h.source)).toEqual(["KEXP"]);
    expect(issue.sections.flatMap((s) => s.items.map((h) => h.source))).not.toContain("KEXP");
  });

  it("drops releases by another act with the same name", async () => {
    await addReader();
    const asked: string[] = [];
    const twoGeese: Sources = {
      ...fake,
      releases: async (names) =>
        names.includes("Geese")
          ? [
              { id: "rg1", artistKey: "geese", title: "Ours", type: "Album", date: "2027-01-16", artistIds: ["mb-ours"] },
              { id: "rg2", artistKey: "geese", title: "Namesake", type: "Album", date: "2027-01-20", artistIds: ["mb-other"] },
            ]
          : [],
      albumIsBy: async (mbid, title) => (asked.push(`${mbid} ${title}`), mbid === "mb-ours" && title === "Getting Killed"),
    };
    await runDaily(db, twoGeese, NOW);
    await runExtra(db, twoGeese, NOW);
    expect(asked).toContain("mb-ours Getting Killed"); // checked against the album the reader plays most
    const issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.radar.map((r) => r.title)).toEqual(["Ours"]);
  });

  it("finds covers and real Deezer links for the albums an issue shows", async () => {
    await addReader();
    const asked: string[] = [];
    const withCovers: Sources = {
      ...fake,
      releases: async (names) => (names.includes("Geese") ? [{ id: "rg2", artistKey: "geese", title: "Next One", type: "EP", date: "2027-01-16" }] : []),
      cover: async (artist, title) => {
        asked.push(`${artist} – ${title}`);
        return title === "Next One" ? { coverUrl: "https://c/next.jpg", deezerUrl: "https://www.deezer.com/album/9" } : { coverUrl: null, deezerUrl: null };
      },
    };
    await runDaily(db, withCovers, NOW);
    const extra = await runExtra(db, withCovers, NOW);
    expect(extra.errors).toEqual([]);
    expect(asked).toContain("Geese – Next One");
    const issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.radar[0]).toMatchObject({ title: "Next One", cover: "https://c/next.jpg", deezerUrl: "https://www.deezer.com/album/9" });
    asked.length = 0;
    await runExtra(db, withCovers, new Date(NOW.getTime() + 86400000));
    expect(asked).not.toContain("Geese – Next One"); // found once, not asked again
  });

  it("looks a missed cover up again after a week", async () => {
    await addReader();
    let coverUrl: string | null = null;
    const asked: string[] = [];
    const src: Sources = { ...fake, releases: async () => [], topAlbumsYear: async () => [{ artist: "Geese", title: "Getting Killed", plays: 90 }], cover: async (_, title) => (asked.push(title), { coverUrl, deezerUrl: "https://www.deezer.com/artist/1" }) };
    await runDaily(db, src, NOW);
    const start = new Date("2027-01-10T05:00:00Z");
    const day = async (n: number) => {
      asked.length = 0;
      await runExtra(db, src, new Date(start.getTime() + n * 86400000));
      return asked.includes("Haram"); // an old favourite, so the issue always shows it;
    };
    expect(await day(0)).toBe(true);
    expect(await day(6)).toBe(false);
    coverUrl = "https://c/found.jpg";
    expect(await day(8)).toBe(true);
    expect(await day(20)).toBe(false); // found covers are kept
  });

  it("looks upcoming albums up daily until they have a cover and their own Deezer page", async () => {
    await addReader();
    const page = "https://www.deezer.com/artist/1";
    let deezer = { coverUrl: null as string | null, deezerUrl: page };
    let archive: () => Promise<string | null> = async () => null;
    const asked: string[] = [];
    const src: Sources = {
      ...fake,
      releases: async (names) => (names.includes("Geese") ? [{ id: "rg2", artistKey: "geese", title: "Next One", type: "EP", date: "2027-01-16" }] : []),
      cover: async (_, title) => (asked.push(title), deezer),
      releaseCover: async (id) => (expect(id).toBe("rg2"), archive()),
    };
    await runDaily(db, src, NOW);
    const night = async (n: number) => {
      asked.length = 0;
      const at = new Date(NOW.getTime() + n * 86400000);
      const { errors } = await runExtra(db, src, at);
      const { cover, deezerUrl } = (await loadIssue(db, "tok", at))!.radar[0];
      return { cover, deezerUrl, errors, asked: asked.includes("Next One") };
    };
    expect(await night(0)).toEqual({ cover: null, deezerUrl: page, errors: [], asked: true });
    // The archive failing doesn't lose the Deezer page.
    archive = async () => { throw new Error("down"); };
    expect(await night(1)).toEqual({ cover: null, deezerUrl: page, errors: ["release cover Geese – Next One: down"], asked: true });
    archive = async () => "https://caa/rg2.jpg";
    expect(await night(2)).toEqual({ cover: "https://caa/rg2.jpg", deezerUrl: page, errors: [], asked: true });
    // The cover is kept while waiting for the album's own page.
    archive = async () => null;
    expect(await night(3)).toEqual({ cover: "https://caa/rg2.jpg", deezerUrl: page, errors: [], asked: true });
    deezer = { coverUrl: "https://c/next.jpg", deezerUrl: "https://www.deezer.com/album/9" };
    expect(await night(4)).toEqual({ cover: "https://c/next.jpg", deezerUrl: "https://www.deezer.com/album/9", errors: [], asked: true });
    expect(await night(5)).toMatchObject({ cover: "https://c/next.jpg", asked: false });
  });

  it("stops the extra job cleanly when it runs out of time, leaving the rest for tomorrow", async () => {
    await addReader();
    let asked = 0;
    const slow: Sources = { ...fake, releases: async () => (asked++, []) };
    await runDaily(db, slow, NOW);
    const extra = await runExtra(db, slow, NOW, DEFAULT_EXTRA_LIMITS, 0);
    expect(asked).toBe(0);
    expect(extra.errors).toEqual(["stopped at releases: out of time, the rest carries over to tomorrow"]);
    const next = await runExtra(db, slow, new Date(NOW.getTime() + 86400000));
    expect(asked).toBeGreaterThan(0);
    expect(next.errors).toEqual([]);
  });

  it("reads highlights for the albums on readers' pages before never-checked ones, and only once", async () => {
    await addReader();
    const asked: string[] = [];
    const src: Sources = {
      ...fake,
      acclaim: async (artist, album) => {
        asked.push(album);
        const found = await fake.acclaim(artist, album);
        return found && { ...found, highlights: found.acclaimed ? ["won the Mercury Prize"] : [] };
      },
    };
    await runDaily(db, src, NOW);
    const before = shownAlbums((await loadIssue(db, "tok", NOW))!).map((a) => a.title);
    // As saved before highlights were read, with a never-checked album waiting too.
    await db.update(schema.albums).set({ scores: [{ source: "Pitchfork", text: "9/10", url: null }] });
    await db.insert(schema.albums).values({ key: "geese|waiting", artistKey: "geese", title: "Waiting" });
    asked.length = 0;
    await runDaily(db, src, new Date(NOW.getTime() + 3600000), { ...DEFAULT_LIMITS, albumChecks: 1 });
    expect(asked).toHaveLength(1);
    expect(before).toContain(asked[0]);
    // Once checked after the cutoff, an album is left alone.
    const later = new Date("2026-12-25T04:17:00Z");
    await refreshHighlights(db, src, ["geese|getting killed"], later);
    asked.length = 0;
    expect((await refreshHighlights(db, src, ["geese|getting killed"], later)).checked).toBe(0);
    expect(asked).toEqual([]);
    const [row] = await db.select().from(schema.albums).where(eq(schema.albums.key, "geese|getting killed"));
    expect(row.scores.at(-1)).toMatchObject({ source: "Wikipedia", text: "won the Mercury Prize" });
    // A page that can't be found this time doesn't cost the album its reviews.
    await db.update(schema.albums).set({ checkedAt: NOW }).where(eq(schema.albums.key, "geese|getting killed"));
    await refreshHighlights(db, { ...src, acclaim: async () => null }, ["geese|getting killed"], later);
    const [kept] = await db.select().from(schema.albums).where(eq(schema.albums.key, "geese|getting killed"));
    expect(kept).toMatchObject({ acclaimed: true, checkedAt: later });
    expect(kept.scores).toEqual(row.scores);
  });

  it("leaves time for reviews and covers when release lookups are slow", async () => {
    await addReader();
    const src: Sources = {
      ...fake,
      cover: async () => ({ coverUrl: "https://c/x.jpg", deezerUrl: "https://www.deezer.com/album/1" }),
    };
    await runDaily(db, src, NOW);
    await db.insert(schema.releases).values({ id: "r1", artistKey: "geese", title: "Getting Killed", type: "Album", date: "2026-11-25" });
    // More artists than one MusicBrainz search asks about.
    const others = Array.from({ length: 25 }, (_, i) => ({ key: `act ${i}`, name: `Act ${i}`, tagsAt: NOW, gigsAt: NOW }));
    await db.insert(schema.artists).values(others);
    const [me] = await db.select().from(schema.readers);
    await db.insert(schema.readerArtists).values(others.map((a) => ({ readerId: me.id, artistKey: a.key, weight: 1 })));
    let asked = 0;
    const budget = 4000;
    // One lookup uses up the releases share (65%) and no more.
    const slow: Sources = { ...src, releases: async () => (asked++, await new Promise((r) => setTimeout(r, budget * 0.66)), []) };
    const extra = await runExtra(db, slow, NOW, DEFAULT_EXTRA_LIMITS, budget);
    expect(asked).toBe(1);
    expect(extra.errors).toEqual(["stopped at releases: out of time, the rest carries over to tomorrow"]);
    expect(extra.reviewed).toBe(1);
    expect(extra.covers).toBeGreaterThan(0);
  });

  it("picks acts with an acclaimed album playing the home city, followed or not", async () => {
    await addReader();
    const events: SkiddleEvent[] = [
      { eventname: "Big Thief", date: "2026-12-20", link: "https://www.skiddle.com/e/9", venue: { name: "Leadmill", town: "Sheffield", latitude: "53.37", longitude: "-1.46" }, artists: [{ name: "Big Thief" }] },
      { eventname: "Nobody Special", date: "2026-12-21", venue: { name: "Leadmill", town: "Sheffield", latitude: "53.37", longitude: "-1.46" }, artists: [{ name: "Nobody Special" }] },
    ];
    const withCity: Sources = { ...fake, cityGigs: async (_c, _f, _t, followed, until) => matchSkiddle(events, followed, until) };
    await runDaily(db, withCity, NOW);
    const issue = (await loadIssue(db, "tok", NOW))!;
    // Geese (followed) now falls inside the six-month window too.
    expect(issue.picks.map((p) => [p.artist, p.album.title, p.follows])).toEqual([
      ["Big Thief", "Dragon New Warm Mountain I Believe in You", false],
      ["Geese", "Getting Killed", true],
    ]);
    expect(issue.comingUp.map((g) => g.artist)).not.toContain("Big Thief"); // not one of the reader's artists
  });

  it("suggests gigs by acts similar to the reader's artists, saying which artist", async () => {
    await addReader();
    const events: SkiddleEvent[] = [
      { eventname: "Modern Woman", date: "2027-01-29", link: "https://www.skiddle.com/e/7", venue: { name: "Yellow Arch", town: "Sheffield", latitude: "53.38", longitude: "-1.48" }, artists: [{ name: "Modern Woman" }] },
      { eventname: "Weak Match", date: "2027-01-30", venue: { name: "Yellow Arch", town: "Sheffield", latitude: "53.38", longitude: "-1.48" }, artists: [{ name: "Weak Match" }] },
    ];
    const src: Sources = {
      ...fake,
      cityGigs: async (_c, _f, _t, followed, until) => matchSkiddle(events, followed, until),
      releases: async () => [],
      similar: async (name) => (name === "Geese" ? [{ name: "Modern Woman", match: 0.6 }, { name: "Weak Match", match: 0.1 }] : []),
    };
    await runDaily(db, src, NOW);
    const discover = await runDiscover(db, src, NOW);
    expect(discover.similar).toBeGreaterThan(0);
    const issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.likePicks.map((p) => [p.artist, p.because, p.venue])).toEqual([["Modern Woman", "Geese", "Yellow Arch"]]);
  });

  it("lists gigs the reader is going to under Your tickets", async () => {
    await addReader();
    const events: SkiddleEvent[] = [
      { eventname: "Big Thief", date: "2026-12-20", link: "https://www.skiddle.com/e/9", venue: { name: "Leadmill", town: "Sheffield", latitude: "53.37", longitude: "-1.46" }, artists: [{ name: "Big Thief" }] },
    ];
    await runDaily(db, { ...fake, cityGigs: async (_c, _f, _t, followed, until) => matchSkiddle(events, followed, until) }, NOW);
    let issue = (await loadIssue(db, "tok", NOW))!;
    const pick = issue.picks.find((p) => p.artist === "Big Thief")!;
    expect(pick.going).toBe(false);
    expect(issue.yourTickets).toEqual([]);
    const [reader] = await db.select().from(schema.readers);
    await db.insert(schema.readerGigs).values({ readerId: reader.id, gigId: pick.gigId });
    issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.picks.find((p) => p.artist === "Big Thief")!.going).toBe(true);
    expect(issue.yourTickets.map((t) => [t.artist, t.venue, t.city])).toEqual([["Big Thief", "Leadmill", "Sheffield"]]);
  });

  it("finds loved albums the reader hasn't played this year", async () => {
    await addReader();
    // No 12-month data yet: no section.
    await runDaily(db, fake, NOW);
    expect((await loadIssue(db, "tok", NOW))!.rediscover).toEqual([]);
    await db.update(schema.readers).set({ artistsImportedAt: null });
    const withYear: Sources = { ...fake, topAlbumsYear: async () => [{ artist: "Geese", title: "Getting Killed", plays: 90 }] };
    await runDaily(db, withYear, NOW);
    const issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.rediscover.map((r) => [r.artist, r.title, r.plays, r.recentPlays])).toEqual([["Armand Hammer", "Haram", 50, 0]]);

    // Last.fm failing one week keeps the section, and the import is tried again the next day.
    await db.update(schema.readers).set({ artistsImportedAt: null });
    await runDaily(db, { ...fake, topAlbumsYear: async () => { throw new Error("down"); } }, NOW);
    expect((await loadIssue(db, "tok", NOW))!.rediscover).toHaveLength(1);
    const [r] = await db.select().from(schema.readers);
    expect(Date.now() - r.artistsImportedAt!.getTime()).toBeGreaterThan(6 * 86_400_000);
  });

  it("emails each subscribed reader once a week, with an unsubscribe link", async () => {
    await addReader();
    await runDaily(db, fake, NOW);
    const sent: OutgoingEmail[] = [];
    const send = async (batch: OutgoingEmail[]) => (sent.push(...batch), true);
    expect(await sendWeeklyEmails(db, { site: "https://bc.test", now: NOW, send })).toMatchObject({ sent: 1 });
    expect(sent[0].subject).toBe("Your first Beautiful Canoe: Geese announce UK tour");
    expect(sent[0].html).toContain("https://bc.test/unsubscribe/tok");
    expect(sent[0].headers?.["List-Unsubscribe"]).toBe("<https://bc.test/api/unsubscribe?token=tok>");
    // Same week: nothing more. After unsubscribing: nothing next week either.
    expect(await sendWeeklyEmails(db, { site: "https://bc.test", now: NOW, send })).toMatchObject({ sent: 0 });
    await setWeeklyEmail(db, "tok", false);
    const nextWeek = new Date("2026-12-12T08:00:00Z");
    expect(await sendWeeklyEmails(db, { site: "https://bc.test", now: nextWeek, send })).toMatchObject({ sent: 0 });
    await setWeeklyEmail(db, "tok", true);
    expect(await sendWeeklyEmails(db, { site: "https://bc.test", now: nextWeek, send })).toMatchObject({ sent: 1 });
    expect(sent.at(-1)!.subject).toBe("Beautiful Canoe #3: Geese announce UK tour");
  });

  it("sends a new reader's first issue the morning after they sign up, then only on Saturdays", async () => {
    await db.insert(schema.readers).values({
      email: "b@example.com",
      lastfmUser: "someone",
      homeCity: "sheffield",
      token: "new",
      createdAt: new Date("2026-12-07T20:00:00Z"), confirmedAt: new Date("2026-12-07T20:00:00Z"), // Monday evening
    });
    const monday = new Date("2026-12-07T20:30:00Z");
    await runDaily(db, fake, monday);
    const sent: OutgoingEmail[] = [];
    const send = async (batch: OutgoingEmail[]) => (sent.push(...batch), true);
    const at = (iso: string) => sendWeeklyEmails(db, { site: "https://bc.test", now: new Date(iso), send });
    expect(await at("2026-12-07T21:00:00Z")).toMatchObject({ sent: 0 }); // same day: no night run yet
    expect(await at("2026-12-08T07:07:00Z")).toMatchObject({ sent: 1 }); // Tuesday morning: first issue
    expect(sent[0].subject).toMatch(/^Your first Beautiful Canoe/);
    expect(sent[0].html).toContain("Welcome to your first issue");
    expect(await at("2026-12-10T07:07:00Z")).toMatchObject({ sent: 0 }); // Thursday: nothing
    expect(await at("2026-12-12T07:07:00Z")).toMatchObject({ sent: 1 }); // Saturday edition
    expect(sent[1].subject).toMatch(/^Beautiful Canoe #2/);
  });

  it("returns null for an unknown token", async () => {
    expect(await loadIssue(db, "nope", NOW)).toBeNull();
  });
});
