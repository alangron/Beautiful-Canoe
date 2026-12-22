import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import { beforeEach, describe, expect, it } from "vitest";
import * as schema from "@/db/schema";
import { sendWeeklyEmails } from "@/jobs/email";
import type { AnyDb } from "@/jobs/weekly";
import { confirmReader, deleteUnconfirmed, rejectSignUp, saveSignUp, sendConfirmation } from "@/lib/confirm";

const details = { email: "new@example.com", lastfmUser: "someone", homeCity: "sheffield", city2: null, city3: null, hideKids: true };
const site = "https://bc.test";
let db: AnyDb;
let mails: { to: string; text: string }[];
const send = async (to: string, _s: string, _h: string, text: string) => {
  mails.push({ to, text });
  return true;
};
const all = () => db.select().from(schema.readers);

beforeEach(async () => {
  db = drizzle(new PGlite(), { schema }) as unknown as AnyDb;
  await migrate(db as never, { migrationsFolder: "./drizzle" });
  mails = [];
});

describe("confirming an email address", () => {
  it("emails the confirm link, and sends no issue until it is confirmed", async () => {
    const { token } = (await saveSignUp(db, details))!;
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
    const { token } = (await saveSignUp(db, details))!;
    expect(await confirmReader(db, token)).toMatchObject({ lastfmUser: "someone" });
    expect(await confirmReader(db, token)).toBeNull();
    expect(await confirmReader(db, "nope")).toBeNull();
  });

  it("lets an unconfirmed sign-up be redone, but never touches a confirmed one", async () => {
    const first = (await saveSignUp(db, details))!;
    const second = await saveSignUp(db, { ...details, lastfmUser: "fixed-typo" });
    expect(second).toEqual(first);
    expect((await all()).map((r) => r.lastfmUser)).toEqual(["fixed-typo"]);
    await confirmReader(db, first.token);
    expect(await saveSignUp(db, { ...details, lastfmUser: "intruder" })).toBeNull();
    expect((await all()).map((r) => r.lastfmUser)).toEqual(["fixed-typo"]);
  });

  it("stops at three emails per sign-up, not counting ones that failed", async () => {
    const { token } = (await saveSignUp(db, details))!;
    expect(await sendConfirmation(db, token, site, async () => false)).toBe("failed");
    for (let i = 0; i < 3; i++) {
      await saveSignUp(db, details);
      expect(await sendConfirmation(db, token, site, send)).toBe("sent");
    }
    expect(await sendConfirmation(db, token, site, send)).toBe("limit");
    expect(mails).toHaveLength(3);
  });

  it("deletes only unconfirmed readers, on request or after a week", async () => {
    const kept = (await saveSignUp(db, details))!;
    await confirmReader(db, kept.token);
    const no = (await saveSignUp(db, { ...details, email: "no@example.com" }))!;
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
