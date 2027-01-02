import { PGlite } from "@electric-sql/pglite";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { type AnyDb, runDaily, type Sources } from "@/jobs/weekly";
import { cityByKey } from "@/lib/cities";
import { type JamBaseEvent, jambaseCityEvents, matchJamBase } from "@/lib/gigs/jambase";
import { skiddleCityEvents } from "@/lib/gigs/skiddle";
import { geohash, parseTicketmaster, ticketmasterCityGigs } from "@/lib/gigs/ticketmaster";
import type { FoundGig } from "@/lib/gigs/types";
import { loadIssue } from "@/lib/load-issue";

const DAY = 86_400_000;
const NOW = new Date("2027-01-03T04:17:00Z");
const manchester = cityByKey("manchester")!;
const GIZZ = "King Gizzard & The Lizard Wizard";

const at = (name: string, town = "Manchester") => ({ name, geo: { latitude: 53.47, longitude: -2.3 }, address: { addressLocality: town, addressCountry: { identifier: "GB" } } });
const gizz: JamBaseEvent = { startDate: "2027-06-22T17:00:00", location: at("B.E.C. Arena", "Stretford"), performer: [{ name: GIZZ }] };
const outbreak = (dated: boolean): JamBaseEvent => ({
  name: "Outbreak Fest",
  startDate: "2027-06-18",
  location: at("B.E.C. Arena", "Stretford"),
  performer: [
    { name: "Soul Glo", ...(dated ? { "x-performanceDate": "2027-06-19" } : {}) },
    { name: "Julien Baker", ...(dated ? { "x-performanceDate": "2027-06-19" } : {}) },
    { name: "Wednesday", ...(dated ? { "x-performanceDate": "2027-06-20" } : {}) },
  ],
});

