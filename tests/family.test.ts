import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { runDiscover } from "@/jobs/discover";
import { runFamily } from "@/jobs/family";
import { runFamilyTree } from "@/jobs/family-tree";
import type { AnyDb, Sources } from "@/jobs/weekly";
import { chooseFamily, connection, type FamilyLink, type Part, rankFamily, type Relative } from "@/lib/family";
import type { Issue, IssueAlbum } from "@/lib/issue";
import { loadIssue } from "@/lib/load-issue";
import { recommendations } from "@/lib/recommendations";
import { artistFamily, corePeople, familyLinks, partsOf } from "@/lib/musicbrainz";

const member = (over: Partial<Part> = {}): Part => ({ as: "member", ...over });
const person = (name: string, from: Part = member(), to: Part = member(), dead?: boolean): Relative => ({ name, mbid: name.toLowerCase(), core: true, from, to, ...(dead ? { dead } : {}) });
const link = (name: string, people = [person("Pat")]): FamilyLink => ({ key: name.toLowerCase(), name, mbid: `mb-${name.toLowerCase()}`, people });
const album = (artist: string, title = "Debut"): IssueAlbum => ({
  key: `${artist.toLowerCase()}|${title.toLowerCase()}`, artistKey: artist.toLowerCase(), title, year: 2020, studio: true, acclaimed: true,
  scores: [{ source: "Pitchfork", text: "8.5/10", url: "https://pitchfork.com/x" }], wikiUrl: null,
});

/** A band everyone in these tests has shaped. */
const everyone = async () => new Set(["pat", "ben koller"]);

describe("connection", () => {
  const say = (...people: Relative[]) => connection("Aye", "Bee", people);
  it("says who links two bands, and what they play in both", () => {
    expect(say(person("Pat"))).toBe("Pat has been a member of both Aye and Bee.");
    expect(say(person("Pat", member({ instruments: ["drums", "vocals"] }), member({ instruments: ["drums"] })))).toBe("Pat (drums) has been a member of both Aye and Bee.");
    expect(say(person("Pat"), person("Sam"))).toBe("Pat and Sam have both been members of Aye and Bee.");
    expect(say(person("Pat"), person("Sam"), person("Jo"), person("Al"))).toBe("Pat, Sam and 2 others have all been members of Aye and Bee.");
    expect(say(person("Pat", member(), member(), true))).toBe("Pat was a member of both Aye and Bee.");
  });
  it("gives the order only when the dates are recorded", () => {
    expect(say(person("Pat", member({ begin: 1999 }), member({ end: 1998 })))).toBe("Pat was in Bee before joining Aye.");
    expect(say(person("Pat", member({ end: 1998 }), member({ begin: 1999 })))).toBe("Pat was in Aye, then joined Bee.");
    expect(say(person("Pat", member({ begin: 1990 }), member({ begin: 1999 })))).toBe("Pat has been a member of both Aye and Bee.");
  });
  it("covers solo work, stage names and joint projects", () => {
    const self: Part = { as: "self" }, alias: Part = { as: "alias" }, joint: Part = { as: "collaborator" };
    expect(say(person("Bee", member(), self))).toBe("Bee has been a member of Aye. This is their music under their own name.");
    expect(say(person("Pat", member(), alias))).toBe("Pat has been a member of Aye. Bee is a name they record under.");
    expect(say(person("Aye", self, member()))).toBe("Aye, who you play, has been a member of Bee.");
    expect(say(person("Aye", self, joint))).toBe("Aye, who you play, has collaborated on Bee.");
    expect(say(person("Pat", alias, alias))).toBe("Pat records as both Aye and Bee.");
    expect(say(person("Pat", alias, member()))).toBe("Pat, who records as Aye, has been a member of Bee.");
    expect(say(person("Pat", member(), joint, true))).toBe("Pat was a member of Aye and collaborated on Bee.");
  });
});

