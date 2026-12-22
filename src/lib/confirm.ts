import { randomBytes } from "node:crypto";
import { and, eq, isNull, lt, sql } from "drizzle-orm";
import * as schema from "@/db/schema";
import type { AnyDb } from "@/jobs/weekly";
import { confirmEmail, sendEmail } from "./email";

const { readers } = schema;

/** Most confirmation emails one sign-up can trigger, however often the form is sent. */
export const MAX_CONFIRM_EMAILS = 3;
/** Sign-ups nobody confirms are deleted after this many days. */
export const UNCONFIRMED_DAYS = 7;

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
 * fixed and nobody can block an address they don't own. Returns null if the address already has a confirmed reader.
 */
export async function saveSignUp(db: AnyDb, details: SignUpDetails): Promise<{ token: string } | null> {
  const [row] = await db
    .insert(readers)
    .values({ ...details, token: randomBytes(18).toString("base64url") })
    // The token stays the same, so a confirmation email already sent still works.
    .onConflictDoUpdate({ target: readers.email, set: details, setWhere: isNull(readers.confirmedAt) })
    .returning({ token: readers.token });
  return row ?? null;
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
  const mail = confirmEmail(`${site}/confirm/${token}`);
  const ok = await send(reader.email, mail.subject, mail.html, mail.text).catch((e) => {
    console.error("confirmation email failed", e);
    return false;
  });
  if (ok) return "sent";
  await db.update(readers).set({ confirmEmails: sql`${readers.confirmEmails} - 1` }).where(eq(readers.token, token));
  return "failed";
}

/** Marks a reader as confirmed. Returns them the first time only; null if already confirmed or unknown. */
export async function confirmReader(db: AnyDb, token: string, now = new Date()) {
  const [reader] = await db
    .update(readers)
    .set({ confirmedAt: now })
    .where(and(eq(readers.token, token), isNull(readers.confirmedAt)))
    .returning({ id: readers.id, lastfmUser: readers.lastfmUser });
  return reader ?? null;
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
