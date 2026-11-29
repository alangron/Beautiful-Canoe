"use server";

import { randomBytes } from "node:crypto";
import { eq } from "drizzle-orm";
import { after } from "next/server";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getDb, schema } from "@/db";
import { importReaderArtists, liveSources, runDaily } from "@/jobs/weekly";
import { cityByKey } from "@/lib/cities";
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
  // Fill in tags, headlines and gigs for the new artists after the response is sent.
  after(() => runDaily(db).catch((e) => console.error("signup job failed", e)));
  redirect(`/issue/${token}?new=1`);
}
