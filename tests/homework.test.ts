import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { runHomework } from "@/jobs/homework";
import { type AnyDb, dedupe, type Sources } from "@/jobs/weekly";
import { deezerStarters } from "@/lib/deezer";
import type { FoundGig } from "@/lib/gigs/types";
import { billedEvents, buildHomework, FESTIVAL_PICKS } from "@/lib/homework";
import type { IssueAlbum, IssueArtist, IssueGig } from "@/lib/issue";
import { renderIssueEmail } from "@/lib/issue-email";
import { loadIssue } from "@/lib/load-issue";
import { recommendations } from "@/lib/recommendations";
import { artistKey } from "@/lib/text";

const SAT = new Date("2027-02-06T07:00:00Z"); // a Saturday
const DAY = 86_400_000;
const weeks = (n: number) => new Date(SAT.getTime() + n * 7 * DAY);

const gig = (artist: string, date: string, lineup: string[] = [], over: Partial<IssueGig> = {}): IssueGig => ({
  id: `${artistKey(artist)}|${date}|sheffield`,
  artistKey: artistKey(artist),
  date,
  venue: "Leadmill",
  city: "Sheffield",
  lat: 53.37,
  lon: -1.46,
  lineup,
  ticketUrl: null,
  soldOut: false,
  firstSeenAt: new Date(0),
  markedAt: new Date("2027-01-01T12:00:00Z"),
  ...over,
});
const act = (name: string, starters: [string, string | null][] = [], over: Partial<IssueArtist> = {}): IssueArtist => ({
  key: artistKey(name),
  name,
  tags: [],
  gigsFirstAt: null,
  starters: starters.map(([title, date]) => ({ title, date })),
  startersAt: SAT,
  ...over,
});
const acclaimed = (artist: string, title: string, year = 2020): IssueAlbum => ({
  key: `${artistKey(artist)}|${artistKey(title)}`,
  artistKey: artistKey(artist),
  title,
  year,
  studio: true,
  acclaimed: true,
  scores: [{ source: "Pitchfork", text: "8.5/10", url: "https://pitchfork.com/x" }],
  wikiUrl: null,
});
const build = (o: Partial<Omit<Parameters<typeof buildHomework>[0], "artists">> & { artists: IssueArtist[] }) =>
  buildHomework({
    goingGigs: [],
    weight: new Map(),
    readerAlbums: [],
    albums: [],
    hideKids: true,
    now: SAT,
    ...o,
    artists: new Map(o.artists.map((a) => [a.key, a])),
  });
const shown = (h: ReturnType<typeof build>) => h.map((x) => x.acts.map((a) => `${a.artist}: ${a.album.title}`));

describe("billedEvents", () => {
  it("joins acts on one bill, drops placeholders and links festival days", () => {
    const many = Array.from({ length: 6 }, (_, i) => `Act ${i}`);
    const events = billedEvents(
      [
        gig("Geese", "2027-02-20", ["Opener", "Special Guests", "TBA", "+ support"]),
        gig("Opener", "2027-02-20", ["Geese"]),
        gig("Big", "2027-07-24", many, { venue: "Hillsborough Park", eventName: "Tramlines" }),
        gig("Other", "2027-07-25", many, { venue: "Hillsborough Park" }),
      ],
      (k) => k,
    );
    expect(events.map((e) => [e.date, e.endDate, e.festival, e.eventName, e.acts.length])).toEqual([
      ["2027-02-20", "2027-02-20", false, null, 2],
      ["2027-07-24", "2027-07-25", true, "Tramlines", 8],
    ]);
  });
});