describe("MusicBrainz family links", () => {
  const rel = (type: string, id: string, name: string, over = {}) => ({ type, direction: "forward", artist: { id, name, type: "Group" }, ...over });
  it("merges spells in a band and drops orchestras and unrelated ties", () => {
    const parts = partsOf({
      id: "p", name: "Pat",
      relations: [
        rel("member of band", "a", "Aye", { begin: "1990-01", end: "1995", attributes: ["original", "drums (drum set)"] }),
        rel("member of band", "a", "Aye", { begin: "2001", end: null }),
        rel("member of band", "o", "Big Orchestra", { artist: { id: "o", name: "Big Orchestra", type: "Orchestra" } }),
        rel("married", "x", "Someone"),
      ],
    });
    expect(parts).toEqual([
      { id: "p", name: "Pat", part: { as: "self" } },
      { id: "a", name: "Aye", part: { as: "member", begin: 1990, end: undefined, instruments: ["drums"] } },
    ]);
  });
  it("leaves out the same band under a new name", () => {
    const act = { id: "a", name: "Aye", relations: [rel("artist rename", "old", "Old Aye")] };
    const pat = { id: "p", name: "Pat", relations: [rel("member of band", "a", "Aye"), rel("member of band", "old", "Old Aye"), rel("member of band", "b", "Bee")] };
    expect(familyLinks(act, [pat]).map((l) => l.name)).toEqual(["Pat", "Bee"]);
  });
  it("finds the right artist through an album, trying the next when two namesakes share a title", async () => {
    const urls: string[] = [];
    const credit = (id: string) => ({ "artist-credit": [{ name: "Aye", artist: { id, name: "Aye" } }] });
    const f = (async (u: string) => {
      const url = decodeURIComponent(u.replace(/\+/g, " "));
      urls.push(url);
      const body = url.includes('"Aye" AND')
        ? { "release-groups": [{ id: "1", title: "Aye", ...credit("a") }, { id: "2", title: "Aye", ...credit("wrong") }] }
        : url.includes('"Second" AND')
          ? { "release-groups": [{ id: "3", title: "Second", ...credit("a") }] }
          : url.includes("artist/a?")
            ? { id: "a", name: "Aye", type: "Group", relations: [{ ...rel("member of band", "p", "Pat"), direction: "backward" }] }
            : { id: "p", name: "Pat", type: "Person", relations: [rel("member of band", "a", "Aye"), rel("member of band", "b", "Bee")] };
      return new Response(JSON.stringify(body));
    }) as unknown as typeof fetch;
    const found = await artistFamily("Aye", ["Aye", "Second"], f, async () => {});
    expect(found?.mbid).toBe("a");
    expect(found?.links.map((l) => l.name)).toEqual(["Pat", "Bee"]);
    expect(urls).toHaveLength(4);
    expect(await artistFamily("Aye", ["Aye"], f, async () => {})).toBeNull();
  });
});

it("finds an artist whose name Last.fm writes without the 'and'", async () => {
  const f = (async (u: string) =>
    new Response(
      JSON.stringify(
        u.includes("/artist/")
          ? { id: "kg", name: "King Gizzard & the Lizard Wizard", type: "Group" }
          : { "release-groups": [{ id: "1", title: "Butterfly 3000", "artist-credit": [{ artist: { id: "kg", name: "King Gizzard & the Lizard Wizard" } }] }] },
      ),
    )) as unknown as typeof fetch;
  expect(await artistFamily("King Gizzard  The Lizard Wizard", ["Butterfly 3000"], f, async () => {})).toEqual({ mbid: "kg", links: [] });
});

describe("who shaped a band", () => {
  const now = new Date("2026-12-23T00:00:00Z");
  const was = (name: string, begin: string | null, end: string | null, attributes: string[] = []) => ({
    type: "member of band", direction: "backward", begin, end, ended: !!end, attributes, artist: { id: name, name },
  });
  it("keeps founders and long-serving members, not those passing through, and ignores a hiatus", () => {
    const relations = [
      was("Omar", "2001", "2013", ["guitar", "original"]), was("Omar", "2022", null, ["guitar", "original"]),
      was("Eva", "2001", "2002", ["original"]),
      was("Juan", "2003-04", "2013"), was("John", "2002", "2008"),
      was("Paul", "2005", "2008"), was("Thomas", "2006-10", "2006-10"), was("Thomas", "2006-12", "2009-10"),
      was("Tour", "2001", null, ["additional", "guitar"]),
    ];
    expect([...corePeople({ id: "mv", name: "The Mars Volta", "life-span": { begin: "2001" }, relations }, now)]).toEqual(["Omar", "Eva", "Juan", "John"]);
  });
  it("counts ten years in a very old band", () => {
    const relations = [was("Founder", "1970", null, ["original"]), was("Decade", "1980", "1990"), was("Brief", "1995", "1999")];
    expect([...corePeople({ id: "x", name: "X", relations }, now)]).toEqual(["Founder", "Decade"]);
  });
  it("keeps members without dates unless they are known to have left, and judges the rest by the band's whole life", () => {
    const relations = [was("Undated", null, null), { ...was("Left", null, null), ended: true }, was("Short", "2010", "2011"), was("Until", null, "2018"), was("Since", "2015", null)];
    expect([...corePeople({ id: "x", name: "X", "life-span": { begin: "2005" }, relations }, now)]).toEqual(["Undated", "Until", "Since"]);
  });
});

