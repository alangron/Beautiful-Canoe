import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import { headers } from "next/headers";
import { connection } from "next/server";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { deleteAccount, saveSettings, shareEdition, unshareEdition } from "@/app/actions";
import { CitySelect } from "@/app/city-select";
import { getDb, schema } from "@/db";
import { NAME_MAX, shareOf } from "@/lib/bookmarks";
import { siteUrl } from "@/lib/email";
import { ScrollToHash } from "./scroll-to-hash";

export const metadata: Metadata = { title: "Settings · Beautiful Canoe", robots: { index: false } };

async function Content({ params, searchParams }: PageProps<"/settings/[token]">) {
  await connection();
  const { token } = await params;
  const { saved, share: shareResult } = await searchParams;
  const [reader] = await getDb().select().from(schema.readers).where(eq(schema.readers.token, token)).limit(1);
  if (!reader) notFound();
  const share = await shareOf(getDb(), reader.id);
  const shareUrl = share && `${siteUrl((await headers()).get("host"))}/edition/${share.shareId}`;
  return (
    <div className="wrap narrow">
      <ScrollToHash />
      <h1 className="pitch">Your settings</h1>
      {saved === "1" && <p className="notice">Saved. New cities are searched for gigs overnight, so they show up in tomorrow&apos;s issue.</p>}
      <p className="src">
        Built from Last.fm user <b>{reader.lastfmUser}</b>. Issues go to <b>{reader.email}</b>.
      </p>
      <form action={saveSettings} className="signup">
        <input type="hidden" name="token" value={token} />
        <label>
          Home city
          <CitySelect name="homeCity" required value={reader.homeCity} />
        </label>
        <label>
          Second city
          <CitySelect name="city2" value={reader.city2} />
        </label>
        <label>
          Third city
          <CitySelect name="city3" value={reader.city3} />
        </label>
        <label className="check">
          <input type="checkbox" name="hideKids" defaultChecked={reader.hideKids} /> Hide kids&apos; and Christmas music
        </label>
        <label className="check">
          <input type="checkbox" name="weeklyEmail" defaultChecked={reader.weeklyEmail} /> Email me my issue every Saturday
        </label>
        <button type="submit">Save</button>
      </form>
      <p className="src">
        <a href={`/issue/${token}`}>Back to your issue</a> · <a href="/privacy">Privacy</a>
      </p>

      <h2 id="share" style={{ marginTop: 40 }}>Share your edition</h2>
      {shareResult === "on" && <p className="notice">Saved. Anyone you send the link below to can read your edition.</p>}
      {shareResult === "off" && <p className="notice">Sharing is off. Your old share link no longer works.</p>}
      {shareResult === "name" && <p className="error">Please enter a name, up to {NAME_MAX} characters.</p>}
      <p className="src">
        A separate, read-only link that friends can open and bookmark. It shows your latest issue: your artists, some play
        counts, and gigs in your cities. It never shows your email, your Last.fm username or the gigs you&apos;re going to,
        and it can&apos;t open these settings.
      </p>
      {shareUrl && (
        <p>
          <a href={shareUrl} className="sharelink">{shareUrl}</a>
        </p>
      )}
      <form action={shareEdition} className="signup">
        <input type="hidden" name="token" value={token} />
        <label>
          Name to show on it
          <input name="name" required maxLength={NAME_MAX} autoComplete="off" defaultValue={share?.name} placeholder="A first name or nickname" />
        </label>
        <button type="submit">{share ? "Change name" : "Create share link"}</button>
      </form>
      {share && (
        <form action={unshareEdition} className="signup">
          <input type="hidden" name="token" value={token} />
          <button type="submit" className="danger">
            Stop sharing
          </button>
          <span className="hint">The link stops working and disappears from other readers&apos; bookmarks.</span>
        </form>
      )}

      <h2 style={{ marginTop: 40 }}>Delete your account</h2>
      <p className="src">
        This removes your email, Last.fm username, cities and listening data straight away. Your issue link stops working.
      </p>
      <form action={deleteAccount} className="signup">
        <input type="hidden" name="token" value={token} />
        <label className="check">
          <input type="checkbox" name="confirm" value="yes" required /> Yes, delete everything
        </label>
        <button type="submit" className="danger">
          Delete my account
        </button>
      </form>
    </div>
  );
}

export default function SettingsPage(props: PageProps<"/settings/[token]">) {
  return (
    <>
      <header className="band mast">
        <div className="wrap">
          <div className="logo">
            BEAUTIFUL<span>/</span>CANOE
          </div>
        </div>
      </header>
      <section className="band">
        <Suspense>
          <Content {...props} />
        </Suspense>
      </section>
    </>
  );
}
