import type { Metadata } from "next";
import Link from "next/link";
import { eq } from "drizzle-orm";
import { connection } from "next/server";
import { Suspense } from "react";
import { confirmSignUp, rejectConfirmation } from "@/app/actions";
import { getDb, schema } from "@/db";
import { HOLD_HOURS, holding, isFull, UNCONFIRMED_DAYS } from "@/lib/confirm";

/** Confirming also gathers the reader's first issue (see startReader), which takes a few minutes. */
export const maxDuration = 300;

export const metadata: Metadata = { title: "Confirm your email · Beautiful Canoe", robots: { index: false } };

async function Content({ params }: PageProps<"/confirm/[token]">) {
  await connection();
  const { token } = await params;
  const [reader] = await getDb()
    .select({ email: schema.readers.email, lastfmUser: schema.readers.lastfmUser, confirmedAt: schema.readers.confirmedAt, createdAt: schema.readers.createdAt })
    .from(schema.readers)
    .where(eq(schema.readers.token, token))
    .limit(1);
  if (!reader) {
    return (
      <div className="wrap narrow">
        <h1 className="pitch">This link has expired.</h1>
        <p className="src">
          Sign-ups are deleted if they aren&apos;t confirmed within a week. <Link href="/">Sign up again</Link> to get a new link.
        </p>
      </div>
    );
  }
  if (reader.confirmedAt) {
    return (
      <div className="wrap narrow">
        <h1 className="pitch">Your email is confirmed.</h1>
        <p className="src">
          <a href={`/issue/${token}`}>Go to your issue</a>
        </p>
      </div>
    );
  }
  if (!holding(reader.createdAt) && (await isFull(getDb(), new Date(), token))) {
    return (
      <div className="wrap narrow">
        <h1 className="pitch">Every place is taken for now.</h1>
        <p className="src">
          We held yours for {HOLD_HOURS} hours, and the last one has since gone. If one comes up within {UNCONFIRMED_DAYS} days of
          you signing up, the confirm button will be back on this page. After that, <Link href="/">check the home page</Link>:
          more places will be available soon.
        </p>
      </div>
    );
  }
  return (
    <div className="wrap narrow">
      <h1 className="pitch">Send your magazine here?</h1>
      <p className="src">
        Issues will go to <b>{reader.email}</b>, built from Last.fm user <b>{reader.lastfmUser}</b>.
      </p>
      <form action={confirmSignUp} className="signup">
        <input type="hidden" name="token" value={token} />
        <button type="submit">Confirm my email</button>
      </form>
      <h2 style={{ marginTop: 40 }}>Didn&apos;t sign up?</h2>
      <p className="src">Someone may have typed your address by mistake. We can delete it now.</p>
      <form action={rejectConfirmation} className="signup">
        <input type="hidden" name="token" value={token} />
        <button type="submit" className="danger">
          This wasn&apos;t me, delete it
        </button>
      </form>
    </div>
  );
}

export default function ConfirmPage(props: PageProps<"/confirm/[token]">) {
  return (
    <>
      <header className="band mast">
        <div className="wrap">
          <Link className="logo" href="/">
            BEAUTIFUL<span>/</span>CANOE
          </Link>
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