describe("choosing", () => {
  const info = async () => ({ listeners: 1, tags: [], plays: 0 });
  it("takes each artist's turn before anyone's second, and gives recently used artists a rest", async () => {
    const top = [{ name: "Fave", mbid: "mb-fave", weight: 3, links: [link("One"), link("Two")] }, { name: "Other", mbid: "mb-other", weight: 1, links: [link("Three")] }];
    const candidates = rankFamily({ top, exclude: new Set(), used: [] });
    const picks = await chooseFamily({ candidates, albums: ["One", "Two", "Three"].map((n) => album(n)), hideKids: true, info, madeBy: async () => true, core: everyone });
    expect(picks.map((p) => p.artist)).toEqual(["One", "Three", "Two"]);
    expect(rankFamily({ top, exclude: new Set(["one"]), used: ["Fave", "Fave"] }).map((c) => c.link.name)).toEqual(["Three", "Two"]);
  });
  it("skips acts already played, unreviewed, or whose album is by a namesake", async () => {
    const candidates = rankFamily({ top: [{ name: "Fave", mbid: "mb-fave", weight: 1, links: ["Played", "Unreviewed", "Namesake", "Right"].map((n) => link(n)) }], exclude: new Set(), used: [] });
    const picks = await chooseFamily({
      candidates,
      albums: ["Played", "Namesake", "Right"].map((n) => album(n)),
      hideKids: true,
      info: async (n) => ({ listeners: 1, tags: [], plays: n === "Played" ? 2 : 0 }),
      madeBy: async (id) => id !== "mb-namesake",
      core: everyone,
    });
    expect(picks.map((p) => p.artist)).toEqual(["Right"]);
  });
});

it("only recommends an act if the person linking it shaped that one too", async () => {
  const people = [person("Pat"), person("Guest")];
  const candidates = rankFamily({ top: [{ name: "Fave", mbid: "mb-fave", weight: 1, links: [link("Toured", [person("Guest")]), link("Right", people)] }], exclude: new Set(), used: [] });
  const picks = await chooseFamily({
    candidates, albums: ["Toured", "Right"].map((n) => album(n)), hideKids: true, info: async () => ({ listeners: 1, tags: [], plays: 0 }), madeBy: async () => true, core: everyone,
  });
  expect(picks.map((p) => [p.artist, p.people.map((x) => x.name)])).toEqual([["Right", ["Pat"]]]);
});

