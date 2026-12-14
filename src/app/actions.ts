"use server";

import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { importReaderArtists, liveSources, runDaily } from "@/jobs/weekly";
import { cityByKey } from "@/lib/cities";
import { issueLinkEmail, sendEmail, siteUrl } from "@/lib/email";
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
  const email = d.email.toLowerCase();
  const [existing] = await db.select({ id: schema.readers.id }).from(schema.readers).where(eq(schema.readers.email, email));
  if (existing) fail("exists");

  const token = randomBytes(18).toString("base64url");
  const [reader] = await db
    .insert(schema.readers)
    .values({
      email,
      lastfmUser: d.lastfmUser,
      homeCity: d.homeCity,
      city2: extra[0] ?? null,
      city3: extra[1] ?? null,
      hideKids: d.hideKids === "on",
      token,
    })
    .returning({ id: schema.readers.id });

  await importReaderArtists(db, liveSources, reader.id, d.lastfmUser);
  const link = `${siteUrl((await headers()).get("host"))}/issue/${token}`;
  after(async () => {
    const mail = issueLinkEmail(link, true);
    await sendEmail(email, mail.subject, mail.html, mail.text).catch((e) => console.error("welcome email failed", e));
    // Fill in tags, headlines and gigs for the new artists after the response is sent.
    await runDaily(db).catch((e) => console.error("signup job failed", e));
  });
  redirect(`/issue/${token}?new=1`);
}

/** Emails a reader their issue link. Always gives the same answer, whether or not the email is signed up. */
export async function resendLink(form: FormData) {
  const parsed = z.email().max(200).safeParse(form.get("email"));
  if (!parsed.success) redirect("/?error=invalid");
  const email = parsed.data.toLowerCase();
  const [reader] = await getDb()
    .select({ token: schema.readers.token })
    .from(schema.readers)
    .where(eq(schema.readers.email, email));
  if (reader) {
    const link = `${siteUrl((await headers()).get("host"))}/issue/${reader.token}`;
    const mail = issueLinkEmail(link, false);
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
