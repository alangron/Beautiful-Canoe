import { PGlite } from "@electric-sql/pglite";
import { inArray } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { sendWeeklyEmails } from "@/jobs/email";
import { type AnyDb, DEFAULT_LIMITS, runAlbums, runDaily, type Sources } from "@/jobs/weekly";
import { jambaseAllowance, matchJamBase, type JamBaseEvent } from "@/lib/gigs/jambase";
import { LastfmError } from "@/lib/lastfm";
import { loadIssue } from "@/lib/load-issue";

const NOW = new Date("2026-12-28T12:00:00Z");
const DAY = 86_400_000;

/** Each reader plays ten artists of their own, most-played first, with one album each. */
const fake: Sources = {
  topArtists: async (user) => Array.from({ length: 10 }, (_, i) => ({ key: `${user} act ${i}`, name: `${user} act ${i}`, weight: 10 - i })),
  tags: async () => ["indie rock"],
  feeds: async () => [],
  gigs: async () => [],
  topAlbums: async (user) => [{ artist: `${user} act 0`, title: "Debut", plays: 50 }],
  artistAlbums: async () => ["Debut"],
  acclaim: async () => null,
};

let db: AnyDb;
beforeEach(async () => {
  db = drizzle(new PGlite(), { schema }) as unknown as AnyDb;
  await migrate(db as never, { migrationsFolder: "./drizzle" });
});

async function addReader(user: string, homeCity = "new-york", city2: string | null = null) {
  const [r] = await db
    .insert(schema.readers)
    .values({ email: `${user}@example.com`, lastfmUser: user, homeCity, city2, token: user, createdAt: NOW, confirmedAt: NOW })
    .returning({ id: schema.readers.id });
  return r.id;
}

const show = (act: string, date: string, over: Partial<JamBaseEvent> = {}): JamBaseEvent => ({
  startDate: `${date}T19:00:00`,
  location: { name: "Bowery Ballroom", geo: { latitude: 40.72, longitude: -73.99 }, address: { addressLocality: "New York", addressCountry: { identifier: "US" } } },
  performer: [{ name: act }],
  ...over,
});