describe("looking gigs up", () => {
  let db: AnyDb;
  let readerId: string;
  const names = [GIZZ, "Soul Glo", "Wednesday", "Little Simz"];
  const fake: Sources = {
    topArtists: async () => names.map((name, i) => ({ key: name.toLowerCase().replace("&", "and").replace(/^the /, ""), name, weight: 9 - i })),
    tags: async () => ["rock"],
    feeds: async () => [],
    gigs: async () => [],
    topAlbums: async () => [],
    artistAlbums: async () => [],
    acclaim: async () => null,
    cityGigs: async () => [],
  };
  type Search = { from: string; to: string; calls?: number; since?: string };
  let searches: Search[];
  /** JamBase with these events listed: a search returns those in its dates, and with `since` only those that changed. */
  const jambase = (events: JamBaseEvent[], changed: JamBaseEvent[] = []): Sources["weeklyCityGigs"] => async (_c, from, to, followed, until, _s, calls, since) => {
    searches.push({ from, to, calls, since: since?.toISOString().slice(0, 10) });
    return matchJamBase((since ? changed : events).filter((e) => e.startDate! >= from && e.startDate!.slice(0, 10) <= to), followed, until);
  };
  const searchedOn = (source: string, day: string) =>
    db.insert(schema.citySearches).values({ source, cityKey: "manchester", searchedAt: new Date(`${day}T04:00:00Z`) });
  const upcoming = async (now = NOW) => {
    const issue = (await loadIssue(db, "tok", now))!;
    return [...issue.justAnnounced, ...issue.comingUp].map((g) => [g.artist, g.date]);
  };

  beforeEach(async () => {
    searches = [];
    db = drizzle(new PGlite(), { schema }) as unknown as AnyDb;
    await migrate(db as never, { migrationsFolder: "./drizzle" });
    const [r] = await db
      .insert(schema.readers)
      .values({ email: "a@example.com", lastfmUser: "a", homeCity: "manchester", token: "tok", confirmedAt: NOW })
      .returning({ id: schema.readers.id });
    readerId = r.id;
  });

  it("reads the dates newly in JamBase's range even while repeat searches are held back", async () => {
    await searchedOn("jambase", "2026-12-20"); // read up to 20 June
    const src: Sources = { ...fake, weeklyCityGigs: jambase([gizz]), weeklyAllowance: async (urgent) => (urgent ? 25 : 0) };
    const report = await runDaily(db, src, NOW);
    expect(searches).toEqual([{ from: "2027-06-20", to: "2027-07-04", calls: 25, since: undefined }]);
    expect(report.cityStats.manchester).toMatchObject({ jambaseWaiting: 1, jambaseDaysAhead: 182 });
    const issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.comingUp.map((g) => [g.artist, g.date, g.city])).toEqual([[GIZZ, "2027-06-22", "Manchester"]]);
    expect(issue.justAnnounced).toEqual([]);
    // Nothing more to read the next night.
    await runDaily(db, src, new Date(NOW.getTime() + DAY));
    expect(searches).toHaveLength(1);
  });

  it("reads nothing once the month's calls are gone, and catches up when there are more", async () => {
    await searchedOn("jambase", "2026-12-20");
    const src: Sources = { ...fake, weeklyCityGigs: jambase([gizz]), weeklyAllowance: async () => 0 };
    await runDaily(db, src, NOW);
    expect(searches).toEqual([]);
    await runDaily(db, { ...src, weeklyAllowance: async (urgent) => (urgent ? 40 : 0) }, new Date(NOW.getTime() + 5 * DAY));
    expect(searches[0].from).toBe("2027-06-20");
    expect(await upcoming()).toEqual([[GIZZ, "2027-06-22"]]);
  });

  it("reads a city in full once, then only what has changed", async () => {
    await runDaily(db, { ...fake, weeklyCityGigs: jambase([]) }, NOW);
    expect(searches).toEqual([{ from: "2027-01-03", to: "2027-07-04", calls: undefined, since: undefined }]);
    searches = [];
    const added: JamBaseEvent = { ...gizz, startDate: "2027-02-10T19:00:00" };
    const later = new Date(NOW.getTime() + 8 * DAY);
    await runDaily(db, { ...fake, weeklyCityGigs: jambase([added], [added]) }, later);
    expect(searches.map((s) => [s.from, s.since])).toEqual([["2027-01-11", "2027-01-02"], ["2027-07-04", undefined]]);
    expect((await loadIssue(db, "tok", later))!.justAnnounced.map((g) => g.date)).toEqual(["2027-02-10"]);
  });

  it("remembers how far a search got when it was cut short", async () => {
    const cut: Sources["weeklyCityGigs"] = async (...a) => {
      a[5]!.jambaseCutShort = 1;
      return jambase([{ ...gizz, startDate: "2027-03-01" }])!(...a);
    };
    await runDaily(db, { ...fake, weeklyCityGigs: cut }, NOW);
    searches = [];
    await runDaily(db, { ...fake, weeklyCityGigs: jambase([gizz]) }, new Date(NOW.getTime() + DAY));
    expect(searches.map((s) => s.from)).toEqual(["2027-03-01"]);
    expect(await upcoming()).toContainEqual([GIZZ, "2027-06-22"]);
  });

  it("moves festival acts to the day they play, keeping \"I'm going\"", async () => {
    await runDaily(db, { ...fake, weeklyCityGigs: jambase([outbreak(false)]) }, NOW);
    expect(await upcoming()).toEqual([["Soul Glo", "2027-06-18"], ["Wednesday", "2027-06-18"]]);
    const [old] = await db.select().from(schema.gigs).where(and(eq(schema.gigs.artistKey, "wednesday"), eq(schema.gigs.date, "2027-06-18")));
    await db.insert(schema.readerGigs).values({ readerId, gigId: old.id });
    await runDaily(db, { ...fake, weeklyCityGigs: jambase([], [outbreak(true)]) }, new Date(NOW.getTime() + 8 * DAY));
    expect(await upcoming()).toEqual([["Soul Glo", "2027-06-19"], ["Wednesday", "2027-06-20"]]);
    expect((await loadIssue(db, "tok", NOW))!.yourTickets.map((g) => [g.artist, g.date])).toEqual([["Wednesday", "2027-06-20"]]);
  });

  it("adds Ticketmaster's shows beyond six months, and lists a show two sources name differently once", async () => {
    let asked = 0;
    const tm = (artistName: string, date: string): FoundGig => ({
      artistKey: artistName.toLowerCase().replace("&", "and"), artistName, date, venue: "Somewhere", city: "Manchester", country: "GB", lat: 53.47, lon: -2.3, lineup: [], ticketUrl: null, soldOut: false, source: "ticketmaster",
    });
    const src: Sources = { ...fake, weeklyCityGigs: jambase([gizz]), yearCityGigs: async () => (asked++, [tm(GIZZ, "2027-06-22"), tm("Little Simz", "2027-08-03")]) };
    await runDaily(db, src, NOW);
    await runDaily(db, src, new Date(NOW.getTime() + DAY));
    expect(asked).toBe(1);
    expect(await upcoming()).toEqual([[GIZZ, "2027-06-22"], ["Little Simz", "2027-08-03"]]);
    expect((await loadIssue(db, "tok", NOW))!.justAnnounced).toEqual([]);
  });

  it("still saves the other sources when Ticketmaster fails", async () => {
    const report = await runDaily(db, { ...fake, weeklyCityGigs: jambase([gizz]), yearCityGigs: async () => { throw new Error("Ticketmaster 500"); } }, NOW);
    expect(report.errors).toContain("ticketmaster manchester: Ticketmaster 500");
    expect(await upcoming()).toHaveLength(1);
  });
});

