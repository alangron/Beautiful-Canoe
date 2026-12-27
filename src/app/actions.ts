"use server";

import { and, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies, headers } from "next/headers";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { DEFAULT_LIMITS, importReaderArtists, liveSources, runDaily } from "@/jobs/weekly";
import { addBookmark, NAME_MAX, readerByToken, removeBookmark, shareIdFrom, startSharing, stopSharing } from "@/lib/bookmarks";
import { cityByKey } from "@/lib/cities";
import { confirmReader, rejectSignUp, saveSignUp, sendConfirmation } from "@/lib/confirm";
import { emailConfigured, issueLinkEmail, sendEmail, siteUrl } from "@/lib/email";
import { READER_COOKIE } from "@/lib/reader-cookie";
import { userExists } from "@/lib/lastfm";

const SignUp = z.object({
  email: z.email().max(200),
  lastfmUser: z.string().trim().min(2).max(15).regex(/^[A-Za-z][\w-]*$/),
  homeCity: z.string().refine((k) => !!cityByKey(k)),
  city2: z.string().optional(),
  city3: z.string().optional(),
  hideKids: z.string().optional(),
});

function fail(code: string): never {
  redirect(`/?error=${code}`);
}

export async function signUp(form: FormData) {
  const parsed = SignUp.safeParse(Object.fromEntries(form));
  if (!parsed.success) fail("invalid");
  const d = parsed.data;
  const extra = [d.city2, d.city3]
    .filter((k): k is string => !!k && !!cityByKey(k) && k !== d.homeCity)
    .filter((k, i, all) => all.indexOf(k) === i);

  if (!(await userExists(d.lastfmUser).catch(() => false))) fail("lastfm");

  const db = getDb();
  const saved = await saveSignUp(db, {
    email: d.email.toLowerCase(),
    lastfmUser: d.lastfmUser,
    homeCity: d.homeCity,
    city2: extra[0] ?? null,
    city3: extra[1] ?? null,
    hideKids: d.hideKids === "on",
  });
  if (saved === "full") redirect("/");
  if (saved === "exists") fail("exists");

  // With no email set up (local development) there is nothing to confirm with, so let them straight in.
  if (!emailConfigured()) {
    await startReader(saved.token);
    redirect("/welcome");
  }
  const result = await sendConfirmation(db, saved.token, siteUrl((await headers()).get("host")));
  if (result !== "sent") fail(result === "limit" ? "confirm-limit" : "confirm-failed");
  redirect("/check-email");
}

/** Confirms a reader, imports their artists and starts gathering their first issue. False if there's no place left for them. */
async function startReader(token: string): Promise<boolean> {
  const db = getDb();
  const reader = await confirmReader(db, token);
  if (reader === "full") return false;
  if (!reader) return true;
  // If Last.fm is down now, the nightly job imports them instead.
  await importReaderArtists(db, liveSources, reader.id, reader.lastfmUser).catch((e) => console.error("first import failed", e));
  after(async () => {
    // Fill in tags, headlines and gigs for the new artists after the response is sent.
    await runDaily(db, liveSources, new Date(), DEFAULT_LIMITS, { readerId: reader.id }).catch((e) => console.error("signup job failed", e));
  });
  return true;
}

/** The button on the page the confirmation email links to. A button, because mail scanners open links by themselves. */
export async function confirmSignUp(form: FormData) {
  const token = String(form.get("token") ?? "");
  const [reader] = await getDb().select({ id: schema.readers.id }).from(schema.readers).where(eq(schema.readers.token, token));
  if (!reader) redirect(`/confirm/${encodeURIComponent(token || "expired")}`);
  // With no place left, the confirmation page says so.
  redirect((await startReader(token)) ? "/welcome" : `/confirm/${token}`);
}

/** "This wasn't me" on the confirmation page. */
export async function rejectConfirmation(form: FormData) {
  await rejectSignUp(getDb(), String(form.get("token") ?? ""));
  redirect("/?deleted=1");
}

/** Emails a reader their issue link, or their confirmation link if they haven't confirmed. Always gives the same answer, whether or not the email is signed up. */
export async function resendLink(form: FormData) {
  const parsed = z.email().max(200).safeParse(form.get("email"));
  if (!parsed.success) redirect("/?error=invalid");
  const email = parsed.data.toLowerCase();
  const [reader] = await getDb()
    .select({ token: schema.readers.token, confirmedAt: schema.readers.confirmedAt })
    .from(schema.readers)
    .where(eq(schema.readers.email, email));
  const site = siteUrl((await headers()).get("host"));
  if (reader && !reader.confirmedAt) {
    await sendConfirmation(getDb(), reader.token, site);
  } else if (reader) {
    const mail = issueLinkEmail(`${site}/issue/${reader.token}`);
    await sendEmail(email, mail.subject, mail.html, mail.text).catch((e) => console.error("link email failed", e));
  }
  redirect("/?sent=1");
}

/** Turns a reader's weekly email off or on, from the unsubscribe page. */
export async function setSubscription(form: FormData) {
  const token = String(form.get("token") ?? "");
  const on = form.get("on") === "1";
  const { setWeeklyEmail } = await import("@/jobs/email");
  if (!token || !(await setWeeklyEmail(getDb(), token, on))) redirect("/");
  redirect(`/unsubscribe/${token}?done=${on ? "on" : "off"}`);
}