describe("gig homework", () => {
  const artists = [
    act("Geese", [["Old One", "2019-01-01"], ["Brand New", "2027-01-20"]]),
    act("Opener", [["Debut", "2021-01-01"]]),
    act("Nobody"),
  ];
  const goingGigs = [gig("Geese", "2027-03-06", ["Opener", "Nobody"])];

  it("covers the whole bill for four weeks, then stops", () => {
    expect(build({ artists, goingGigs, now: weeks(-1) })).toEqual([]);
    const [h] = build({ artists, goingGigs });
    expect(h.acts.map((a) => [a.artist, a.album.title, a.why])).toEqual([["Geese", "Brand New", "new"], ["Opener", "Debut", "popular"]]);
    expect(h).toMatchObject({ title: "Geese", festival: false, others: ["Nobody"], pending: 0 });
    expect(build({ artists, goingGigs, now: new Date("2027-03-07T07:00:00Z") })).toEqual([]);
  });

  it("changes each act's album weekly and leaves out ones already played", () => {
    const albums = [acclaimed("Geese", "Classic")];
    expect([0, 1, 2, 3].map((n) => shown(build({ artists, goingGigs, albums, now: weeks(n) }))[0][0])).toEqual([
      "Geese: Brand New", "Geese: Classic", "Geese: Old One", "Geese: Brand New",
    ]);
    const readerAlbums = [{ albumKey: "geese|brand new", artistKey: "geese", title: "Brand New", plays: 40 }];
    expect(shown(build({ artists, goingGigs, albums, readerAlbums }))[0][0]).toBe("Geese: Classic");
  });

  it("doesn't call a re-uploaded old album new", () => {
    const [h] = build({ artists: [act("Geese", [["Classic", "2026-06-20"]])], goingGigs, albums: [acclaimed("Geese", "Classic", 2019)] });
    expect(h.acts[0]).toMatchObject({ why: "acclaimed", album: { title: "Classic", year: 2019 } });
  });

  it("falls back to the reader's favourite when they've played everything", () => {
    const readerAlbums = [
      { albumKey: "geese|brand new", artistKey: "geese", title: "Brand New", plays: 200 },
      { albumKey: "geese|old one", artistKey: "geese", title: "Old One", plays: 50 },
    ];
    expect(build({ artists, goingGigs, readerAlbums })[0].acts[0]).toMatchObject({ album: { title: "Brand New" }, why: "favourite", plays: 200 });
  });

  it("starts with the best album when a gig is marked late, and keeps it for that Saturday's email", () => {
    const late = [{ ...goingGigs[0], markedAt: new Date("2027-02-17T12:00:00Z") }];
    for (const now of [new Date("2027-02-18T07:00:00Z"), weeks(2)]) expect(shown(build({ artists, goingGigs: late, now }))[0][0]).toBe("Geese: Brand New");
    expect(shown(build({ artists, goingGigs: late, now: weeks(3) }))[0][0]).toBe("Geese: Old One");
  });

  it("shows only the next two events, and hides kids' acts", () => {
    const three = ["2027-02-10", "2027-02-11", "2027-02-12"].map((d) => gig("Geese", d, ["Bluey Live"], { venue: d }));
    const h = build({ artists, goingGigs: three });
    expect(h.map((x) => x.date)).toEqual(["2027-02-10", "2027-02-11"]);
    expect(h[0].others).toEqual([]);
  });
});

describe("festival homework", () => {
  const fresh = Array.from({ length: 5 }, (_, i) => `Fresh ${i}`);
  const artists = [
    act("Fave", [["F", "2020-01-01"]], { tags: ["indie rock"], similar: fresh.map((name, i) => ({ key: artistKey(name), name, match: 0.9 - i / 10 })) }),
    ...fresh.map((n) => act(n, [["LP", "2020-01-01"]])),
    act("Unrelated", [["LP", "2020-01-01"]], { tags: ["techno"] }),
    act("Same Genre", [["LP", "2020-01-01"]], { tags: ["indie"] }),
  ];
  const goingGigs = [gig("Fave", "2027-03-20", [...fresh, "Unrelated", "Same Genre"], { eventName: "Tramlines" })];
  const weight = new Map([["fave", 2]]);

  it("shows a few acts a week, closest matches first with one the reader knows, and lists the rest", () => {
    const [h] = build({ artists, goingGigs, weight });
    expect(h).toMatchObject({ title: "Tramlines", festival: true, moreToCome: true });
    expect(h.acts.map((a) => a.artist)).toEqual(["Fresh 0", "Fresh 1", "Fave"]);
    expect(h.acts).toHaveLength(FESTIVAL_PICKS);
    expect(h.acts[0].because).toEqual(["Fave"]);
    expect(h.others).toEqual(["Fresh 2", "Fresh 3", "Fresh 4", "Unrelated", "Same Genre"]);
  });

  it("moves on to different acts the next week, never one with no link to the reader", () => {
    const [h] = build({ artists, goingGigs, weight, now: weeks(1) });
    expect(h.acts.map((a) => a.artist)).toEqual(["Fresh 2", "Fresh 3", "Fresh 4"]);
  });
});

describe("deezerStarters", () => {
  const api = (routes: Record<string, unknown[]>) =>
    (async (url: string) => {
      const hit = Object.entries(routes).find(([k]) => url.includes(k));
      return new Response(JSON.stringify({ data: hit?.[1] ?? [] }));
    }) as unknown as typeof fetch;
  const rel = (title: string, record_type: string, release_date: string) => ({ title, record_type, release_date, link: `https://d/${title}`, cover_medium: null });

  it("skips a better-known act with the same name, keeps the original date of a reissue and adds the newest album", async () => {
    const f = api({
      "search/artist": [{ id: 1, name: "Fat Dog", nb_fan: 9 }, { id: 2, name: "Fat Dog", nb_fan: 5 }, { id: 3, name: "Fat Doggy", nb_fan: 99 }],
      "artist/1/": [rel("Somebody Else", "album", "2020-01-01")],
      "artist/2/": [rel("WOOF. (Deluxe Edition)", "album", "2026-01-01"), rel("WOOF.", "album", "2024-09-06"), rel("A Single", "single", "2026-05-01"), rel("Just Out", "album", "2026-12-01")],
    });
    expect((await deezerStarters("Fat Dog", ["A Single", "WOOF."], f)).map((s) => [s.title, s.date])).toEqual([["WOOF.", "2024-09-06"], ["Just Out", "2026-12-01"]]);
  });

  it("finds nothing when no Deezer act matches Last.fm's titles", async () => {
    expect(await deezerStarters("Fat Dog", ["WOOF."], api({ "search/artist": [{ id: 1, name: "Fat Dog" }], "artist/1/": [rel("Else", "album", "2020-01-01")] }))).toEqual([]);
  });
});

