import { randomBytes } from "node:crypto";
import { and, eq, gt, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { AnyDb } from "@/jobs/weekly";
import { confirmEmail, sendEmail } from "./email";

const { readers } = schema;

/** Most confirmation emails one sign-up can trigger, however often the form is sent. */
export const MAX_CONFIRM_EMAILS = 3;
/** Sign-ups nobody confirms are deleted after this many days. */
export const UNCONFIRMED_DAYS = 7;

/** Most readers at once. Change it with READER_LIMIT. */
export const readerLimit = () => Number(process.env.READER_LIMIT) || 20;
/** How long a sign-up keeps its place before it's confirmed. After that it can still be confirmed if there's room. */
export const HOLD_HOURS = 3;

/** Whether an unconfirmed sign-up from then still has its place. */
export const holding = (createdAt: Date, now = new Date()) => createdAt.getTime() > now.getTime() - HOLD_HOURS * 3_600_000;

/** Readers with a place: everyone confirmed, plus sign-ups from the past HOLD_HOURS still waiting to be. */
const hasPlace = (now: Date) => or(isNotNull(readers.confirmedAt), gt(readers.createdAt, new Date(now.getTime() - HOLD_HOURS * 3_600_000)))!;

/** Whether every place is taken, not counting the reader with this token. */
export async function isFull(db: AnyDb, now = new Date(), exceptToken?: string): Promise<boolean> {
  const [{ n }] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(readers)
    .where(and(hasPlace(now), exceptToken ? ne(readers.token, exceptToken) : undefined));
  return n >= readerLimit();
}

/** Runs `work` with places locked, so people signing up or confirming at the same moment can't share the last one. */
const withPlaces = <T>(db: AnyDb, work: (tx: AnyDb) => Promise<T>): Promise<T> =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('reader places'))`);
    return work(tx as unknown as AnyDb);
  });

export type SignUpDetails = {
  email: string;
  lastfmUser: string;
  homeCity: string;
  city2: string | null;
  city3: string | null;
  hideKids: boolean;
};

type Send = typeof sendEmail;

/**
 * Saves a sign-up as unconfirmed. Signing up again before confirming replaces the details, so a typo can be
 * fixed and nobody can block an address they don't own. "exists" if the address already has a confirmed reader,
 * "full" if there's no place for a new one.
 */
export async function saveSignUp(db: AnyDb, details: SignUpDetails, now = new Date()): Promise<{ token: string } | "exists" | "full"> {
  return withPlaces(db, async (tx) => {
    const [old] = await tx
      .select({ token: readers.token, confirmedAt: readers.confirmedAt, createdAt: readers.createdAt, confirmEmails: readers.confirmEmails })
      .from(readers)
      .where(eq(readers.email, details.email));
    if (old?.confirmedAt) return "exists";
    if (await isFull(tx, now, old?.token)) return "full";
    // The token stays the same, so a confirmation email already sent still works.
    if (old) {
      // Signing up again takes a place again, but not once the emails that could confirm it have run out.
      const createdAt = old.confirmEmails < MAX_CONFIRM_EMAILS ? now : old.createdAt;
      await tx.update(readers).set({ ...details, createdAt }).where(eq(readers.token, old.token));
      return { token: old.token };
    }
    const token = randomBytes(18).toString("base64url");
    await tx.insert(readers).values({ ...details, token, createdAt: now });
    return { token };
  });
}

/** Emails an unconfirmed reader their confirmation link, up to MAX_CONFIRM_EMAILS times. */
export async function sendConfirmation(db: AnyDb, token: string, site: string, send: Send = sendEmail): Promise<"sent" | "limit" | "failed"> {
  // Counted before sending, in one statement, so simultaneous requests can't get past the limit.
  const [reader] = await db
    .update(readers)
    .set({ confirmEmails: sql`${readers.confirmEmails} + 1` })
    .where(and(eq(readers.token, token), isNull(readers.confirmedAt), lt(readers.confirmEmails, MAX_CONFIRM_EMAILS)))
    .returning({ email: readers.email });
  if (!reader) return "limit";
  const mail = confirmEmail(`${site}/confirm/${token}`, HOLD_HOURS);
  const ok = await send(reader.email, mail.subject, mail.html, mail.text).catch((e) => {
    console.error("confirmation email failed", e);
    return false;
  });
  if (ok) return "sent";
  await db.update(readers).set({ confirmEmails: sql`${readers.confirmEmails} - 1` }).where(eq(readers.token, token));
  return "failed";
}

/**
 * Marks a reader as confirmed. Returns them the first time only; null if already confirmed or unknown, and "full" if
 * their place has lapsed and everyone else's sign-ups have filled the rest.
 */
export async function confirmReader(db: AnyDb, token: string, now = new Date()) {
  return withPlaces(db, async (tx) => {
    const waiting = and(eq(readers.token, token), isNull(readers.confirmedAt));
    const [reader] = await tx.select({ id: readers.id, lastfmUser: readers.lastfmUser, createdAt: readers.createdAt }).from(readers).where(waiting);
    if (!reader) return null;
    if (!holding(reader.createdAt, now) && (await isFull(tx, now, token))) return "full" as const;
    await tx.update(readers).set({ confirmedAt: now }).where(waiting);
    return { id: reader.id, lastfmUser: reader.lastfmUser };
  });
}

/** "This wasn't me": deletes the sign-up, if it was never confirmed. */
export async function rejectSignUp(db: AnyDb, token: string) {
  await db.delete(readers).where(and(eq(readers.token, token), isNull(readers.confirmedAt)));
}

/** Deletes sign-ups left unconfirmed for UNCONFIRMED_DAYS. */
export async function deleteUnconfirmed(db: AnyDb, now = new Date()) {
  const cutoff = new Date(now.getTime() - UNCONFIRMED_DAYS * 86_400_000);
  await db.delete(readers).where(and(isNull(readers.confirmedAt), lt(readers.createdAt, cutoff)));
}
