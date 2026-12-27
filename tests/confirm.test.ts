import { PGlite } from "@electric-sql/pglite";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { sendWeeklyEmails } from "@/jobs/email";
import type { AnyDb } from "@/jobs/weekly";
import { confirmReader, deleteUnconfirmed, HOLD_HOURS, isFull, MAX_CONFIRM_EMAILS, readerLimit, rejectSignUp, saveSignUp, sendConfirmation } from "@/lib/confirm";

const details = { email: "new@example.com", lastfmUser: "someone", homeCity: "sheffield", city2: null, city3: null, hideKids: true };
const site = "https://bc.test";
let db: AnyDb;
let mails: { to: string; text: string }[];
const send = async (to: string, _s: string, _h: string, text: string) => {
  mails.push({ to, text });
  return true;
};
const signUp = async (over: Partial<typeof details> = {}, now?: Date) => (await saveSignUp(db, { ...details, ...over }, now)) as { token: string };
const all = () => db.select().from(schema.readers);

beforeEach(async () => {
  db = drizzle(new PGlite(), { schema }) as unknown as AnyDb;
  await migrate(db as never, { migrationsFolder: "./drizzle" });
  mails = [];
});

describe("confirming an email address", () => {
  it("emails the confirm link, and sends no issue until it is confirmed", async () => {
    const { token } = await signUp();
    expect(await sendConfirmation(db, token, site, send)).toBe("sent");
    expect(mails[0].to).toBe("new@example.com");
    expect(mails[0].text).toContain(`${site}/confirm/${token}`);

    const now = new Date();
    const later = (days: number) => new Date(now.getTime() + days * 86_400_000);
    const issues = (at: Date) => sendWeeklyEmails(db, { site, now: at, send: async () => true });
    // "skipped" counts readers who are due but whose issue is still being built, as this one's is.
    expect(await issues(later(2))).toEqual({ sent: 0, skipped: 0, failed: 0 });
    await confirmReader(db, token, now);
    expect(await issues(now)).toEqual({ sent: 0, skipped: 0, failed: 0 });
    const due = await issues(later(1));
    expect(due.sent + due.skipped).toBe(1);
  });

  it("confirms once", async () => {
    const { token } = await signUp();
    expect(await confirmReader(db, token)).toMatchObject({ lastfmUser: "someone" });
    expect(await confirmReader(db, token)).toBeNull();
    expect(await confirmReader(db, "nope")).toBeNull();
  });

  it("lets an unconfirmed sign-up be redone, but never touches a confirmed one", async () => {
    const first = await signUp();
    const second = await saveSignUp(db, { ...details, lastfmUser: "fixed-typo" });
    expect(second).toEqual(first);
    expect((await all()).map((r) => r.lastfmUser)).toEqual(["fixed-typo"]);
    await confirmReader(db, first.token);
    expect(await saveSignUp(db, { ...details, lastfmUser: "intruder" })).toBe("exists");
    expect((await all()).map((r) => r.lastfmUser)).toEqual(["fixed-typo"]);
  });

  it("stops at three emails per sign-up, not counting ones that failed", async () => {
    const { token } = await signUp();
    expect(await sendConfirmation(db, token, site, async () => false)).toBe("failed");
    for (let i = 0; i < 3; i++) {
      await saveSignUp(db, details);
      expect(await sendConfirmation(db, token, site, send)).toBe("sent");
    }
    expect(await sendConfirmation(db, token, site, send)).toBe("limit");
    expect(mails).toHaveLength(3);
  });

  it("deletes only unconfirmed readers, on request or after a week", async () => {
    const kept = await signUp();
    await confirmReader(db, kept.token);
    const no = await signUp({ email: "no@example.com" });
    await saveSignUp(db, { ...details, email: "silent@example.com" });
    await rejectSignUp(db, no.token);
    await rejectSignUp(db, kept.token);
    expect((await all()).map((r) => r.email).sort()).toEqual(["new@example.com", "silent@example.com"]);
    await deleteUnconfirmed(db, new Date(Date.now() + 6 * 86_400_000));
    expect(await all()).toHaveLength(2);
    await deleteUnconfirmed(db, new Date(Date.now() + 8 * 86_400_000));
    expect((await all()).map((r) => r.email)).toEqual(["new@example.com"]);
  });
});

describe("the limit on readers", () => {
  const NOW = new Date("2026-12-28T12:00:00Z");
  const later = new Date(NOW.getTime() + HOLD_HOURS * 3_600_000 + 1);
  const nth = (i: number) => ({ email: `r${i}@example.com` });
  const fill = async (n: number) => {
    for (let i = 0; i < n; i++) await confirmReader(db, (await signUp(nth(i), NOW)).token, NOW);
  };

  it("closes at 20 readers and opens again when one leaves", async () => {
    expect(readerLimit()).toBe(20);
    await fill(19);
    expect(await isFull(db, NOW)).toBe(false);
    await confirmReader(db, (await signUp(nth(19), NOW)).token, NOW);
    expect(await isFull(db, NOW)).toBe(true);
    expect(await saveSignUp(db, { ...details, email: "late@example.com" }, NOW)).toBe("full");
    // Someone already in is told so, not that it's full.
    expect(await saveSignUp(db, { ...details, ...nth(3) }, NOW)).toBe("exists");
    await db.delete(schema.readers).where(eq(schema.readers.email, "r3@example.com"));
    expect(await isFull(db, NOW)).toBe(false);
  });

  it("holds a place for an unconfirmed sign-up, then lets it go", async () => {
    await fill(19);
    const slow = await signUp({ email: "slow@example.com" }, NOW);
    expect(await isFull(db, NOW)).toBe(true);
    expect(await saveSignUp(db, { ...details, email: "next@example.com" }, NOW)).toBe("full");
    // Fixing a typo while it's held is fine.
    expect(await signUp({ email: "slow@example.com", lastfmUser: "fixed" }, NOW)).toEqual(slow);
    // Lapsed, with room: confirming still works. Lapsed and taken: it doesn't, until a place comes up.
    expect(await isFull(db, later)).toBe(false);
    const next = await signUp({ email: "next@example.com" }, later);
    expect(await confirmReader(db, slow.token, later)).toBe("full");
    expect(await saveSignUp(db, { ...details, email: "slow@example.com" }, later)).toBe("full");
    await rejectSignUp(db, next.token);
    expect(await confirmReader(db, slow.token, later)).toMatchObject({ lastfmUser: "fixed" });
  });

  it("confirms a held place even when everything is full", async () => {
    await fill(18);
    const [a, b] = [await signUp({ email: "a@example.com" }, NOW), await signUp({ email: "b@example.com" }, NOW)];
    expect(await confirmReader(db, a.token, NOW)).toMatchObject({ lastfmUser: "someone" });
    expect(await confirmReader(db, b.token, NOW)).toMatchObject({ lastfmUser: "someone" });
  });

  it("doesn't renew a place once its confirmation emails have run out", async () => {
    await signUp({}, NOW);
    await db.update(schema.readers).set({ confirmEmails: MAX_CONFIRM_EMAILS });
    await signUp({}, later);
    expect((await all())[0].createdAt).toEqual(NOW);
  });

  it("never lets simultaneous sign-ups go over", async () => {
    await fill(18);
    const results = await Promise.all(Array.from({ length: 6 }, (_, i) => saveSignUp(db, { ...details, email: `rush${i}@example.com` }, NOW)));
    expect(results.filter((r) => r === "full")).toHaveLength(4);
  });
});