describe("family jobs", () => {
  const NOW = new Date("2026-12-05T02:07:00Z"); // a Saturday
  let db: AnyDb;
  let asked: [string, string[]][];
  const src = {
    family: async (name: string, albums: string[]) => {
      asked.push([name, albums]);
      return name === "Converge" ? { mbid: "mb-converge", links: [link("Mutoid Man", [person("Ben Koller")]), link("New Pick")] } : null;
    },
    albumIsBy: async () => true,
    bandCore: everyone,
    similar: async () => [{ name: "New Pick", match: 1 }],
    artistInfo: async () => ({ listeners: 1000, tags: [], plays: 0 }),
    cover: async () => ({ coverUrl: "https://c/1.jpg", deezerUrl: "https://www.deezer.com/album/1" }),
  } as unknown as Sources;

  beforeEach(async () => {
    asked = [];
    db = drizzle(new PGlite(), { schema }) as unknown as AnyDb;
    await migrate(db as never, { migrationsFolder: "./drizzle" });
    const [r] = await db.insert(schema.readers).values({ email: "a@example.com", lastfmUser: "someone", homeCity: "sheffield", token: "tok", createdAt: new Date("2026-11-28T09:00:00Z"), confirmedAt: new Date("2026-11-28T09:00:00Z") }).returning();
    await db.insert(schema.artists).values([{ key: "geese", name: "Geese" }, { key: "converge", name: "Converge" }]);
    await db.insert(schema.readerArtists).values([{ readerId: r.id, artistKey: "geese", weight: 1 }, { readerId: r.id, artistKey: "converge", weight: 2 }]);
    await db.insert(schema.readerAlbums).values([
      { readerId: r.id, albumKey: "converge|a", artistKey: "converge", title: "You Fail Me", plays: 5 },
      { readerId: r.id, albumKey: "converge|b", artistKey: "converge", title: "Jane Doe (Deluxe Edition)", plays: 50 },
    ]);
    await db.insert(schema.albums).values([album("Mutoid Man"), album("New Pick")].map((a) => ({ ...a })));
  });

  it("looks up the most-played artist first, once, and keeps the links", async () => {
    expect(await runFamily(db, src, NOW)).toEqual({ checked: 2, unidentified: 1, links: 2, left: 0, errors: [] });
    expect(asked).toEqual([["Converge", ["Jane Doe", "You Fail Me"]]]); // no albums to identify Geese by
    expect(await runFamily(db, src, NOW)).toMatchObject({ checked: 0 });
    expect(await runFamily(db, src, NOW, 0)).toMatchObject({ checked: 0 });
  });

  const DAY = 86_400_000;
  const on = (days: number) => new Date(NOW.getTime() + days * DAY);
  const tree = async (at: Date) => (await loadIssue(db, "tok", at))!.familyTree.map((p) => `${p.artist}: ${p.album.title}`);
  const linkTo = (...links: FamilyLink[]) => db.update(schema.artistFamilies).set({ links }).where(eq(schema.artistFamilies.artistKey, "converge"));

  it("picks acts without repeating New to you, and says how they're linked", async () => {
    await runFamily(db, src, NOW);
    expect(await runDiscover(db, src, NOW)).toMatchObject({ picked: 1, errors: [] });
    expect(await runFamilyTree(db, src, NOW)).toMatchObject({ picked: 1, short: { "2026-12-05": 1, "2026-12-12": 1 }, errors: [] });
    const issue = (await loadIssue(db, "tok", NOW))!;
    expect(issue.newToYou?.artist).toBe("New Pick");
    expect(issue.familyTree).toMatchObject([{ artist: "Mutoid Man", from: "Converge", album: { title: "Debut", cover: "https://c/1.jpg" } }]);
    const [p] = issue.familyTree;
    expect(connection(p.from, p.artist, p.people)).toBe("Ben Koller has been a member of both Converge and Mutoid Man.");
    // Next week both are used up.
    expect(await runDiscover(db, src, on(7))).toMatchObject({ picked: 0, errors: [] });
    expect(await runFamilyTree(db, src, on(7))).toMatchObject({ picked: 0, errors: [] });
    expect(await tree(on(7))).toEqual([]);
  });

  it("fills the coming Saturday's issue during the week before, then tops up this week's", async () => {
    await runFamily(db, src, NOW);
    const names = ["Mutoid Man", "Two", "Three", "Four"];
    await db.insert(schema.albums).values(names.slice(1).map((n) => album(n)));
    await linkTo(...names.map((n) => link(n, [person("Ben Koller")])));
    expect(await runFamilyTree(db, src, on(3))).toMatchObject({ picked: 4, short: { "2026-12-05": 1, "2026-12-12": 0 }, errors: [] });
    expect(await tree(on(3))).toEqual(["Four: Debut"]);
    expect(await tree(on(7))).toEqual(["Mutoid Man: Debut", "Two: Debut", "Three: Debut"]);
    // One of them gets played before Saturday, so it is no longer a recommendation.
    const [r] = await db.select().from(schema.readers);
    await db.insert(schema.readerAlbums).values({ readerId: r.id, albumKey: "two|debut", artistKey: "two", title: "Debut", plays: 1 });
    expect(await runFamilyTree(db, src, on(5))).toMatchObject({ picked: 0 });
    expect(await tree(on(7))).toEqual(["Mutoid Man: Debut", "Three: Debut"]);
  });

  it("does this week's issue first on Saturday until the emails have gone", async () => {
    await runFamily(db, src, NOW);
    await runFamilyTree(db, src, new Date("2026-12-05T05:00:00Z"));
    expect(await tree(NOW)).toHaveLength(2);
    await db.delete(schema.readerFamilyPicks);
    await runFamilyTree(db, src, new Date("2026-12-05T13:00:00Z"));
    expect(await tree(NOW)).toEqual([]);
    expect(await tree(on(7))).toHaveLength(2);
  });

  it("replaces picks from before the rule, and drops links it rules out", async () => {
    const [r] = await db.select().from(schema.readers);
    const old = [{ ...person("Paul"), core: undefined }];
    await db.insert(schema.artistFamilies).values({ artistKey: "converge", mbid: "mb-converge", links: [link("Sparta", old)], checkedAt: NOW });
    await db.insert(schema.albums).values(album("Sparta"));
    await db.insert(schema.readerFamilyPicks).values({ readerId: r.id, week: "2026-12-05", artistKey: "sparta", position: 0, artist: "Sparta", mbid: "x", fromArtist: "Converge", people: old, album: { title: "Debut", year: 2020, scores: [], wikiUrl: null } });
    // Paul didn't shape Converge, and there is nothing else to pick yet, so the old pick stays for now.
    expect(await runFamilyTree(db, src, NOW)).toMatchObject({ picked: 0, ruledOut: 1, errors: [] });
    expect(await tree(NOW)).toEqual(["Sparta: Debut"]);
    expect((await db.select().from(schema.artistFamilies))[0].links).toEqual([]);
    await linkTo(link("Sparta", old), link("Mutoid Man", [{ ...person("Ben Koller"), core: undefined }]));
    expect(await runFamilyTree(db, src, NOW)).toMatchObject({ picked: 1, errors: [] });
    expect(await tree(NOW)).toEqual(["Mutoid Man: Debut"]);
  });

  it("looks up reviews of linked acts nobody follows when a week is short", async () => {
    await runFamily(db, src, NOW);
    await linkTo(...["Mutoid Man", "Killer Be Killed", "Obscure"].map((n) => link(n, [person("Ben Koller")])));
    const asked: string[] = [];
    const later = {
      ...src,
      artistInfo: async (n: string) => ({ listeners: n === "Obscure" ? 50 : 90_000, tags: [], plays: 0 }),
      artistAlbums: async () => ["Reluctant Hero", "Demo"],
      acclaim: async (a: string, t: string) => {
        asked.push(`${a}: ${t}`);
        return { wikiTitle: t, wikiUrl: "https://w", year: 2020, studio: true, acclaimed: t !== "Demo", scores: t === "Demo" ? [] : [{ source: "Metacritic", text: "80/100", value: 80, outOf: 100, url: null }] };
      },
    } as unknown as Sources;
    expect(await runFamilyTree(db, later, on(5))).toMatchObject({ picked: 2, reviewed: 1, errors: [] });
    expect(await tree(on(7))).toEqual(["Mutoid Man: Debut", "Killer Be Killed: Reluctant Hero"]);
    expect(await runFamilyTree(db, later, on(5))).toMatchObject({ picked: 0, reviewed: 0 });
    expect(asked).toEqual(["Killer Be Killed: Reluctant Hero", "Killer Be Killed: Demo"]); // once only
  });

  it("keeps a link whose lookup failed, and gives up when MusicBrainz is down", async () => {
    await runFamily(db, src, NOW);
    const broken = async () => { throw new Error("MusicBrainz 503"); };
    const down = await runFamilyTree(db, { ...src, bandCore: broken, albumIsBy: broken } as Sources, NOW);
    expect(down).toMatchObject({ picked: 0, ruledOut: 0 });
    expect(down.errors.filter((e) => e.includes("503"))).toHaveLength(3);
    expect((await db.select().from(schema.artistFamilies).where(eq(schema.artistFamilies.artistKey, "converge")))[0].links).toHaveLength(2);
    let calls = 0;
    const flaky = { ...src, bandCore: async () => { if (++calls === 1) throw new Error("MusicBrainz 503"); return everyone(); } } as Sources;
    const report = await runFamilyTree(db, flaky, NOW);
    expect(report).toMatchObject({ picked: 2, ruledOut: 0 });
    expect(report.errors).toEqual(["family tree lookup: MusicBrainz 503"]);
  });
});

it("shows the connection in Recommendations, with the names in bold", () => {
  const issue = {
    familyTree: [{ artist: "Mutoid Man", from: "Converge", people: [person("Ben Koller", member({ instruments: ["drums"] }))], album: { ...album("Mutoid Man"), deezerUrl: "d", spotifyUrl: "s" } }],
    newToYou: null, homework: [], gaps: [], rediscover: [], picks: [], likePicks: [], cities: [],
  } as unknown as Issue;
  const group = recommendations(issue).find((g) => g.id === "family-tree")!;
  expect(group.items[0]).toMatchObject({
    artist: "Mutoid Man", when: "2020", title: "Debut",
    why: [{ b: "Ben Koller" }, " (drums) has been a member of both ", { b: "Converge" }, " and Mutoid Man."],
  });
});
