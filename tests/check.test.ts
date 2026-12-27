import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { expect, it } from "vitest";
import * as schema from "@/db/schema";
import { runCheck } from "@/jobs/check";
import type { AnyDb } from "@/jobs/weekly";

const NOW = new Date("2026-12-28T06:57:00Z");

it("reports what each issue holds without saying whose it is, and sends nothing", async () => {
  const db = drizzle(new PGlite(), { schema }) as unknown as AnyDb;
  await migrate(db as never, { migrationsFolder: "./drizzle" });
  const reader = (name: string, confirmedAt: Date | null) => ({ email: `${name}@example.com`, lastfmUser: name, homeCity: "leeds", token: `${name}-token`, createdAt: NOW, confirmedAt });
  const [full, building] = await db
    .insert(schema.readers)
    .values([reader("fulluser", new Date(NOW.getTime() - 2000)), reader("newuser", new Date(NOW.getTime() - 1000)), reader("unconfirmed", null)])
    .returning({ id: schema.readers.id });
  await db.insert(schema.artists).values([
    { key: "geese", name: "Geese", tags: ["indie rock"], tagsAt: NOW, gigsAt: NOW },
    { key: "converge", name: "Converge" },
  ]);
  await db.insert(schema.readerArtists).values([
    { readerId: full.id, artistKey: "geese", weight: 1 },
    { readerId: building.id, artistKey: "converge", weight: 1 },
  ]);
  await db.insert(schema.articles).values({ url: "https://stereogum.com/1", title: "Geese announce tour", source: "Stereogum", publishedAt: new Date("2026-12-27T10:00:00Z"), artistKeys: ["geese"] });
  await db.insert(schema.gigs).values({ id: "g", artistKey: "geese", date: "2027-02-01", venue: "Brudenell", city: "Leeds", country: "GB", lat: 53.8, lon: -1.55, source: "skiddle" });

  const report = await runCheck(db, NOW);
  expect(report.errors).toEqual([]);
  expect(report.toSend).toBe(1);
  expect(report.issues).toEqual([
    expect.objectContaining({ n: 1, first: true, artists: "1/1", headlines: 1, gigs: 1 }),
    expect.objectContaining({ n: 2, artists: "0/1", headlines: 0, gigs: 0 }),
  ]);
  expect(report.problems).toEqual([
    "1: no recommendations",
    "2: still being built, so it won't be sent yet",
    "2: no headlines",
    "2: no gigs",
    "2: no recommendations",
  ]);
  expect(JSON.stringify(report)).not.toMatch(/user|token|example|geese|leeds/i);
  expect((await db.select().from(schema.readers)).every((r) => !r.lastEmailedAt)).toBe(true);
});
