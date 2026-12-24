import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { runSpotify } from "@/jobs/spotify";
import type { AnyDb, Sources } from "@/jobs/weekly";
import { loadIssue } from "@/lib/load-issue";
import { pickSpotify, spotifyAlbum } from "@/lib/musicbrainz";

const id = (c: string) => c.repeat(22);
const page = (c: string) => `https://open.spotify.com/album/${id(c)}`;
const release = (c: string, over = {}) => ({ title: "Lotus", status: "Official", date: "2025-06-06", country: "XW", disambiguation: "", relations: [{ url: { resource: page(c) } }], ...over });

describe("pickSpotify", () => {
  it("prefers the plain, uncensored release sold in the UK", () => {
    expect(
      pickSpotify([
        release("a", { country: "US" }),
        release("b", { disambiguation: "clean" }),
        release("c", { title: "Lotus (Deluxe)", date: "2025-01-01" }),
        release("d"),
      ]),
    ).toBe(page("d"));
  });
  it("tidies regional links, and ignores dead links and other services", () => {
    expect(pickSpotify([release("a", { relations: [{ url: { resource: `https://open.spotify.com/intl-de/album/${id("a")}?si=1` } }] })])).toBe(page("a"));
    expect(
      pickSpotify([release("a", { relations: [{ ended: true, url: { resource: page("a") } }, { url: { resource: "https://www.deezer.com/album/1" } }, {}] })]),
    ).toBeNull();
  });
});

describe("spotifyAlbum", () => {
  const group = (gid: string, title = "Lotus", type = "Album", artist = "Little Simz") => ({ id: gid, title, "primary-type": type, "artist-credit": [{ artist: { name: artist } }] });
  const look = async (groups: unknown[], title = "Lotus") => {
    const urls: string[] = [];
    const f = (async (u: string) => {
      urls.push(String(u));
      return Response.json(String(u).includes("/release-group?") ? { "release-groups": groups } : { releases: [release("a")] });
    }) as typeof fetch;
    return { url: await spotifyAlbum("Little Simz", title, f, async () => {}), urls };
  };
  it("reads the links of the album by this artist, not the single or a namesake's", async () => {
    const { url, urls } = await look([group("s", "Lotus", "Single"), group("x", "Lotus", "Album", "Someone Else"), group("ours")], "Lotus (Deluxe)");
    expect(url).toBe(page("a"));
    expect(urls[1]).toContain("release-group=ours");
  });
  it("gives nothing rather than guess between two albums of the same title", async () => {
    expect((await look([group("one"), group("two")])).url).toBeNull();
    expect((await look([group("x", "Lotus Flower")])).url).toBeNull();
  });
});

describe("the Spotify job", () => {
  const NOW = new Date("2026-12-05T08:00:00Z");
  const later = (days: number) => new Date(NOW.getTime() + days * 86_400_000);
  let db: AnyDb;
  let asked: string[];
  const src = {
    spotify: async (artist: string, title: string) => {
      asked.push(`${artist} – ${title}`);
      return title === "Next One" ? page("n") : null;
    },
  } as unknown as Sources;

  beforeEach(async () => {
    asked = [];
    const d = drizzle(new PGlite(), { schema });
    await migrate(d, { migrationsFolder: "drizzle" });
    db = d as unknown as AnyDb;
    const [r] = await db
      .insert(schema.readers)
      .values({ token: "tok", email: "a@b.c", lastfmUser: "u", homeCity: "sheffield", confirmedAt: NOW })
      .returning();
    await db.insert(schema.artists).values({ key: "geese", name: "Geese" });
    await db.insert(schema.readerArtists).values({ readerId: r.id, artistKey: "geese", weight: 2 });
    await db.insert(schema.releases).values(["Next One", "Unknown One"].map((title) => ({ id: title, artistKey: "geese", title, type: "Album", date: "2027-01-16" })));
    await db.insert(schema.covers).values({ key: "geese|next one", coverUrl: "https://c/next.jpg", deezerUrl: "https://www.deezer.com/album/9", checkedAt: NOW });
  });

  it("links albums straight to Spotify, keeps their covers, and falls back to a search", async () => {
    const report = await runSpotify(db, src, NOW);
    expect(report).toMatchObject({ albums: 2, lookedUp: 2, found: 1, errors: [] });
    const radar = new Map((await loadIssue(db, "tok", NOW))!.radar.map((r) => [r.title, r]));
    expect(radar.get("Next One")).toMatchObject({ spotifyUrl: page("n"), deezerUrl: "https://www.deezer.com/album/9", cover: "https://c/next.jpg" });
    expect(radar.get("Unknown One")!.spotifyUrl).toBe("https://open.spotify.com/search/Geese%20Unknown%20One");
    // The covers step still sees an album it hasn't looked for.
    const [row] = await db.select().from(schema.covers).where(eq(schema.covers.key, "geese|unknown one"));
    expect(row.checkedAt.getTime()).toBe(0);
  });

  it("tries misses again after a week, but not links it has found", async () => {
    await runSpotify(db, src, NOW);
    asked = [];
    await runSpotify(db, src, later(1));
    expect(asked).toEqual([]);
    await runSpotify(db, src, later(8));
    expect(asked).toEqual(["Geese – Unknown One"]);
  });

  it("stops when out of time and carries on the next night", async () => {
    expect((await runSpotify(db, src, NOW, 0)).errors).toEqual(["stopped: out of time, the rest carries over to tomorrow"]);
    expect((await runSpotify(db, src, later(1))).lookedUp).toBe(2);
  });
});