const Settings = z.object({
  token: z.string().min(1).max(100),
  homeCity: z.string().refine((k) => !!cityByKey(k)),
  city2: z.string().optional(),
  city3: z.string().optional(),
  hideKids: z.string().optional(),
  weeklyEmail: z.string().optional(),
});

/** Saves a reader's cities, kids filter and email choice. New cities are searched for gigs on the next nightly run. */
export async function saveSettings(form: FormData) {
  const parsed = Settings.safeParse(Object.fromEntries(form));
  if (!parsed.success) redirect("/");
  const { token, homeCity, city2, city3, hideKids, weeklyEmail } = parsed.data;
  const other = (k?: string) => (k && cityByKey(k) && k !== homeCity ? k : null);
  const second = other(city2);
  const third = other(city3) === second ? null : other(city3);
  const done = await getDb()
    .update(schema.readers)
    .set({
      homeCity,
      city2: second,
      city3: third,
      hideKids: !!hideKids,
      weeklyEmail: !!weeklyEmail,
      // The kids filter decides which artists are followed, so changing it re-imports them on the next nightly run.
      artistsImportedAt: sql`case when ${schema.readers.hideKids} = ${!!hideKids} then ${schema.readers.artistsImportedAt} end`,
    })
    .where(eq(schema.readers.token, token))
    .returning({ id: schema.readers.id });
  if (!done.length) redirect("/");
  redirect(`/settings/${token}?saved=1`);
}

/** Deletes a reader and, by cascade, their artists and albums. Shared data (artists, gigs, news) is not personal and stays. */
export async function deleteAccount(form: FormData) {
  const token = String(form.get("token") ?? "");
  if (!token || form.get("confirm") !== "yes") redirect(token ? `/settings/${token}` : "/");
  await getDb().delete(schema.readers).where(eq(schema.readers.token, token));
  const jar = await cookies();
  if (jar.get(READER_COOKIE)?.value === token) jar.delete(READER_COOKIE);
  redirect("/?deleted=1");
}

const Going = z.object({ token: z.string().min(1).max(100), gigId: z.string().min(1).max(300), going: z.enum(["0", "1"]) });

/** "I'm going" on a gig, or taking it back. The issue then marks the gig and lists it under Your tickets. */
export async function setGoing(form: FormData) {
  const parsed = Going.safeParse(Object.fromEntries(form));
  if (!parsed.success) redirect("/");
  const { token, gigId, going } = parsed.data;
  const db = getDb();
  const [reader] = await db.select({ id: schema.readers.id }).from(schema.readers).where(eq(schema.readers.token, token));
  if (!reader) redirect("/");
  if (going === "1") {
    await db.insert(schema.readerGigs).values({ readerId: reader.id, gigId }).onConflictDoNothing();
  } else {
    await db
      .delete(schema.readerGigs)
      .where(and(eq(schema.readerGigs.readerId, reader.id), eq(schema.readerGigs.gigId, gigId)));
  }
  // The issue page is the one we're on: render it afresh in place, keeping the scroll position.
  revalidatePath(`/issue/${token}`);
}

const Share = z.object({ token: z.string().min(1).max(100), name: z.string().trim().min(1).max(NAME_MAX) });

/** Turns on a reader's read-only share link, or changes the name shown on it. */
export async function shareEdition(form: FormData) {
  const parsed = Share.safeParse(Object.fromEntries(form));
  const token = String(form.get("token") ?? "");
  const reader = await readerByToken(getDb(), token);
  if (!reader) redirect("/");
  if (!parsed.success) redirect(`/settings/${token}?share=name#share`);
  await startSharing(getDb(), reader.id, parsed.data.name);
  redirect(`/settings/${token}?share=on#share`);
}

/** Ends a reader's share link. It stops working, and drops out of everyone's bookmarks. */
export async function unshareEdition(form: FormData) {
  const token = String(form.get("token") ?? "");
  const reader = await readerByToken(getDb(), token);
  if (!reader) redirect("/");
  await stopSharing(getDb(), reader.id);
  redirect(`/settings/${token}?share=off#share`);
}

/** Bookmark button on a shared edition. The reader is whoever this browser remembers, never an id from the form. */
export async function toggleBookmark(form: FormData) {
  const shareId = String(form.get("shareId") ?? "");
  const token = (await cookies()).get(READER_COOKIE)?.value;
  const db = getDb();
  const reader = token ? await readerByToken(db, token) : null;
  if (reader) {
    if (form.get("on") === "1") await addBookmark(db, reader.id, shareId);
    else await removeBookmark(db, reader.id, shareId);
    revalidatePath(`/issue/${token}`);
  }
  revalidatePath(`/edition/${shareId}`);
}

/** Adds a bookmark from a pasted share link, on the reader's own issue. Works on a device that isn't remembered. */
export async function addBookmarkByLink(form: FormData) {
  const token = String(form.get("token") ?? "");
  const db = getDb();
  const reader = await readerByToken(db, token);
  if (!reader) redirect("/");
  const shareId = shareIdFrom(String(form.get("link") ?? ""));
  const result = shareId ? await addBookmark(db, reader.id, shareId) : "unknown";
  redirect(`/issue/${token}?bookmark=${result}#bookmarks`);
}

/** Removes a bookmark from the list on the reader's own issue. */
export async function dropBookmark(form: FormData) {
  const token = String(form.get("token") ?? "");
  const db = getDb();
  const reader = await readerByToken(db, token);
  if (!reader) redirect("/");
  await removeBookmark(db, reader.id, String(form.get("shareId") ?? ""));
  redirect(`/issue/${token}?bookmark=removed#bookmarks`);
}