describe("gig services", () => {
  const keys = ["JAMBASE_API_KEY", "SKIDDLE_API_KEY", "TICKETMASTER_API_KEY"];
  beforeEach(() => keys.forEach((k) => (process.env[k] = "k")));
  afterEach(() => keys.forEach((k) => delete process.env[k]));
  const reply = (body: unknown) => new Response(JSON.stringify(body));

  it("asks JamBase only for what changed when told since when", async () => {
    const urls: URL[] = [];
    const f = (async (u: URL) => (urls.push(u), reply({ events: [] }))) as unknown as typeof fetch;
    await jambaseCityEvents(manchester, "2027-01-03", "2027-07-04", f, 5);
    await jambaseCityEvents(manchester, "2027-01-03", "2027-07-04", f, 5, NOW);
    expect(urls.map((u) => u.searchParams.get("dateModifiedFrom"))).toEqual([null, "2027-01-03T04:17:00Z"]);
  });

  it("lists only the acts sharing a festival day, and keeps undated acts on the first day", () => {
    const gigs = matchJamBase([outbreak(true)], new Map([["soul glo", "Soul Glo"]]));
    expect(gigs[0]).toMatchObject({ date: "2027-06-19", lineup: ["Julien Baker"], festivalStart: "2027-06-18" });
    expect(matchJamBase([outbreak(false)], new Map([["soul glo", "Soul Glo"]]))[0]).toMatchObject({ date: "2027-06-18" });
  });

  it("reads past a short Skiddle page, and includes festivals", async () => {
    const seen: string[] = [];
    const f = (async (u: URL) => {
      const [code, offset] = [u.searchParams.get("eventcode")!, Number(u.searchParams.get("offset"))];
      seen.push(`${code} ${offset}`);
      if (code === "FEST") return reply({ totalcount: 1, results: [{ eventname: "Fest" }] });
      return reply({ totalcount: "150", results: Array.from({ length: offset ? 50 : 98 }, () => ({ eventname: "Gig" })) });
    }) as unknown as typeof fetch;
    expect(await skiddleCityEvents(manchester, "2027-01-03", "2028-01-03", f)).toHaveLength(149);
    expect(seen).toEqual(["LIVE 0", "LIVE 100", "FEST 0"]);
  });

  it("reads Ticketmaster's year in parts, page by page", async () => {
    const seen: string[][] = [];
    const f = (async (u: URL) => {
      seen.push([u.searchParams.get("startDateTime")!, u.searchParams.get("endDateTime")!, u.searchParams.get("page")!]);
      return reply({ page: { totalPages: seen.length <= 2 ? 2 : 1 } });
    }) as unknown as typeof fetch;
    await ticketmasterCityGigs(manchester, "2027-01-03", "2028-01-03", f);
    expect(seen[0]).toEqual(["2027-01-03T00:00:00Z", "2027-03-05T00:00:00Z", "0"]);
    expect(seen[1][2]).toBe("1");
    expect(seen.at(-1)![1]).toBe("2028-01-03T00:00:00Z");
    expect(seen).toHaveLength(7);
  });

  it("takes every act Ticketmaster bills, and skips cancelled shows", () => {
    const venue = { name: "Heaton Park", city: { name: "Manchester" }, country: { countryCode: "GB" } };
    const event = (date: string, code?: string) => ({ url: `https://tm/${date}`, dates: { start: { localDate: date }, status: { code } }, _embedded: { venues: [venue], attractions: [{ name: "Fontaines D.C." }, { name: "Little Simz" }] } });
    const gigs = parseTicketmaster([event("2027-07-03"), event("2027-07-04", "cancelled")]);
    expect(gigs.map((g) => [g.artistKey, g.date, g.lineup])).toEqual([["fontaines d c", "2027-07-03", ["Little Simz"]], ["little simz", "2027-07-03", ["Fontaines D.C."]]]);
  });

  it("writes a point as a geohash", () => {
    expect(geohash(57.64911, 10.40744, 11)).toBe("u4pruydqqvj"); // the standard example
  });
});