it("keeps the fuller bill when two sources list the same gig", () => {
  const a = { ...gig("Geese", "2027-03-06"), country: "GB", source: "skiddle" } as unknown as FoundGig;
  expect(dedupe([a, { ...a, lineup: ["Opener"], eventName: "Night" }])[0]).toMatchObject({ lineup: ["Opener"], eventName: "Night" });
});

describe("homework job", () => {
  let db: AnyDb;
  let asked: string[];
  const src = {
    tags: async () => ["indie rock"],
    acclaim: async (_a: string, t: string) => (t === "Good" ? { year: 2024, studio: true, acclaimed: true, wikiUrl: null, scores: [{ source: "Pitchfork", text: "8.4/10", url: "https://p/1" }] } : null),
    starters: async (name: string) => {
      asked.push(name);
      if (name === "Broken") throw new Error("down");
      return [{ title: name === "Opener" ? "Good" : "Fine", date: "2024-01-01", coverUrl: "https://c/1.jpg", deezerUrl: "https://www.deezer.com/album/1" }];
    },
  } as unknown as Sources;

  beforeEach(async () => {
    asked = [];
    db = drizzle(new PGlite(), { schema }) as unknown as AnyDb;
    await migrate(db as never, { migrationsFolder: "./drizzle" });
    const [r] = await db.insert(schema.readers).values({ email: "a@example.com", lastfmUser: "someone", homeCity: "sheffield", token: "tok", createdAt: new Date("2027-01-01T00:00:00Z"), confirmedAt: new Date("2027-01-01T00:00:00Z") }).returning();
    await db.insert(schema.artists).values({ key: "geese", name: "Geese" });
    await db.insert(schema.readerArtists).values({ readerId: r.id, artistKey: "geese", weight: 1 });
    for (const [date, lineup] of [["2027-02-20", ["Opener", "Broken"]], ["2027-09-01", ["Too Far Off"]]] as const) {
      const g = gig("Geese", date, [...lineup]);
      await db.insert(schema.gigs).values({ ...g, country: "GB", source: "skiddle" });
      await db.insert(schema.readerGigs).values({ readerId: r.id, gigId: g.id, createdAt: g.markedAt! });
    }
  });

  it("looks up everyone on a bill coming up, once, and fills the page and the email", async () => {
    expect((await loadIssue(db, "tok", SAT))!.homework[0]).toMatchObject({ acts: [], pending: 3 });
    const report = await runHomework(db, src, SAT);
    expect(report).toMatchObject({ events: 1, acts: 3, lookedUp: 2, found: 2, reviewed: 2, errors: ["homework Broken: down"] });
    const issue = (await loadIssue(db, "tok", SAT))!;
    expect(issue.homework[0].acts.map((a) => [a.artist, a.album.title, a.album.deezerUrl, a.album.cover, a.album.scores.length])).toEqual([
      ["Geese", "Fine", "https://www.deezer.com/album/1", "https://c/1.jpg", 0],
      ["Opener", "Good", "https://www.deezer.com/album/1", "https://c/1.jpg", 1],
    ]);
    const mail = renderIssueEmail(issue, { issueUrl: "https://bc.test/i", unsubscribeUrl: "https://bc.test/u" });
    expect(mail.html).toContain("Do your homework");
    expect(mail.html).toContain("Geese: albums on their way, check back tomorrow"); // Broken's lookup failed
    expect(recommendations(issue)[0]).toMatchObject({
      id: "homework",
      items: [{ artist: "Geese", when: "Sat, 20 Feb 2027 · Leadmill" }, { artist: "Opener", when: "Geese · Sat, 20 Feb 2027", title: "Good (2024)" }],
      notes: [{ text: "Broken" }],
    });
    // Next day only the one that failed is tried again.
    asked = [];
    await runHomework(db, src, new Date(SAT.getTime() + DAY));
    expect(asked).toEqual(["Broken"]);
  });

  it("stops cleanly when it runs out of time", async () => {
    expect(await runHomework(db, src, SAT, 0)).toMatchObject({ lookedUp: 0, errors: ["stopped: out of time, the rest carries over to tomorrow"] });
  });
});