describe("many readers at once", () => {
  it("looks up only the new reader's artists when they confirm", async () => {
    await addReader("early");
    const late = await addReader("late");
    const asked: string[] = [];
    const report = await runDaily(db, { ...fake, tags: async (n) => (asked.push(n), []) }, NOW, DEFAULT_LIMITS, { readerId: late });
    expect(report.readers).toBe(1);
    expect(asked).toHaveLength(10);
    expect(asked.every((n) => n.startsWith("late"))).toBe(true);
    expect((await loadIssue(db, "late", NOW))!.progress).toEqual({ checked: 10, total: 10, building: false });
  });

  it("searches a city once when readers from it sign up together", async () => {
    const ids = [await addReader("a"), await addReader("b"), await addReader("c")];
    let searches = 0;
    const src: Sources = {
      ...fake,
      cityGigs: async () => [],
      weeklyCityGigs: async () => (searches++, await new Promise((r) => setTimeout(r, 50)), []),
    };
    await Promise.all(ids.map((readerId) => runDaily(db, src, NOW, DEFAULT_LIMITS, { readerId })));
    expect(searches).toBe(1);
  });

  it("shows a US reader their artists' gigs, including ones found before they signed up", async () => {
    // New York is only the first reader's second city, and nobody follows "b act 0" yet.
    await addReader("a", "boston", "new-york");
    const events = [show("b act 0", "2027-03-01")];
    const src: Sources = {
      ...fake,
      cityGigs: async () => [],
      weeklyCityGigs: async (city, _f, _t, followed, until) => (city.key === "new-york" ? matchJamBase(events, followed, until) : []),
    };
    await runDaily(db, src, NOW);
    const b = await addReader("b");
    await runDaily(db, { ...src, weeklyCityGigs: async () => { throw new Error("searched again"); } }, NOW, DEFAULT_LIMITS, { readerId: b });
    expect((await loadIssue(db, "b", NOW))!.comingUp.map((g) => [g.artist, g.venue, g.city])).toEqual([["b act 0", "Bowery Ballroom", "New York"]]);
  });

  it("does the most-played artists first, and carries the rest over when time is short", async () => {
    await addReader("a");
    await addReader("b");
    const checked: string[] = [];
    const src: Sources = { ...fake, acclaim: async (artist) => (checked.push(artist), null) };
    await runDaily(db, src, NOW, { ...DEFAULT_LIMITS, albumChecks: 4 });
    expect(checked.sort()).toEqual(["a act 0", "a act 1", "b act 0", "b act 1"]);
    const none = await runAlbums(db, src, NOW, DEFAULT_LIMITS, { budgetMs: 0 });
    expect(none.albumsChecked).toBe(0);
    expect(none).toMatchObject({ artistsLeft: 0, albumsLeft: 16 });
    expect(none.errors).toContain("stopped at album reviews: out of time, the rest carries over to the next run");
    expect(await runAlbums(db, src, NOW)).toMatchObject({ albumsChecked: 16, albumsLeft: 0 });
  });

  it("stops asking Wikipedia once it keeps refusing", async () => {
    await addReader("a");
    let asked = 0;
    const report = await runDaily(db, { ...fake, acclaim: async () => { asked++; throw new Error("Wikipedia 429"); } }, NOW);
    expect(asked).toBeLessThan(10);
    expect(report.errors.at(-1)).toContain("failures in a row");
  });

  it("asks again about artists Last.fm was too busy for, but not ones it doesn't know", async () => {
    await addReader("a");
    const tags = async (name: string) => {
      if (name === "a act 0") throw new LastfmError(29, "Rate limit exceeded");
      if (name === "a act 1") throw new LastfmError(6, "not found");
      return ["rock"];
    };
    await runDaily(db, { ...fake, tags }, NOW);
    const rows = await db.select().from(schema.artists).where(inArray(schema.artists.key, ["a act 0", "a act 1"]));
    expect(new Map(rows.map((r) => [r.key, !!r.tagsAt]))).toEqual(new Map([["a act 0", false], ["a act 1", true]]));
    // One straggler doesn't hold up a first issue.
    expect((await loadIssue(db, "a", NOW))!.progress).toEqual({ checked: 9, total: 10, building: false });
  });

  it("still emails everyone else when one reader's issue can't be built", async () => {
    await addReader("a");
    await addReader("b");
    await runDaily(db, fake, NOW);
    // The database drops out as the first reader's issue starts loading.
    let loads = 0;
    const tripped = () => ++loads === 1;
    const failing = new Proxy(db, {
      get(target, prop) {
        if (prop !== "select") return Reflect.get(target, prop);
        return (...args: unknown[]) => {
          if (args.length === 0 && tripped()) throw new Error("connection lost");
          return (target.select as (...a: unknown[]) => unknown)(...args);
        };
      },
    });
    const sent: string[] = [];
    const report = await sendWeeklyEmails(failing, { site: "https://bc.test", now: new Date(NOW.getTime() + DAY), send: async (b) => (sent.push(...b.map((m) => m.to)), true) });
    expect(report).toMatchObject({ sent: 1, failed: 1 });
    expect(sent).toHaveLength(1);
  });
});

describe("JamBase's monthly calls", () => {
  const month = { quota: 1000, periodStart: "2026-12-01T00:00:00Z", periodEnd: "2026-12-31T00:00:00Z" };
  const half = new Date("2026-12-16T00:00:00Z");
  const q = (usedCalls: number) => ({ ...month, usedCalls, remainingCalls: Math.max(0, 1000 - usedCalls) });

  it("never goes over the free quota, which would be billed", () => {
    expect(jambaseAllowance(q(1000), true, half)).toBe(0);
    expect(jambaseAllowance(q(975), true, half)).toBe(0);
    expect(jambaseAllowance(q(960), true, half)).toBe(10);
  });

  it("lets new cities in straight away but spreads repeat searches over the month", () => {
    expect(jambaseAllowance(q(700), true, half)).toBe(40);
    expect(jambaseAllowance(q(700), false, half)).toBe(0);
    expect(jambaseAllowance(q(300), false, half)).toBe(40);
  });

  it("leaves a city for another night when there are no calls to spare, without marking it searched", async () => {
    await addReader("a");
    let searched = 0;
    const src: Sources = { ...fake, cityGigs: async () => [], weeklyAllowance: async () => 0, weeklyCityGigs: async () => (searched++, []) };
    await runDaily(db, src, NOW);
    expect(searched).toBe(0);
    await runDaily(db, { ...src, weeklyAllowance: async () => 5, weeklyCityGigs: async (...a) => (searched++, expect(a[6]).toBe(5), []) }, NOW);
    expect(searched).toBe(1);
  });
});
