import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import type { AnyDb } from "@/jobs/weekly";
import { addBookmark, bookmarksOf, isBookmarked, removeBookmark, shareById, shareIdFrom, shareOf, startSharing, stopSharing } from "@/lib/bookmarks";
import { loadIssue, loadSharedIssue } from "@/lib/load-issue";

const NOW = new Date("2026-12-05T08:00:00Z");
let db: AnyDb;
let me: string;
let friend: string;

async function addReader(name: string) {
  const [r] = await db
    .insert(schema.readers)
    .values({ email: `${name}@example.com`, lastfmUser: `${name}fm`, homeCity: "sheffield", token: `secret-${name}` })
    .returning({ id: schema.readers.id });
  return r.id;
}

beforeEach(async () => {
  db = drizzle(new PGlite(), { schema }) as unknown as AnyDb;
  await migrate(db as never, { migrationsFolder: "./drizzle" });
  me = await addReader("me");
  friend = await addReader("friend");
});

describe("sharing", () => {
  it("is off until turned on, and the link is not the private token", async () => {
    expect(await shareOf(db, friend)).toBeNull();
    await startSharing(db, friend, "Sam");
    const share = (await shareOf(db, friend))!;
    expect(share.name).toBe("Sam");
    expect(share.shareId).toHaveLength(24);
    expect(await shareById(db, "secret-friend")).toBeNull();
    expect(await loadIssue(db, share.shareId, NOW)).toBeNull();
  });

  it("keeps the link when renamed, and gives a new one after sharing is stopped", async () => {
    await startSharing(db, friend, "Sam");
    const first = (await shareOf(db, friend))!.shareId;
    await startSharing(db, friend, "Sammy");
    expect(await shareOf(db, friend)).toMatchObject({ shareId: first, name: "Sammy" });
    await stopSharing(db, friend);
    expect(await shareById(db, first)).toBeNull();
    await startSharing(db, friend, "Sam");
    expect((await shareOf(db, friend))!.shareId).not.toBe(first);
  });

  it("shows a reader's gigs without saying which they're going to", async () => {
    await db.insert(schema.artists).values([{ key: "geese", name: "Geese" }, { key: "other", name: "Other" }]);
    await db.insert(schema.readerArtists).values({ readerId: friend, artistKey: "geese", weight: 1 });
    const gig = { date: "2026-12-20", venue: "Leadmill", city: "Sheffield", country: "GB", lat: 53.378, lon: -1.466, source: "skiddle" };
    await db.insert(schema.gigs).values([
      { ...gig, id: "g1", artistKey: "geese" },
      { ...gig, id: "g2", artistKey: "other", date: "2026-12-21" },
    ]);
    await db.insert(schema.readerGigs).values([{ readerId: friend, gigId: "g1" }, { readerId: friend, gigId: "g2" }]);

    const own = (await loadIssue(db, "secret-friend", NOW))!;
    expect(own.yourTickets.map((t) => t.artist)).toEqual(["Geese", "Other"]);

    const shared = (await loadSharedIssue(db, friend, NOW))!;
    expect([...shared.justAnnounced, ...shared.comingUp].map((g) => g.artist)).toEqual(["Geese"]);
    expect(shared.yourTickets).toEqual([]);
    expect(shared.homework).toEqual([]);
    const text = JSON.stringify(shared);
    expect(text).not.toContain('"going":true');
    for (const secret of ["secret-friend", "friend@example.com", "friendfm"]) expect(text).not.toContain(secret);
  });
});

describe("bookmarks", () => {
  it("adds once, lists by name and removes", async () => {
    const third = await addReader("third");
    await startSharing(db, friend, "Sam");
    await startSharing(db, third, "Alex");
    const sam = (await shareOf(db, friend))!.shareId;
    expect(await addBookmark(db, me, sam)).toBe("added");
    expect(await addBookmark(db, me, sam)).toBe("added");
    await addBookmark(db, me, (await shareOf(db, third))!.shareId);
    expect((await bookmarksOf(db, me)).map((b) => b.name)).toEqual(["Alex", "Sam"]);
    expect(await isBookmarked(db, me, friend)).toBe(true);
    expect(await bookmarksOf(db, friend)).toEqual([]);
    await removeBookmark(db, me, sam);
    expect((await bookmarksOf(db, me)).map((b) => b.name)).toEqual(["Alex"]);
  });

  it("refuses unknown links and the reader's own edition", async () => {
    await startSharing(db, me, "Me");
    expect(await addBookmark(db, me, "nope")).toBe("unknown");
    expect(await addBookmark(db, me, (await shareOf(db, me))!.shareId)).toBe("own");
    expect(await bookmarksOf(db, me)).toEqual([]);
  });

  it("drops bookmarks when the friend stops sharing or deletes their account", async () => {
    await startSharing(db, friend, "Sam");
    await addBookmark(db, me, (await shareOf(db, friend))!.shareId);
    await stopSharing(db, friend);
    expect(await bookmarksOf(db, me)).toEqual([]);
    await startSharing(db, friend, "Sam");
    expect(await bookmarksOf(db, me)).toEqual([]);
    await addBookmark(db, me, (await shareOf(db, friend))!.shareId);
    await db.delete(schema.readers).where(eq(schema.readers.id, friend));
    expect(await bookmarksOf(db, me)).toEqual([]);
  });

  it("reads the share id from a pasted link", () => {
    const id = "abcdefghijklmnopqrstu-_9";
    expect(shareIdFrom(` https://beautifulcanoe.app/edition/${id}?x=1#gigs `)).toBe(id);
    expect(shareIdFrom(id)).toBe(id);
    expect(shareIdFrom(`https://beautifulcanoe.app/issue/${id}`)).toBeNull();
    expect(shareIdFrom("hello")).toBeNull();
  });
});
